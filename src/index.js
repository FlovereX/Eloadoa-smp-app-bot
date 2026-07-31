import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  Client,
  GatewayIntentBits,
  Partials,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  PermissionsBitField,
} from "discord.js";
import {
  fetchPendingApplications,
  updateApplicationStatus,
} from "./site-api.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const POSTED_FILE = path.join(
  __dirname,
  "..",
  "data",
  "posted-applications.json",
);
const POLL_INTERVAL_MS = 20_000;

const {
  DISCORD_BOT_TOKEN,
  SMP_BOT_CHANNEL_ID,
  SMP_BOT_GUILD_ID,
  SMP_BOT_STAFF_ROLE_ID,
  SMP_SERVER_IP,
} = process.env;

if (!DISCORD_BOT_TOKEN || !SMP_BOT_CHANNEL_ID || !SMP_BOT_GUILD_ID) {
  console.error(
    "Missing required env vars. Please set DISCORD_BOT_TOKEN, SMP_BOT_GUILD_ID and SMP_BOT_CHANNEL_ID in .env",
  );
  process.exit(1);
}

function loadPostedIds() {
  try {
    return new Set(JSON.parse(fs.readFileSync(POSTED_FILE, "utf8")));
  } catch {
    return new Set();
  }
}

function savePostedIds(ids) {
  fs.mkdirSync(path.dirname(POSTED_FILE), { recursive: true });
  fs.writeFileSync(POSTED_FILE, JSON.stringify([...ids]));
}

const postedIds = loadPostedIds();

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
  ],
  partials: [Partials.Channel],
});

function buildApplicationEmbed(application) {
  const editionLabels = {
    java: "Java",
    bedrock: "Bedrock",
    cracked: "Cracked",
  };
  return new EmbedBuilder()
    .setTitle("New Eloadoa SMP application")
    .setColor(0x22c55e)
    .addFields(
      {
        name: "Minecraft username",
        value: application.minecraftUsername || "-",
        inline: true,
      },
      {
        name: "Edition",
        value:
          editionLabels[application.edition] ||
          application.edition ||
          "Not provided",
        inline: true,
      },
      {
        name: "Discord username",
        value: application.discordUsername || "-",
        inline: true,
      },
      {
        name: "Age",
        value: application.age ? String(application.age) : "Not provided",
        inline: true,
      },
      {
        name: "How they heard about us",
        value: application.howHeard || "Not provided",
      },
      { name: "Why they want to join", value: application.reason || "-" },
      ...(application.experience
        ? [{ name: "SMP experience", value: application.experience }]
        : []),
      ...(application.message
        ? [{ name: "Additional notes", value: application.message }]
        : []),
    )
    .setFooter({ text: `Application ID: ${application.id}` })
    .setTimestamp(
      isValidDate(application.createdAt)
        ? new Date(application.createdAt)
        : new Date(),
    );
}

function isValidDate(value) {
  if (!value) return false;
  return !Number.isNaN(new Date(value).getTime());
}

function buildActionRow(applicationId, disabled = false) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`smp_accept_${applicationId}`)
      .setLabel("Accept")
      .setStyle(ButtonStyle.Success)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId(`smp_deny_${applicationId}`)
      .setLabel("Deny")
      .setStyle(ButtonStyle.Danger)
      .setDisabled(disabled),
  );
}

async function pollForNewApplications() {
  let applications;
  try {
    applications = await fetchPendingApplications();
  } catch (error) {
    console.error("Failed to fetch pending applications:", error);
    return;
  }

  const channel = await client.channels
    .fetch(SMP_BOT_CHANNEL_ID)
    .catch(() => null);
  if (!channel) {
    console.error(`Could not find channel ${SMP_BOT_CHANNEL_ID}`);
    return;
  }

  for (const application of applications) {
    if (postedIds.has(application.id)) continue;
    try {
      await channel.send({
        embeds: [buildApplicationEmbed(application)],
        components: [buildActionRow(application.id)],
      });
      postedIds.add(application.id);
      savePostedIds(postedIds);
    } catch (error) {
      console.error(`Failed to post application ${application.id}:`, error);
    }
  }
}

/**
 * Best-effort lookup of a guild member by their Discord username.
 * Only returns an exact (case-insensitive) username match — never falls back
 * to an arbitrary result, since this member gets DM'd sensitive info
 * (acceptance status + server IP).
 */
async function findMemberByUsername(guild, discordUsername) {
  const cleaned = discordUsername.trim().replace(/^@/, "");
  if (!cleaned) return null;
  try {
    const results = await guild.members.fetch({ query: cleaned, limit: 5 });
    return (
      results.find(
        (m) => m.user.username.toLowerCase() === cleaned.toLowerCase(),
      ) ?? null
    );
  } catch (error) {
    console.error("Member lookup failed:", error);
    return null;
  }
}

function hasReviewPermission(member) {
  if (!member) return false;
  if (SMP_BOT_STAFF_ROLE_ID)
    return member.roles.cache.has(SMP_BOT_STAFF_ROLE_ID);
  return member.permissions.has(PermissionsBitField.Flags.ManageGuild);
}

// Tracks application IDs currently being accepted/denied, so a duplicate
// click (or two staff members racing each other) can't process the same
// application twice, resulting in duplicate DMs or conflicting statuses.
const applicationsBeingResolved = new Set();

/**
 * Finalizes an accept/deny decision: updates the website, DMs the applicant,
 * and edits the original application message. Shared by both the accept
 * button (no reason) and the deny modal submission (optional reason).
 */
async function resolveApplication(
  interaction,
  applicationId,
  status,
  denyReason,
) {
  if (applicationsBeingResolved.has(applicationId)) {
    await interaction.editReply("This application is already being processed.");
    return;
  }
  applicationsBeingResolved.add(applicationId);

  try {
    await resolveApplicationInner(
      interaction,
      applicationId,
      status,
      denyReason,
    );
  } finally {
    applicationsBeingResolved.delete(applicationId);
  }
}

async function resolveApplicationInner(
  interaction,
  applicationId,
  status,
  denyReason,
) {
  let application;
  try {
    application = await updateApplicationStatus(
      applicationId,
      status,
      denyReason,
    );
  } catch (error) {
    console.error("Failed to update application:", error);
    await interaction.editReply(
      "Failed to update the application on the website. Please try again.",
    );
    return;
  }

  const guild =
    interaction.guild ??
    (await client.guilds.fetch(SMP_BOT_GUILD_ID).catch(() => null));
  let dmStatus = "not attempted (no Discord username on file)";
  if (guild && application?.discordUsername) {
    const member = await findMemberByUsername(
      guild,
      application.discordUsername,
    );
    if (member) {
      const dmMessage =
        status === "accepted"
          ? `Your Eloadoa SMP application has been **accepted** and you've already been whitelisted! Server IP: \`${SMP_SERVER_IP || "TBA"}\`. Welcome aboard!`
          : `Thanks for applying to Eloadoa SMP. Unfortunately your application was **not accepted** at this time.${
              denyReason ? `\n\n**Reason:** ${denyReason}` : ""
            }`;
      try {
        await member.send(dmMessage);
        dmStatus = "sent";
      } catch {
        dmStatus = "failed (their DMs may be closed)";
      }
    } else {
      dmStatus = "no exact username match found in this server";
    }
  }

  const originalEmbed = interaction.message.embeds[0];
  const updatedEmbed = EmbedBuilder.from(originalEmbed)
    .setColor(status === "accepted" ? 0x22c55e : 0xef4444)
    .setTitle(
      `Eloadoa SMP application — ${status === "accepted" ? "Accepted" : "Denied"}`,
    )
    .addFields(
      { name: "Decided by", value: interaction.user.tag, inline: true },
      ...(denyReason ? [{ name: "Deny reason", value: denyReason }] : []),
    );

  await interaction.message
    .edit({
      embeds: [updatedEmbed],
      components: [buildActionRow(applicationId, true)],
    })
    .catch((error) =>
      console.error("Failed to edit application message:", error),
    );

  await interaction.editReply(
    `Application marked as **${status}**. DM to applicant: ${dmStatus}.`,
  );
}

client.on("interactionCreate", async (interaction) => {
  if (interaction.isModalSubmit()) {
    const match = interaction.customId.match(/^smp_deny_reason_(.+)$/);
    if (!match) return;
    const [, applicationId] = match;

    if (!hasReviewPermission(interaction.member)) {
      await interaction.reply({
        content: "You don't have permission to review SMP applications.",
        ephemeral: true,
      });
      return;
    }

    await interaction.deferReply({ ephemeral: true });
    const denyReason = interaction.fields.getTextInputValue("reason").trim();
    await resolveApplication(
      interaction,
      applicationId,
      "denied",
      denyReason || undefined,
    );
    return;
  }

  if (!interaction.isButton()) return;
  const match = interaction.customId.match(/^smp_(accept|deny)_(.+)$/);
  if (!match) return;
  const [, action, applicationId] = match;

  if (!hasReviewPermission(interaction.member)) {
    await interaction.reply({
      content: "You don't have permission to review SMP applications.",
      ephemeral: true,
    });
    return;
  }

  if (interaction.component.disabled) {
    await interaction.reply({
      content: "This application has already been decided.",
      ephemeral: true,
    });
    return;
  }

  if (action === "deny") {
    const modal = new ModalBuilder()
      .setCustomId(`smp_deny_reason_${applicationId}`)
      .setTitle("Deny SMP application")
      .addComponents(
        new ActionRowBuilder().addComponents(
          new TextInputBuilder()
            .setCustomId("reason")
            .setLabel("Reason (optional, sent to the applicant)")
            .setStyle(TextInputStyle.Paragraph)
            .setRequired(false)
            .setMaxLength(500),
        ),
      );
    await interaction.showModal(modal);
    return;
  }

  await interaction.deferReply({ ephemeral: true });
  await resolveApplication(interaction, applicationId, "accepted");
});

client.once("ready", () => {
  console.log(`Logged in as ${client.user.tag}`);
  pollForNewApplications();
  setInterval(pollForNewApplications, POLL_INTERVAL_MS);
});

client.login(DISCORD_BOT_TOKEN);

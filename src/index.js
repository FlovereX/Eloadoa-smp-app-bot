import "dotenv/config";
import { Client, GatewayIntentBits, MessageFlags, Events, PermissionsBitField } from "discord.js";
import { loadConfig } from "./config.js";
import { createSiteApi } from "./site-api.js";
import { loadState, saveState } from "./state.js";
import { createStatusService } from "./minecraft.js";
import { createReviewService, hasReviewPermission, privateReviewChannel, applicationMessageId, parseReviewAction } from "./review.js";
import { createPoller } from "./poller.js";
import { denyModal, reviewPayload, publicCommand, queuePayload, slashCommands, NO_MENTIONS } from "./ui.js";

let config, state;
try {
  config = loadConfig();
  state = loadState(config.dataFile);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
const api = createSiteApi(config);
const review = createReviewService(api, config);
const status = createStatusService(config);
const client = new Client({
  intents: [GatewayIntentBits.Guilds, ...(config.notifyApplicants ? [GatewayIntentBits.GuildMembers] : [])],
  allowedMentions: NO_MENTIONS,
});
let guild, pollTimer, stopping = false;
async function getChannel() {
  const channel = await client.channels.fetch(config.channelId, { force: true });
  if (!privateReviewChannel(channel, config)) throw new Error("Review channel must belong to this Discord server and deny View Channel to @everyone.");
  const permissions = channel.permissionsFor(guild.members.me || await guild.members.fetchMe());
  for (const permission of ["ViewChannel", "SendMessages", "EmbedLinks", "ReadMessageHistory"]) {
    if (!permissions?.has(PermissionsBitField.Flags[permission])) throw new Error("Review channel is missing bot permission: " + permission);
  }
  return channel;
}
const poller = createPoller({ api, getChannel, botId: () => client.user.id, state, persist: () => saveState(config.dataFile, state), config });

async function notifyApplicant(application) {
  // The site stores a typed username, not a verified Discord user ID.
  // A match is only a hint; do not send review results, reasons, age, or private access info.
  if (!config.notifyApplicants) return "disabled";
  const name = typeof application.discordUsername === "string" ? application.discordUsername.trim().replace(/^@/, "") : "";
  if (!/^[a-z0-9_.]{2,32}$/i.test(name)) return "no valid username";
  try {
    const members = await guild.members.fetch({ query: name, limit: 5, time: 5000 });
    const matching = [...members.values()].filter(m => !m.user.bot && m.user.username.toLowerCase() === name.toLowerCase());
    if (matching.length !== 1) return "no exact member match";
    await matching[0].send({ content: "There may be an update to an Eloadoa SMP application associated with your Discord username. Please contact Eloadoa staff to confirm your application and access.", allowedMentions: NO_MENTIONS });
    return "neutral update sent";
  } catch { return "unable to send (DMs may be closed)"; }
}
async function handleDecision(interaction, id, status, reason) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const result = await review.decide(id, status, reason);
  if (result.kind === "busy") return interaction.editReply("Another reviewer is processing this application.");
  if (result.kind === "missing") return interaction.editReply("This application no longer exists on the website.");
  if (result.kind === "blocked") return interaction.editReply(result.problem);
  if (result.kind === "uncertain") {
    return interaction.editReply("The website did not confirm the decision. Check its reviewer portal before retrying. No notification was sent.");
  }
  if (result.kind === "already") {
    await interaction.message.edit(reviewPayload(result.application, config)).catch(() => {});
    return interaction.editReply("Already " + result.application.status + " on the website. No new decision or DM was made.");
  }
  let card = "updated";
  try {
    await interaction.message.edit(reviewPayload(result.application, config, interaction.user.username + " (" + interaction.user.id + ")"));
    poller.record(id, interaction.message.id, result.application.status);
  } catch {
    card = "not updated; polling will reconcile it";
    console.error("A confirmed website decision could not be recorded in the review channel.");
  }
  const dm = await notifyApplicant(result.application);
  await interaction.editReply("Application " + result.application.status + " on the website.\nReview card: " + card + ".\nApplicant notice: " + dm + "." +
    (status === "accepted" ? "\nConfirm whitelist/access on the correct server before telling the player they can join." : ""));
}
async function onInteraction(interaction) {
  if (interaction.guildId !== config.guildId) return;
  const reply = content => interaction.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: NO_MENTIONS });
  if (interaction.isChatInputCommand()) {
    const name = interaction.commandName;
    if (name === "applications") {
      if (!hasReviewPermission(interaction, config) || !privateReviewChannel(interaction.channel, config)) return reply("Use this command in the private review channel with a staff role.");
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      return interaction.editReply(queuePayload(await api.list()));
    }
    if (!slashCommands.some(c => c.name === name)) return;
    if (name === "status") {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      return interaction.editReply(publicCommand(name, config, await status()));
    }
    return interaction.reply({ ...publicCommand(name, config), flags: MessageFlags.Ephemeral });
  }
  if (!interaction.isButton() && !interaction.isModalSubmit()) return;
  const action = parseReviewAction(interaction.customId);
  if (!action) return;
  if (!hasReviewPermission(interaction, config) || !privateReviewChannel(interaction.channel, config)) return reply("This action is restricted to staff in the private review channel.");
  if (interaction.isModalSubmit()) {
    if (action.action !== "deny_reason" || !interaction.isFromMessage()) return reply("Open the denial form from a review card.");
  } else if (action.action === "deny_reason" || interaction.component.disabled) {
    return reply("This action is no longer available.");
  }
  if (applicationMessageId(interaction.message, client.user.id) !== action.id) return reply("Use the original application review card.");
  if (interaction.isButton() && action.action === "deny") return interaction.showModal(denyModal(action.id));
  const decision = action.action === "accept" ? "accepted" : "denied";
  const reason = interaction.isModalSubmit() ? interaction.fields.getTextInputValue("reason").trim().slice(0, 500) : undefined;
  return handleDecision(interaction, action.id, decision, reason);
}
client.on(Events.InteractionCreate, interaction => {
  onInteraction(interaction).catch(async () => {
    console.error("An interaction failed; review website status before retrying any decision.");
    try {
      const content = "The action could not be completed. If this was a review, confirm the website status before retrying.";
      if (interaction.deferred || interaction.replied) await interaction.editReply({ content, allowedMentions: NO_MENTIONS });
      else await interaction.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: NO_MENTIONS });
    } catch {}
  });
});
client.once(Events.ClientReady, async () => {
  try {
    guild = await client.guilds.fetch(config.guildId);
    if (config.staffRoleId && !await guild.roles.fetch(config.staffRoleId)) throw new Error("Configured staff role does not exist.");
    await getChannel();
    // Update only the seven managed commands, preserving unrelated commands.
    const existingCommands = await guild.commands.fetch();
    for (const command of slashCommands) {
      const existing = existingCommands.find(c => c.name === command.name && c.type === command.type);
      if (existing) await guild.commands.edit(existing.id, command);
      else await guild.commands.create(command);
    }
    console.log("Eloadoa Network bot ready; private review channel verified. Java acceptance " + (config.javaAcceptance ? "enabled" : "paused") + ".");
    async function loop() {
      await poller.poll();
      if (!stopping) pollTimer = setTimeout(loop, config.pollMs);
    }
    await loop();
  } catch {
    console.error("Startup validation failed. Verify the guild, staff role, private review channel, permissions, and application command scope.");
    await client.destroy();
    process.exitCode = 1;
  }
});
client.on(Events.Error, () => console.error("Discord connection error."));
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, async () => {
    stopping = true; clearTimeout(pollTimer);
    await client.destroy();
  });
}
client.login(config.token).catch(() => {
  console.error("Discord login failed. Check the bot token and configured gateway intents.");
  process.exitCode = 1;
});

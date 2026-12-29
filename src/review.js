import { PermissionsBitField } from "discord.js";
import { APPLICATION_ID } from "./site-api.js";

export function hasReviewPermission(interaction, config) {
  if (interaction.guildId !== config.guildId || interaction.channelId !== config.channelId || !interaction.member) return false;
  if (config.staffRoleId) {
    const roles = interaction.member.roles;
    return Boolean(roles?.cache?.has(config.staffRoleId) || (Array.isArray(roles) && roles.includes(config.staffRoleId)));
  }
  return Boolean(interaction.memberPermissions?.has(PermissionsBitField.Flags.ManageGuild));
}
export function privateReviewChannel(channel, config) {
  return Boolean(channel?.guild?.id === config.guildId && channel.id === config.channelId &&
    channel.isTextBased() && !channel.isThread() &&
    channel.permissionsFor(channel.guild.roles.everyone)?.has(PermissionsBitField.Flags.ViewChannel) === false);
}
export function applicationMessageId(message, botId) {
  if (!message || message.author?.id !== botId) return null;
  const footer = message.embeds?.[0]?.footer?.text || "";
  const id = footer.match(/^Application ID: (.+)$/)?.[1];
  return APPLICATION_ID.test(id || "") ? id : null;
}
export function parseReviewAction(customId) {
  const match = /^smp_(deny_reason|note_input|request_input|accept|deny|note|request|refresh)_(.+)$/.exec(customId || "");
  if (!match || !APPLICATION_ID.test(match[2])) return null;
  return { action: match[1], id: match[2] };
}
export function acceptanceProblem(application) {
  if (application.requiresClaim && !application.discordUserId) return "The applicant must claim the application in Discord first.";
  if (application.informationRequest && !application.informationResponse) return "The applicant must respond to the information request first.";
  if (!["java", "bedrock"].includes(application.edition)) return "Unsupported Minecraft edition.";
  if (application.edition === "java" && !/^[A-Za-z0-9_]{3,16}$/.test(application.minecraftUsername || "")) return "The Java username is invalid; verify it before accepting.";
  return null;
}
export function createReviewService(api, config) {
  const busy = new Set();
  return {
    async decide(id, status, reason, reviewerId) {
      if (!APPLICATION_ID.test(id || "") || !["accepted", "denied"].includes(status)) throw new Error("Invalid review action");
      if (busy.has(id)) return { kind: "busy" };
      busy.add(id);
      try {
        let application = await api.get(id);
        if (!application) return { kind: "missing" };
        if (application.status !== "pending") return { kind: "already", application };
        if (status === "accepted") {
          const problem = acceptanceProblem(application);
          if (problem) return { kind: "blocked", problem };
        }
        try {
          return await api.update(id, status, reason, reviewerId);
        } catch {
          // A timeout may happen after the website commits. Do not retry an ambiguous mutation.
          const current = await api.get(id).catch(() => null);
          return { kind: "uncertain", application: current };
        }
      } finally { busy.delete(id); }
    },
  };
}

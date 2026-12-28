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
  const match = /^smp_(deny_reason|accept|deny)_(.+)$/.exec(customId || "");
  if (!match || !APPLICATION_ID.test(match[2])) return null;
  return { action: match[1], id: match[2] };
}
export function acceptanceProblem(application, config) {
  if (application.edition !== "java") {
    return "Bedrock and other non-Java acceptance is disabled here because the website still uses a Java-only whitelist. Staff must verify the correct Floodgate identity before enabling this workflow.";
  }
  if (!config.javaAcceptance) return "Java acceptance is paused. Verify the website's whitelist target for the new network, then set SMP_ENABLE_JAVA_ACCEPTANCE=true.";
  if (!/^[A-Za-z0-9_]{3,16}$/.test(application.minecraftUsername || "")) return "The Java username is invalid; verify it before accepting.";
  return null;
}
export function createReviewService(api, config) {
  const busy = new Set();
  return {
    async decide(id, status, reason) {
      if (!APPLICATION_ID.test(id || "") || !["accepted", "denied"].includes(status)) throw new Error("Invalid review action");
      if (busy.has(id)) return { kind: "busy" };
      busy.add(id);
      try {
        let application = await api.get(id);
        if (!application) return { kind: "missing" };
        if (application.status !== "pending") return { kind: "already", application };
        if (status === "accepted") {
          const problem = acceptanceProblem(application, config);
          if (problem) return { kind: "blocked", problem };
        }
        try {
          application = await api.update(id, status, reason);
          return { kind: "success", application };
        } catch {
          // A timeout may happen after the website commits. Do not retry an ambiguous mutation.
          const current = await api.get(id).catch(() => null);
          return { kind: "uncertain", application: current };
        }
      } finally { busy.delete(id); }
    },
  };
}

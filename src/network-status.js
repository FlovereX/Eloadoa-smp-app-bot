import { maintenanceLabel } from "./maintenance.js";
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } from "discord.js";

// Keep the persisted board marker exactly stable across upgrades. Slash-command
// responses use a different footer so they cannot be mistaken for the board.
export const STATUS_MARKER = "Eloadoa Network • Live status";
const GOLD = 0xe0ad42, GREEN = 0x45bb78, RED = 0xd65b65;

export function statusConfigured(config) {
  return Boolean(config.queryHost || config.host);
}
export function knownCount(n) {
  return Number.isSafeInteger(n) && n >= 0;
}
export function playerCount(status) {
  if (status?.reachable !== true || !knownCount(status.online)) return null;
  return String(status.online) + (knownCount(status.max) && status.max > 0 ? " / " + status.max : "");
}
export function networkStatusPayload(config, status, { board = false } = {}) {
  const configured = statusConfigured(config);
  const reachable = configured && status?.reachable === true;
  const label = !configured ? "NOT CONFIGURED" : reachable ? "ONLINE · JAVA PROXY" : "UNREACHABLE · JAVA PROXY";
  const count = reachable ? playerCount(status) : null;
  const checked = configured && Number.isSafeInteger(status?.checkedAt) && status.checkedAt > 0
    ? "<t:" + Math.floor(status.checkedAt / 1000) + ":R>" : "Unavailable";
  const backend = status?.backend;
  const maintenance = maintenanceLabel(backend ? backend.maintenance : status?.lastMaintenance, Boolean(backend));
  const backendCount = knownCount(backend?.players)
    ? "Live data received · " + backend.players + (backend.players === 1 ? " player" : " players") + " (includes hub)" : "Backend not independently verified";
  const embed = new EmbedBuilder()
    .setTitle(board ? "ELOADOA NETWORK  /  SERVER STATUS" : "Eloadoa Network status")
    .setColor(!configured ? GOLD : reachable ? (maintenance?GOLD:GREEN) : RED)
    .setDescription("**" + label + "**\n" + (!configured ? "The network status query is not configured." : reachable
      ? "The Java proxy responded to its server-list query."
      : "The bot could not reach the Java proxy. This does not prove that every backend is offline."))
    .addFields(
      { name: "Players", value: count ?? "Unavailable", inline: true },
      { name: "Proxy response time", value: reachable && knownCount(status.latency) ? status.latency + " ms" : "Unavailable", inline: true },
      { name: "Java Edition", value: config.host ? config.host + ":" + config.javaPort : "Ask staff for the current address.", inline: false },
      { name: "Bedrock Edition", value: (config.host ? config.host + ":" + config.bedrockPort : "Ask staff for the current address.") + "\nTransport not separately checked", inline: false },
      { name: "Eloadoa SMP", value: maintenance ? maintenance + "\n" + backendCount : backendCount, inline: false },
      { name: "Seven Crowns", value: "On hold", inline: true },
      { name: "Last checked", value: checked, inline: true }
    )
    .setFooter({ text: board ? STATUS_MARKER : "Eloadoa Network • Status" });

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel("Apply").setURL(config.site + "/eloadoa-smp"),
    new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel("Rules").setURL(config.site + "/eloadoa-smp/rules"));
  return { embeds: [embed], components: [row], allowedMentions: { parse: [], repliedUser: false } };
}

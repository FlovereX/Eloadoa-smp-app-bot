import fs from "node:fs";
import path from "node:path";
import { EmbedBuilder, ButtonBuilder, ButtonStyle, ActionRowBuilder } from "discord.js";
import { GOLD, GREEN, NO_MENTIONS } from "./ui.js";

const RED = 0xd65b65;
const ID = /^\d{17,20}$/;
export const STATUS_MARKER = "Eloadoa Network • Live status";
export function statusBoardPayload(config, status, now = Date.now()) {
  const reachable = status?.reachable === true;
  const label = !config.host ? "NOT CONFIGURED" : reachable ? "ONLINE · JAVA PROXY" : "UNREACHABLE · JAVA PROXY";
  const checked = Math.floor((status?.checkedAt ?? now) / 1000);
  const embed = new EmbedBuilder().setTitle("ELOADOA NETWORK  /  SERVER STATUS")
    .setColor(!config.host ? GOLD : reachable ? GREEN : RED)
    .setDescription("**" + label + "**\n" + (!config.host ? "Waiting for the network address." : reachable ? "The Java proxy responded to its server-list query." : "The bot could not reach the proxy. Backend availability is unknown."))
    .addFields(
      { name: "Players", value: reachable && Number.isSafeInteger(status.online) ? String(status.online) + (Number.isSafeInteger(status.max) ? " / " + status.max : "") : "Unavailable", inline: true },
      { name: "Proxy response time", value: reachable && Number.isSafeInteger(status.latency) ? status.latency + " ms" : "Unavailable", inline: true },
      { name: "Java Edition", value: config.host ? config.host + ":" + config.javaPort : "Not configured", inline: false },
      { name: "Bedrock Edition", value: config.host ? config.host + ":" + config.bedrockPort + "\nTransport not separately checked" : "Not configured", inline: false },
      { name: "Eloadoa SMP", value: status?.backend ? "Live data received · " + status.backend.players + " players (includes hub)" : "Backend not independently verified", inline: false },
      { name: "Seven Crowns", value: "On hold", inline: true },
      { name: "Last checked", value: "<t:" + checked + ":R>", inline: true }
    )
    .setFooter({ text: STATUS_MARKER });
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel("Apply").setURL(config.site + "/eloadoa-smp"),
    new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel("Rules").setURL(config.site + "/eloadoa-smp/rules"));
  return { embeds: [embed], components: [row], allowedMentions: NO_MENTIONS };
}
export function loadBoardState(file) {
  try {
    const state = JSON.parse(fs.readFileSync(file, "utf8"));
    if (state?.schema !== 1 || !ID.test(state.channelId) || !ID.test(state.messageId)) throw new Error("Invalid status board state");
    return state;
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw new Error("Invalid status board state; back it up before resetting it.");
  }
}
export function saveBoardState(file, state) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = file + "." + process.pid + ".tmp";
  try {
    fs.writeFileSync(temp, JSON.stringify({ schema: 1, ...state }), { mode: 0o600 });
    fs.renameSync(temp, file);
  } finally {
    if (fs.existsSync(temp)) fs.unlinkSync(temp);
  }
}
export function isStatusBoard(message, botId) {
  return message?.author?.id === botId && message?.embeds?.[0]?.footer?.text === STATUS_MARKER;
}
// One persisted message, with recovery if a crash happens after send/before save.
export function createStatusBoard({ config, getChannel, status, botId, load, save, log = console }) {
  let state, loaded = false, running = false, lastFailure = false, previousMessage;
  return async function update() {
    if (running || !config.statusChannelId) return;
    running = true;
    try {
      if (!loaded) { state = load(); loaded = true; }
      const channel = await getChannel();
      if (channel.id !== config.statusChannelId) throw new Error("Status channel mismatch");
      let message;
      if (state?.channelId === channel.id) {
        message = await channel.messages.fetch(state.messageId).catch(error => {
          if (error.code === 10008) return null;
          throw error;
        });
        if (message && !isStatusBoard(message, botId())) throw new Error("Saved status message is not owned by this bot");
      }
      if (!message && previousMessage?.channelId === channel.id) {
        message = await channel.messages.fetch(previousMessage.id).catch(error => {
          if (error.code === 10008) return null;
          throw error;
        });
        if (message && !isStatusBoard(message, botId())) throw new Error("Status message is not owned by this bot");
      }
      if (!message) {
        const history = await channel.messages.fetch({limit: 100});
        message = [...history.values()].find(m => isStatusBoard(m, botId()));
      }
      const payload = statusBoardPayload(config, await status());
      if (message) await message.edit(payload);
      else message = await channel.send(payload);
      previousMessage = {id:message.id, channelId:channel.id};
      if (state?.messageId !== message.id || state?.channelId !== channel.id) {
        const next = {channelId:channel.id, messageId:message.id};
        save(next); state=next;
      }
      if (lastFailure) log.info("Status board recovered.");
      lastFailure = false;
    } catch {
      if (!lastFailure) log.error("Status board update failed; check the channel, message history, permissions and status-state file.");
      lastFailure = true;
    } finally { running = false; }
  };
}

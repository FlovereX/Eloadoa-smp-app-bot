import fs from "node:fs";
import path from "node:path";
import { networkStatusPayload, STATUS_MARKER } from "./network-status.js";

const ID = /^\d{17,20}$/;
export { STATUS_MARKER };
export function statusBoardPayload(config, status) {
  return networkStatusPayload(config, status, { board: true });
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
export function createStatusBoard({ config, getChannel, status, botId, load, save, log = console, buildPayload=statusBoardPayload, matches=isStatusBoard }) {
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
        if (message && !matches(message, botId())) throw new Error("Saved status message is not owned by this bot");
      }
      if (!message && previousMessage?.channelId === channel.id) {
        message = await channel.messages.fetch(previousMessage.id).catch(error => {
          if (error.code === 10008) return null;
          throw error;
        });
        if (message && !matches(message, botId())) throw new Error("Status message is not owned by this bot");
      }
      if (!message) {
        const history = await channel.messages.fetch({limit: 100});
        message = [...history.values()].find(m => matches(m, botId()));
      }
      const payload = buildPayload(config, await status());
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

import { ActivityType } from "discord.js";
import { playerCount, statusConfigured } from "./network-status.js";

export function networkPresence(config, status) {
  let name, indicator = "online";
  if (!statusConfigured(config)) {
    name = "Eloadoa SMP | /apply";
  } else if (status?.reachable === true && (status.backend?status.backend.maintenance:status.lastMaintenance)?.mode && (status.backend?status.backend.maintenance:status.lastMaintenance).mode!=="open") {
    indicator = "idle";
    const maintenance = status.backend?status.backend.maintenance:status.lastMaintenance;
    name = maintenance.mode==="countdown"&&maintenance.deadline<=Date.now() ? "SMP shutdown awaiting confirmation | /status" : status.backend ? "SMP maintenance | /status" : "SMP maintenance last reported | /status";
  } else if (status?.reachable === true) {
    const count = playerCount(status);
    name = count === null ? "Java proxy online | /status" : count.replace(" / ", "/") + (count === "1" ? " player online" : " players online");
  } else {
    indicator = "idle";
    name = status?.reachable === false ? "Java proxy unreachable | /status" : "Network status unavailable | /status";
  }
  return { status: indicator, afk: false, activities: [{ type: ActivityType.Watching, name }] };
}

// A presence failure is intentionally independent of review polling and status
// cards. Publish at the existing configured interval (at least 30s); repeating
// the latest state also restores it following a Discord reconnect.
export function createPresenceUpdater({ config, readStatus, isReady, setPresence, log = console }) {
  let running = false, lastFailure = false;
  return async function update() {
    if (!config.presenceEnabled || running || !isReady()) return;
    running = true;
    try {
      let status;
      if (statusConfigured(config)) {
        try { status = await readStatus(); }
        catch { status = undefined; }
      }
      if (!isReady()) return;
      await setPresence(networkPresence(config, status));
      if (lastFailure) log.info("Discord presence recovered.");
      lastFailure = false;
    } catch {
      if (!lastFailure) log.error("Discord presence update failed; the bot will retry.");
      lastFailure = true;
    } finally { running = false; }
  };
}

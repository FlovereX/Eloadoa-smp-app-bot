import { fileURLToPath } from "node:url";
import { privateIpv4 } from "./bridge.js";

const SNOWFLAKE = /^\d{17,20}$/;
export function loadConfig(env = process.env) {
  function required(name) {
    const value = env[name]?.trim();
    if (!value) throw new Error("Missing " + name);
    return value;
  }
  function id(name, optional = false) {
    const value = env[name]?.trim();
    if (!value && optional) return undefined;
    if (!SNOWFLAKE.test(value || "")) throw new Error("Invalid Discord ID: " + name);
    return value;
  }
  function port(name, fallback) {
    const value = env[name]?.trim() || String(fallback);
    if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > 65535) throw new Error("Invalid port: " + name);
    return Number(value);
  }
  function bool(name, fallback = false) {
    const value = env[name]?.trim().toLowerCase();
    if (!value) return fallback;
    if (!["true", "false"].includes(value)) throw new Error("Invalid boolean: " + name);
    return value === "true";
  }
  const site = new URL(env.SMP_SITE_BASE_URL || "https://floverex.dev");
  if (site.protocol !== "https:" || site.username || site.password || site.search || site.hash || site.pathname !== "/") {
    throw new Error("SMP_SITE_BASE_URL must be an HTTPS origin");
  }
  let host = env.SMP_SERVER_IP?.trim() || "";
  // Existing installations use either host or host:port.
  let legacyPort = 6868;
  if (/^[a-zA-Z0-9.-]+:\d+$/.test(host)) {
    [host, legacyPort] = host.split(":");
  }
  if (host && (!/^[a-zA-Z0-9.-]{1,253}$/.test(host) || host.startsWith(".") || host.endsWith("."))) {
    throw new Error("SMP_SERVER_IP must be a hostname or IPv4 address (optionally with a port)");
  }
  const javaPort = port("SMP_JAVA_PORT", legacyPort);
  const bedrockPort = port("SMP_BEDROCK_PORT", 19132);
  const queryHost = env.SMP_STATUS_QUERY_HOST?.trim() || host;
  if(queryHost && (!/^[a-zA-Z0-9.-]{1,253}$/.test(queryHost) || queryHost.startsWith(".") || queryHost.endsWith("."))) throw new Error("Invalid SMP_STATUS_QUERY_HOST");

  const pollMs = Number(env.SMP_POLL_INTERVAL_MS || 20000);
  if (!Number.isSafeInteger(pollMs) || pollMs < 10000 || pollMs > 300000) {
    throw new Error("SMP_POLL_INTERVAL_MS must be between 10000 and 300000");
  }
  const statusChannelId = id("SMP_STATUS_CHANNEL_ID", true);
  const presenceEnabled = bool("SMP_PRESENCE_ENABLED", true);
  const statusIntervalMs = Number(env.SMP_STATUS_INTERVAL_MS || 60000);
  if (!Number.isSafeInteger(statusIntervalMs) || statusIntervalMs < 30000 || statusIntervalMs > 900000) throw new Error("SMP_STATUS_INTERVAL_MS must be between 30000 and 900000");
  if (statusChannelId && statusChannelId === env.SMP_BOT_CHANNEL_ID?.trim()) throw new Error("The status channel must be separate from the application review channel");
  const announcementChannelId = id("SMP_ANNOUNCEMENT_CHANNEL_ID", true);
  if (announcementChannelId && [statusChannelId, env.SMP_BOT_CHANNEL_ID?.trim()].includes(announcementChannelId)) throw new Error("The announcements channel must be separate from reviews and status");
  const feedChannels=Object.freeze({
    chat:id("SMP_CHAT_CHANNEL_ID",true),death:id("SMP_DEATH_CHANNEL_ID",true),achievement:id("SMP_ACHIEVEMENT_CHANNEL_ID",true),
    project:id("SMP_PROJECT_CHANNEL_ID",true),auction:id("SMP_AUCTION_CHANNEL_ID",true),bug:id("SMP_BUG_REPORT_CHANNEL_ID",true),
    alert:id("SMP_STAFF_ALERT_CHANNEL_ID",true),console:id("SMP_SERVER_CONSOLE_CHANNEL_ID",true)
  });
  const allChannels=[...Object.values(feedChannels),announcementChannelId,statusChannelId,env.SMP_BOT_CHANNEL_ID?.trim()].filter(Boolean);
  if(new Set(allChannels).size!==allChannels.length)throw Error("Community feeds, review, status and announcement channels must be distinct");
  const mirrorDiscordChat=bool("SMP_CHAT_DISCORD_MESSAGES",false);
  if(mirrorDiscordChat&&!feedChannels.chat)throw Error("Discord chat mirroring requires a dedicated chat channel");
  const bridgeEnabled = bool("SMP_BRIDGE_ENABLED");
  const bridgeBind = env.SMP_BRIDGE_BIND?.trim() || "127.0.0.1";
  const bridgeAllowedIp = env.SMP_BRIDGE_ALLOWED_IP?.trim() || "";
  const bridgeSecret = env.SMP_BRIDGE_SECRET?.trim() || "";
  if (bridgeEnabled && (!privateIpv4(bridgeBind) && bridgeBind !== "0.0.0.0" || !/^[0-9a-f]{64}$/i.test(bridgeSecret) || bridgeAllowedIp && !privateIpv4(bridgeAllowedIp))) throw new Error("Bridge requires a private bind, 64 hexadecimal secret characters, and optional private allowed IP");
  if (bridgeEnabled && !bridgeBind.startsWith("127.") && !bridgeAllowedIp) throw new Error("Non-loopback bridge binding requires SMP_BRIDGE_ALLOWED_IP");
  if(Object.values(feedChannels).some(Boolean)&&(!bridgeEnabled||!bridgeAllowedIp))throw Error("Community feeds require the enabled private SMP bridge and exact SMP source IP");
  const verificationEnabled = bool("SMP_VERIFY_BRIDGE_ENABLED");
  const verificationIp = env.SMP_VERIFY_BRIDGE_ALLOWED_IP?.trim() || "";
  const verificationSecret = env.SMP_VERIFY_BRIDGE_SECRET?.trim() || "";
  if (verificationEnabled && (!bridgeEnabled || !bridgeAllowedIp || !privateIpv4(verificationIp) ||
      verificationIp === bridgeAllowedIp || !/^[0-9a-f]{64}$/i.test(verificationSecret) ||
      verificationSecret.toLowerCase() === bridgeSecret.toLowerCase())) {
    throw new Error("Verification bridge requires the existing bridge, distinct exact private source IPs and a separate 64-character hexadecimal secret");
  }
  const accessEnabled = bool("SMP_ACCESS_ENABLED");
  const accessSecret = env.SMP_ACCESS_SECRET?.trim() || "";
  const accessStaffRoleId = id("SMP_ACCESS_STAFF_ROLE_ID", true);
  const approvedRoleId = id("SMP_APPROVED_ROLE_ID", true);
  if(accessEnabled && (!bridgeEnabled || !bridgeAllowedIp || !accessStaffRoleId || !/^[0-9a-f]{64}$/i.test(accessSecret) || [bridgeSecret,verificationSecret].some(s=>s.toLowerCase()===accessSecret.toLowerCase()))) throw new Error("Access requires the private SMP bridge, exact source IP, staff role and separate secret");
  if(approvedRoleId && [env.SMP_BOT_GUILD_ID?.trim(),env.SMP_BOT_STAFF_ROLE_ID?.trim(),accessStaffRoleId].includes(approvedRoleId)) throw new Error("Approved role must be separate from admin and staff roles");
  if (bool("SMP_ENABLE_JAVA_ACCEPTANCE")) throw new Error("Legacy name-based acceptance is no longer supported. Set SMP_ENABLE_JAVA_ACCEPTANCE=false. Review-only acceptance uses the new website endpoint.");
  return Object.freeze({
    token: required("DISCORD_BOT_TOKEN"), guildId: id("SMP_BOT_GUILD_ID"),
    channelId: id("SMP_BOT_CHANNEL_ID"), staffRoleId: id("SMP_BOT_STAFF_ROLE_ID", true),
    apiKey: required("SMP_BOT_API_KEY"), site: site.origin, host, javaPort, bedrockPort, queryHost, queryPort: port("SMP_STATUS_QUERY_PORT", javaPort), pollMs, statusChannelId, statusIntervalMs, presenceEnabled,
    statusStateFile: env.SMP_STATUS_STATE_FILE || fileURLToPath(new URL("../data/status-message.json", import.meta.url)),
    announcementChannelId, feedChannels, mirrorDiscordChat, projectStateFile: env.SMP_PROJECT_STATE_FILE || fileURLToPath(new URL("../data/project-message.json", import.meta.url)), bridgeEnabled, bridgeBind, bridgeAllowedIp, bridgeSecret, bridgePort: port("SMP_BRIDGE_PORT", 9191), verificationEnabled, verificationIp, verificationSecret,
    accessEnabled, accessSecret, accessStaffRoleId, approvedRoleId,
    applicationAccessFile: env.SMP_APPLICATION_ACCESS_FILE || fileURLToPath(new URL("../data/application-access.json", import.meta.url)),
    accessAuditFile: env.SMP_ACCESS_AUDIT_FILE || fileURLToPath(new URL("../data/access-audit.jsonl", import.meta.url)),
    linkFile: env.SMP_LINK_STATE_FILE || fileURLToPath(new URL("../data/account-links.json", import.meta.url)),
    waitAdmissionsFile: env.SMP_WAIT_ADMISSIONS_FILE || fileURLToPath(new URL("../data/wait-admissions.json", import.meta.url)),
    maintenanceFile: env.SMP_MAINTENANCE_STATE_FILE || fileURLToPath(new URL("../data/maintenance.json", import.meta.url)),
    eventsFile: env.SMP_EVENTS_STATE_FILE || fileURLToPath(new URL("../data/milestones.json", import.meta.url)),
    // Legacy grants are intentionally unsupported. Review decisions do not grant access.
    javaAcceptance: false,
    notifyApplicants: bool("SMP_NOTIFY_APPLICANTS", true),
    dataFile: env.SMP_BOT_DATA_FILE || fileURLToPath(new URL("../data/posted-applications.json", import.meta.url)),
  });
}

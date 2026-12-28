import { fileURLToPath } from "node:url";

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
  const pollMs = Number(env.SMP_POLL_INTERVAL_MS || 20000);
  if (!Number.isSafeInteger(pollMs) || pollMs < 10000 || pollMs > 300000) {
    throw new Error("SMP_POLL_INTERVAL_MS must be between 10000 and 300000");
  }
  return Object.freeze({
    token: required("DISCORD_BOT_TOKEN"), guildId: id("SMP_BOT_GUILD_ID"),
    channelId: id("SMP_BOT_CHANNEL_ID"), staffRoleId: id("SMP_BOT_STAFF_ROLE_ID", true),
    apiKey: required("SMP_BOT_API_KEY"), site: site.origin, host, javaPort, bedrockPort, pollMs,
    // Site still uses its old whitelist target. Do not enable acceptance until an operator checks it.
    javaAcceptance: bool("SMP_ENABLE_JAVA_ACCEPTANCE"),
    notifyApplicants: bool("SMP_NOTIFY_APPLICANTS", true),
    dataFile: env.SMP_BOT_DATA_FILE || fileURLToPath(new URL("../data/posted-applications.json", import.meta.url)),
  });
}

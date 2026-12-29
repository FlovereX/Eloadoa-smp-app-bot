export const DISCORD_ID = /^\d{17,20}$/;
export const CLAIM_CODE = /^[0-9a-f]{32}$/i;
export const APPLICATION_ID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const STATUSES = new Set(["pending", "accepted", "denied"]);
export function validateApplication(application) {
  if (!application || !APPLICATION_ID.test(application.id || "") || !STATUSES.has(application.status) || (application.discordUserId != null && (typeof application.discordUserId !== "string" || !DISCORD_ID.test(application.discordUserId)))) {
    throw new Error("Invalid application response");
  }
  return application;
}
export function createSiteApi(config, fetcher = fetch) {
  async function call(query = "", method = "GET", body, path = "") {
    const response = await fetcher(config.site + "/api/smp-applications" + path + query, {
      method, redirect: "error", signal: AbortSignal.timeout(12000),
      headers: { Authorization: "Bearer " + config.apiKey, Accept: "application/json", "Content-Type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (!response.ok) throw new Error("Website API returned HTTP " + response.status);
    return response.json();
  }
  return {
    async list() {
      const result = await call();
      if (!Array.isArray(result)) throw new Error("Invalid application list");
      return result.map(validateApplication);
    },
    async get(id) {
      if (!APPLICATION_ID.test(id)) throw new Error("Invalid application ID");
      const application = await call("?id=" + encodeURIComponent(id));
      if (application === null) return null;
      if (validateApplication(application).id !== id) throw new Error("Wrong application ID from website");
      return application;
    },
    async claim(userId, code) {
      if (!DISCORD_ID.test(userId) || !CLAIM_CODE.test(code)) throw new Error("Invalid claim request");
      const result = await call("", "POST", { action:"claim", userId, code }, "/discord");
      if (["unavailable","pending_exists"].includes(result?.kind)) return result;
      if (result?.kind === "cooldown" && typeof result.reapplyAfter === "string" && Number.isFinite(Date.parse(result.reapplyAfter))) return result;
      if (result?.kind !== "claimed") throw new Error("Invalid claim response");
      return {kind:"claimed", application: validateApplication(result.application)};
    },
    async own(userId) {
      if (!DISCORD_ID.test(userId)) throw new Error("Invalid Discord ID");
      const result = await call("", "POST", { action:"status", userId }, "/discord");
      if (!Array.isArray(result?.applications) || result.applications.length > 10) throw new Error("Invalid status response");
      return result.applications.map(validateApplication);
    },
    async moderate(id, action, text, userId) {
      if (!APPLICATION_ID.test(id) || !["note","request","reply"].includes(action) || !DISCORD_ID.test(userId || "") || typeof text !== "string" || !text.trim() || text.trim().length > 500) throw new Error("Invalid moderation action");
      const result=await call("", "POST", {action, userId, id, text:text.trim()}, "/discord");
      if(result?.kind==="unavailable")return result;
      if(result?.kind!=="success"||validateApplication(result.application).id!==id)throw new Error("Website did not confirm moderation action");
      return {kind:"success",application:result.application};
    },
    async update(id, status, denyReason, userId) {
      if (!APPLICATION_ID.test(id) || !["accepted", "denied"].includes(status) || !DISCORD_ID.test(userId || "")) throw new Error("Invalid decision");
      // Never fall back to the old whitelist-triggering PUT endpoint.
      const result = await call("", "POST", {action:"review", userId, id, status,
        ...(status === "denied" && denyReason ? {denyReason: denyReason.slice(0, 500)} : {})}, "/discord");
      if (result?.kind === "missing") return result;
      if (!["success", "already", "blocked"].includes(result?.kind)) throw new Error("Website did not confirm the decision");
      const application = validateApplication(result.application);
      if (application.id !== id || (result.kind === "success" && application.status !== status)) throw new Error("Website did not confirm the requested decision");
      return {kind:result.kind, application};
    },
  };
}

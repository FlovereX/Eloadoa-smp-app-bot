export const APPLICATION_ID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const STATUSES = new Set(["pending", "accepted", "denied"]);
export function validateApplication(application) {
  if (!application || !APPLICATION_ID.test(application.id || "") || !STATUSES.has(application.status)) {
    throw new Error("Invalid application response");
  }
  return application;
}
export function createSiteApi(config, fetcher = fetch) {
  async function call(query = "", method = "GET", body) {
    const response = await fetcher(config.site + "/api/smp-applications" + query, {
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
    async update(id, status, denyReason) {
      if (!APPLICATION_ID.test(id) || !["accepted", "denied"].includes(status)) throw new Error("Invalid decision");
      const application = validateApplication(await call("", "PUT", {
        id, status, ...(status === "denied" && denyReason ? { denyReason: denyReason.slice(0, 500) } : {}),
      }));
      if (application.id !== id || application.status !== status) throw new Error("Website did not confirm the requested decision");
      return application;
    },
  };
}

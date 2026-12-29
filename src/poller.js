import { applicationMessageId } from "./review.js";
import { reviewPayload, NO_MENTIONS } from "./ui.js";

export function createPoller({ api, getChannel, botId, state, persist, config, notify = async () => {}, syncRoles = async () => {}, accessView = () => undefined, log = console }) {
  let running = false;
  const synced = new Map();
  const signature = (a,view=accessView(a)) => JSON.stringify([a.status, a.discordUserId ?? null, a.updatedAt ?? null, view]);
  let lastFailure;
  function record(id, messageId, status, application, renderedSignature) {
    const previous = state.get(id);
    state.set(id, { messageId, status });
    try { persist(); }
    catch (error) {
      if (previous) state.set(id, previous); else state.delete(id);
      throw error;
    }
    if (application) synced.set(id, renderedSignature ?? signature(application));
  }
  async function poll() {
    if (running) return;
    running = true;
    try {
      const channel = await getChannel();
      const applications = await api.list();
      try{await syncRoles(applications);}catch{log.info("Approved role sync unavailable.");}
      const current = new Map(applications.map(a => [a.id, a]));
      // History recovery limits duplicates if the process died between sending and writing disk.
      const needsHistory = applications.some(a => (state.has(a.id) && !state.get(a.id).messageId) || (a.status === "pending" && !state.has(a.id)));
      const history = needsHistory ? await channel.messages.fetch({ limit: 100 }) : [];
      const recovered = new Map();
      for (const message of history.values()) {
        const id = applicationMessageId(message, botId());
        if (id && !recovered.has(id)) recovered.set(id, message);
      }
      let operations = 0;
      for (const a of applications) {
        if (operations >= 20) break;
        const entry = state.get(a.id), view=accessView(a), renderedSignature=signature(a,view);
        if (!entry && a.status !== "pending") continue;
        if (!entry && a.status === "pending") {
          const existing = recovered.get(a.id);
          const message = existing
            ? await existing.edit(reviewPayload(a, config, undefined, view))
            : await channel.send(reviewPayload(a, config, undefined, view));
          record(a.id, message.id, a.status, a, renderedSignature);
          operations++;
          continue;
        }
        if (!entry.messageId) {
          const existing = recovered.get(a.id);
          if (existing) {
            await existing.edit(reviewPayload(a, config, undefined, view));
            record(a.id, existing.id, a.status, a, renderedSignature);
            operations++;
          }
          // Legacy IDs that cannot be found are intentionally not reposted.
          continue;
        }
        if (entry.status === a.status && synced.get(a.id) === renderedSignature) continue;
        const message = await channel.messages.fetch(entry.messageId).catch(error => {
          if (error.code === 10008) return null;
          throw error;
        });
        if (!message) {
          // An intentionally deleted staff message is not automatically recreated.
          record(a.id, null, "legacy");
        } else if (applicationMessageId(message, botId()) === a.id) {
          await message.edit(reviewPayload(a, config, undefined, view));
          record(a.id, message.id, a.status, a, renderedSignature);
          // Persist the transition before sending a best-effort DM. No historic
          // notifications, retries or username matching; users can query status.
          if (entry.status === "pending" && a.status !== "pending" && a.discordUserId && config.notifyApplicants) {
            try { await notify(a); } catch { log.info("An applicant DM could not be delivered."); }
          }
        } else {
          throw new Error("Stored application message does not belong to the bot");
        }
        operations++;
      }
      // If the website removes a record, redact the known review card.
      for (const [id, entry] of state) {
        if (operations >= 20) break;
        if (current.has(id) || entry.status === "removed" || !entry.messageId) continue;
        const message = await channel.messages.fetch(entry.messageId).catch(error => {
          if (error.code === 10008) return null;
          throw error;
        });
        if (message && applicationMessageId(message, botId()) === id) {
          await message.edit({ content: "This application is no longer available on the website.", embeds: [], components: [], allowedMentions: NO_MENTIONS });
        }
        record(id, entry.messageId, "removed");
        operations++;
      }
      if (lastFailure) log.info("Application polling recovered.");
      lastFailure = null;
    } catch (error) {
      // Avoid logging applicant contents, HTTP response bodies, credentials, or full Discord errors.
      const label = error instanceof Error && /^(Website API returned HTTP \d+|Invalid application (response|list)|Review channel (must|is missing)|Stored application message)/.test(error.message)
        ? error.message.slice(0, 120) : "Check website availability, Discord permissions, and state-file storage.";
      if (lastFailure !== label) log.error("Application poll failed: " + label);
      lastFailure = label;
    } finally { running = false; }
  }
  return { poll, record };
}

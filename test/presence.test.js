import test from "node:test";
import assert from "node:assert/strict";
import { ActivityType } from "discord.js";
import { loadConfig } from "../src/config.js";
import { networkPresence, createPresenceUpdater } from "../src/presence.js";
import { networkStatusPayload, STATUS_MARKER } from "../src/network-status.js";
import { statusBoardPayload } from "../src/status-board.js";
import { publicCommand } from "../src/ui.js";
import { createStatusService } from "../src/minecraft.js";

const env = {
  DISCORD_BOT_TOKEN: "test", SMP_BOT_API_KEY: "test",
  SMP_BOT_GUILD_ID: "123456789012345678", SMP_BOT_CHANNEL_ID: "123456789012345679",
  SMP_SERVER_IP: "example.com", SMP_STATUS_QUERY_HOST: "192.168.1.2",
};
const config = loadConfig(env);
const noQuery = loadConfig({ ...env, SMP_SERVER_IP: "", SMP_STATUS_QUERY_HOST: "" });
const activity = p => p.activities[0];

test("presence is enabled by default and explicitly configurable without a status channel", () => {
  assert.equal(config.statusChannelId, undefined);
  assert.equal(config.presenceEnabled, true);
  assert.equal(loadConfig({ ...env, SMP_PRESENCE_ENABLED: "false" }).presenceEnabled, false);
  assert.throws(() => loadConfig({ ...env, SMP_PRESENCE_ENABLED: "yes" }), /Invalid boolean/);
});

test("presence uses reported Java proxy players and accurately describes unknown counts and reachability", () => {
  const online = networkPresence(config, { reachable: true, online: 0, max: 100 });
  assert.equal(online.status, "online");
  assert.deepEqual(activity(online), { type: ActivityType.Watching, name: "0/100 players online" });
  assert.equal(activity(networkPresence(config, { reachable: true, online: 1, max: null })).name, "1 player online");
  assert.equal(activity(networkPresence(config, { reachable: true, online: 4, max: 0 })).name, "4 players online");
  assert.equal(activity(networkPresence(config, { reachable: true, online: null })).name, "Java proxy online | /status");
  assert.equal(activity(networkPresence(config, { reachable: false, online: 99 })).name, "Java proxy unreachable | /status");
  assert.equal(networkPresence(config, { reachable: false }).status, "idle");
  assert.equal(activity(networkPresence(config, undefined)).name, "Network status unavailable | /status");
  assert.equal(activity(networkPresence(noQuery, undefined)).name, "Eloadoa SMP | /apply");
});

test("presence shares the cached probe with status board and clears stale count on recovery or failure", async () => {
  let clock = 100000, calls = 0, reachable = true;
  const status = createStatusService(config, async () => {
    calls++;
    if (!reachable) throw Error("offline");
    return { online: 2, max: 15, latency: 20 };
  }, () => clock);
  const published = [];
  const update = createPresenceUpdater({ config, readStatus: status, isReady: () => true, setPresence: p => published.push(p) });
  await Promise.all([update(), status()]);
  assert.equal(calls, 1);
  assert.equal(activity(published[0]).name, "2/15 players online");
  reachable = false; clock += 60000;
  await update();
  assert.equal(published[1].status, "idle");
  assert.equal(activity(published[1]).name, "Java proxy unreachable | /status");
  reachable = true; clock += 60000;
  await update();
  assert.equal(published[2].status, "online");
  assert.equal(calls, 3);
});

test("disabled or disconnected updater does not query or publish; disconnect during probe cannot publish", async () => {
  let ready = false, calls = 0, published = 0, resolve;
  const readStatus = () => { calls++; return new Promise(r => { resolve = r; }); };
  const make = c => createPresenceUpdater({ config: c, readStatus, isReady: () => ready, setPresence: () => published++ });
  const update = make(config);
  await update();
  assert.equal(calls, 0);
  ready = true;
  await make({ ...config, presenceEnabled: false })();
  assert.equal(calls, 0);
  const running = update();
  await update();
  assert.equal(calls, 1);
  ready = false;
  resolve({ reachable: true, online: 2, max: 100 });
  await running;
  assert.equal(published, 0);
});

test("unconfigured presence skips probing; unexpected probe errors are shown as unavailable, and publication errors recover", async () => {
  let calls = 0, errors = 0, infos = 0, fail = true;
  const published = [];
  const log = { error: () => errors++, info: () => infos++ };
  const readStatus = async () => { calls++; throw Error("failed probe"); };
  const update = createPresenceUpdater({ config, readStatus, isReady: () => true, setPresence: p => {
    if (fail) throw Error("gateway");
    published.push(p);
  }, log });
  await update(); await update();
  assert.equal(errors, 1);
  fail = false;
  await update();
  assert.equal(infos, 1);
  assert.equal(activity(published[0]).name, "Network status unavailable | /status");

  const other = createPresenceUpdater({ config: noQuery, readStatus, isReady: () => true, setPresence: p => published.push(p), log });
  await other();
  assert.equal(calls, 3);
  assert.equal(activity(published[1]).name, "Eloadoa SMP | /apply");
});

test("slash and board use the same status details while preserving the persisted marker", () => {
  const status = { reachable: true, online: 0, max: 100, latency: 5, checkedAt: 1700000000000, backend: { players: 1 } };
  const board = statusBoardPayload(config, status).embeds[0].toJSON();
  const command = publicCommand("status", config, status).embeds[0].toJSON();
  assert.deepEqual(command.fields, board.fields);
  assert.equal(board.footer.text, STATUS_MARKER);
  assert.notEqual(command.footer.text, STATUS_MARKER);
  assert.match(board.fields.find(f => f.name === "Players").value, /0 \/ 100/);
  assert.ok(!JSON.stringify(command).includes("192.168.1.2"));
  assert.match(board.fields.find(f => f.name === "Eloadoa SMP").value, /1 player \(includes hub\)/);
  assert.match(board.fields.find(f => f.name === "Bedrock Edition").value, /not separately checked/);
  assert.equal(board.fields.find(f => f.name === "Last checked").value, "<t:1700000000:R>");
  const missing = networkStatusPayload(config, { reachable: false, online: 99 }).embeds[0].toJSON();
  assert.equal(missing.fields.find(f => f.name === "Players").value, "Unavailable");
  assert.equal(missing.fields.find(f => f.name === "Last checked").value, "Unavailable");
  assert.match(missing.description, /does not prove/);
});

test("private query can report status without disclosing a withheld public address", () => {
  const privateConfig = loadConfig({ ...env, SMP_SERVER_IP: "" });
  const status = { reachable: true, online: 2, max: 10, latency: 30, checkedAt: 1700000000000 };
  const result = networkStatusPayload(privateConfig, status).embeds[0].toJSON();
  assert.match(result.description, /ONLINE/);
  assert.match(result.fields.find(f => f.name === "Java Edition").value, /Ask staff/);
  assert.ok(!JSON.stringify(result).includes("192.168.1.2"));
  assert.equal(activity(networkPresence(privateConfig, status)).name, "2/10 players online");
});

import fs from "node:fs";
import path from "node:path";
import { APPLICATION_ID } from "./site-api.js";

const STATUS = new Set(["pending", "accepted", "denied", "legacy", "removed", "deleted", "posting"]);
export function loadState(file) {
  let input;
  try { input = JSON.parse(fs.readFileSync(file, "utf8")); }
  catch (error) {
    if (error.code === "ENOENT") return new Map();
    throw new Error("Cannot read application state; restore the backup before running the bot.");
  }
  // Migrate the 1.x list without reposting every previously posted application.
  if (Array.isArray(input)) {
    if (!input.every(id => typeof id === "string" && APPLICATION_ID.test(id))) throw new Error("Invalid legacy state");
    return new Map(input.map(id => [id, { messageId: null, status: "legacy" }]));
  }
  if (input?.schema !== 2 || !Array.isArray(input.records)) throw new Error("Invalid application state schema");
  const state = new Map();
  for (const row of input.records) {
    if (!Array.isArray(row) || row.length !== 2) throw new Error("Invalid application state record");
    const [id, record] = row;
    if (!APPLICATION_ID.test(id || "") || state.has(id) || !record || !STATUS.has(record.status) ||
      (record.messageId !== null && !/^\d{17,20}$/.test(record.messageId || "")) ||
      (["posting","deleted"].includes(record.status) && record.messageId !== null)) {
      throw new Error("Invalid application state record");
    }
    state.set(id, { messageId: record.messageId, status: record.status });
  }
  return state;
}
export function saveState(file, state) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = file + "." + process.pid + ".tmp";
  try {
    fs.writeFileSync(temp, JSON.stringify({ schema: 2, records: [...state] }, null, 2), { mode: 0o600 });
    fs.renameSync(temp, file);
  } finally {
    if (fs.existsSync(temp)) fs.unlinkSync(temp);
  }
}

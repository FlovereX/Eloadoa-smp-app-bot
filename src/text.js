import { escapeMarkdown } from "discord.js";
/**
 * Text written by players, applicants or staff. Shown exactly as typed, never as formatting or as a link that
 * hides its address. discord.js's own maskedLink option only escapes the first link in a message.
 */
export function escapeText(text) {
  return escapeMarkdown(text).replace(/[[\]]/g, "\\$&");
}

import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, ModalBuilder, TextInputBuilder, TextInputStyle, SlashCommandBuilder, PermissionFlagsBits } from "discord.js";
import { escapeText } from "./text.js";
import { whitelistCommand } from "./access-ui.js";
import { acceptanceProblem } from "./review.js";
import { networkStatusPayload } from "./network-status.js";
export const NO_MENTIONS = { parse: [], repliedUser: false };
export const GOLD = 0xe0ad42, GREEN = 0x45bb78, PURPLE = 0xa68bea;
export function clip(value, length = 1024) {
  const text = (typeof value === "string" || typeof value === "number" ? String(value) : "").trim();
  const clean = (text || "Not provided").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "");
  if (clean.length <= length) return clean || "Not provided";
  let shortened = clean.slice(0, length - 1);
  if (/[\ud800-\udbff]$/.test(shortened)) shortened = shortened.slice(0, -1);
  return shortened + "…";
}
function field(name, value, inline = false, size = 850) { return { name, value: clip(value, size), inline }; }
function applicantField(name, value, inline = false, size = 850) { return field(name, escapeText(clip(value, size)), inline, size); }
export function cooldownText(value) {
  const time=typeof value==="string"?Date.parse(value):NaN;
  return Number.isFinite(time)?`<t:${Math.floor(time/1000)}:F> (<t:${Math.floor(time/1000)}:R>)`:null;
}
export function reviewEmbed(a, decidedBy) {
  const pending = a.status === "pending", accepted = a.status === "accepted";
  const embed = new EmbedBuilder()
    .setTitle("Eloadoa SMP · " + (pending ? "Application pending" : accepted ? "Accepted" : "Denied"))
    .setColor(pending ? GOLD : accepted ? GREEN : 0xd65b65)
    .setFooter({ text: "Application ID: " + a.id })
    .addFields(
      applicantField("Minecraft", a.minecraftUsername, true, 100),
      field("Edition", ({ java: "Java Edition", bedrock: "Bedrock Edition", cracked: "Unsupported" })[a.edition], true, 100),
      applicantField("Discord (self-reported)", a.discordUsername, true, 100),
      field("Discord account", a.discordUserId ? "Claimed · " + a.discordUserId : "Unclaimed", true, 100),
      field("Age", a.age, true, 40),
      applicantField("Discovery", a.howHeard, false, 350),
      applicantField("Why join?", a.reason, false, 700),
    );
  if (a.experience) embed.addFields(applicantField("Experience", a.experience, false, 450));
  if (a.message) embed.addFields(applicantField("Additional notes", a.message, false, 450));
  if (a.denyReason && !pending && !accepted) embed.addFields(applicantField("Denial reason", a.denyReason, false, 500));
  if (a.status === "denied" && cooldownText(a.reapplyAfter)) embed.addFields(field("Reapplication cooldown",cooldownText(a.reapplyAfter),false,120));
  if (a.informationRequest) embed.addFields(applicantField("Information requested",a.informationRequest,false,500),applicantField("Applicant response",a.informationResponse||"Awaiting response",false,500));
  if (a.notes) embed.addFields(applicantField("Private staff notes (latest)",String(a.notes).slice(-650),false,650));
  if (decidedBy) embed.addFields(applicantField("Reviewed by", decidedBy, true, 100));
  if (!pending && accepted) embed.addFields(field("Access", "Acceptance recorded. Whitelist/access must be confirmed by staff."));
  if (a.createdAt && Number.isFinite(Date.parse(a.createdAt))) embed.setTimestamp(new Date(a.createdAt));
  return embed;
}
export function reviewPayload(a, config, decidedBy, accessView) {
  const disabled = a.status !== "pending";
  const accept = new ButtonBuilder().setCustomId("smp_accept_" + a.id).setLabel("Accept").setStyle(ButtonStyle.Success)
    .setDisabled(disabled || Boolean(acceptanceProblem(a)));
  const deny = new ButtonBuilder().setCustomId("smp_deny_" + a.id).setLabel("Deny").setStyle(ButtonStyle.Danger).setDisabled(disabled);
  const embed = reviewEmbed(a, decidedBy);
  if (!disabled) embed.addFields(field("Access", "Review only. Staff must separately verify Minecraft identity and manage the whitelist."));
  const components=[new ActionRowBuilder().addComponents(accept, deny)];
  if(accessView){
    if(accessView.link)embed.addFields(applicantField("Verified Minecraft identity",accessView.link,false,300));
    embed.addFields(field("SMP whitelist",accessView.access,false,500));
    components.push(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId("appaccess_add_"+a.id).setLabel("Grant Access").setStyle(ButtonStyle.Success).setDisabled(!accessView.grant),
      new ButtonBuilder().setCustomId("appaccess_check_"+a.id).setLabel("Refresh Status").setStyle(ButtonStyle.Secondary).setDisabled(!accessView.refresh),
      new ButtonBuilder().setCustomId("appaccess_remove_"+a.id).setLabel("Revoke Access").setStyle(ButtonStyle.Danger).setDisabled(!accessView.revoke)));
  }
  components.push(new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId("smp_request_"+a.id).setLabel("Request Information").setStyle(ButtonStyle.Primary).setDisabled(disabled||!a.discordUserId||Boolean(a.informationRequest&&!a.informationResponse)),
    new ButtonBuilder().setCustomId("smp_note_"+a.id).setLabel("Staff Notes").setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId("smp_refresh_"+a.id).setLabel("Refresh").setStyle(ButtonStyle.Secondary)));
  return { embeds: [embed], components, allowedMentions: NO_MENTIONS };
}
export function moderationModal(id, action) {
  const note=action==="note";
  return new ModalBuilder().setCustomId("smp_"+action+"_input_"+id).setTitle(note?"Add private staff note":"Request more information")
    .addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("text")
      .setLabel(note?"Staff-only note (appended)":"Question for the applicant").setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(500)));
}
export function denyModal(id) {
  return new ModalBuilder().setCustomId("smp_deny_reason_" + id).setTitle("Deny SMP application")
    .addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("reason")
      .setLabel("Reason (optional; applicant can see it)").setStyle(TextInputStyle.Paragraph).setRequired(false).setMaxLength(500)));
}
const commands = [
  ["connect", "How to join Eloadoa on Java or Bedrock"],
  ["status", "Check the Eloadoa network's Java proxy status"],
  ["apply", "Apply for Eloadoa SMP and read the rules"],
  ["foreman", "Learn about the Eloadoa community project"],
  ["guilds", "Learn about guilds, friends, parties and profiles"],
  ["applications", "Staff: view the application queue"],
  ["applicationsync", "Staff: refresh and reconcile existing application cards"],
  ["application", "Privately check your claimed SMP application status"],
  ["help", "Show Eloadoa Network bot commands"],
  ["link", "Generate a private code to link your Minecraft account"],
  ["linked", "Show your linked Minecraft account"],
  ["terms", "Read the Eloadoa Network Terms of Service"],
  ["privacy", "Read the Eloadoa Network Privacy Policy"],
  ["support", "Find private community support"],
  ["mydata", "Privately view your Discord and Minecraft account link"],
];
export const slashCommands = [
  whitelistCommand,
  new SlashCommandBuilder().setName("mcchat").setDescription("Send a public chat message to the SMP (linked approved player)")
    .addStringOption(o=>o.setName("message").setDescription("Message to the game; linked account must be online").setRequired(true).setMinLength(1).setMaxLength(240)).toJSON(),
  new SlashCommandBuilder().setName("maintenancecleanup").setDescription("Preview or remove old bot maintenance notices")
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addBooleanOption(o=>o.setName("confirm").setDescription("True deletes matching old notices; false previews").setRequired(true))
    .addStringOption(o=>o.setName("before").setDescription("Optional message ID to continue scanning older messages").setMinLength(17).setMaxLength(20)).toJSON(),
  ...commands.map(([name, description]) => new SlashCommandBuilder().setName(name).setDescription(description).toJSON()),
  new SlashCommandBuilder().setName("claimapplication").setDescription("Privately claim your website application")
    .addStringOption(o=>o.setName("code").setDescription("Your private one-time code from the website").setRequired(true).setMinLength(32).setMaxLength(32)).toJSON(),
  new SlashCommandBuilder().setName("applicationreply").setDescription("Privately answer a staff information request")
    .addStringOption(o=>o.setName("reference").setDescription("Application reference from /application").setRequired(true).setMinLength(36).setMaxLength(36))
    .addStringOption(o=>o.setName("response").setDescription("Your answer to the staff question").setRequired(true).setMinLength(1).setMaxLength(500)).toJSON(),
  new SlashCommandBuilder().setName("unlink").setDescription("Remove your Minecraft account link").addBooleanOption(o=>o.setName("confirm").setDescription("Confirm that you want to unlink").setRequired(true)).toJSON(),
  new SlashCommandBuilder().setName("datarequest").setDescription("Send a private data request to Eloadoa staff")
    .addStringOption(o=>o.setName("type").setDescription("What do you want staff to review?").setRequired(true).addChoices({name:"Access my data",value:"access"},{name:"Correct my data",value:"correction"},{name:"Delete my data",value:"deletion"}))
    .addBooleanOption(o=>o.setName("confirm").setDescription("Confirm that staff may contact you privately about this request").setRequired(true)).toJSON()
];
function linkRow(links) {
  return new ActionRowBuilder().addComponents(...links.map(([label, url]) => new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel(label).setURL(url)));
}
export function publicCommand(name, config, status) {
  const embed = new EmbedBuilder().setColor(GOLD).setFooter({ text: "Eloadoa Network" });
  let components = [];
  switch (name) {
    case "connect":
      embed.setTitle("Join Eloadoa Network")
        .setDescription("Two worlds, one network. Seven Crowns is currently on hold.")
        .addFields(
          field("Java Edition", config.host ? config.host + ":" + config.javaPort : "Ask staff for the current address.", true, 300),
          field("Bedrock Edition", config.host ? "Address: " + config.host + "\nPort: " + config.bedrockPort : "Ask staff for the current address.", true, 300),
          field("Getting started", "Apply first if access is restricted. Once staff confirm your access, enter the hub and right-click the Eloadoa SMP NPC.")
        );
      components = [linkRow([["Apply", config.site + "/eloadoa-smp"], ["Rules", config.site + "/eloadoa-smp/rules"]])]; break;
    case "status":
      return networkStatusPayload(config, status);
    case "apply":
      embed.setTitle("Apply to Eloadoa SMP").setDescription("Complete the website form, then use /claimapplication with your private code to enter staff review. A denied application may have a reapplication cooldown. Use /application to check progress or /applicationreply to answer staff.");
      components = [linkRow([["Application", config.site + "/eloadoa-smp"], ["Server rules", config.site + "/eloadoa-smp/rules"]])]; break;
    case "foreman":
      embed.setTitle("Community Foreman").setColor(GREEN).setDescription("Work together to expand Eloadoa's spawn and market through five community phases.")
        .addFields(field("How to contribute", "In Eloadoa survival, hold a required material and use **/donate**."),
          field("Track progress", "**/project** — materials and phase progress\n**/projecttop** — top contributors"),
          field("Important", "The hub is view-only. Seven Crowns items do not count. Check the in-game Foreman for live totals.")); break;
    case "guilds":
      embed.setTitle("Guilds & social").setColor(PURPLE)
        .addFields(field("Guilds", "**/guild** — open the dashboard\n**/guild create** — start a guild\n**/guild invite** — invite a player\n**/guild top** — rankings"),
          field("Social", "**/profile** — network progression\n**/friend** — friends\n**/party** — play together"),
          field("Bedrock", "Unlinked Bedrock usernames have a dot prefix. Use the exact in-game name when inviting.")); break;
    default:
      embed.setTitle("Eloadoa Network").setDescription("Your Discord guide to the Minecraft network.")
        .addFields(field("Get started", "**/connect** · **/apply** · **/claimapplication** · **/application** · **/applicationreply** · **/status**"), field("Explore", "**/foreman** · **/guilds** · **/link** · **/linked**"), field("Privacy & support", "**/terms** · **/privacy** · **/support** · **/mydata** · **/datarequest** · **/unlink**"), field("Staff", "**/applications**: review queue · **/applicationsync**: refresh review cards (staff channel only)")); break;
  }
  return { embeds: [embed], components, allowedMentions: NO_MENTIONS };
}
export function queuePayload(applications) {
  const pending = applications.filter(a => a.status === "pending");
  const counts = ["pending", "accepted", "denied"].map(status => applications.filter(a => a.status === status).length);
  const embed = new EmbedBuilder().setTitle("Application queue").setColor(GOLD)
    .addFields(field("Pending", counts[0], true), field("Accepted", counts[1], true), field("Denied", counts[2], true));
  if (pending.length) embed.setDescription(pending.slice(0, 10).map(a => "• " + escapeText(clip(a.minecraftUsername, 40)) + " · " + (a.edition === "bedrock" ? "Bedrock" : "Java/other")).join("\n") + (pending.length > 10 ? "\n… and " + (pending.length - 10) + " more." : ""));
  else embed.setDescription("No pending applications.");
  return { embeds: [embed], allowedMentions: NO_MENTIONS };
}

export function ownApplicationsPayload(applications) {
  const embed = new EmbedBuilder().setTitle("Your SMP applications").setColor(GOLD)
    .setDescription(applications.length ? "Review status only. Acceptance does not grant Minecraft access. Use /applicationreply if staff request information." : "No claimed applications. After completing the website form, use /claimapplication with your private code. For older or expired applications, contact staff privately.");
  for (const a of applications.slice(0,5)) {
    const status=a.status==="accepted"?"Accepted":a.status==="denied"?"Denied":a.informationRequest&&!a.informationResponse?"Information requested":"Pending";
    const details=[escapeText(clip(a.minecraftUsername,64))+" · "+(a.edition==="bedrock"?"Bedrock":"Java/other"),"Reference: "+a.id];
    if(a.status==="denied"){
      if(a.denyReason)details.push("Reason: "+escapeText(clip(a.denyReason,500)));
      if(cooldownText(a.reapplyAfter))details.push("Reapply after: "+cooldownText(a.reapplyAfter));
    }else if(a.status==="pending"&&a.informationRequest){
      details.push("Staff question: "+escapeText(clip(a.informationRequest,500)));
      if(a.informationResponse)details.push("Response submitted. Awaiting staff review.");
    }
    embed.addFields(field(status,details.join("\n"),false,1024));
  }
  if(applications.length>5)embed.setFooter({text:"Showing your five most recent applications."});
  return {embeds:[embed],allowedMentions:NO_MENTIONS};
}

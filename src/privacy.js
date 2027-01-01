import { randomBytes } from "node:crypto";
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, PermissionsBitField } from "discord.js";
import { escapeText } from "./text.js";
import { privateReviewChannel, hasReviewPermission } from "./review.js";

export const POLICY_ROOT = "https://github.com/FlovereX/Eloadoa-smp-app-bot/blob/main/";
export const TERMS_URL = POLICY_ROOT + "TERMS.md";
export const PRIVACY_URL = POLICY_ROOT + "PRIVACY.md";
const APPLICATION_PAGE = "/eloadoa-smp";
const NO_MENTIONS = { parse: [], repliedUser: false };
const GOLD = 0xe0ad42;
const ID = /^\d{17,20}$/;
const REQUEST_ID = /^[a-f0-9]{24}$/;
const TITLES = Object.freeze({ access: "Access my data", correction: "Correct my data", deletion: "Delete my data" });
const hasKind = kind => Object.hasOwn(TITLES, kind);
const cooldown = 10 * 60 * 1000;

function row(links) {
  return new ActionRowBuilder().addComponents(...links.map(([label,url])=>new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel(label).setURL(url)));
}
export function policyPayload(name, config) {
  const embed = new EmbedBuilder().setColor(GOLD).setFooter({text:"Eloadoa Network • Privacy & support"});
  if (name === "terms") {
    embed.setTitle("Terms of Service").setDescription("Read the rules for using the Eloadoa Network bot, including eligibility, account ownership, fair use and moderation.");
    return {embeds:[embed],components:[row([["Read Terms of Service",TERMS_URL],["Privacy Policy",PRIVACY_URL]])],allowedMentions:NO_MENTIONS};
  }
  if (name === "privacy") {
    embed.setTitle("Privacy Policy").setDescription("Learn what the bot collects and how information is used, stored and shared. Use **/mydata** to view your account link or **/datarequest** to ask staff to access, correct or remove information.");
    return {embeds:[embed],components:[row([["Read Privacy Policy",PRIVACY_URL],["Terms of Service",TERMS_URL]])],allowedMentions:NO_MENTIONS};
  }
  embed.setTitle("Eloadoa Support").setDescription("Contact a moderator or administrator privately for help with applications, Minecraft access, safety issues or concerns about the bot.")
    .addFields({name:"Privacy requests",value:"Use **/datarequest** for access, correction or deletion. Staff will follow up privately. Never share passwords, one-time link codes or private application details in public channels."});
  return {embeds:[embed],components:[row([["Eloadoa SMP",config.site+APPLICATION_PAGE],["Privacy Policy",PRIVACY_URL]])],allowedMentions:NO_MENTIONS};
}
export function myDataPayload(userId, links) {
  if (!ID.test(userId||"")) throw new Error("Invalid Discord user");
  const embed=new EmbedBuilder().setTitle("Your account data").setColor(GOLD).setDescription("This is your private view of Discord and Minecraft account-link information, not a full export of application records.")
    .addFields({name:"Discord ID",value:userId});
  if (!links) embed.addFields({name:"Minecraft link",value:"Linking is not available in this bot session. Staff can check retained records."});
  else {
    const link=links.get(userId);
    if (link) embed.addFields({name:"Minecraft name",value:escapeText(link.name),inline:true},{name:"Minecraft UUID",value:link.uuid},{name:"Linked on",value:"<t:"+Math.floor(link.linkedAt/1000)+":F>"});
    else embed.addFields({name:"Minecraft link",value:"No active link. Use /link to create one."});
  }
  embed.addFields({name:"Your choices",value:"Use /unlink confirm:true to remove an active link. For application records, corrections or a broader data request, use /datarequest. We do not treat a typed Discord username on a website application as proof of identity."});
  return {embeds:[embed],components:[row([["Privacy Policy",PRIVACY_URL]])],allowedMentions:NO_MENTIONS};
}

// @everyone must be denied; additionally reject explicit view grants to roles or
// members outside the review policy. Administrator permissions bypass channel
// overwrites by design. A bot-managed role for this bot is permitted.
export function privacyReviewChannel(channel, config, botId) {
  if (!privateReviewChannel(channel,config)) return false;
  const overwrites=channel.permissionOverwrites?.cache;
  if (!overwrites || !channel.guild.roles.cache) return false;
  const flags=PermissionsBitField.Flags;
  for (const overwrite of overwrites.values()) {
    if (!overwrite.allow?.has(flags.ViewChannel)) continue;
    if (overwrite.type===1) { if (overwrite.id!==botId) return false; continue; }
    if (overwrite.type!==0 || overwrite.id===config.guildId) return false;
    const role=channel.guild.roles.cache.get(overwrite.id);
    if (!role) return false;
    if (overwrite.id===config.staffRoleId || role.tags?.botId===botId || role.permissions.has(flags.Administrator)) continue;
    if (!config.staffRoleId && role.permissions.has(flags.ManageGuild)) continue;
    return false;
  }
  return true;
}
export function requestPayload(requestId,userId,kind,createdAt=Date.now()) {
  if (!REQUEST_ID.test(requestId)||!ID.test(userId)||!hasKind(kind)) throw new Error("Invalid privacy request");
  const embed=new EmbedBuilder().setTitle("Privacy request • "+TITLES[kind]).setColor(GOLD)
    .setDescription("Contact the requester privately, verify their identity, and handle the request across relevant systems. This card does not authorize an automatic deletion or release of personal data.")
    .addFields({name:"Requester Discord ID",value:userId},{name:"Action",value:TITLES[kind]},{name:"Staff checklist",value:"Verify account ownership. Review relevant website records, review cards, account links, operational state and retained copies. Confirm the outcome privately. Remove this card only after the request is handled."})
    .setFooter({text:"Privacy request: "+requestId}).setTimestamp(createdAt);
  const button=new ButtonBuilder().setStyle(ButtonStyle.Secondary).setLabel("Handled: remove request card").setCustomId("privacy_close_"+requestId);
  return {embeds:[embed],components:[new ActionRowBuilder().addComponents(button)],allowedMentions:NO_MENTIONS};
}
export function parsePrivacyAction(customId) {
  return /^privacy_close_([a-f0-9]{24})$/.exec(customId||"")?.[1]||null;
}
export function privacyMessageId(message,botId) {
  if (message?.author?.id!==botId) return null;
  const id=/^Privacy request: ([a-f0-9]{24})$/.exec(message.embeds?.[0]?.footer?.text||"")?.[1];
  return id||null;
}

export function createPrivacyRequests({getChannel,config,botId,now=Date.now,random=()=>randomBytes(12).toString("hex")}) {
  // Only request cards are persisted by Discord, not a new local personal-data file.
  // In-process cooldowns are bounded; they reset when the bot restarts.
  const recent=new Map(), closing=new Set();
  let sendWindow=[];
  async function verifiedChannel() {
    const channel=await getChannel();
    if (!privacyReviewChannel(channel,config,botId())) throw new Error("Privacy review channel permissions are not sufficiently restricted");
    return channel;
  }
  return {
    async submit({userId,kind,confirmed}) {
      if (!confirmed) return {kind:"cancelled"};
      if (!ID.test(userId||"")||!hasKind(kind)) return {kind:"invalid"};
      const time=now();
      for (const [id,until] of recent) if (until<=time) recent.delete(id);
      sendWindow=sendWindow.filter(t=>t>time-60000);
      if (recent.has(userId)||recent.size>=5000||sendWindow.length>=15) return {kind:"rate"};
      recent.set(userId,time+cooldown);
      sendWindow.push(time);
      const requestId=random();
      const channel=await verifiedChannel().catch(()=>null);
      if (!channel) {recent.delete(userId);return {kind:"unavailable"};}
      try {
        await channel.send(requestPayload(requestId,userId,kind,time));
        return {kind:"submitted",requestId};
      } catch {
        // Discord might have accepted the message before a timeout. Never retry automatically.
        return {kind:"uncertain",requestId};
      }
    },
    async close(interaction,requestId) {
      if (!REQUEST_ID.test(requestId||"")||!hasReviewPermission(interaction,config)||!privacyReviewChannel(interaction.channel,config,botId())) return {kind:"forbidden"};
      if (!ID.test(interaction.message?.id||"")||privacyMessageId(interaction.message,botId())!==requestId) return {kind:"invalid"};
      const messageId=interaction.message.id;
      if (closing.has(messageId)) return {kind:"busy"};
      closing.add(messageId);
      try {
        const channel=await verifiedChannel();
        const message=await channel.messages.fetch({message:messageId,force:true});
        if (privacyMessageId(message,botId())!==requestId) return {kind:"invalid"};
        await message.delete();
        return {kind:"removed"};
      } catch { return {kind:"uncertain"}; }
      finally {closing.delete(messageId);}
    }
  };
}

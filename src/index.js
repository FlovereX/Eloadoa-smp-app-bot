import "dotenv/config";
import { createAccessQueue, appendAudit } from "./access.js";
import { createAccessInteraction, sendWelcome } from "./access-ui.js";
import { createGrantStore, createApplicationAccess, createApplicationAccessInteraction } from "./application-access.js";
import { reviewNotice, informationNotice, createApprovedRoleSync } from "./onboarding.js";
import { Client, GatewayIntentBits, MessageFlags, Events, PermissionsBitField } from "discord.js";
import { loadConfig } from "./config.js";
import { createSiteApi, CLAIM_CODE, APPLICATION_ID } from "./site-api.js";
import { loadState, saveState } from "./state.js";
import { createStatusService } from "./minecraft.js";
import { createPresenceUpdater } from "./presence.js";
import { createSnapshots, createLinks, startBridge } from "./bridge.js";
import { createWaitAdmissions } from "./wait-admissions.js";
import { createMaintenanceMonitor,createLegacyMaintenanceCleanup } from "./maintenance.js";
import { createCommunity, mirrorDiscordMessage } from "./community.js";
import { createMilestonePublisher } from "./milestones.js";
import { foremanLive, guildLive, projectBoardPayload,isProjectBoard } from "./live-ui.js";
import { createStatusBoard, loadBoardState, saveBoardState } from "./status-board.js";
import { createReviewService, hasReviewPermission, privateReviewChannel, applicationMessageId, parseReviewAction } from "./review.js";
import { createPoller } from "./poller.js";
import { createPrivacyRequests, myDataPayload, parsePrivacyAction, policyPayload } from "./privacy.js";
import { denyModal, moderationModal, cooldownText, reviewPayload, publicCommand, queuePayload, slashCommands, NO_MENTIONS, ownApplicationsPayload } from "./ui.js";

let config, state;
try {
  config = loadConfig();
  state = loadState(config.dataFile);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
const api = createSiteApi(config);
const review = createReviewService(api, config);
const status = createStatusService(config);
const client = new Client({
  intents: [GatewayIntentBits.Guilds,...(config.mirrorDiscordChat?[GatewayIntentBits.GuildMessages,GatewayIntentBits.MessageContent]:[])],
  allowedMentions: NO_MENTIONS,
});
let guild, pollTimer, statusTimer, milestoneTimer, maintenanceTimer, bridgeServer, links, stopping = false;
const snapshots = createSnapshots();
const waitAdmissions = config.bridgeEnabled && config.verificationEnabled && config.bridgeAllowedIp ? createWaitAdmissions({file:config.waitAdmissionsFile}) : undefined;
if(config.bridgeEnabled){
  try{links=createLinks(config.linkFile);}
  catch{console.error("Minecraft bridge disabled: link state could not be loaded. Restore the backup.");}
}
async function getChannel() {
  const channel = await client.channels.fetch(config.channelId, { force: true });
  if (!privateReviewChannel(channel, config)) throw new Error("Review channel must belong to this Discord server and deny View Channel to @everyone.");
  const permissions = channel.permissionsFor(guild.members.me || await guild.members.fetchMe());
  for (const permission of ["ViewChannel", "SendMessages", "EmbedLinks", "ReadMessageHistory"]) {
    if (!permissions?.has(PermissionsBitField.Flags[permission])) throw new Error("Review channel is missing bot permission: " + permission);
  }
  return channel;
}
const access = config.accessEnabled ? createAccessQueue({audit:entry=>appendAudit(config.accessAuditFile,entry)}) : null;
const accessInteraction=createAccessInteraction({config,queue:access,api,client,getChannel});
let cardAccess;
if(access&&links){
  try{cardAccess=createApplicationAccess({queue:access,api,links,store:createGrantStore(config.applicationAccessFile),notify:a=>sendWelcome(client,config,a)});}
  catch{console.error("Application card access disabled: grant state could not be loaded. Restore the backup.");}
}
const accessView=a=>{const view=cardAccess?.view(a);return view&&(a.status==="accepted"||view.revoke||view.refresh)?view:undefined;};
const cardAccessInteraction=createApplicationAccessInteraction({config,service:cardAccess,client,getChannel,render:a=>reviewPayload(a,config,undefined,accessView(a))});
const approvedRoleSync=createApprovedRoleSync({config});
const privacyRequests = createPrivacyRequests({getChannel,config,botId:()=>client.user.id});
async function getStatusChannel() {
  const channel = await client.channels.fetch(config.statusChannelId, { force: true });
  if (!channel || channel.guild?.id !== config.guildId || !channel.isTextBased() || channel.isThread() || channel.id === config.channelId) throw new Error("Invalid status channel");
  const permissions = channel.permissionsFor(guild.members.me || await guild.members.fetchMe());
  for (const permission of ["ViewChannel", "SendMessages", "EmbedLinks", "ReadMessageHistory"]) {
    if (!permissions?.has(PermissionsBitField.Flags[permission])) throw new Error("Missing status-channel permission");
  }
  return channel;
}
const networkStatus = async () => ({...await status(), backend: snapshots.get(), lastMaintenance: maintenanceMonitor.last()});
const updatePresence = createPresenceUpdater({
  config, readStatus: networkStatus, isReady: () => !stopping && client.isReady(),
  setPresence: presence => client.user.setPresence(presence),
});
const updateStatusBoard = createStatusBoard({ config, getChannel: getStatusChannel, status: networkStatus, botId: () => client.user.id,
  load: () => loadBoardState(config.statusStateFile), save: next => saveBoardState(config.statusStateFile, next) });
async function getAnnouncementChannel(){
  const channel=await client.channels.fetch(config.announcementChannelId,{force:true});
  if(!channel||channel.guild?.id!==config.guildId||!channel.isTextBased()||channel.isThread())throw new Error("Invalid announcements channel");
  const perms=channel.permissionsFor(guild.members.me||await guild.members.fetchMe());
  for(const flag of ["ViewChannel","SendMessages","EmbedLinks","ReadMessageHistory"])if(!perms?.has(PermissionsBitField.Flags[flag]))throw new Error("Missing announcement permission");
  return channel;
}
async function getFeedChannel(kind){
  const id=config.feedChannels[kind];if(!id)throw Error("Feed disabled");
  const channel=await client.channels.fetch(id,{force:true});
  if(!channel||channel.id!==id||channel.guild?.id!==config.guildId||!channel.isTextBased()||channel.isThread())throw Error("Invalid feed channel");
  const perms=channel.permissionsFor(guild.members.me||await guild.members.fetchMe());
  for(const flag of ["ViewChannel","SendMessages","EmbedLinks","ReadMessageHistory"])if(!perms?.has(PermissionsBitField.Flags[flag]))throw Error("Missing feed permission");
  return channel;
}
async function discordChatMember(userId,context={}){
  if(!guild||!client.isReady())return null;
  // A single fresh channel fetch per poll, in parallel with fresh member lookups.
  const [member,channel]=await Promise.all([
    guild.members.fetch({user:userId,force:true,cache:false}),
    context.channel??=getFeedChannel("chat")
  ]);
  if(!member||member.user.bot||member.isCommunicationDisabled())return null;
  if(!channel.permissionsFor(member)?.has([PermissionsBitField.Flags.ViewChannel,PermissionsBitField.Flags.SendMessages]))return null;
  return {displayName:member.displayName,username:member.user.username};
}
function timedOut(member){
  // Interactions can carry a raw API member rather than a cached GuildMember.
  if(!member)return true;
  return typeof member.isCommunicationDisabled==="function"?member.isCommunicationDisabled():
    Boolean(member.communication_disabled_until&&Date.parse(member.communication_disabled_until)>Date.now());
}
const community=createCommunity({config,getChannel:getFeedChannel,botId:()=>client.user.id,links,discordMember:discordChatMember});
const updateProjectBoard=createStatusBoard({config:{...config,statusChannelId:config.feedChannels.project},getChannel:()=>getFeedChannel("project"),status:()=>snapshots.get(),botId:()=>client.user.id,
  load:()=>loadBoardState(config.projectStateFile),save:next=>saveBoardState(config.projectStateFile,next),buildPayload:projectBoardPayload,matches:isProjectBoard});
const milestoneUpdate = createMilestonePublisher({file:config.eventsFile,snapshots,getChannel:config.announcementChannelId?getAnnouncementChannel:undefined,getProjectChannel:config.feedChannels.project?()=>getFeedChannel("project"):undefined});
const maintenanceMonitor = createMaintenanceMonitor({file:config.maintenanceFile,snapshots,getChannel:config.announcementChannelId?getAnnouncementChannel:undefined,channelId:config.announcementChannelId,botId:()=>client.user.id});
const cleanupMaintenance=createLegacyMaintenanceCleanup({getChannel:getAnnouncementChannel,channelId:config.announcementChannelId,botId:()=>client.user.id});
const poller = createPoller({ api, getChannel, botId: () => client.user.id, state, persist: () => saveState(config.dataFile, state), config, notify: notifyApplicant, syncRoles: apps => approvedRoleSync(guild,apps), accessView });

async function notifyApplicant(application) {
  if (!config.notifyApplicants || !application.discordUserId) return;
  const user = await client.users.fetch(application.discordUserId);
  if (user.bot) return;
  await user.send(reviewNotice(application));
}
const claimAttempts = new Map();
function allowClaim(userId) {
  const now = Date.now();
  for (const [id, deadline] of claimAttempts) if (deadline <= now) claimAttempts.delete(id);
  if (claimAttempts.has(userId) || claimAttempts.size >= 10000) return false;
  claimAttempts.set(userId, now + 5000);
  return true;
}
async function handleDecision(interaction, id, status, reason) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const result = await review.decide(id, status, reason, interaction.user.id);
  if (result.kind === "busy") return interaction.editReply("Another reviewer is processing this application.");
  if (result.kind === "missing") return interaction.editReply("This application no longer exists on the website.");
  if (result.kind === "blocked") { poller.requestSync(); return interaction.editReply(result.problem || "Website blocked this decision. Check claim status, outstanding information, and reapplication cooldown."); }
  if (result.kind === "uncertain") {
    return interaction.editReply("The website did not confirm the decision. Check its reviewer portal before retrying. No notification was sent.");
  }
  if (result.kind === "already") {
    await interaction.message.edit(reviewPayload(result.application, config, undefined, accessView(result.application))).catch(() => {});
    return interaction.editReply("Already " + result.application.status + " on the website. No new decision or DM was made.");
  }
  let card = "updated";
  try {
    await interaction.message.edit(reviewPayload(result.application, config, interaction.user.username + " (" + interaction.user.id + ")", accessView(result.application)));
    // The poller persists the status transition and handles optional notifications.
  } catch {
    card = "not updated; polling will reconcile it";
    console.error("A confirmed website decision could not be recorded in the review channel.");
  }
  await interaction.editReply("Application " + result.application.status + " on the website.\nReview card: " + card + ".\nApplicant can check /application. Optional claimed-account DMs are handled by the next poll." +
    (status === "accepted" ? "\nConfirm whitelist/access on the correct server before telling the player they can join." : ""));
}
async function onInteraction(interaction) {
  if (interaction.guildId !== config.guildId) return;
  if(interaction.isButton()&&interaction.customId.startsWith("appaccess_"))return cardAccessInteraction(interaction);
  if((interaction.isChatInputCommand()&&interaction.commandName==="whitelist")||(interaction.isButton()&&interaction.customId.startsWith("access_")))return accessInteraction(interaction);
  const reply = content => interaction.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: NO_MENTIONS });
  if (interaction.isChatInputCommand()) {
    const name = interaction.commandName;
    if(name==="mcchat"){
      const result=await community.enqueueChat({userId:interaction.user.id,guildId:interaction.guildId,channelId:interaction.channelId,text:interaction.options.getString("message",true).trim(),isBot:interaction.user.bot,timedOut:timedOut(interaction.member)});
      return reply({queued:"Queued for the SMP. Your linked account must be currently whitelisted, permitted and unmuted. Delivery is not yet confirmed.",link:"Link your Minecraft account with /link first.",invalid:"Use this command in the configured server-chat channel with a valid message.",busy:"Chat relay is busy or rate-limited; try again shortly."}[result]);
    }
    if(name==="maintenancecleanup"){
      if(!config.announcementChannelId||interaction.channelId!==config.announcementChannelId||!interaction.memberPermissions?.has(PermissionsBitField.Flags.Administrator))
        return reply("Use this command as a Discord administrator in the configured announcements channel.");
      const confirm=interaction.options.getBoolean("confirm",true),before=interaction.options.getString("before")?.trim();
      if(before&&!/^\d{17,20}$/.test(before))return reply("Provide a valid message ID or leave before empty.");
      await interaction.deferReply({flags:MessageFlags.Ephemeral});
      const r=await cleanupMaintenance({confirm,before});
      if(r.kind==="busy")return interaction.editReply("A maintenance cleanup is already running.");
      if(r.kind==="invalid")return interaction.editReply("Announcements channel or message ID is invalid.");
      const summary=(confirm?"Removed: "+r.deleted+" · Failed: "+r.failed:"Preview: "+r.matched+" matching old notices (nothing deleted)")+" · Scanned: "+r.scanned+".";
      return interaction.editReply(summary+(r.kind==="error"?" History scan could not finish. Check permissions.":"")+
        (r.more&&r.before?" To continue scanning older messages, run /maintenancecleanup with before:"+r.before+".":"")+
        (!confirm?" Run with confirm:true to delete matching notices.":"")+
        " The current maintenance notice, other announcements and other users' messages are excluded.");
    }
    if (name === "applicationreply") {
      if(interaction.user.bot)return reply("This command is for applicants.");
      const id=interaction.options.getString("reference",true).trim(), text=interaction.options.getString("response",true).trim();
      if(!APPLICATION_ID.test(id)||!text||text.length>500)return reply("Use the application reference from /application and enter a response up to 500 characters.");
      await interaction.deferReply({flags:MessageFlags.Ephemeral});
      const result=await api.moderate(id,"reply",text,interaction.user.id);
      if(result.kind!=="success")return interaction.editReply("No unanswered information request is available for this application on your account.");
      poller.requestSync();return interaction.editReply("Response submitted. Staff will see it on the existing review card.");
    }
    if (name === "claimapplication" || name === "application") {
      if (interaction.user.bot) return reply("This command is for applicants.");
      if (name === "claimapplication") {
        const code = interaction.options.getString("code", true).trim();
        if (!CLAIM_CODE.test(code)) return reply("Enter the 32-character private code from your website receipt.");
        if (!allowClaim(interaction.user.id)) return reply("Please wait a few seconds before trying another code.");
        await interaction.deferReply({flags:MessageFlags.Ephemeral});
        const result=await api.claim(interaction.user.id,code);
        if(result.kind==="cooldown")return interaction.editReply("You have an active reapplication cooldown. You can reapply after "+cooldownText(result.reapplyAfter)+". Use /application for your previous decision.");
        if(result.kind==="pending_exists")return interaction.editReply("You already have a pending application. Use /application to check it.");
        if(result.kind!=="claimed") return interaction.editReply({content:"This code is invalid, expired or already used. Check /application or contact staff privately.",allowedMentions:NO_MENTIONS});
        return interaction.editReply({...ownApplicationsPayload([result.application]),content:"Application claimed successfully. Your application is ready for staff review. Use /application to check your status."});
      }
      await interaction.deferReply({flags:MessageFlags.Ephemeral});
      return interaction.editReply(ownApplicationsPayload(await api.own(interaction.user.id)));
    }
    if (name === "applicationsync") {
      if (!hasReviewPermission(interaction, config) || !privateReviewChannel(interaction.channel, config)) return reply("Use this command in the private review channel with a staff role.");
      poller.requestSync();
      return reply("Application card reconciliation queued for the next poll. Existing decisions, account links and whitelist grants will not be changed. Large queues may take several polling cycles.");
    }
    if (name === "applications") {
      if (!hasReviewPermission(interaction, config) || !privateReviewChannel(interaction.channel, config)) return reply("Use this command in the private review channel with a staff role.");
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      return interaction.editReply(queuePayload(await api.list()));
    }
    if (!slashCommands.some(c => c.name === name)) return;
    if (["terms","privacy","support"].includes(name)) return interaction.reply({...policyPayload(name,config),flags:MessageFlags.Ephemeral});
    if (name==="mydata") return interaction.reply({...myDataPayload(interaction.user.id,links),flags:MessageFlags.Ephemeral});
    if (name==="datarequest") {
      await interaction.deferReply({flags:MessageFlags.Ephemeral});
      const result=await privacyRequests.submit({userId:interaction.user.id,kind:interaction.options.getString("type",true),confirmed:interaction.options.getBoolean("confirm",true)});
      const messages={
        cancelled:"Request cancelled. No information was sent.",
        invalid:"Choose a valid request type.",
        rate:"Please wait before submitting another request. If urgent, contact Eloadoa staff privately.",
        unavailable:"The private staff request channel is unavailable. Contact an administrator privately; no request card was sent.",
        submitted:"Your request was sent to authorized reviewers in the private staff channel. Reference: "+result.requestId+". Staff must verify your identity and handle the request manually. Do not send passwords or login codes.",
        uncertain:"Discord did not confirm delivery. Contact staff privately with reference "+result.requestId+" instead of immediately retrying."
      };
      return interaction.editReply({content:messages[result.kind],allowedMentions:NO_MENTIONS});
    }
    if (["link","linked","unlink"].includes(name)) {
      if(!links)return reply("Minecraft linking is not configured yet.");
      if(name==="linked"){
        const account=links.get(interaction.user.id);
        return reply(account?"Linked Minecraft account: "+account.name+"\nUUID: "+account.uuid:"No account linked. Use /link.");
      }
      if(name==="unlink"){
        if(!interaction.options.getBoolean("confirm",true))return reply("Unlink cancelled.");
        return reply(links.unlink(interaction.user.id)?"Account link removed. This does not change whitelist access.":"No account linked.");
      }
      const result=links.issue(interaction.user.id);
      if(result.kind==="linked")return reply("You already have a linked account. Use /linked or /unlink.");
      if(result.kind!=="issued")return reply("Please wait before requesting another link code.");
      return reply((config.verificationEnabled ? "Connect through the Eloadoa Network address and join the verification lobby (or your existing SMP account)." : "Join Eloadoa SMP on your Minecraft account.") + "\nType in Minecraft:\n/discordlink "+result.code+"\nThis one-time code expires in 10 minutes. Keep it private. Linking does not grant server access.");
    }
    if(name==="foreman"||name==="guilds"){
      const snapshot=snapshots.get();
      const payload=name==="foreman"?foremanLive(snapshot):guildLive(snapshot);
      if(payload)return interaction.reply({...payload,flags:MessageFlags.Ephemeral});
      const fallback=publicCommand(name,config);
      fallback.embeds[0].setFooter({text:"Live Minecraft data is not available · guide only"});
      return interaction.reply({...fallback,flags:MessageFlags.Ephemeral});
    }
    if (name === "status") {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      return interaction.editReply(publicCommand(name, config, await networkStatus()));
    }
    return interaction.reply({ ...publicCommand(name, config), flags: MessageFlags.Ephemeral });
  }
  if(interaction.isButton()&&interaction.customId.startsWith("bug_")){
    await interaction.deferReply({flags:MessageFlags.Ephemeral});
    const result=await community.bugAction(interaction);
    return interaction.editReply({content:{acknowledged:"Bug acknowledged.",resolved:"Bug marked resolved.",unchanged:"No status change needed.",forbidden:"Restricted to authorized staff in the private bug channel.",invalid:"Invalid bug card.",busy:"Another update is being processed.",uncertain:"Update was not confirmed; refresh the card."}[result],allowedMentions:NO_MENTIONS});
  }
  if (interaction.isButton()) {
    const requestId=parsePrivacyAction(interaction.customId);
    if(requestId){
      await interaction.deferReply({flags:MessageFlags.Ephemeral});
      const result=await privacyRequests.close(interaction,requestId);
      const messages={
        forbidden:"Only authorized reviewers may remove a request from the private staff channel.",
        invalid:"Open the original privacy request card.",
        busy:"Another reviewer is currently removing this card.",
        removed:"Request card removed. This action did not delete or correct any website or Minecraft record.",
        uncertain:"The card removal was not confirmed. Check the staff channel before retrying."
      };
      return interaction.editReply({content:messages[result.kind],allowedMentions:NO_MENTIONS});
    }
  }
  if (!interaction.isButton() && !interaction.isModalSubmit()) return;
  const action = parseReviewAction(interaction.customId);
  if (!action) return;
  if (!hasReviewPermission(interaction, config) || !privateReviewChannel(interaction.channel, config)) return reply("This action is restricted to staff in the private review channel.");
  if (interaction.isModalSubmit()) {
    if (!["deny_reason","note_input","request_input"].includes(action.action) || !interaction.isFromMessage()) return reply("Open the form from a review card.");
  } else if (["deny_reason","note_input","request_input"].includes(action.action) || interaction.component.disabled) {
    return reply("This action is no longer available.");
  }
  if (applicationMessageId(interaction.message, client.user.id) !== action.id) return reply("Use the original application review card.");
  if (interaction.isButton() && action.action === "deny") return interaction.showModal(denyModal(action.id));
  if (interaction.isButton() && ["note","request"].includes(action.action)) return interaction.showModal(moderationModal(action.id,action.action));
  if (action.action === "refresh") {
    await interaction.deferReply({flags:MessageFlags.Ephemeral});
    const a=await api.get(action.id);
    if(!a){poller.requestSync();return interaction.editReply("Application no longer exists. Reconciliation queued.");}
    await interaction.message.edit(reviewPayload(a,config,undefined,accessView(a)));
    return interaction.editReply("Review card refreshed from the website.");
  }
  if (["note_input","request_input"].includes(action.action)) {
    const text=interaction.fields.getTextInputValue("text").trim();
    if(!text||text.length>500)return reply("Enter up to 500 characters.");
    await interaction.deferReply({flags:MessageFlags.Ephemeral});
    const mode=action.action==="note_input"?"note":"request";
    const result=await api.moderate(action.id,mode,text,interaction.user.id);
    if(result.kind!=="success")return interaction.editReply("Action unavailable. Refresh the card: the notes may be full, the applicant unclaimed, or an unanswered request already exists.");
    poller.requestSync();
    await interaction.message.edit(reviewPayload(result.application,config,undefined,accessView(result.application))).catch(()=>{});
    if(mode==="request"&&config.notifyApplicants&&result.application.discordUserId){
      try{const user=await client.users.fetch(result.application.discordUserId);if(!user.bot)await user.send(informationNotice(result.application));}catch{}
    }
    return interaction.editReply(mode==="note"?"Private note saved on the website.":"Information requested. The applicant can answer privately with /applicationreply.");
  }
  const decision = action.action === "accept" ? "accepted" : "denied";
  const reason = interaction.isModalSubmit() ? interaction.fields.getTextInputValue("reason").trim().slice(0, 500) : undefined;
  return handleDecision(interaction, action.id, decision, reason);
}
client.on(Events.InteractionCreate, interaction => {
  onInteraction(interaction).catch(async () => {
    console.error("An interaction failed; review website status before retrying any decision.");
    try {
      const content = "The action could not be completed. If this was a review, confirm the website status before retrying.";
      if (interaction.deferred || interaction.replied) await interaction.editReply({ content, allowedMentions: NO_MENTIONS });
      else await interaction.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: NO_MENTIONS });
    } catch {}
  });
});
if(config.mirrorDiscordChat)client.on(Events.MessageCreate,message=>{
  if(message.author.bot||message.webhookId||message.system||message.guildId!==config.guildId||message.channelId!==config.feedChannels.chat||message.attachments.size||!message.content)return;
  void mirrorDiscordMessage(community,message,timedOut(message.member)).catch(()=>{});
});
client.once(Events.ClientReady, async () => {
  try {
    guild = await client.guilds.fetch(config.guildId);
    if (config.staffRoleId && !await guild.roles.fetch(config.staffRoleId)) throw new Error("Configured staff role does not exist.");
    await getChannel();
    // Update only the managed commands, preserving unrelated commands.
    const existingCommands = await guild.commands.fetch();
    for (const command of slashCommands) {
      const existing = existingCommands.find(c => c.name === command.name && c.type === command.type);
      if (existing) await guild.commands.edit(existing.id, command);
      else await guild.commands.create(command);
    }
    console.log("Eloadoa Network bot ready; private review channel verified. Review-only acceptance; manual staff whitelist feature " + (access ? "enabled." : "disabled.") );
    async function loop() {
      await poller.poll();
      if (!stopping) pollTimer = setTimeout(loop, config.pollMs);
    }
    if (config.bridgeEnabled&&links) {
      bridgeServer=startBridge({config,snapshots,links,access,waitAdmissions,community});
      async function maintenanceLoop(){
        if(await maintenanceMonitor.update())await Promise.all([updatePresence(), updateStatusBoard()]);
        if(!stopping)maintenanceTimer=setTimeout(maintenanceLoop,3000);
      }
      void maintenanceLoop();
      if(config.announcementChannelId||config.feedChannels.project){
        async function milestoneLoop(){
          await Promise.all([milestoneUpdate(),updateProjectBoard()]);
          if(!stopping)milestoneTimer=setTimeout(milestoneLoop,15000);
        }
        void milestoneLoop();
      }
    }
    if (config.statusChannelId || config.presenceEnabled) {
      async function statusLoop() {
        // Both use the existing shared proxy probe/cache; presence is active even
        // if no board channel is configured, and neither task blocks review polling.
        await Promise.all([updatePresence(), updateStatusBoard()]);
        if (!stopping) statusTimer = setTimeout(statusLoop, config.statusIntervalMs);
      }
      void statusLoop();
    }
    await loop();
  } catch {
    console.error("Startup validation failed. Verify the guild, staff role, private review channel, permissions, and application command scope.");
    await client.destroy();
    process.exitCode = 1;
  }
});
client.on(Events.Error, () => console.error("Discord connection error."));
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, async () => {
    stopping = true; clearTimeout(pollTimer); clearTimeout(statusTimer); clearTimeout(milestoneTimer); clearTimeout(maintenanceTimer); access?.close(); bridgeServer?.close();
    // Chat the bridge already handed over; never let a slow Discord hold up the stop.
    await Promise.race([community?.close(),new Promise(done=>setTimeout(done,3000).unref())]).catch(()=>{});
    await client.destroy();
  });
}
client.login(config.token).catch(() => {
  console.error("Discord login failed. Check the bot token and configured gateway intents.");
  process.exitCode = 1;
});

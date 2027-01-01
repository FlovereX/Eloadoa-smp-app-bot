import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, PermissionsBitField } from "discord.js";
import { escapeText } from "./text.js";
import { privacyReviewChannel } from "./privacy.js";
import { validPlayerName } from "./bridge.js";

const ID=/^[a-f0-9]{32}$/, UUID=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const NO_MENTIONS={parse:[],repliedUser:false};
const kinds={chat:"chat",death:"death",achievement:"achievement",bug:"bug",auction:"auction",alert:"alert",lifecycle:"console"};
const titles={death:"Minecraft death",achievement:"Achievement unlocked",bug:"Beta bug report",auction:"Auction House update",alert:"Staff alert",lifecycle:"Server lifecycle"};
/** Chat has its own allowance, so a busy chat never uses up room for bug reports and alerts. */
const limits={chat:300,death:18,achievement:18,bug:8,auction:12,alert:12,lifecycle:4};
/** Discord accepts about one message a second per channel, so chat lines sent close together share one message. */
const CHAT_INTERVAL=1200,CHAT_WAITING=300,MESSAGE_LIMIT=2000;
export function validText(text,max=400){
  return typeof text==="string"&&text.trim()===text&&text.length>0&&text.length<=max&&!/[\p{Cc}\p{Cf}\u2028\u2029§]/u.test(text)&&!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(text);
}
export function validateEvent(event){
  if(!event||typeof event!=="object"||Array.isArray(event)||Object.keys(event).length!==4||!ID.test(event.id??"")||
     !Object.hasOwn(kinds,event.kind)||!validPlayerName(event.player)||!validText(event.text,event.kind==="chat"?240:400))return null;
  return {id:event.id,kind:event.kind,player:event.player,text:event.text};
}
function bugRow(id,status){
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId("bug_ack_"+id).setLabel("Acknowledge").setStyle(ButtonStyle.Primary).setDisabled(status!=="Open"),
    new ButtonBuilder().setCustomId("bug_resolve_"+id).setLabel("Resolve").setStyle(ButtonStyle.Success).setDisabled(status==="Resolved"));
}
/** The game shows one line and cannot draw joined emoji. Older bridges also refuse both, so tidy them here. */
function singleLine(text){return typeof text==="string"?text.replace(/\u200d/g,"").replace(/[\t\r\n\u2028\u2029 ]*[\t\r\n\u2028\u2029][\t\r\n\u2028\u2029 ]*/g," ").trim():text;}
const chatLine=e=>"**[Minecraft] "+escapeText(e.player)+":** "+escapeText(e.text);
function payload(e){
  const name=escapeText(e.player),description=escapeText(e.text);
  const embed=new EmbedBuilder().setTitle(titles[e.kind]).setDescription(description).setColor(e.kind==="bug"||e.kind==="alert"?0xe0ad42:e.kind==="death"?0xbb5555:0x45bb78)
    .addFields({name:e.kind==="bug"?"Reporter":"Source",value:name}).setTimestamp();
  if(e.kind==="bug")embed.addFields({name:"Status",value:"Open"}).setFooter({text:"Eloadoa bug: "+e.id});
  return {embeds:[embed],components:e.kind==="bug"?[bugRow(e.id,"Open")]:[],allowedMentions:NO_MENTIONS};
}
export function staffFeedSafe(channel,config,botId,kind){
  return privacyReviewChannel(channel,{...config,channelId:config.feedChannels[kind]},botId);
}
export function bugPermission(interaction,config){
  if(interaction.guildId!==config.guildId||interaction.channelId!==config.feedChannels.bug||!interaction.member)return false;
  if(interaction.memberPermissions?.has(PermissionsBitField.Flags.Administrator))return true;
  const roles=interaction.member.roles;
  return config.staffRoleId?Boolean(roles?.cache?.has(config.staffRoleId)||(Array.isArray(roles)&&roles.includes(config.staffRoleId))):
    Boolean(interaction.memberPermissions?.has(PermissionsBitField.Flags.ManageGuild));
}
/** Bounded, ephemeral, signed transport; no raw chat logs or remote execution. */
export function createCommunity({config,getChannel,botId,links,discordMember=async()=>null,now=Date.now,log=console,setTimer=(run,ms)=>setTimeout(run,ms).unref(),clearTimer=clearTimeout}){
  const seen=new Map(),rates=new Map(),chatQueue=[],chatRate=new Map(),bugBusy=new Set();
  let sending=0,windowStart=0,total=0,pollingChat=false;
  const waiting=[];
  let flushing=null,flushTimer=null,nextFlush=0,lost=0,closed=false;
  function prune(){
    const time=now();
    for(const [id,expires] of seen)if(expires<=time)seen.delete(id);
    for(const [key,value] of rates)if(value.until<=time)rates.delete(key);
    for(const [key,until] of chatRate)if(until<=time)chatRate.delete(key);
    while(chatQueue.length&&chatQueue[0].expires<=time)chatQueue.shift();
    if(time-windowStart>=60000){windowStart=time;total=0;}
  }
  async function channel(kind){
    const c=await getChannel(kind);
    if(c.id!==config.feedChannels[kind]||c.guild?.id!==config.guildId||!c.isTextBased()||c.isThread())throw Error("Invalid feed destination");
    if(["bug","alert","console"].includes(kind)&&!staffFeedSafe(c,config,botId(),kind))throw Error("Staff feed must be private");
    return c;
  }
  function chatLost(count){
    if(!lost)setTimer(()=>{log.warn(lost+" chat lines were not mirrored to Discord in the last minute.");lost=0;},60000);
    lost+=count;
  }
  async function sendWaiting(){
    let count=1,content=waiting[0];
    while(count<waiting.length&&content.length+1+waiting[count].length<=MESSAGE_LIMIT)content+="\n"+waiting[count++];
    waiting.splice(0,count);nextFlush=now()+CHAT_INTERVAL;
    try{await (await channel("chat")).send({content,allowedMentions:NO_MENTIONS,flags:4});return true;}
    catch{log.error("Community feed delivery not confirmed: chat");chatLost(count);return false;}
  }
  /** One message at a time keeps chat in order. */
  function flush(){
    return flushing=sendWaiting().finally(()=>{flushing=null;scheduleFlush();});
  }
  function scheduleFlush(){
    if(closed||flushing||flushTimer||!waiting.length)return;
    flushTimer=setTimer(()=>{flushTimer=null;void flush();},Math.max(0,nextFlush-now()));
  }
  /** Quiet chat goes out at once and is confirmed by Discord. During busy chat, "ok" means accepted for the next message. */
  async function receiveChat(e){
    waiting.push(chatLine(e));
    if(!flushing&&!flushTimer&&now()>=nextFlush)return {kind:await flush()?"ok":"uncertain"};
    scheduleFlush();return {kind:"ok"};
  }
  return {
    /** Sends chat that was already accepted, then refuses more. */
    async close(){
      closed=true;if(flushTimer!==null){clearTimer(flushTimer);flushTimer=null;}
      while(flushing||waiting.length)await (flushing??flush());
    },
    async receive(input){
      const e=validateEvent(input);if(!e)return {kind:"invalid"};
      const target=kinds[e.kind];if(!config.feedChannels[target])return {kind:"disabled"};
      prune();
      if(seen.has(e.id))return {kind:"duplicate"};
      const bucket=rates.get(e.kind)??{count:0,until:now()+60000};
      const isChat=e.kind==="chat";
      if(closed||bucket.count>=limits[e.kind]||seen.size>=2000||(isChat?waiting.length>=CHAT_WAITING:sending>=4||total>=100)){if(isChat)chatLost(1);return {kind:"busy"};}
      bucket.count++;rates.set(e.kind,bucket);seen.set(e.id,now()+120000);
      if(isChat)return receiveChat(e);
      total++;sending++;
      try{const c=await channel(target);await c.send(payload(e));return {kind:"ok"};}
      catch{log.error("Community feed delivery not confirmed: "+target);return {kind:"uncertain"};}
      finally{sending--;}
    },
    async enqueueChat({userId,guildId,channelId,text:typed,isBot=false,timedOut=false}){
      const text=singleLine(typed);
      if(isBot||timedOut||guildId!==config.guildId||!config.feedChannels.chat||channelId!==config.feedChannels.chat||!validText(text,240))return "invalid";
      prune();const link=links?.get(userId);
      if(!link||!UUID.test(link.uuid))return "link";
      if(chatQueue.length>=32||chatRate.size>=1000||chatRate.has(userId))return "busy";
      chatRate.set(userId,now()+2000);
      chatQueue.push({userId,uuid:link.uuid.toLowerCase(),text,expires:now()+30000});
      return "queued";
    },
    async pollChat(schema=1){
      if(!config.feedChannels.chat||pollingChat)return {kind:"none"};
      prune();
      if(!chatQueue.length)return {kind:"none"};
      // Old bridges consume one message. Version 3 drains a bounded batch in FIFO order.
      const batch=chatQueue.splice(0,schema===3?4:1);
      pollingChat=true;
      try{
        const context={},checks=new Map();
        function checkMember(m){
          if(!checks.has(m.userId)){
            checks.set(m.userId,(async()=>{
              let timer;
              try{
                return await Promise.race([discordMember(m.userId,context),new Promise(resolve=>{timer=setTimeout(()=>resolve(null),2500);})]);
              }catch{return null;}finally{clearTimeout(timer);}
            })());
          }
          return checks.get(m.userId);
        }
        // Only in-flight checks may be shared, never cached across polls. Check distinct users concurrently.
        const members=await Promise.all(batch.map(m=>links?.get(m.userId)?.uuid?.toLowerCase()===m.uuid?checkMember(m):null));
        const messages=[];
        for(let i=0;i<batch.length;i++){
          const m=batch[i],member=members[i];
          if(!member||m.expires<=now()||links?.get(m.userId)?.uuid?.toLowerCase()!==m.uuid)continue;
          const response={kind:"message",uuid:m.uuid,text:Buffer.from(m.text,"utf8").toString("base64")};
          if(schema===2||schema===3){
            const display=validText(member.displayName,48)?member.displayName:validText(member.username,48)?member.username:"Discord member";
            response.display=Buffer.from(display,"utf8").toString("base64");
          }
          messages.push(response);
        }
        return !messages.length?{kind:"none"}:schema===3?{kind:"batch",messages}:messages[0];
      }finally{pollingChat=false;}
    },
    async bugAction(interaction){
      const match=/^bug_(ack|resolve)_([a-f0-9]{32})$/.exec(interaction.customId??"");
      if(!match||!bugPermission(interaction,config)||interaction.message?.author?.id!==botId())return "forbidden";
      const messageId=interaction.message.id;
      if(bugBusy.has(messageId))return "busy";
      if(bugBusy.size>=32)return "busy";
      bugBusy.add(messageId);
      try{
        const c=await channel("bug");
        const m=await c.messages.fetch({message:messageId,force:true,cache:false});
        const e=m.embeds?.[0];
        if(m.author?.id!==botId()||m.channelId!==c.id||e?.footer?.text!=="Eloadoa bug: "+match[2]||e.title!==titles.bug||e.fields?.length!==2||
          e.fields[0].name!=="Reporter"||e.fields[1].name!=="Status")return "invalid";
        const status=e.fields[1].value;
        if(!["Open","Acknowledged","Resolved"].includes(status)||status==="Resolved"||match[1]==="ack"&&status!=="Open")return "unchanged";
        const next=match[1]==="ack"?"Acknowledged":"Resolved";
        const embed=EmbedBuilder.from(e).setFields(e.fields[0],{name:"Status",value:next});
        if(next==="Resolved")embed.setColor(0x45bb78);
        await m.edit({embeds:[embed],components:[bugRow(match[2],next)],allowedMentions:NO_MENTIONS});
        return next.toLowerCase();
      }catch{return "uncertain";}finally{bugBusy.delete(messageId);}
    }
  };
}
const refusedReaction={link:"🔗",busy:"⏳",invalid:"⚠️"};
/** Relays an ordinary Discord chat message and marks it when it could not be sent to the game. */
export async function mirrorDiscordMessage(community,message,timedOut){
  const result=await community.enqueueChat({userId:message.author.id,guildId:message.guildId,channelId:message.channelId,text:message.content,timedOut});
  // Without the Add Reactions permission the message is still refused, only without the mark.
  if(refusedReaction[result])await message.react(refusedReaction[result]).catch(()=>{});
}

import fs from "node:fs";
import { randomBytes } from "node:crypto";
import { atomicJson } from "./bridge.js";
import { EmbedBuilder } from "discord.js";
import { validateMaintenance } from "./maintenance-schema.js";

const same = (a,b) => (a?.mode??null)===(b?.mode??null) && (a?.deadline??0)===(b?.deadline??0);
const ID=/^\d{17,20}$/, TOKEN=/^[a-f0-9]{24}$/;
const MARKER="Eloadoa SMP maintenance | ";
export const NOTICE_LINGER_MS=120000;
const NORMAL="Normal SMP admissions have resumed. Existing account verification and whitelist rules still apply.";
const LOCKED="Regular-player admissions are paused. Staff will reopen the server when ready.";
const GOLD=0xe0ad42,GREEN=0x45bb78;
function stamp(time) { return "<t:"+Math.floor(time/1000)+":R>"; }
export function maintenanceLabel(maintenance, fresh, now=Date.now()) {
  if (!maintenance || maintenance.mode==="open") return null;
  const last=fresh?"":"Last known: ";
  if (maintenance.mode==="locked") return last+"Under maintenance"+(fresh?" · New regular joins paused":" · Current backend state unconfirmed");
  if (maintenance.deadline>now) return last+"Shutdown scheduled "+stamp(maintenance.deadline)+(fresh?"":" · Current backend state unconfirmed");
  return "Scheduled shutdown time passed · Awaiting a new backend report";
}
function active(value){return value?.mode==="countdown"||value?.mode==="locked";}
function load(file) {
  try {
    const data=JSON.parse(fs.readFileSync(file,"utf8"));
    if(![1,2].includes(data?.schema)||!Number.isSafeInteger(data.observedAt)||data.observedAt<1)throw Error("Invalid maintenance state");
    const current=validateMaintenance(data.current,data.observedAt);
    if(data.schema===1)return {schema:2,observedAt:data.observedAt,current,notice:null};
    const n=data.notice;
    if(n!==null&&(!n||!ID.test(n.channelId)||!TOKEN.test(n.token)||!(n.messageId===null||ID.test(n.messageId))||
      !Number.isSafeInteger(n.reservedAt)||n.reservedAt<1||!Number.isSafeInteger(n.closeAt)||n.closeAt<0||
      ![null,"canceled","ended"].includes(n.outcome)||Boolean(n.closeAt)!==Boolean(n.outcome)||
      !(n.rendered===null||typeof n.rendered==="string"&&n.rendered.length<=1000)))throw Error("Invalid maintenance notice");
    return {schema:2,observedAt:data.observedAt,current,notice:n};
  }catch(error){if(error.code==="ENOENT")return null;throw error;}
}
function display(record,fresh,time){
  const n=record.notice,m=record.current;
  if(n.outcome)return [n.outcome==="canceled"?"SMP shutdown canceled":"SMP maintenance ended",NORMAL+"\nThis notice will be removed shortly.",GREEN];
  if(m?.mode==="countdown"&&m.deadline>time)
    return ["SMP shutdown scheduled","Eloadoa SMP will shut down "+stamp(m.deadline)+". New regular-player joins are paused. Please finish your activities safely."+(fresh?"":"\nLast reported schedule; current backend state unconfirmed."),GOLD];
  if(m?.mode==="locked")
    return ["SMP maintenance",LOCKED+(fresh?"":"\nLast known state; awaiting a fresh backend report."),GOLD];
  return ["SMP maintenance","The scheduled shutdown time has passed or the backend state is unconfirmed. Waiting for a fresh server report. Staff will reopen the SMP when ready.",GOLD];
}
function messagePayload(n,values){
  return {embeds:[new EmbedBuilder().setTitle(values[0]).setDescription(values[1]).setColor(values[2]).setFooter({text:MARKER+n.token})],allowedMentions:{parse:[],repliedUser:false}};
}
function owned(message,channelId,botId,token){
  return message?.author?.id===botId&&message.channelId===channelId&&message.embeds?.length===1&&message.embeds[0].footer?.text===MARKER+token;
}
function sorted(messages){return [...messages.values()].sort((a,b)=>BigInt(a.id)>BigInt(b.id)?-1:BigInt(a.id)<BigInt(b.id)?1:0);}
async function findNotice(channel,n,botId){
  if(n.messageId){
    const message=await channel.messages.fetch({message:n.messageId,force:true,cache:false}).catch(e=>{if(e.code===10008)return null;throw e;});
    if(message&&!owned(message,channel.id,botId,n.token))throw Error("Saved message is not the maintenance notice");
    if(message)return message;
  }
  // Recover a persisted reservation after a send/save interruption. Bound the scan;
  // if it cannot conclusively cover the reservation time, fail closed rather than duplicate.
  let before;
  for(let page=0;page<5;page++){
    const items=sorted(await channel.messages.fetch({limit:100,...(before?{before}:{}),cache:false}));
    const match=items.find(m=>owned(m,channel.id,botId,n.token));if(match)return match;
    if(items.length<100||items.at(-1).createdTimestamp<n.reservedAt-300000)return null;
    before=items.at(-1).id;
  }
  throw Error("Maintenance notice recovery requires a deeper history scan");
}
/** One notice per incident; current telemetry persists independently of Discord delivery. */
export function createMaintenanceMonitor({file,snapshots,getChannel,channelId,botId,now=Date.now,log=console}) {
  let record=null,healthy=true,busy=false,failed=false,deliveryFailed=false,nextAttempt=0;
  try{record=load(file);}catch{healthy=false;log.error("Maintenance state unreadable; restore its backup to resume announcements.");}
  function save(next){atomicJson(file,next);record=next;}
  function notice(n){save({...record,notice:n});}
  return {
    last(){return record?.current??null;},
    async update(){
      if(!healthy||busy)return false;
      busy=true;let changed=false;
      try{
        const time=now(),snapshot=snapshots.get(),next=snapshot?.maintenance??null;
        if(snapshot&&(!record||!same(record.current,next))){
          const n=record?.notice;
          let updated=n??null;
          if(n&&next?.mode==="open"&&!n.closeAt){
            updated={...n,closeAt:time+NOTICE_LINGER_MS,outcome:record.current?.mode==="countdown"&&record.current.deadline>time?"canceled":"ended"};
          }else if(n&&active(next)&&n.closeAt){updated={...n,closeAt:0,outcome:null};}
          save({schema:2,observedAt:snapshot.generatedAt,current:next,notice:updated});changed=true;
        }
        if(failed)log.info("Maintenance reporting recovered.");failed=false;
        if(!getChannel||!channelId||!botId||!record)return changed;
        // Do not create from stale state. A changed channel is never edited or deleted.
        if(record.notice&&record.notice.channelId!==channelId){
          if(snapshot)notice(null);else return changed;
        }
        if(!record.notice&&snapshot&&active(next))
          notice({channelId,token:randomBytes(12).toString("hex"),messageId:null,reservedAt:time,rendered:null,closeAt:0,outcome:null});
        let n=record.notice;
        if(!n)return changed;
        const values=display(record,Boolean(snapshot&&active(next)),time),key=JSON.stringify(values);
        const due=Boolean(n.closeAt&&time>=n.closeAt);
        if(!due&&n.messageId&&n.rendered===key)return changed;
        if(time<nextAttempt)return changed;
        try{
          const channel=await getChannel();
          if(channel?.id!==channelId)throw Error("Announcement channel mismatch");
          const id=botId();
          if(!ID.test(id))throw Error("Bot identity unavailable");
          let message=await findNotice(channel,n,id);
          // A newer backend report will be processed on the next loop; never send a new
          // notice from a superseded snapshot.
          const latest=snapshots.get();
          if(latest&&!same(latest.maintenance??null,record.current))return changed;
          if(due){
            if(message)await message.delete().catch(e=>{if(e.code!==10008)throw e;});
            notice(null);
          }else if(!message&&n.closeAt){
            // Do not post a new green notice after the original was removed or never delivered.
            notice(null);
          }else if(!message){
            if(!latest||!active(latest.maintenance))return changed;
            // Same persisted incident nonce + Discord deduplication on ambiguous requests.
            message=await channel.send({...messagePayload(n,values),nonce:n.token,enforceNonce:true});
            if(!owned(message,channelId,id,n.token))throw Error("Unconfirmed maintenance send");
            notice({...n,messageId:message.id,rendered:key});
          }else{
            // If the edit was applied but its response was lost, repeating it is harmless.
            if(n.rendered!==key||!n.messageId)await message.edit(messagePayload(n,values));
            notice({...n,messageId:message.id,rendered:key});
          }
          nextAttempt=0;
          if(deliveryFailed)log.info("Maintenance notice delivery recovered.");
          deliveryFailed=false;
        }catch{
          nextAttempt=now()+15000;
          if(!deliveryFailed)log.error("Maintenance notice could not be reconciled; check announcement permissions and message history.");
          deliveryFailed=true;
        }
        return changed;
      }catch{
        if(!failed)log.error("Maintenance reporting failed; check state storage.");
        failed=true;return changed;
      }finally{busy=false;}
    }
  };
}

/** Match only exact messages emitted by the pre-2.12 maintenance publisher. */
export function isLegacyMaintenanceNotice(message,botId,channelId){
  if(message?.author?.id!==botId||message.channelId!==channelId||message.content||
    message.attachments?.size||message.components?.length||message.embeds?.length!==1)return false;
  const e=message.embeds[0];
  if(e.footer||e.author||e.url||e.thumbnail||e.image||e.timestamp||e.fields?.length)return false;
  if(e.title==="SMP shutdown scheduled"&&e.color===GOLD)
    return /^Eloadoa SMP will shut down <t:\d{1,12}:R>\. New regular-player joins are paused\. Please finish your activities safely\.$/.test(e.description??"");
  if(e.title==="SMP maintenance"&&e.color===GOLD)return e.description===LOCKED;
  if(["SMP shutdown canceled","SMP maintenance ended"].includes(e.title)&&e.color===GREEN)return e.description===NORMAL;
  return false;
}
/** Bounded, explicit admin cleanup; individual deletion works for old Discord messages too. */
export function createLegacyMaintenanceCleanup({getChannel,channelId,botId,now=Date.now}){
  let busy=false;
  return async function cleanup({confirm=false,before}={}){
    if(busy)return {kind:"busy"};
    if(!channelId||before&&!ID.test(before))return {kind:"invalid"};
    busy=true;let matched=0,deleted=0,failed=0,scanned=0,cursor=before,more=false;
    const deadline=now()+90000;
    try{
      const channel=await getChannel();
      const id=botId();
      if(channel?.id!==channelId||!ID.test(id))return {kind:"invalid"};
      for(let page=0;page<5;page++){
        const items=sorted(await channel.messages.fetch({limit:100,...(cursor?{before:cursor}:{}),cache:false}));
        for(const m of items){
          if(matched>=50||now()>=deadline){more=true;return {kind:"ok",matched,deleted,failed,scanned,more,before:cursor};}
          cursor=m.id;scanned++;
          if(!isLegacyMaintenanceNotice(m,id,channel.id))continue;
          matched++;
          if(confirm)try{await m.delete();deleted++;}catch(e){if(e.code===10008)deleted++;else failed++;}
        }
        if(items.length<100)return {kind:"ok",matched,deleted,failed,scanned,more:false};
        more=true;
      }
      return {kind:"ok",matched,deleted,failed,scanned,more,before:cursor};
    }catch{return {kind:"error",matched,deleted,failed,scanned,more:true,before:cursor};}
    finally{busy=false;}
  };
}

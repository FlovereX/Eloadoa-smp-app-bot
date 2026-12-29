import { createHash } from "node:crypto";
import { applicationMessageId } from "./review.js";
import { reviewPayload, NO_MENTIONS } from "./ui.js";

const PAGE_SIZE=100, PAGES_PER_POLL=3, OPERATIONS_PER_POLL=20;
const DISCORD_ID=/^\d{17,20}$/;
const REDACTED="This application is no longer available on the website.";
const hash=value=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
// A stable nonce provides Discord's short-window deduplication in addition to
// the persisted posting reservation and complete history scan.
const nonceFor=(channel,id)=>hash(["smp-review",channel,id]).slice(0,24);
const tombstone=entry=>entry?.status==="deleted"||entry?.status==="removed";

export function createPoller({ api, getChannel, botId, state, persist, config, notify = async () => {}, syncRoles = async () => {}, accessView = () => undefined, log = console }) {
  let running=false,forceRequested=false,lastFailure,lastCardFailure=false,attemptSequence=0;
  const synced=new Map(),attempted=new Map(),recovered=new Map();
  let historyComplete=false,before;
  function resetHistory(){historyComplete=false;before=undefined;recovered.clear();}
  function requestSync(){forceRequested=true;}
  function record(id,messageId,status,renderedSignature){
    const previous=state.get(id);
    if(previous?.messageId!==messageId||previous?.status!==status){
      state.set(id,{messageId,status});
      try{persist();}
      catch(error){if(previous)state.set(id,previous);else state.delete(id);throw error;}
    }
    if(renderedSignature)synced.set(id,renderedSignature);else synced.delete(id);
  }
  async function recoverHistory(channel){
    for(let page=0;page<PAGES_PER_POLL&&!historyComplete;page++){
      const messages=await channel.messages.fetch({limit:PAGE_SIZE,...(before?{before}:{}),cache:false});
      let oldest;
      for(const message of messages.values()){
        if(!DISCORD_ID.test(message.id||"")||(before&&BigInt(message.id)>=BigInt(before)))throw Error("Review history pagination did not advance");
        if(!oldest||BigInt(message.id)<BigInt(oldest))oldest=message.id;
        const id=applicationMessageId(message,botId());
        if(id&&(!recovered.has(id)||BigInt(message.id)>BigInt(recovered.get(id))))recovered.set(id,message.id);
      }
      if(messages.size<PAGE_SIZE){historyComplete=true;log.info("Application review history reconciliation complete.");}
      else if(!oldest)throw Error("Review history pagination did not advance");
      else before=oldest;
    }
  }
  async function fetchCard(channel,messageId){
    try{return await channel.messages.fetch({message:messageId,force:true,cache:false});}
    catch(error){if(error.code===10008)return null;throw error;}
  }
  async function updateCard(channel,job){
    const {a,id,entry,payload,signature}=job;
    // The website is authoritative. A removed application is not reposted.
    if(!a){
      const originalId=entry.messageId||recovered.get(id);
      const message=originalId?await fetchCard(channel,originalId):null;
      const alreadyRedacted=message&&message.author?.id===botId()&&message.content===REDACTED&&!message.embeds?.length&&!message.components?.length;
      if(message&&!alreadyRedacted&&applicationMessageId(message,botId())!==id)throw Error("Stored application message does not belong to the bot");
      if(message&&!alreadyRedacted)await message.edit({content:REDACTED,embeds:[],components:[],allowedMentions:NO_MENTIONS});
      record(id,originalId||null,"removed");recovered.delete(id);return;
    }
    const messageId=entry?.messageId||recovered.get(id);
    if(messageId){
      const message=await fetchCard(channel,messageId);
      if(!message){
        recovered.delete(id);
        // Explicit tombstone: a deleted card is never automatically recreated,
        // even if a duplicate is later found in the channel.
        record(id,null,"deleted");return;
      }
      if(applicationMessageId(message,botId())!==id)throw Error("Stored application message does not belong to the bot");
      await message.edit(payload);
      record(id,message.id,a.status,signature);
      // Recovered historical cards do not trigger old decision DMs. Preserve
      // the existing best-effort notification for real known pending transitions.
      if(entry?.messageId&&entry.status==="pending"&&a.status!=="pending"&&a.discordUserId&&config.notifyApplicants){
        try{await notify(a);}catch{log.info("An applicant DM could not be delivered.");}
      }
      return;
    }
    if(a.status!=="pending"||(a.requiresClaim&&!a.discordUserId)||!historyComplete||(entry&&entry.status!=="posting"))return;
    // Save the reservation before sending. A process crash, failed write or
    // ambiguous Discord response will recover the original card before retrying.
    record(id,null,"posting");
    let message;
    try{
      message=await channel.send({...payload,nonce:nonceFor(config.channelId,id),enforceNonce:true});
      if(!DISCORD_ID.test(message?.id||"")||applicationMessageId(message,botId())!==id)throw Error("Discord returned an unexpected review card");
    }catch(error){resetHistory();throw error;}
    recovered.set(id,message.id);
    record(id,message.id,a.status,signature);
  }
  async function poll(){
    if(running)return;
    running=true;
    try{
      if(forceRequested){forceRequested=false;synced.clear();resetHistory();}
      const channel=await getChannel();
      const applications=await api.list();
      const current=new Map(applications.map(a=>[a.id,a]));
      if(current.size!==applications.length)throw Error("Invalid application list");
      try{await syncRoles(applications);}catch{log.info("Approved role sync unavailable.");}
      let failures=0;
      // Recover unresolved existing cards, regardless of status or age. While
      // history is incomplete, known cards can still update, but no new card
      // may be posted until the complete history has been checked.
      if(!historyComplete&&(applications.some(a=>!tombstone(state.get(a.id))&&!state.get(a.id)?.messageId)||[...state.values()].some(entry=>entry.status==="posting"&&!entry.messageId))){
        try{await recoverHistory(channel);}catch{failures++;}
      }
      const jobs=[];
      for(const a of applications){
        const entry=state.get(a.id);
        if(tombstone(entry))continue;
        const hasCard=!!(entry?.messageId||recovered.get(a.id));
        if(!hasCard&&(!historyComplete||a.status!=="pending"||(a.requiresClaim&&!a.discordUserId)||(entry&&entry.status!=="posting")))continue;
        // Hash the actual generated payload, not only website timestamps. This
        // picks up template changes, edited answers, account links and access state.
        try{
          const payload=reviewPayload(a,config,undefined,accessView(a)),signature=hash(payload);
          if(entry?.messageId&&entry.status===a.status&&synced.get(a.id)===signature)continue;
          jobs.push({id:a.id,a,entry,payload,signature});
        }catch{failures++;}
      }
      for(const [id,entry] of state){
        if(current.has(id)||tombstone(entry)||(!entry.messageId&&!(entry.status==="posting"&&(recovered.has(id)||historyComplete))))continue;
        jobs.push({id,entry});
      }
      // Oldest attempted first: one broken or rate-limited card cannot starve
      // the other applications, even across many bounded batches.
      jobs.sort((a,b)=>(attempted.get(a.id)||0)-(attempted.get(b.id)||0));
      for(const job of jobs.slice(0,OPERATIONS_PER_POLL)){
        attempted.set(job.id,++attemptSequence);
        try{await updateCard(channel,job);}catch{failures++;}
      }
      if(failures&&!lastCardFailure)log.error("Some application cards could not be reconciled; remaining cards will continue and failed work will be retried.");
      if(!failures&&lastCardFailure)log.info("Application card reconciliation recovered.");
      lastCardFailure=failures>0;
      if(lastFailure)log.info("Application polling recovered.");
      lastFailure=null;
    }catch(error){
      const label=error instanceof Error&&/^(Website API returned HTTP \d+|Invalid application (response|list)|Review channel (must|is missing))/.test(error.message)
        ?error.message.slice(0,120):"Check website availability, Discord permissions, and state-file storage.";
      if(lastFailure!==label)log.error("Application poll failed: "+label);
      lastFailure=label;
    }finally{running=false;}
  }
  return {poll,requestSync,record};
}

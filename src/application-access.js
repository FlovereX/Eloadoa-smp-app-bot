import fs from "node:fs";
import crypto from "node:crypto";
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } from "discord.js";
import { APPLICATION_ID, DISCORD_ID } from "./site-api.js";
import { atomicJson, validPlayerName } from "./bridge.js";
import { validUuid } from "./access.js";
import { accessPermission, sendWelcome } from "./access-ui.js";
import { applicationMessageId } from "./review.js";

const mentions={parse:[]};
const states=new Set(["pending","granted","uncertain"]);
const copy=r=>r?{...r}:null;
function validRecord(r){
  return r&&APPLICATION_ID.test(r.application||"")&&DISCORD_ID.test(r.discordId||"")&&
    validUuid(r.uuid,r.edition)&&validPlayerName(r.name)&&Number.isSafeInteger(r.linkedAt)&&r.linkedAt>0&&states.has(r.state);
}
export function createGrantStore(file){
  let records=new Map();
  try{
    const data=JSON.parse(fs.readFileSync(file,"utf8"));
    if(data?.schema!==1||!Array.isArray(data.records)||data.records.length>50000)throw Error("Invalid access state");
    const uuids=new Set();
    for(const r of data.records){
      if(!validRecord(r)||records.has(r.application)||uuids.has(r.uuid))throw Error("Invalid access record");
      records.set(r.application,{...r,state:r.state==="pending"?"uncertain":r.state});
      uuids.add(r.uuid);
    }
  }catch(e){if(e.code!=="ENOENT")throw Error("Application access state unavailable; restore backup.");}
  function save(next){atomicJson(file,{schema:1,records:[...next.values()]});records=next;}
  return {
    get:id=>copy(records.get(id)),
    owner:uuid=>[...records.values()].find(r=>r.uuid===uuid)?.application,
    set(r){
      if(!validRecord(r)||(!records.has(r.application)&&records.size>=50000))throw Error("Invalid access record");
      if([...records.values()].some(x=>x.uuid===r.uuid&&x.application!==r.application))throw Error("UUID already reserved by another application");
      const existing=records.get(r.application);if(existing&&!sameTarget(existing,r))throw Error("Cannot replace a recorded target");
      const next=new Map(records);next.set(r.application,{...r});save(next);
    },
    remove(id){if(records.has(id)){const next=new Map(records);next.delete(id);save(next);}}
  };
}
export function linkedTarget(a,links){
  if(a?.status!=="accepted"||!DISCORD_ID.test(a.discordUserId||"")||!["java","bedrock"].includes(a.edition))return null;
  const l=links?.get(a.discordUserId);
  if(!l||l.discordId!==a.discordUserId||!validPlayerName(l.name)||!Number.isSafeInteger(l.linkedAt)||l.linkedAt<=0)return null;
  const uuid=l.uuid?.toLowerCase();
  const edition=validUuid(uuid,"java")?"java":validUuid(uuid,"bedrock")?"bedrock":null;
  if(!edition||(a.edition==="java"&&edition!=="java"))return null;
  return {application:a.id,discordId:a.discordUserId,uuid,edition,name:l.name,linkedAt:l.linkedAt};
}
function sameTarget(a,b){return !!a&&!!b&&["application","discordId","uuid","edition","name","linkedAt"].every(k=>a[k]===b[k]);}
function javaNameMatches(a,target){return a.edition!=="java"||String(a.minecraftUsername||"").toLowerCase()===target.name.toLowerCase();}
const unknown=new Set(["failed","uncertain","audit_failed","invalid"]);
const descriptions={
  listed:"Paper confirmed that the UUID is listed.",not_listed:"Paper confirmed that the UUID is not listed.",
  busy:"Another access request is in progress. Try again.",offline:"The SMP access bridge is offline. No change requested.",
  whitelist_disabled:"Paper whitelist is disabled. No change made.",protected:"Operator account protected. Manage access manually.",
  banned:"Account is banned. No grant made.",failed:"Paper did not confirm the result. Check whitelist before retrying.",
  expired:"Request expired. Verify membership before retrying.",uncertain:"Paper did not acknowledge the request. Refresh status before taking further action.",
  audit_failed:"Audit storage failed. Check membership and audit files.",invalid:"Invalid request."
};
export function createApplicationAccess({queue,api,links,store,notify=async()=>false,now=Date.now}){
  const checks=new Map();
  let busy=false;
  function view(a){
    const bound=store.get(a.id),target=linkedTarget(a,links),chosen=bound||target;
    const conflict=target&&store.owner(target.uuid)&&store.owner(target.uuid)!==a.id;
    const match=target&&javaNameMatches(a,target);
    const link=!a.discordUserId?"Unclaimed Discord account":!target?"No eligible verified link. Applicant should use /link and /discordlink.":target.name+" · "+target.uuid+(match?"":" (Java name differs from application)");
    const check=chosen&&checks.get(a.id);
    let access=bound?(bound.state==="granted"?"Grant recorded; refresh for live membership.":"Previous request not fully confirmed; refresh before acting."):"No card-managed grant.";
    if(check&&check.uuid===chosen.uuid)access=(descriptions[check.status]||"Membership not confirmed.")+" Checked <t:"+Math.floor(check.at/1000)+":R>."+(bound?.state==="uncertain"&&check.status==="listed"?" Prior grant uncertain; use manual /whitelist remove if appropriate.":"");
    if(bound&&!sameTarget(bound,target))access+=" Recorded target: "+bound.name+" · "+bound.uuid+". The current link differs or is missing.";
    if(conflict)access+=" Linked UUID is recorded on another application.";
    return {link,access,grant:!bound&&!!target&&!!match&&!conflict&&a.status==="accepted",revoke:bound?.state==="granted",refresh:!!chosen};
  }
  async function prepare(id,action){
    const a=await api.get(id);
    if(!a)return {problem:"Application no longer exists. Manage any previous grant manually."};
    const bound=store.get(id),target=linkedTarget(a,links);
    if(action==="add"){
      if(bound)return {a,problem:"A grant or uncertain attempt is already recorded. Refresh status."};
      if(!target)return {a,problem:"Application must be accepted, claimed and linked to an eligible Minecraft account."};
      if(!javaNameMatches(a,target))return {a,problem:"The linked Java account name differs from the application. Resolve the discrepancy before granting access."};
      if(store.owner(target.uuid))return {a,problem:"This UUID is already recorded on another application."};
      return {a,target};
    }
    if(action==="remove"){
      if(bound?.state!=="granted")return {a,problem:"No confirmed card-managed grant to revoke. Use refresh or the manual whitelist command."};
      return {a,target:bound};
    }
    if(action==="check"&&(bound||target))return {a,target:bound||target};
    return {a,problem:"No verified or recorded account available."};
  }
  function checked(id,target,result){
    if(checks.size>=10000&&!checks.has(id))checks.delete(checks.keys().next().value);
    checks.set(id,{uuid:target.uuid,status:result.status,at:now()});
  }
  async function perform(id,action,expected,actor){
    if(busy)return {content:"Another application access operation is in progress. Try again."};
    busy=true;
    try{
      const {a,target,problem}=await prepare(id,action);
      if(problem)return {a,content:problem};
      if(expected&&!sameTarget(expected,target))return {a,content:"The application or verified account changed. Refresh and start a new confirmation."};
      // Reserve the exact target durably before a mutation. An interrupted request cannot be
      // silently repointed to a new link following unlink/relink or a bot restart.
      if(action==="add"){
        try{store.set({...target,state:"pending"});}catch{return {a,content:"Grant state could not be saved. No whitelist change requested."};}
      }
      let result;
      try{result=await queue.submit({action,uuid:target.uuid,edition:target.edition,actor,application:id});}
      catch{result={status:"uncertain"};}
      checked(id,target,result);
      let content=descriptions[result.status]||"Unknown result. Refresh status.";
      try{
        if(action==="add"){
          if(result.status==="listed"&&result.changed)store.set({...target,state:"granted"});
          else if(unknown.has(result.status))store.set({...target,state:"uncertain"});
          else store.remove(id); // An already-listed UUID is not a new card-managed grant.
          if(result.status==="listed"&&!result.changed)content+=" Already listed; no new card-managed grant was recorded.";
        }
        if((action==="remove"||action==="check")&&result.status==="not_listed"&&store.get(id))store.remove(id);
      }catch{return {a,content:content+" Grant state could not be saved. Review whitelist and grant state privately before retrying."};}
      if(action==="add"&&result.status==="listed"&&result.changed){
        try{
          const current=await api.get(id);
          if(sameTarget(linkedTarget(current,links),target)&&javaNameMatches(current,target)){
            if(await notify(current))content+=" Welcome DM delivered.";
          }else content+=" Link or application changed after dispatch. Review access; welcome DM withheld.";
        }catch{content+=" Welcome DM could not be confirmed.";}
      }
      if(action==="remove"&&result.status==="not_listed")content+=" Whitelist membership removed or already absent. This does not necessarily disconnect an online player.";
      return {a,content};
    }finally{busy=false;}
  }
  return {view,prepare,perform,getApplication:id=>api.get(id)};
}
export function createApplicationAccessInteraction({config,service,client,getChannel,render,now=Date.now}){
  const pending=new Map();
  const reply=(i,content,components=[])=>i.editReply({content,components,allowedMentions:mentions});
  return async i=>{
    const action=/^appaccess_(add|remove|check)_([0-9a-f-]{36})$/i.exec(i.customId);
    const confirm=/^appaccess_(yes|no)_([0-9a-f]{32})$/.exec(i.customId);
    if(!action&&!confirm)return;
    await i.deferReply({flags:MessageFlags.Ephemeral});
    if(!service||!accessPermission(i,config))return reply(i,"Application access is restricted to authorized staff in the private review channel.");
    let channel;
    try{channel=await getChannel();}catch{return reply(i,"Private review channel unavailable. No change requested.");}
    async function original(id,messageId){
      try{const m=await channel.messages.fetch({message:messageId,force:true,cache:false});return applicationMessageId(m,client.user.id)===id?m:null;}
      catch{return null;}
    }
    async function update(card,id,result){
      // Re-fetch the website application before edits to avoid showing obsolete review data.
      try{const a=await service.getApplication(id);if(a&&a.id===id)await card.edit(render(a));}catch{}
      return reply(i,result.content);
    }
    if(action){
      const [,kind,id]=action;
      if(!APPLICATION_ID.test(id)||applicationMessageId(i.message,client.user.id)!==id)return reply(i,"Use the original bot-owned application review card.");
      const card=await original(id,i.message.id);
      if(!card)return reply(i,"Original review card no longer available.");
      if(kind==="check")return update(card,id,await service.perform(id,kind,null,i.user.id));
      const prepared=await service.prepare(id,kind);
      if(prepared.problem)return update(card,id,{a:prepared.a,content:prepared.problem});
      for(const [token,p] of pending)if(p.expires<=now())pending.delete(token);
      if(pending.size>=1000)return reply(i,"Too many pending confirmations.");
      const token=crypto.randomBytes(16).toString("hex");
      pending.set(token,{id,kind,target:prepared.target,actor:i.user.id,messageId:card.id,expires:now()+60000});
      const target=prepared.target;
      return reply(i,(kind==="add"?"Grant":"Revoke")+" SMP whitelist access for "+target.name+" (UUID `"+target.uuid+"`).\nApplication: "+id+"\n"+(kind==="add"?"Confirm the linked Minecraft identity matches the application and is eligible.":"This targets the original recorded grant, even after unlinking or relinking."),
        [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId("appaccess_yes_"+token).setLabel(kind==="add"?"Confirm grant":"Confirm revoke").setStyle(kind==="add"?ButtonStyle.Success:ButtonStyle.Danger),new ButtonBuilder().setCustomId("appaccess_no_"+token).setLabel("Cancel").setStyle(ButtonStyle.Secondary))]);
    }
    const p=pending.get(confirm[2]);
    if(!p||p.actor!==i.user.id||p.expires<=now())return reply(i,"Confirmation expired or unauthorized. No change requested.");
    pending.delete(confirm[2]);
    if(confirm[1]==="no")return reply(i,"Cancelled. No change requested.");
    const card=await original(p.id,p.messageId);
    if(!card||p.expires<=now())return reply(i,"Original review card unavailable or confirmation expired. No change requested.");
    return update(card,p.id,await service.perform(p.id,p.kind,p.target,i.user.id));
  };
}

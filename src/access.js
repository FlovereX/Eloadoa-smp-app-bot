import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
const ID=/^[0-9a-f]{32}$/;
const JAVA=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const BEDROCK=/^00000000-0000-0000-[0-9a-f]{4}-[0-9a-f]{12}$/;
export function validUuid(uuid,edition){
  return typeof uuid==="string"&&(edition==="java"?JAVA.test(uuid):edition==="bedrock"&&BEDROCK.test(uuid)&&uuid!=="00000000-0000-0000-0000-000000000000");
}
export function appendAudit(file, entry){
  fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});
  const fd=fs.openSync(file,"a",0o600);
  try{fs.writeFileSync(fd,JSON.stringify(entry)+"\n");fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
}
export function createAccessQueue({audit,now=Date.now,timeout=20000}){
  let active=null,lastPoll=-Infinity;
  function finish(outcome){
    const job=active;if(!job)return;active=null;clearTimeout(job.timer);
    try{audit({...job.record,at:now(),event:outcome.status,changed:outcome.changed??false});}
    catch{outcome={status:"audit_failed",uncertain:job.sent};}
    job.resolve(outcome);
  }
  function expire(){if(active&&now()>=active.expiresAt)finish({status:active.sent?"uncertain":"expired"});}
  return {
    submit({action,uuid,edition,actor,application}){
      expire();
      if(!["add","remove","check"].includes(action)||!validUuid(uuid,edition)||!/^\d{17,20}$/.test(actor))return Promise.resolve({status:"invalid"});
      if(now()-lastPoll>15000)return Promise.resolve({status:"offline"});
      if(active)return Promise.resolve({status:"busy"});
      const id=crypto.randomBytes(16).toString("hex");
      const record={id,action,uuid,edition,actor,application:application||null};
      try{audit({...record,at:now(),event:"queued"});}catch{return Promise.resolve({status:"audit_failed"});}
      return new Promise(resolve=>{
        active={record,expiresAt:now()+timeout,resolve,sent:false,timer:setTimeout(()=>{if(active?.record.id===id)finish({status:active.sent?"uncertain":"expired"});},timeout)};
      });
    },
    receive(data){
      expire();
      if(data?.kind==="poll"&&Object.keys(data).length===1){
        lastPoll=now();
        if(!active||active.sent)return {kind:"idle"};
        try{audit({...active.record,at:now(),event:"dispatched"});}catch{finish({status:"audit_failed"});return {kind:"idle"};}
        active.sent=true;
        const {id,action,uuid}=active.record;
        return {kind:"job",id,action,uuid,expiresAt:active.expiresAt};
      }
      if(data?.kind==="result"&&Object.keys(data).length===4&&ID.test(data.id||"")&&active?.record.id===data.id&&active.sent&&
        ["listed","not_listed","whitelist_disabled","protected","failed","expired","banned"].includes(data.status)&&typeof data.changed==="boolean"){
        if(data.changed&&!((active.record.action==="add"&&data.status==="listed")||(active.record.action==="remove"&&data.status==="not_listed")))throw new Error("Invalid access result");
        finish({status:data.status,changed:data.changed});return {kind:"ok"};
      }
      throw new Error("Invalid access request");
    },
    close(){if(active)finish({status:active.sent?"uncertain":"expired"});}
  };
}

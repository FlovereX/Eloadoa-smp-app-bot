import fs from "node:fs";
import { atomicJson } from "./bridge.js";

const UUID=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
export const WAIT_MAX_AGE=24*60*60*1000, WAIT_MAX_IDS=2000;
function validated(ids){
  if(ids===null||ids===undefined)return null;
  if(!Array.isArray(ids)||ids.length>WAIT_MAX_IDS||ids.some(id=>typeof id!=="string"||!UUID.test(id))||new Set(ids).size!==ids.length)throw Error("Invalid whitelist snapshot");
  return [...ids].sort();
}
function read(file,now){
  try{
    const r=JSON.parse(fs.readFileSync(file,"utf8"));
    if(r?.schema!==1||!Number.isSafeInteger(r.generatedAt)||r.generatedAt<1||r.generatedAt>now+120000)throw Error("Invalid cache");
    return {generatedAt:r.generatedAt,ids:validated(r.ids)};
  }catch(error){if(error.code==="ENOENT")return null;throw error;}
}
/** Last confirmed whitelist membership is only a waiting hint, never a live access grant. */
export function createWaitAdmissions({file,now=Date.now,log=console}){
  let record=null;
  try{record=read(file,now());}catch{log.error("Maintenance admission cache unreadable; awaiting a fresh SMP snapshot.");}
  return {
    accept(value,generatedAt){
      // A malformed or missing optional field invalidates old positives, without breaking status or account linking.
      let ids=null;
      try{ids=validated(value);}catch{}
      if(!Number.isSafeInteger(generatedAt)||generatedAt<1||Math.abs(now()-generatedAt)>120000){return false;}
      // Snapshot ordering is checked by the authenticated live snapshot service.
      // After a restart or clock correction, replace an older cache rather than preserve stale positives.
      const next={schema:1,generatedAt,ids};
      record=null;
      try{atomicJson(file,next);record=next;return true;}
      catch{
        // Fail closed even if a previous file exists. Attempt to remove that stale cache.
        try{fs.unlinkSync(file);}catch{}
        log.error("Maintenance admission cache could not be saved; automatic new-arrival waiting unavailable.");return false;
      }
    },
    check(uuid){
      if(typeof uuid!=="string"||!UUID.test(uuid))return "unknown";
      if(!record||record.ids===null||now()<record.generatedAt-120000||now()-record.generatedAt>WAIT_MAX_AGE)return "unknown";
      return record.ids.includes(uuid)?"eligible":"not_listed";
    }
  };
}

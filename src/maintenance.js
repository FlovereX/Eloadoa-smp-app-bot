import fs from "node:fs";
import { atomicJson } from "./bridge.js";
import { EmbedBuilder } from "discord.js";

import { validateMaintenance } from "./maintenance-schema.js";

const same = (a,b) => (a?.mode??null)===(b?.mode??null) && (a?.deadline??0)===(b?.deadline??0);
function stamp(time) { return "<t:"+Math.floor(time/1000)+":R>"; }
export function maintenanceLabel(maintenance, fresh, now=Date.now()) {
  if (!maintenance || maintenance.mode==="open") return null;
  const last=fresh?"":"Last known: ";
  if (maintenance.mode==="locked") return last+"Under maintenance"+(fresh?" · New regular joins paused":" · Current backend state unconfirmed");
  if (maintenance.deadline>now) return last+"Shutdown scheduled "+stamp(maintenance.deadline)+(fresh?"":" · Current backend state unconfirmed");
  return "Scheduled shutdown time passed · Awaiting a new backend report";
}
function announcement(previous, next, now) {
  if(!next)return null;
  if(next.mode==="countdown" && next.deadline>now)
    return ["SMP shutdown scheduled","Eloadoa SMP will shut down "+stamp(next.deadline)+". New regular-player joins are paused. Please finish your activities safely.",0xe0ad42];
  if(next.mode==="locked")
    return ["SMP maintenance","Regular-player admissions are paused. Staff will reopen the server when ready.",0xe0ad42];
  if(next.mode==="open" && previous && previous.mode!=="open")
    return [previous.mode==="countdown"&&previous.deadline>now?"SMP shutdown canceled":"SMP maintenance ended","Normal SMP admissions have resumed. Existing account verification and whitelist rules still apply.",0x45bb78];
  return null;
}
function load(file) {
  try {
    const data=JSON.parse(fs.readFileSync(file,"utf8"));
    if(data?.schema!==1||!Number.isSafeInteger(data.observedAt)||data.observedAt<1)throw new Error("Invalid maintenance state");
    return {schema:1,observedAt:data.observedAt,current:validateMaintenance(data.current,data.observedAt)};
  }catch(error){if(error.code==="ENOENT")return null;throw error;}
}
/** Persist a transition before publishing to avoid repeated notices after restarts.
 * Never emit notices based solely on stale persisted data. */
export function createMaintenanceMonitor({file,snapshots,getChannel,now=Date.now,log=console}) {
  let record=null,healthy=true,busy=false,failed=false;
  try{record=load(file);}catch{healthy=false;log.error("Maintenance state unreadable; restore its backup to resume announcements.");}
  return {
    last(){return record?.current??null;},
    async update(){
      if(!healthy||busy)return false;
      busy=true;
      try{
        const snapshot=snapshots.get();
        if(!snapshot)return false;
        const next=snapshot.maintenance??null;
        if(record&&same(record.current,next))return false;
        const notice=announcement(record?.current,next,now());
        const updated={schema:1,observedAt:snapshot.generatedAt,current:next};
        // Persist independently of Discord permissions; no repeat if sending fails ambiguously.
        atomicJson(file,updated);record=updated;
        if(notice&&getChannel){
          try{
            const channel=await getChannel();
            const latest=snapshots.get();
            if(latest&&same(latest.maintenance??null,next))await channel.send({embeds:[new EmbedBuilder().setTitle(notice[0]).setDescription(notice[1]).setColor(notice[2])],allowedMentions:{parse:[],repliedUser:false}});
          }catch{log.error("Maintenance announcement could not be delivered; status tracking continues.");}
        }
        if(failed)log.info("Maintenance reporting recovered.");
        failed=false;return true;
      }catch{
        if(!failed)log.error("Maintenance reporting failed; check announcement permissions and state storage.");
        failed=true;return false;
      }finally{busy=false;}
    }
  };
}

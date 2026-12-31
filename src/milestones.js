import fs from "node:fs";
import { atomicJson } from "./bridge.js";
import { EmbedBuilder } from "discord.js";
import { escapeText } from "./text.js";
import { GOLD, NO_MENTIONS, clip } from "./ui.js";

const milestones=[5,10,15,20,25,30,40,50];
const UUID=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
export function loadMilestones(file) {
  try{
    const state=JSON.parse(fs.readFileSync(file,"utf8"));
    if(state?.schema!==1||!Number.isInteger(state.phase)||state.phase<0||state.phase>5||typeof state.guildsInitialized!=="boolean"||
      !Array.isArray(state.guilds)||state.guilds.length>500||state.guilds.some(pair=>!Array.isArray(pair)||pair.length!==2||!UUID.test(pair[0])||!Number.isInteger(pair[1])||pair[1]<1||pair[1]>50))throw new Error();
    return state;
  }catch(error){if(error.code==="ENOENT")return null;throw new Error("Milestone state invalid; restore backup.");}
}
export function compareMilestones(prior,snapshot){
  const projectEvents=[],guildEvents=[],next={schema:1,phase:prior?.phase||0,guilds:prior?.guilds||[]};
  if(snapshot.foreman){
    const phase=snapshot.foreman.unlocked;
    if(next.phase>0&&phase>next.phase)for(let n=next.phase+1;n<=phase;n++)projectEvents.push("Community project phase "+n+" funded and unlocked! Staff will deploy the construction.");
    next.phase=Math.max(next.phase,phase);
  }
  if(snapshot.guilds!==null){
    const before=new Map(next.guilds);
    for(const g of snapshot.guilds){
      const last=before.get(g.id);
      if(prior&&prior.guildsInitialized&&last!==undefined&&g.level>last){
        const reached=milestones.filter(n=>last<n&&g.level>=n);
        if(reached.length)guildEvents.push("**"+escapeText(g.name)+"** reached guild level "+reached.at(-1)+(reached.at(-1)===50?" — prestige!":"!"));
      }else if(prior?.guildsInitialized&&last===undefined)guildEvents.push("New guild established: **"+escapeText(g.name)+"**.");
      before.set(g.id,Math.max(last||1,g.level));
    }
    next.guilds=[...before].filter(([id])=>snapshot.guilds.some(g=>g.id===id));
  }
  next.guildsInitialized=Boolean(prior?.guildsInitialized||snapshot.guilds!==null);
  return {next,events:[...projectEvents,...guildEvents],projectEvents,guildEvents};
}
export function eventPayload(events){
  return {embeds:[new EmbedBuilder().setTitle("Eloadoa Community Update").setColor(GOLD)
    .setDescription(clip(events.slice(0,15).map(e=>"• "+e).join("\n")+(events.length>15?"\n… and "+(events.length-15)+" more milestones.":""),3500))],allowedMentions:NO_MENTIONS};
}
export function createMilestonePublisher({file,snapshots,getChannel,getProjectChannel,log=console}){
  let prior,loaded=false,working=false,failed=false;
  return async function update(){
    if(working)return;working=true;
    try{
      const snapshot=snapshots.get();if(!snapshot)return;
      if(!loaded){prior=loadMilestones(file);loaded=true;}
      const {next,events,projectEvents,guildEvents}=compareMilestones(prior,snapshot);
      if(JSON.stringify(next)===JSON.stringify(prior))return;
      // At-most-once delivery: persist high-water marks before sending; a crash
      // might miss an announcement but cannot repeat it every restart.
      const destinations=getProjectChannel?[[getProjectChannel,projectEvents],[getChannel,guildEvents]]:[[getChannel,events]];
      const deliveries=await Promise.all(destinations.filter(([get,list])=>get&&list.length).map(async ([get,list])=>{
        return [await get(),list];
      }));
      atomicJson(file,next);prior=next;
      for(const [channel,list] of deliveries)await channel.send(eventPayload(list));
      failed=false;
    }catch{if(!failed)log.error("Milestone announcement update failed; check channel permissions and state.");failed=true;}
    finally{working=false;}
  };
}

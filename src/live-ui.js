import { EmbedBuilder } from "discord.js";
import { escapeText } from "./text.js";
import { GREEN, PURPLE, NO_MENTIONS } from "./ui.js";
const labels={"spruce-log":"Spruce Logs","spruce-plank":"Spruce Planks",stone:"Stone Bricks",chain:"Iron Chains",iron:"Iron Ingots",amethyst:"Amethyst Shards",lantern:"Lanterns"};
const fmt=n=>n.toLocaleString("en-US");
export function foremanLive(snapshot){
  if(!snapshot?.foreman)return null;
  const f=snapshot.foreman;
  const total=f.materials.reduce((s,m)=>s+Math.min(m.current,m.target),0);
  const target=f.materials.reduce((s,m)=>s+m.target,0);
  const funded=f.materials.reduce((s,m)=>s+Math.min(m.current,m.next),0);
  const next=f.materials.reduce((s,m)=>s+m.next,0);
  const fraction=target?total/target:0,fill=Math.min(12,Math.floor(fraction*12));
  const embed=new EmbedBuilder().setTitle("Community Foreman · Live Progress").setColor(GREEN).setDescription("**"+("▰".repeat(fill)+ "▱".repeat(12-fill))+"  "+Math.round(fraction*100)+"%**")
    .addFields({name:"Built phase",value:f.built+" / 5",inline:true},{name:"Unlocked phase",value:f.unlocked+" / 5",inline:true},
      {name:"Required mix funded",value:fmt(total)+" / "+fmt(target),inline:false},
      {name:"Materials",value:f.materials.map(m=>labels[m.key]+": **"+fmt(m.current)+" / "+fmt(m.target)+"**").join("\n")},
      {name:"Next phase",value:f.unlocked===5?"All five phases funded":fmt(funded)+" / "+fmt(next)+" required items matched"},
      {name:"Contribute",value:"Use **/donate** from Eloadoa survival. Construction deployment remains manual."})
    .setTimestamp(new Date(snapshot.generatedAt));
  return {embeds:[embed],allowedMentions:NO_MENTIONS};
}
export function guildLive(snapshot){
  if(snapshot?.guilds==null)return null;
  const list=snapshot.guilds;
  const embed=new EmbedBuilder().setTitle("Eloadoa Guild Leaderboard").setColor(PURPLE)
    .setDescription(list.length?list.slice(0,10).map((g,i)=>"**"+(i+1)+". "+escapeText(g.name)+"**"+(g.tag?" ["+g.tag+"]":"")+"\nLevel "+g.level+" · "+fmt(g.xp)+" XP · "+g.members+" members").join("\n\n"):"No guilds have been established yet.")
    .setFooter({text:list.length+" guilds · Sorted by XP"}).setTimestamp(new Date(snapshot.generatedAt));
  return {embeds:[embed],allowedMentions:NO_MENTIONS};
}

export const PROJECT_MARKER="Eloadoa Foreman · Live board";
export function projectBoardPayload(config,snapshot){
  const result=foremanLive(snapshot)??{embeds:[new EmbedBuilder().setTitle("Community Foreman · Live Progress").setDescription("Waiting for fresh SMP project data.").setColor(0xe0ad42)],allowedMentions:NO_MENTIONS};
  result.embeds[0].setFooter({text:PROJECT_MARKER});return result;
}
export function isProjectBoard(message,botId){
  return message?.author?.id===botId&&message.embeds?.[0]?.footer?.text===PROJECT_MARKER;
}

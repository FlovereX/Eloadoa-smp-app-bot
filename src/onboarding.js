import { EmbedBuilder } from "discord.js";
import { escapeText } from "./text.js";
export function reviewNotice(a){
  const accepted=a.status==="accepted";
  const embed=new EmbedBuilder().setColor(accepted?0x45bb78:0xd65b65)
    .setTitle(accepted?"Eloadoa SMP application accepted":"Eloadoa SMP application update")
    .setDescription(accepted?"Your application has been approved. Staff still need to verify your Minecraft ownership and confirm whitelist access before you can join.":"Your application was not accepted. Contact staff privately if you have questions.")
    .addFields({name:"Next steps",value:"Use /application in the Eloadoa Discord to check your current review status."})
    .setFooter({text:"Eloadoa Network · Review status only"});
  if(!accepted&&a.denyReason)embed.addFields({name:"Reason",value:escapeText(String(a.denyReason).slice(0,500)).slice(0,1024)||"Not provided"});
  const time=Date.parse(a.reapplyAfter);
  if(!accepted&&Number.isFinite(time))embed.addFields({name:"Reapply after",value:`<t:${Math.floor(time/1000)}:F> (<t:${Math.floor(time/1000)}:R>)`});
  return {embeds:[embed],allowedMentions:{parse:[]}};
}
export function informationNotice(a){
  return {embeds:[new EmbedBuilder().setColor(0xe0ad42).setTitle("Eloadoa SMP needs more information")
    .setDescription("Staff have requested more information. Use /application to read the question and /applicationreply to respond privately in the Eloadoa Discord.")
    .addFields({name:"Reference",value:a.id})],allowedMentions:{parse:[]}};
}
// Only grant a cosmetic role. Never grant a role that carries guild permissions or
// an explicit channel override. Manual removals are not reversed within this process.
export function createApprovedRoleSync({config,log=console}){
  const handled=new Set(),retry=new Map();
  let warned=false;
  return async(guild,applications)=>{
    if(!config.approvedRoleId)return;
    const role=await guild.roles.fetch(config.approvedRoleId,{force:true});
    const me=await guild.members.fetchMe();
    const channels=await guild.channels.fetch();
    if(!role||role.managed||role.permissions.bitfield!==0n||role.position>=me.roles.highest.position||!me.permissions.has("ManageRoles")||
      [...channels.values()].some(c=>c?.permissionOverwrites?.cache.has(role.id))){
      if(!warned)log.error("Approved role must be a dedicated cosmetic role below the bot, with no guild permissions or channel overrides.");warned=true;return;
    }
    warned=false;
    const ids=new Set(applications.filter(a=>a.status==="accepted"&&a.discordUserId&&["java","bedrock"].includes(a.edition)).map(a=>a.discordUserId));
    for(const id of handled)if(!ids.has(id))handled.delete(id);
    for(const id of retry.keys())if(!ids.has(id))retry.delete(id);
    let count=0;
    for(const id of ids){
      if(handled.has(id)||(retry.get(id)||0)>Date.now())continue;
      if(count++>=5)break;
      try{
        const member=await guild.members.fetch({user:id,force:true,cache:false});
        if(!member.user.bot&&!member.roles.cache.has(role.id))await member.roles.add(role,"Claimed accepted SMP application; review only");
        handled.add(id);retry.delete(id);
      }catch{retry.set(id,Date.now()+300000);}
    }
  };
}

import crypto from "node:crypto";
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags, SlashCommandBuilder, PermissionsBitField } from "discord.js";
import { hasReviewPermission, privateReviewChannel } from "./review.js";
import { APPLICATION_ID } from "./site-api.js";
import { validUuid } from "./access.js";
const mentions={parse:[]};
export const whitelistCommand=new SlashCommandBuilder().setName("whitelist").setDescription("Staff: manage verified Eloadoa SMP account UUIDs")
  .addSubcommand(s=>s.setName("add").setDescription("Grant a manually verified Minecraft account access").addStringOption(o=>o.setName("uuid").setDescription("Verified Minecraft UUID, not a name").setRequired(true)).addStringOption(o=>o.setName("edition").setDescription("Account UUID type").setRequired(true).addChoices({name:"Java or Java-linked Bedrock",value:"java"},{name:"Unlinked Floodgate Bedrock",value:"bedrock"})).addStringOption(o=>o.setName("application").setDescription("Accepted application reference for an optional welcome DM")))
  .addSubcommand(s=>s.setName("remove").setDescription("Remove an exact Minecraft account UUID").addStringOption(o=>o.setName("uuid").setDescription("Minecraft UUID").setRequired(true)).addStringOption(o=>o.setName("edition").setDescription("Account UUID type").setRequired(true).addChoices({name:"Java or Java-linked Bedrock",value:"java"},{name:"Unlinked Floodgate Bedrock",value:"bedrock"})))
  .addSubcommand(s=>s.setName("check").setDescription("Check exact whitelist membership").addStringOption(o=>o.setName("uuid").setDescription("Minecraft UUID").setRequired(true)).addStringOption(o=>o.setName("edition").setDescription("Account UUID type").setRequired(true).addChoices({name:"Java or Java-linked Bedrock",value:"java"},{name:"Unlinked Floodgate Bedrock",value:"bedrock"}))).toJSON();
export function approvedApplication(a,job){return Boolean(a?.status==="accepted"&&a.discordUserId&&(a.edition===job.edition||(a.edition==="bedrock"&&job.edition==="java")));}
export function accessPermission(i,cfg){
  return Boolean(cfg.accessStaffRoleId&&hasReviewPermission(i,cfg)&&privateReviewChannel(i.channel,cfg)&&
    (i.member.roles?.cache?.has(cfg.accessStaffRoleId)||Array.isArray(i.member.roles)&&i.member.roles.includes(cfg.accessStaffRoleId)));
}
export async function sendWelcome(client,config,current){
  if(!config.notifyApplicants||!current.discordUserId||!config.host)return false;
  const user=await client.users.fetch(current.discordUserId);
  if(user.bot)return false;
  await user.send({embeds:[new EmbedBuilder().setColor(0x45bb78).setTitle("Welcome to Eloadoa SMP").setDescription("Staff confirmed your Minecraft UUID is on the SMP whitelist. Connect through the network hub; other access restrictions may still apply.")
    .addFields({name:current.edition==="bedrock"?"Bedrock Edition":"Java Edition",value:config.host+":"+(current.edition==="bedrock"?config.bedrockPort:config.javaPort)},{name:"Server rules",value:config.site+"/eloadoa-smp/rules"}).setFooter({text:"Eloadoa Network"})],allowedMentions:mentions});
  return true;
}
export function createAccessInteraction({config,queue,api,client,getChannel}){
  const pending=new Map();
  const reply=(i,content)=>i.reply({content,flags:MessageFlags.Ephemeral,allowedMentions:mentions});
  async function authorized(i){if(!queue||!accessPermission(i,config))return false;try{await getChannel();return true;}catch{return false;}}
  async function execute(i,job){
    let app;
    if(job.application){
      try{app=await api.get(job.application);}catch{return i.editReply("Website unavailable. No whitelist change was requested.");}
      if(!approvedApplication(app,job))return i.editReply("Reference must be an accepted, claimed application of the matching edition. No change requested.");
    }
    const result=await queue.submit(job);
    const descriptions={listed:"UUID is on the SMP whitelist.",not_listed:"UUID is not on the SMP whitelist.",offline:"SMP access bridge is not responding. No change requested.",busy:"Another access request is in progress. No change requested.",whitelist_disabled:"Paper whitelist is disabled. No change made.",protected:"Operator account protected; manage it manually.",banned:"Account is banned. No grant made.",failed:"Paper could not confirm the result. Check whitelist before retrying.",expired:"Request expired; check whitelist before retrying.",uncertain:"Paper did not acknowledge the request. Check whitelist before retrying.",audit_failed:"Audit storage failed. Check whitelist and audit storage before retrying.",invalid:"Invalid request."};
    let content=descriptions[result.status]||"Unknown result. Check whitelist.";
    if(result.changed)content+=" Membership changed.";
    if(job.action==="add"&&result.status==="listed"&&result.changed&&app&&config.notifyApplicants){
      try{
        const current=await api.get(job.application);
        if(approvedApplication(current,job)&&current.discordUserId===app.discordUserId&&config.host){
          if(await sendWelcome(client,config,current))content+=" Welcome DM delivered.";
        }
      }catch{content+=" Welcome DM could not be confirmed.";}
    }
    return i.editReply({content,components:[],allowedMentions:mentions});
  }
  return async i=>{
    if(i.isChatInputCommand()&&i.commandName==="whitelist"){
      if(!await authorized(i))return reply(i,"Whitelist access is disabled or restricted to authorized staff in the private review channel.");
      const action=i.options.getSubcommand(),uuid=i.options.getString("uuid",true).trim().toLowerCase(),edition=i.options.getString("edition",true),application=action==="add"?i.options.getString("application")?.trim():undefined;
      if(!validUuid(uuid,edition)||application&&!APPLICATION_ID.test(application))return reply(i,"Enter a valid exact account UUID and, if provided, application reference.");
      const job={action,uuid,edition,application,actor:i.user.id};
      if(action==="check"){await i.deferReply({flags:MessageFlags.Ephemeral});return execute(i,job);}
      for(const [id,p] of pending)if(p.expires<=Date.now())pending.delete(id);
      if(pending.size>=1000)return reply(i,"Too many pending confirmations.");
      const id=crypto.randomBytes(16).toString("hex");pending.set(id,{job,expires:Date.now()+60000});
      return i.reply({content:"Confirm "+action+" for exact UUID `"+uuid+"` on Eloadoa SMP only. By confirming an add, you attest that staff independently verified Minecraft ownership. Discord claim alone is not proof."+ (application?"\nApplication: "+application:""),components:[new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId("access_yes_"+id).setStyle(action==="remove"?ButtonStyle.Danger:ButtonStyle.Success).setLabel("Confirm "+action),new ButtonBuilder().setCustomId("access_no_"+id).setStyle(ButtonStyle.Secondary).setLabel("Cancel"))],flags:MessageFlags.Ephemeral,allowedMentions:mentions});
    }
    const match=i.isButton()&&/^access_(yes|no)_([0-9a-f]{32})$/.exec(i.customId);
    if(!match)return;
    const p=pending.get(match[2]);
    if(!p||p.job.actor!==i.user.id||p.expires<=Date.now()||!await authorized(i))return reply(i,"Confirmation expired or unauthorized. No new request.");
    if(pending.get(match[2])!==p)return reply(i,"Confirmation already used.");
    pending.delete(match[2]);
    await i.update({content:match[1]==="yes"?"Waiting for SMP acknowledgement...":"Cancelled. No change requested.",components:[],allowedMentions:mentions});
    if(match[1]==="yes")return execute(i,p.job);
  };
}

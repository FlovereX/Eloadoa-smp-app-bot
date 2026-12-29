import test from "node:test";
import assert from "node:assert/strict";
import { PermissionsBitField } from "discord.js";
import { TERMS_URL, PRIVACY_URL, policyPayload, myDataPayload, privacyReviewChannel, requestPayload, parsePrivacyAction, privacyMessageId, createPrivacyRequests } from "../src/privacy.js";
import { slashCommands } from "../src/ui.js";

const guildId="123456789012345678",channelId="234567890123456789",staffRoleId="345678901234567890",bot="456789012345678901",user="567890123456789012",other="678901234567890123",msgId="789012345678901234";
const req="ab".repeat(12);
const config={guildId,channelId,staffRoleId,site:"https://example.org"};
const f=PermissionsBitField.Flags;
const perms=(...flags)=>new PermissionsBitField(flags);
const staff={id:staffRoleId,permissions:perms(f.ManageGuild)};
const botRole={id:other,permissions:perms(),tags:{botId:bot}};
const nonstaff={id:user,permissions:perms()};
const roleMap=new Map([[staff.id,staff],[botRole.id,botRole],[nonstaff.id,nonstaff]]);
function mockChannel(overwrites=[], extras={}) {
  return {id:channelId,guild:{id:guildId,roles:{everyone:{},cache:roleMap}},permissionsFor:()=>perms(),isTextBased:()=>true,isThread:()=>false,
    permissionOverwrites:{cache:new Map(overwrites.map(o=>[o.id,o]))},...extras};
}
const allowRole=id=>({id,type:0,allow:perms(f.ViewChannel)});
const allowMember=id=>({id,type:1,allow:perms(f.ViewChannel)});
const card={id:msgId,author:{id:bot},embeds:[{footer:{text:"Privacy request: "+req}}]};
function reviewer(channel=mockChannel(),message=card){return {guildId,channelId,channel,message,member:{roles:[staffRoleId]},memberPermissions:perms()};}
test("five new slash commands, datarequest constrained to type and confirmation without free text",()=>{
  const names=slashCommands.map(c=>c.name);
  for(const k of ["terms","privacy","support","mydata","datarequest"])assert.ok(names.includes(k));
  assert.equal(new Set(names).size,names.length);
  const c=slashCommands.find(c=>c.name==="datarequest");
  assert.deepEqual(c.options.map(o=>o.name),["type","confirm"]);
  assert.deepEqual(c.options[0].choices.map(o=>o.value),["access","correction","deletion"]);
  assert.ok(c.options.every(o=>o.required));
  for(const [cmd,url] of [["terms",TERMS_URL],["privacy",PRIVACY_URL],["support",PRIVACY_URL]]) {
    const p=policyPayload(cmd,config);
    assert.ok(p.components[0].toJSON().components.some(b=>b.url===url));
    assert.deepEqual(p.allowedMentions.parse,[]);
  }
});
test("mydata looks up only invoking account; no unverified website matches; unavailable link is distinct",()=>{
  const calls=[];
  const account={name:"JavaPlayer",uuid:"00000000-0000-4000-8000-000000000001",linkedAt:1700000000000};
  const payload=myDataPayload(user,{get:id=>(calls.push(id),account)});
  const json=payload.embeds[0].toJSON();
  assert.deepEqual(calls,[user]);assert.ok(json.fields.some(f=>f.value===account.uuid));
  assert.ok(json.fields.some(f=>f.value===user));
  assert.match(myDataPayload(user,null).embeds[0].toJSON().fields[1].value,/not available/);
  assert.match(myDataPayload(user,{get:()=>null}).embeds[0].toJSON().fields[1].value,/No active link/);
  assert.throws(()=>myDataPayload("invalid",null));
});
test("privacy channel denies public, unexpected role/member grants, wrong guild, and unknown roles",()=>{
  assert.equal(privacyReviewChannel(mockChannel([allowRole(staffRoleId),allowRole(other),allowMember(bot)]),config,bot),true);
  for(const ch of [mockChannel([allowRole(user)]),mockChannel([allowMember(user)]),mockChannel([allowRole(guildId)]),mockChannel([allowRole("unknown")]),mockChannel([], {permissionsFor:()=>perms(f.ViewChannel)}),mockChannel([],{id:"wrong"}),mockChannel([],{isThread:()=>true})]) {
    assert.equal(privacyReviewChannel(ch,config,bot),false);
  }
  assert.equal(privacyReviewChannel(mockChannel([allowRole(staffRoleId)]),{...config,staffRoleId:undefined},bot),true);
});
test("confirmed privacy requests send only minimal fields; no local persistence or free text; cooldown and global bound",async()=>{
  const sends=[];
  let clock=1700000000000;
  const channel=mockChannel([],{send:async p=>sends.push(p)});
  const service=createPrivacyRequests({config,botId:()=>bot,getChannel:async()=>channel,now:()=>clock,random:()=>req});
  assert.equal((await service.submit({userId:user,kind:"deletion",confirmed:false})).kind,"cancelled");
  assert.equal((await service.submit({userId:user,kind:"bad",confirmed:true})).kind,"invalid");
  const result=await service.submit({userId:user,kind:"deletion",confirmed:true,notes:"private free text"});
  assert.deepEqual(result,{kind:"submitted",requestId:req});
  assert.equal(sends.length,1);
  const body=JSON.stringify(sends[0].embeds[0].toJSON());
  assert.ok(body.includes(user));assert.ok(body.includes(req));assert.equal(body.includes("private free text"),false);
  assert.deepEqual(sends[0].allowedMentions.parse,[]);
  assert.equal((await service.submit({userId:user,kind:"access",confirmed:true})).kind,"rate");
  clock+=600001;
  assert.equal((await service.submit({userId:user,kind:"access",confirmed:true})).kind,"submitted");
  for(let i=0;i<14;i++)assert.equal((await service.submit({userId:String(100000000000000000n+BigInt(i)),kind:"access",confirmed:true})).kind,"submitted");
  assert.equal((await service.submit({userId:"222222222222222222",kind:"access",confirmed:true})).kind,"rate");
});
test("unsafe channel fails closed; ambiguous send never retries and does not claim success",async()=>{
  let sends=0;
  const unsafe=mockChannel([allowRole(user)],{send:async()=>sends++});
  const safe=mockChannel([],{send:async()=>{sends++;throw new Error("timeout");}});
  let channel=unsafe;
  const service=createPrivacyRequests({config,botId:()=>bot,getChannel:async()=>channel,random:()=>req});
  assert.equal((await service.submit({userId:user,kind:"access",confirmed:true})).kind,"unavailable");assert.equal(sends,0);
  channel=safe;
  assert.equal((await service.submit({userId:user,kind:"access",confirmed:true})).kind,"uncertain");assert.equal(sends,1);
  assert.equal((await service.submit({userId:user,kind:"access",confirmed:true})).kind,"rate");assert.equal(sends,1);
});
test("handled button will only remove a fresh, bot-owned request card in restricted staff channel",async()=>{
  assert.equal(parsePrivacyAction("privacy_close_"+req),req);
  assert.equal(parsePrivacyAction("smp_accept_"+req),null);
  assert.equal(privacyMessageId({...card,author:{id:user}},bot),null);
  assert.equal(privacyMessageId({...card,embeds:[{footer:{text:"Application ID: "+req}}]},bot),null);
  let deletes=0, current={...card,delete:async()=>deletes++};
  const channel=mockChannel([],{messages:{fetch:async()=>current}});
  const service=createPrivacyRequests({config,botId:()=>bot,getChannel:async()=>channel});
  assert.equal((await service.close({...reviewer(channel),member:{roles:[]}},req)).kind,"forbidden");
  assert.equal((await service.close(reviewer(mockChannel([allowRole(user)])),req)).kind,"forbidden");
  assert.equal((await service.close(reviewer(channel,{...card,author:{id:user}}),req)).kind,"invalid");
  current={...card,embeds:[]};
  assert.equal((await service.close(reviewer(channel),req)).kind,"invalid");
  current={...card,delete:async()=>deletes++};
  assert.equal((await service.close(reviewer(channel),req)).kind,"removed");assert.equal(deletes,1);
});
test("request buttons use a random reference rather than embedding personal data",()=>{
  const button=requestPayload(req,user,"correction").components[0].toJSON().components[0];
  assert.equal(button.custom_id,"privacy_close_"+req);assert.ok(!button.custom_id.includes(user));
});

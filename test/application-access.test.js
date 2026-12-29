import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createGrantStore, createApplicationAccess, createApplicationAccessInteraction, linkedTarget } from "../src/application-access.js";
import { reviewPayload } from "../src/ui.js";
const id="00000000-0000-4000-8000-000000000001", uuid="10000000-0000-4000-8000-000000000001", other="20000000-0000-4000-8000-000000000002";
const discordId="123456789012345678",staff="223456789012345678";
function fixture(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"eloadoa-card-"));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const file=path.join(dir,"access.json"),store=createGrantStore(file),jobs=[],notices=[];
  let a={id,status:"accepted",discordUserId:discordId,edition:"java",minecraftUsername:"Player123"};
  let link={discordId,name:"Player123",uuid,linkedAt:1000};
  let result={status:"listed",changed:true};
  const links={get:who=>who===discordId?link:null},api={get:async key=>key===id?a:null};
  const svc=createApplicationAccess({queue:{submit:async job=>{jobs.push(job);return result;}},api,links,store,notify:async app=>{notices.push(app.discordUserId);return true;},now:()=>1700000000000});
  return {file,store,api,links,svc,jobs,notices,get a(){return a;},set a(v){a=v;},get link(){return link;},set link(v){link=v;},set result(v){result=v;}};
}
test("accepted claimed exact link shows controls without automatic access",async t=>{
  const f=fixture(t),view=f.svc.view(f.a),card=reviewPayload(f.a,{},undefined,view);
  assert.ok(view.grant);assert.ok(!view.revoke);assert.ok(view.refresh);assert.equal(f.jobs.length,0);
  assert.deepEqual(card.components[1].toJSON().components.map(b=>[b.label,b.disabled]),[["Grant Access",false],["Refresh Status",false],["Revoke Access",true]]);
  const target=linkedTarget(f.a,f.links);
  assert.equal(target.uuid,uuid);assert.equal(target.discordId,discordId);
  assert.equal(linkedTarget({...f.a,status:"pending"},f.links),null);
  assert.equal(linkedTarget({...f.a,discordUserId:null},f.links),null);
  assert.equal(linkedTarget({...f.a,discordUserId:staff},f.links),null);
  f.a={...f.a,minecraftUsername:"OtherPlayer"};
  assert.ok(!f.svc.view(f.a).grant);
  assert.match((await f.svc.perform(id,"add",target,staff)).content,/differs/);assert.equal(f.jobs.length,0);
});
test("confirmation rechecks exact linked target, website acceptance and original claim",async t=>{
  const f=fixture(t),p=await f.svc.prepare(id,"add");
  f.link={...f.link,uuid:other,linkedAt:2000};
  assert.match((await f.svc.perform(id,"add",p.target,staff)).content,/changed/);
  f.link={...f.link,uuid,linkedAt:1000};f.a={...f.a,status:"denied"};
  assert.match((await f.svc.perform(id,"add",p.target,staff)).content,/accepted/);
  assert.equal(f.jobs.length,0);
});
test("confirmed grant records original UUID, sends welcome, and revoke ignores replacement link",async t=>{
  const f=fixture(t),p=await f.svc.prepare(id,"add");
  assert.match((await f.svc.perform(id,"add",p.target,staff)).content,/Welcome DM delivered/);
  assert.equal(f.jobs[0].uuid,uuid);assert.equal(f.store.get(id).state,"granted");assert.deepEqual(f.notices,[discordId]);
  assert.equal(createGrantStore(f.file).get(id).uuid,uuid);
  f.link={...f.link,uuid:other,linkedAt:2000};
  assert.ok(f.svc.view(f.a).revoke);assert.ok(!f.svc.view(f.a).grant);
  const revoke=await f.svc.prepare(id,"remove");assert.equal(revoke.target.uuid,uuid);
  f.result={status:"not_listed",changed:true};
  await f.svc.perform(id,"remove",revoke.target,staff);
  assert.equal(f.jobs[1].uuid,uuid);assert.equal(f.store.get(id),null);assert.equal(f.notices.length,1);
});
test("already-listed account is not adopted and lost acknowledgement is not guessed",async t=>{
  const f=fixture(t),p=await f.svc.prepare(id,"add");
  f.result={status:"listed",changed:false};
  assert.match((await f.svc.perform(id,"add",p.target,staff)).content,/Already listed/);
  assert.equal(f.store.get(id),null);assert.equal(f.notices.length,0);
  f.result={status:"uncertain"};
  await f.svc.perform(id,"add",p.target,staff);
  assert.equal(f.store.get(id).state,"uncertain");assert.ok(!f.svc.view(f.a).revoke);assert.ok(!f.svc.view(f.a).grant);
  f.result={status:"listed",changed:false};await f.svc.perform(id,"check",null,staff);
  assert.equal(f.store.get(id).state,"uncertain");assert.match(f.svc.view(f.a).access,/manual/);
  f.result={status:"not_listed",changed:false};await f.svc.perform(id,"check",null,staff);
  assert.equal(f.store.get(id),null);assert.ok(f.svc.view(f.a).grant);
});
test("restart treats unfinished reservation as uncertain and rejects a duplicate target",async t=>{
  const f=fixture(t),target=linkedTarget(f.a,f.links);
  f.store.set({...target,state:"pending"});
  assert.equal(createGrantStore(f.file).get(id).state,"uncertain");
  assert.throws(()=>f.store.set({...target,application:"00000000-0000-4000-8000-000000000002",state:"granted"}));
  assert.throws(()=>f.store.set({...target,uuid:other,state:"granted"}));
});
test("unlinked and mismatched edition cannot grant; linked Bedrock UUID supported",t=>{
  const f=fixture(t);
  f.link=null;assert.equal(linkedTarget(f.a,f.links),null);
  f.link={discordId,name:".BedrockPlayer",uuid:"00000000-0000-0000-0009-01f000000001",linkedAt:1000};
  assert.equal(linkedTarget(f.a,f.links),null);
  assert.equal(linkedTarget({...f.a,edition:"bedrock"},f.links).edition,"bedrock");
  f.link={...f.link,uuid,name:"JavaPlayer"};
  assert.equal(linkedTarget({...f.a,edition:"bedrock"},f.links).edition,"java");
});
test("card buttons enforce staff, original card, one-time actor-bound confirmation",async t=>{
  const f=fixture(t);
  const cfg={guildId:"333333333333333333",channelId:"444444444444444444",staffRoleId:"555555555555555555",accessStaffRoleId:"666666666666666666"};
  const botId="777777777777777777",cardId="888888888888888888";
  const card={id:cardId,author:{id:botId},embeds:[{footer:{text:"Application ID: "+id}}],edit:async()=>{}};
  const channel={id:cfg.channelId,guild:{id:cfg.guildId,roles:{everyone:{}}},isTextBased:()=>true,isThread:()=>false,permissionsFor:()=>({has:()=>false}),messages:{fetch:async message=>message.message===cardId&&message.force===true?card:null}};
  const handler=createApplicationAccessInteraction({config:cfg,service:f.svc,client:{user:{id:botId}},getChannel:async()=>channel,render:()=>({})});
  function interaction(customId,user=staff,roles=[cfg.staffRoleId,cfg.accessStaffRoleId],message=card){
    return {customId,user:{id:user},member:{roles},guildId:cfg.guildId,channelId:cfg.channelId,channel,message,deferReply:async()=>{},editReply:async function(p){this.payload=p;}};
  }
  const denied=interaction("appaccess_add_"+id,staff,[]);await handler(denied);assert.match(denied.payload.content,/restricted/);
  const forged=interaction("appaccess_add_"+id,staff,[cfg.staffRoleId,cfg.accessStaffRoleId],{...card,author:{id:staff}});await handler(forged);assert.match(forged.payload.content,/original/);
  const click=interaction("appaccess_add_"+id);await handler(click);assert.equal(f.jobs.length,0);
  const confirm=click.payload.components[0].toJSON().components[0].custom_id;
  const stolen=interaction(confirm,discordId);await handler(stolen);assert.match(stolen.payload.content,/unauthorized/);
  const yes=interaction(confirm);await handler(yes);assert.equal(f.jobs.length,1);
  const replay=interaction(confirm);await handler(replay);assert.match(replay.payload.content,/expired/);assert.equal(f.jobs.length,1);
});

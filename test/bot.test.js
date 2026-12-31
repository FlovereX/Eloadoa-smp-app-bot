import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import { PermissionsBitField } from "discord.js";
import { loadConfig } from "../src/config.js";
import { createSiteApi } from "../src/site-api.js";
import { loadState, saveState } from "../src/state.js";
import { varInt, readVarInt, parseStatus, pingMinecraft, createStatusService } from "../src/minecraft.js";
import { hasReviewPermission, privateReviewChannel, applicationMessageId, parseReviewAction, createReviewService } from "../src/review.js";
import { createPoller } from "../src/poller.js";
import { reviewPayload, queuePayload, publicCommand, denyModal, slashCommands, clip } from "../src/ui.js";

const id = "00000000-0000-4000-8000-000000000001";
const id2 = "00000000-0000-4000-8000-000000000002";
const guildId = "123456789012345678";
const channelId = "234567890123456789";
const staffRoleId = "345678901234567890";
const botId = "456789012345678901";
const msgId = "567890123456789012";
const env = { DISCORD_BOT_TOKEN:"test", SMP_BOT_API_KEY:"local-test", SMP_BOT_GUILD_ID:guildId, SMP_BOT_CHANNEL_ID:channelId, SMP_SERVER_IP:"example.org:6868" };
const config = loadConfig(env);
const enabled = { ...config, javaAcceptance: true };
const app = { id, status: "pending", edition: "java", minecraftUsername: "JavaPlayer", discordUsername: "example", reason: "I enjoy building.", age: 20 };
const mockInteraction = { guildId, channelId, member: { roles: { cache: new Set([staffRoleId]) } }, memberPermissions: new PermissionsBitField(PermissionsBitField.Flags.ManageGuild) };
const message = { id:msgId, author:{id:botId}, embeds:[{footer:{text:"Application ID: "+id}}] };

test("config preserves existing host:port env and defaults to Bedrock port and safe acceptance", () => {
  assert.equal(config.host, "example.org");
  assert.equal(config.javaPort, 6868);
  assert.equal(config.bedrockPort, 19132);
  assert.equal(config.javaAcceptance, false);
  assert.equal(loadConfig({...env,SMP_JAVA_PORT:"25565"}).javaPort,25565);
  assert.throws(()=>loadConfig({...env,SMP_ENABLE_JAVA_ACCEPTANCE:"true"}),/no longer supported/);
});
test("invalid secret, origin, host, port, role and polling values are rejected", () => {
  for (const override of [
    {SMP_BOT_API_KEY:""}, {SMP_SITE_BASE_URL:"http://example.org"}, {SMP_SITE_BASE_URL:"https://example.org/path"},
    {SMP_SERVER_IP:"abc\n/path"}, {SMP_JAVA_PORT:"65536"}, {SMP_BOT_STAFF_ROLE_ID:"abc"}, {SMP_POLL_INTERVAL_MS:"1"}
  ]) assert.throws(() => loadConfig({...env,...override}));
});
test("state migration and restart preserve IDs and message references", () => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"eloadoa-bot-"));
  try {
    const file=path.join(dir,"state.json");
    assert.equal(loadState(file).size,0);
    fs.writeFileSync(file,JSON.stringify([id]));
    const state=loadState(file);
    assert.deepEqual(state.get(id),{messageId:null,status:"legacy"});
    state.set(id2,{messageId:msgId,status:"pending"});saveState(file,state);
    assert.deepEqual(loadState(file),state);
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    fs.writeFileSync(file,"{bad");
    assert.throws(()=>loadState(file),/restore the backup/);
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
});
test("review checks expected channel, guild, staff role, fallback permission", () => {
  assert.equal(hasReviewPermission(mockInteraction,{...config,staffRoleId}),true);
  assert.equal(hasReviewPermission({...mockInteraction,channelId:"other"},{...config,staffRoleId}),false);
  assert.equal(hasReviewPermission({...mockInteraction,guildId:"other"},config),false);
  assert.equal(hasReviewPermission({...mockInteraction,member:{roles:[]}},{...config,staffRoleId}),false);
  assert.equal(hasReviewPermission({...mockInteraction,member:{roles:[staffRoleId]}},{...config,staffRoleId}),true);
  assert.equal(hasReviewPermission(mockInteraction,config),true);
  assert.equal(hasReviewPermission({...mockInteraction,memberPermissions:new PermissionsBitField()},config),false);
});
test("private review channel must deny everyone and belong to the configured guild", () => {
  const channel={guild:{id:guildId,roles:{everyone:{}}},id:channelId,isTextBased:()=>true,isThread:()=>false,permissionsFor:()=>new PermissionsBitField()};
  assert.equal(privateReviewChannel(channel,config),true);
  assert.equal(privateReviewChannel({...channel,permissionsFor:()=>new PermissionsBitField(PermissionsBitField.Flags.ViewChannel)},config),false);
  assert.equal(privateReviewChannel({...channel,isThread:()=>true},config),false);
  assert.equal(privateReviewChannel({...channel,id:"other"},config),false);
});
test("legacy review buttons and modals are understood; unrelated messages and IDs are rejected", () => {
  for (const action of ["accept","deny","deny_reason"]) assert.deepEqual(parseReviewAction("smp_"+action+"_"+id),{action,id});
  assert.equal(parseReviewAction("smp_accept_bad"),null);
  assert.equal(applicationMessageId(message,botId),id);
  assert.equal(applicationMessageId(message,"somebody"),null);
  assert.equal(applicationMessageId({...message,embeds:[]},botId),null);
  assert.equal(denyModal(id).toJSON().custom_id,"smp_deny_reason_"+id);
});
test("site adapter uses exact authorized endpoints, timeout and validates responses", async () => {
  const calls=[];
  const api=createSiteApi(config,async(url,opts)=>{
    calls.push({url,opts});
    const body=opts.body?JSON.parse(opts.body):null;
    const data=body?{kind:"success",application:{...app,status:body.status}}:url.includes("?id=")?app:[app];
    return new Response(JSON.stringify(data));
  });
  assert.deepEqual(await api.list(),[app]);
  assert.deepEqual(await api.get(id),app);
  assert.equal((await api.update(id,"denied","reason",staffRoleId)).application.status,"denied");
  assert.equal(calls[0].opts.redirect,"error");
  assert.ok(calls[0].opts.signal instanceof AbortSignal);
  assert.equal(calls[0].opts.headers.Authorization,"Bearer local-test");
  assert.deepEqual(JSON.parse(calls[2].opts.body),{action:"review", userId:staffRoleId,id,status:"denied",denyReason:"reason"});
  const bad=createSiteApi(config,async()=>new Response(JSON.stringify({...app,id:id2})));
  await assert.rejects(bad.get(id),/Wrong application ID/);
  await assert.rejects(bad.update(id,"accepted",undefined,staffRoleId),/confirm/);
  const failed=createSiteApi(config,async()=>new Response("do not log this body",{status:403}));
  await assert.rejects(failed.list(),/HTTP 403/);
});
test("Java and Bedrock review-only acceptance works; cracked and invalid Java are blocked", async () => {
  let mutations=0;
  for(const application of [app,{...app,edition:"bedrock"},{...app,edition:"cracked"},{...app,minecraftUsername:"bad name"}]) {
    const service=createReviewService({get:async()=>application,update:async(id,status)=>{mutations++;return {kind:"success",application:{...application,status}};}},config);
    assert.equal((await service.decide(id,"accepted",undefined,staffRoleId)).kind, ["cracked"].includes(application.edition)||application.minecraftUsername==="bad name"?"blocked":"success");
  }
  assert.equal(mutations,2);
});
test("same-application concurrent decisions and already resolved records cannot mutate twice", async () => {
  let current={...app}, calls=0, finish;
  const wait=new Promise(resolve=>{finish=resolve;});
  const service=createReviewService({
    get:async()=>current,
    update:async(id,status)=>{calls++;await wait;current={...current,status};return {kind:"success",application:current};}
  },enabled);
  const first=service.decide(id,"accepted");
  assert.equal((await service.decide(id,"denied")).kind,"busy");
  finish();
  assert.equal((await first).kind,"success");
  assert.equal((await service.decide(id,"denied")).kind,"already");
  assert.equal(calls,1);
});
test("ambiguous website write doesn't retry or send a false success", async () => {
  let current={...app}, calls=0;
  const service=createReviewService({
    get:async()=>current,update:async()=>{calls++;current={...app,status:"denied"};throw new Error("timeout");}
  },config);
  const result=await service.decide(id,"denied");
  assert.equal(result.kind,"uncertain");
  assert.equal(result.application.status,"denied");
  assert.equal(calls,1);
});
test("all review embeds obey Discord text limits even for long input; pending and decided controls correct", () => {
  const huge="🧱**".repeat(4000);
  const a={...app,minecraftUsername:huge,discordUsername:huge,reason:huge,experience:huge,message:huge,howHeard:huge,denyReason:huge,status:"denied"};
  const payload=reviewPayload(a,config,"Moderator");
  const json=payload.embeds[0].toJSON();
  assert.ok(json.fields.every(f=>f.value.length<=1024 && f.value.length>0));
  assert.ok(json.fields.reduce((n,f)=>n+f.name.length+f.value.length,0)+json.title.length+json.footer.text.length<6000);
  assert.ok(payload.components[0].toJSON().components.every(b=>b.disabled));
  assert.equal(reviewPayload(app,enabled).components[0].toJSON().components[0].disabled,false);
  assert.equal(reviewPayload({...app,edition:"bedrock"},enabled).components[0].toJSON().components[0].disabled,false);
  assert.equal(reviewPayload(app,config).components[0].toJSON().components[0].disabled,false);
  assert.equal(clip("abc",3),"abc");
  assert.deepEqual(payload.allowedMentions.parse,[]);
});
test("every new Discord command produces serializable embeds with correct guide and status", () => {
  assert.equal(slashCommands.length,22);
  for (const command of slashCommands) {
    const payload=command.name==="applications"?queuePayload([app]):publicCommand(command.name,config,{reachable:true,online:4,max:20,latency:100});
    assert.ok(payload.embeds[0].toJSON().title);
    for(const row of payload.components||[]) assert.ok(row.toJSON().components.length);
  }
  assert.ok(publicCommand("connect",config).embeds[0].toJSON().fields.some(f=>f.value.includes("19132")));
  assert.ok(publicCommand("status",config,{reachable:false}).embeds[0].toJSON().description.includes("does not prove"));
});
function frame(status) {
  const body=Buffer.from(JSON.stringify(status));
  const payload=Buffer.concat([varInt(0),varInt(body.length),body]);
  return Buffer.concat([varInt(payload.length),payload]);
}
test("Minecraft status codec supports fragmented reads, rejects oversized and malformed responses", () => {
  for (const n of [-1,0,127,128,65535]) assert.equal(readVarInt(varInt(n)).value,n);
  const bytes=frame({players:{online:7,max:20},version:{name:"Paper"}});
  for(let i=0;i<bytes.length;i++) assert.equal(parseStatus(bytes.subarray(0,i)),null);
  assert.deepEqual(parseStatus(bytes),{online:7,max:20,version:"Paper"});
  assert.throws(()=>parseStatus(varInt(300000)),/size/);
  assert.throws(()=>readVarInt(Buffer.from([255,255,255,255,255])),/Invalid/);
});
test("actual local TCP status exchange handles a split response", async () => {
  const server=net.createServer(socket=>socket.once("data",()=>{
    const bytes=frame({players:{online:2,max:20}});
    socket.write(bytes.subarray(0,4));
    setTimeout(()=>socket.end(bytes.subarray(4)),8);
  }));
  try {
    await new Promise((resolve,reject)=>server.listen(0,"127.0.0.1",resolve).once("error",reject));
    const result=await pingMinecraft("127.0.0.1",server.address().port,1000);
    assert.equal(result.online,2);
  } finally {await new Promise(resolve=>server.close(resolve));}
});
test("status service coalesces requests, caches and reports unreachable", async () => {
  let calls=0,clock=0;
  const status=createStatusService(config,async()=>{calls++;if(calls===2)throw new Error("offline");return {online:1,max:20,latency:4};},()=>clock);
  const [a,b]=await Promise.all([status(),status()]);
  assert.equal(a.reachable,true);assert.deepEqual(a,b);assert.equal(calls,1);
  await status();assert.equal(calls,1);
  clock=16000;assert.equal((await status()).reachable,false);assert.equal(calls,2);
});
function fakeChannel() {
  const cards=new Map();let sends=0, edits=0, historyCalls=0;
  function card(payload,messageId=msgId) {
    return {id:messageId,author:{id:botId},embeds:payload.embeds.map(e=>e.toJSON()),
      async edit(p){edits++;this.embeds=(p.embeds||[]).map(e=>e.toJSON());this.last=p;return this;}};
  }
  const channel={cards,card,get sends(){return sends;},get edits(){return edits;},get historyCalls(){return historyCalls;},
    messages:{async fetch(arg){if(typeof arg==="object"&&!arg.message){historyCalls++;return cards;}if(arg?.message)arg=arg.message;if(!cards.has(arg))throw Object.assign(new Error("not found"),{code:10008});return cards.get(arg);}},
    async send(payload){sends++;const m=card(payload,String(BigInt(msgId)+BigInt(sends)));cards.set(m.id,m);return m;}};
  return channel;
}
test("polling posts once, retains existing card, reconciles external decision and redacts deleted records", async () => {
  let applications=[app];const channel=fakeChannel(),state=new Map();
  const poller=createPoller({api:{list:async()=>applications},getChannel:async()=>channel,botId:()=>botId,state,persist:()=>{},config});
  await poller.poll();await poller.poll();
  assert.equal(channel.sends,1);assert.equal(state.get(id).status,"pending");
  applications=[{...app,status:"denied"}];await poller.poll();
  assert.equal(state.get(id).status,"denied");
  applications=[];await poller.poll();
  assert.equal(state.get(id).status,"removed");
  assert.equal(channel.cards.get(state.get(id).messageId).embeds.length,0);
});
test("polling recovers a message after a crash and never reposts unfindable legacy IDs", async () => {
  const channel=fakeChannel(),state=new Map([[id2,{messageId:null,status:"legacy"}]]);
  const original=channel.card(reviewPayload(app,config));channel.cards.set(msgId,original);
  const poller=createPoller({api:{list:async()=>[app,{...app,id:id2}]},getChannel:async()=>channel,botId:()=>botId,state,persist:()=>{},config});
  await poller.poll();
  assert.equal(channel.sends,0);
  assert.deepEqual(state.get(id),{messageId:msgId,status:"pending"});
  assert.equal(state.get(id2).status,"legacy");
});
test("overlapping polls do not issue duplicate list requests", async () => {
  let finish,calls=0;const wait=new Promise(r=>{finish=r;});
  const channel=fakeChannel();
  const poller=createPoller({api:{list:async()=>{calls++;await wait;return [app];}},getChannel:async()=>channel,botId:()=>botId,state:new Map(),persist:()=>{},config});
  const first=poller.poll();await poller.poll();finish();await first;
  assert.equal(calls,1);
  assert.equal(channel.sends,1);
});
test("failed posting reservation blocks send and a failed final state write recovers without duplication", async () => {
  const channel=fakeChannel(),state=new Map();
  let stage="reserve";
  const poller=createPoller({api:{list:async()=>[app]},getChannel:async()=>channel,botId:()=>botId,state,persist:()=>{
    if(stage==="reserve"||(stage==="final"&&state.get(id)?.messageId))throw new Error("disk full");
  },config,log:{error(){},info(){}}});
  await poller.poll();
  assert.equal(channel.sends,0);
  assert.equal(state.has(id),false);
  stage="final";
  await poller.poll();
  assert.equal(channel.sends,1);
  assert.deepEqual(state.get(id),{messageId:null,status:"posting"});
  stage="ok";
  await poller.poll();
  assert.equal(channel.sends,1);
  assert.equal(state.get(id).status,"pending");
});

test("existing pending cards get refreshed on restart for review-only acceptance", async () => {
  const channel=fakeChannel(),state=new Map([[id,{messageId:msgId,status:"pending"}]]);
  const original=channel.card(reviewPayload(app,config));channel.cards.set(msgId,original);
  const poller=createPoller({api:{list:async()=>[app]},getChannel:async()=>channel,botId:()=>botId,state,persist:()=>{},config:enabled});
  await poller.poll();
  assert.equal(channel.sends,0);
  assert.equal(channel.edits,1);
  assert.equal(original.last.components[0].toJSON().components[0].disabled,false);
});

test("claim and status use Discord ID, one-time code, and POST; an old website cannot fall back to unsafe PUT", async()=>{
 const calls=[];const code="a".repeat(32);
 const api=createSiteApi(config,async(url,opts)=>{
   const body=JSON.parse(opts.body);calls.push({url,method:opts.method,body});
   return new Response(JSON.stringify(body.action==="claim"?{kind:"claimed",application:app}:{applications:[app]}));
 });
 assert.equal((await api.claim(staffRoleId,code)).kind,"claimed");
 assert.deepEqual(await api.own(staffRoleId),[app]);
 assert.ok(calls.every(c=>c.url.endsWith("/api/smp-applications/discord")&&c.method==="POST"&&c.body.userId===staffRoleId));
 await assert.rejects(api.claim(staffRoleId,"bad"),/Invalid claim/);
 await assert.rejects(api.own("somebody"),/Invalid Discord ID/);
 let attempts=0;
 const old=createSiteApi(config,async(url,opts)=>{attempts++;assert.equal(opts.method,"POST");return new Response("not found",{status:404});});
 await assert.rejects(old.update(id,"accepted",undefined,staffRoleId),/404/);assert.equal(attempts,1);
});
test("claim changes update pending card; decisions notify claimed IDs only once",async()=>{
 const channel=fakeChannel(),state=new Map(),notices=[];
 let applications=[app];
 const poller=createPoller({api:{list:async()=>applications},getChannel:async()=>channel,botId:()=>botId,state,persist:()=>{},config:{...config,notifyApplicants:true},notify:async a=>notices.push(a.discordUserId)});
 await poller.poll();applications=[{...app,discordUserId:staffRoleId}];await poller.poll();
 assert.ok(channel.cards.get(state.get(id).messageId).embeds[0].fields.some(f=>f.value.includes(staffRoleId)));
 applications=[{...applications[0],status:"accepted"}];await poller.poll();await poller.poll();assert.deepEqual(notices,[staffRoleId]);
 applications.push({...app,id:id2});await poller.poll();applications[1]={...applications[1],status:"denied"};await poller.poll();assert.deepEqual(notices,[staffRoleId]);
});

test("accepted review cards upgrade in place and reconcile a new verified link without a website change",async()=>{
  const a={...app,status:"accepted",discordUserId:staffRoleId};
  const channel=fakeChannel(),state=new Map([[id,{messageId:msgId,status:"accepted"}]]);
  const original=channel.card(reviewPayload(a,config));channel.cards.set(msgId,original);
  let linked=false;
  const accessView=()=>({link:linked?"Verified link":"No link",access:"Not checked",grant:linked,revoke:false,refresh:linked});
  const p=createPoller({api:{list:async()=>[a]},getChannel:async()=>channel,botId:()=>botId,state,persist:()=>{},config,accessView});
  await p.poll();assert.equal(channel.sends,0);assert.equal(channel.edits,1);
  assert.equal(original.last.components[1].toJSON().components[0].disabled,true);
  linked=true;await p.poll();assert.equal(channel.edits,2);
  assert.equal(original.last.components[1].toJSON().components[0].disabled,false);
  await p.poll();assert.equal(channel.edits,2);
});

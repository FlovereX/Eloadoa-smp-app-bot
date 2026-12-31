import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createSnapshots,validateSnapshot } from "../src/bridge.js";
import { validateMaintenance } from "../src/maintenance-schema.js";
import { createMaintenanceMonitor,maintenanceLabel,NOTICE_LINGER_MS,isLegacyMaintenanceNotice,createLegacyMaintenanceCleanup } from "../src/maintenance.js";
import { networkStatusPayload,STATUS_MARKER } from "../src/network-status.js";
import { networkPresence } from "../src/presence.js";

const now=1700000000000;
const open={mode:"open",deadline:0};
const locked={mode:"locked",deadline:0};
const countdown={mode:"countdown",deadline:now+300000};
const snapshot=(maintenance,generatedAt=now)=>({schema:1,server:"eloadoa",generatedAt,players:3,foreman:null,guilds:null,...(maintenance===undefined?{}:{maintenance})});
const config={host:"example.org",javaPort:6868,bedrockPort:19132,site:"https://example.org"};
test("old snapshots remain compatible; maintenance schema is strict",()=>{
  assert.equal(validateSnapshot(snapshot(undefined)).maintenance,undefined);
  assert.equal(validateSnapshot(snapshot(null)).maintenance,null);
  assert.deepEqual(validateSnapshot(snapshot(countdown)).maintenance,countdown);
  for(const bad of [{mode:"admin",deadline:0},{mode:"open",deadline:1},{mode:"locked",deadline:1},{mode:"countdown",deadline:0},{mode:"countdown",deadline:now+91000000},{mode:"countdown",deadline:"1"},{mode:"open",deadline:0,command:"stop"},[]])
    assert.throws(()=>validateMaintenance(bad,now));
  const snaps=createSnapshots(()=>now);snaps.accept(snapshot(countdown));
  assert.throws(()=>snaps.accept(snapshot(open)));
});
test("status clearly differentiates scheduled maintenance, stale records and proxy reachability",()=>{
  assert.match(maintenanceLabel(countdown,true,now),/Shutdown scheduled/);
  assert.match(maintenanceLabel(countdown,false,now),/Last known/);
  assert.match(maintenanceLabel(countdown,true,now+300001),/Awaiting a new backend report/);
  assert.match(maintenanceLabel(locked,false,now),/Current backend state unconfirmed/);
  assert.equal(maintenanceLabel(open,true,now),null);
  const card=networkStatusPayload(config,{reachable:true,online:3,max:100,backend:snapshot(locked)},{board:true}).embeds[0].toJSON();
  assert.match(card.description,/ONLINE · JAVA PROXY/);
  assert.match(card.fields.find(f=>f.name==="Eloadoa SMP").value,/Under maintenance/);
  assert.equal(card.footer.text,STATUS_MARKER);
  assert.equal(networkPresence(config,{reachable:true,backend:snapshot(locked)}).status,"idle");
  assert.match(networkPresence(config,{reachable:false,lastMaintenance:locked}).activities[0].name,/unreachable/);
});
const channelId="123456789012345678",botId="123456789012345679";
function harness(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"maintenance-test-"));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const file=path.join(root,"state.json");
  let time=now,current=snapshot(open),sendError=false,channelError=false,seq=0;
  const messages=new Map(),events=[];
  function put(embed,{author=botId,content="",createdAt=time,channel=channelId}={}){
    const id=String(100000000000000000n+BigInt(++seq)),m={
      id,channelId:channel,author:{id:author},content,createdTimestamp:createdAt,embeds:[embed],attachments:new Map(),components:[],
      async edit(payload){this.embeds=payload.embeds.map(e=>e.toJSON());events.push(["edit",this.id,this.embeds[0].title]);return this;},
      async delete(){events.push(["delete",this.id]);messages.delete(this.id);}
    };messages.set(id,m);return m;
  }
  const channel={id:channelId,messages:{async fetch(options){
    if(options.message){const m=messages.get(options.message);if(!m)throw Object.assign(Error("missing"),{code:10008});return m;}
    return new Map([...messages].reverse().filter(([id])=>!options.before||BigInt(id)<BigInt(options.before)).slice(0,options.limit));
  }},async send(payload){
    const m=put(payload.embeds[0].toJSON());events.push(["send",m.id,m.embeds[0].title]);
    assert.equal(payload.enforceNonce,true);
    if(sendError)throw Error("ambiguous response");
    return m;
  }};
  const log={error(){},info(){}};
  const opts={file,snapshots:{get:()=>current},now:()=>time,getChannel:async()=>{if(channelError)throw Error("forbidden");return channel;},channelId,botId:()=>botId,log};
  return {file,opts,channel,messages,events,put,clock:()=>time,advance(ms){time+=ms;},set(m){current=snapshot(m,++time);},offline(){current=null;},failSend(v){sendError=v;},failChannel(v){channelError=v;},make:()=>createMaintenanceMonitor(opts)};
}
test("one notice edits through countdown, lock and reopen, then deletes after the grace period",async t=>{
  const h=harness(t);let m=h.make();
  assert.equal(await m.update(),true);assert.equal(h.messages.size,0);
  h.set(countdown);assert.equal(await m.update(),true);
  const id=[...h.messages.keys()][0];assert.equal(h.messages.get(id).embeds[0].title,"SMP shutdown scheduled");
  assert.equal(await m.update(),false);assert.equal(h.events.length,1);
  m=h.make();assert.deepEqual(m.last(),countdown);await m.update();assert.equal(h.events.length,1);
  h.advance(300001);h.offline();await m.update();
  assert.match(h.messages.get(id).embeds[0].description,/Awaiting|Waiting for a fresh/);
  assert.doesNotMatch(h.messages.get(id).embeds[0].description,/<t:/);
  h.set(locked);await m.update();assert.equal(h.messages.size,1);
  h.set(open);await m.update();assert.equal(h.messages.get(id).embeds[0].title,"SMP maintenance ended");
  h.advance(NOTICE_LINGER_MS-1);m=h.make();h.offline();await m.update();assert.equal(h.messages.size,1);
  h.advance(1);await m.update();assert.equal(h.messages.size,0);
  assert.equal(h.events.filter(e=>e[0]==="send").length,1);
  assert.equal(h.events.filter(e=>e[0]==="delete").length,1);
  await m.update();assert.equal(h.events.filter(e=>e[0]==="delete").length,1);
});
test("cancellation uses the same card and a new outage during the grace period cancels deletion",async t=>{
  const h=harness(t),m=h.make();
  h.set(countdown);await m.update();const id=[...h.messages.keys()][0];
  h.set(open);await m.update();assert.equal(h.messages.get(id).embeds[0].title,"SMP shutdown canceled");
  h.advance(NOTICE_LINGER_MS-100);h.set(locked);await m.update();
  h.advance(200);await m.update();assert.equal(h.messages.size,1);
  assert.equal(h.messages.get(id).embeds[0].title,"SMP maintenance");
  h.set(open);await m.update();h.advance(NOTICE_LINGER_MS);await m.update();assert.equal(h.messages.size,0);
});
test("ambiguous send recovers persisted reservation after restart without duplicates",async t=>{
  const h=harness(t),m=h.make();
  h.failSend(true);h.set(locked);assert.equal(await m.update(),true);
  assert.equal(m.last().mode,"locked");assert.equal(h.messages.size,1);
  assert.equal(JSON.parse(fs.readFileSync(h.file)).notice.messageId,null);
  h.failSend(false);await h.make().update();
  assert.equal(h.events.filter(e=>e[0]==="send").length,1);
  assert.equal(h.messages.size,1);assert.ok(JSON.parse(fs.readFileSync(h.file)).notice.messageId);
});
test("delivery outage does not block status; retry is bounded and eventually reconciles",async t=>{
  const h=harness(t),m=h.make();h.failChannel(true);h.set(locked);
  assert.equal(await m.update(),true);assert.deepEqual(m.last(),locked);assert.equal(h.messages.size,0);
  h.failChannel(false);assert.equal(await m.update(),false);assert.equal(h.messages.size,0);
  h.advance(15000);await m.update();assert.equal(h.messages.size,1);
});
test("schema 1 migration creates one active notice only on fresh telemetry",async t=>{
  const h=harness(t);
  fs.writeFileSync(h.file,JSON.stringify({schema:1,observedAt:now,current:locked}));
  const m=h.make();h.offline();await m.update();assert.equal(h.messages.size,0);
  h.set(locked);await m.update();assert.equal(h.messages.size,1);
  assert.equal(JSON.parse(fs.readFileSync(h.file)).schema,2);
});
test("an unrelated saved message is never edited or deleted",async t=>{
  const h=harness(t),m=h.make();h.set(locked);await m.update();
  const other=h.put({title:"Unrelated announcement",description:"Keep me",color:0x45bb78});
  const state=JSON.parse(fs.readFileSync(h.file));state.notice.messageId=other.id;
  fs.writeFileSync(h.file,JSON.stringify(state));
  h.set(open);const restarted=h.make();await restarted.update();h.advance(NOTICE_LINGER_MS);await restarted.update();
  assert.equal(h.messages.get(other.id).embeds[0].title,"Unrelated announcement");
  assert.ok(!h.events.some(e=>e[1]===other.id));
});
test("old cleanup matches exact bot-only historical shapes; preserves live card and other posts",async t=>{
  const h=harness(t);
  const old={title:"SMP shutdown scheduled",description:"Eloadoa SMP will shut down <t:1700000000:R>. New regular-player joins are paused. Please finish your activities safely.",color:0xe0ad42};
  const ended={title:"SMP maintenance ended",description:"Normal SMP admissions have resumed. Existing account verification and whitelist rules still apply.",color:0x45bb78};
  const matching=[h.put(old),h.put(ended),h.put({...ended,title:"SMP shutdown canceled"}),h.put({title:"SMP maintenance",description:"Regular-player admissions are paused. Staff will reopen the server when ready.",color:0xe0ad42})];
  const retained=[h.put(old,{author:"123456789012345680"}),h.put({...old,footer:{text:"Eloadoa SMP maintenance | "+"a".repeat(24)}}),h.put({...old,description:"different"}),h.put({title:"Eloadoa Community Update",description:"New guild",color:0xe0ad42}),h.put(old,{content:"Manual"}),h.put(old,{channel:"123456789012345681"})];
  assert.ok(matching.every(x=>isLegacyMaintenanceNotice(x,botId,channelId)));
  assert.ok(retained.every(x=>!isLegacyMaintenanceNotice(x,botId,channelId)));
  const cleanup=createLegacyMaintenanceCleanup(h.opts);
  const preview=await cleanup({confirm:false});assert.equal(preview.matched,4);assert.equal(h.events.length,0);
  const result=await cleanup({confirm:true});assert.equal(result.deleted,4);assert.equal(result.failed,0);
  assert.equal(h.messages.size,retained.length);
  assert.ok(retained.every(x=>h.messages.has(x.id)));
});
test("cleanup is bounded and accepts a continuation cursor",async t=>{
  const h=harness(t);
  const old={title:"SMP maintenance",description:"Regular-player admissions are paused. Staff will reopen the server when ready.",color:0xe0ad42};
  for(let i=0;i<70;i++)h.put(old);
  const cleanup=createLegacyMaintenanceCleanup(h.opts);
  const first=await cleanup({confirm:true});assert.equal(first.deleted,50);assert.equal(first.more,true);assert.equal(h.messages.size,20);
  const rest=await cleanup({confirm:true,before:first.before});assert.equal(rest.deleted,20);assert.equal(h.messages.size,0);
  assert.equal((await cleanup({confirm:true,before:"invalid"})).kind,"invalid");
});

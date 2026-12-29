import test from "node:test";
import assert from "node:assert/strict";
import {createAccessQueue,validUuid} from "../src/access.js";
import {approvedApplication,accessPermission} from "../src/access-ui.js";
import {startBridge,sign} from "../src/bridge.js";
const uuid="10000000-0000-4000-8000-000000000001",actor="123456789012345678";
const job={action:"add",uuid,edition:"java",actor};
test("only exact online Java and nonzero Floodgate UUID shapes",()=>{
  assert.ok(validUuid(uuid,"java"));assert.ok(validUuid("00000000-0000-0000-0009-01f000000001","bedrock"));
  assert.ok(!validUuid("00000000-0000-0000-0000-000000000000","bedrock"));assert.ok(!validUuid("Steve","java"));assert.ok(!validUuid(uuid,"bedrock"));
});
test("queue delivers at most once, audits and requires matching result",async()=>{
  let now=1700000000000;const audit=[];const q=createAccessQueue({audit:r=>audit.push(r),now:()=>now});
  assert.equal((await q.submit(job)).status,"offline");q.receive({kind:"poll"});
  const p=q.submit(job);assert.equal((await q.submit(job)).status,"busy");
  const delivered=q.receive({kind:"poll"});assert.equal(delivered.uuid,uuid);assert.equal(q.receive({kind:"poll"}).kind,"idle");
  assert.throws(()=>q.receive({kind:"result",id:delivered.id,status:"not_listed",changed:true}));
  assert.throws(()=>q.receive({kind:"result",id:"a".repeat(32),status:"listed",changed:true}));
  q.receive({kind:"result",id:delivered.id,status:"listed",changed:true});
  assert.deepEqual(await p,{status:"listed",changed:true});assert.deepEqual(audit.map(r=>r.event),["queued","dispatched","listed"]);
  assert.throws(()=>q.receive({kind:"result",id:delivered.id,status:"listed",changed:true}));
});
test("expiry and audit failure do not dispatch mutations",async()=>{
  let now=1700000000000;const q=createAccessQueue({audit:()=>{},now:()=>now});
  q.receive({kind:"poll"});const p=q.submit(job);now+=21000;
  assert.equal(q.receive({kind:"poll"}).kind,"idle");assert.equal((await p).status,"expired");
  const r=q.submit(job);q.receive({kind:"poll"});now+=21000;q.receive({kind:"poll"});assert.equal((await r).status,"uncertain");
  const broken=createAccessQueue({audit:()=>{throw Error("disk");}});broken.receive({kind:"poll"});assert.equal((await broken.submit(job)).status,"audit_failed");
});
test("welcome requires accepted claimed matching application",()=>{
  assert.ok(approvedApplication({status:"accepted",edition:"java",discordUserId:actor},job));
  assert.ok(!approvedApplication({status:"pending",edition:"java",discordUserId:actor},job));
  assert.ok(!approvedApplication({status:"accepted",edition:"java"},job));
});
test("access route uses separate authenticated signed responses and rejects replay",async()=>{
  const secret="a".repeat(64),accessSecret="b".repeat(64),route="/bridge/v1/access",q=createAccessQueue({audit:()=>{}});
  const server=startBridge({config:{bridgeSecret:secret,accessSecret,accessEnabled:true,bridgeAllowedIp:"127.0.0.1",bridgeBind:"127.0.0.1",bridgePort:0},access:q,log:{info(){},error(){}}});
  try{
    await new Promise(resolve=>server.once("listening",resolve));
    const url="http://127.0.0.1:"+server.address().port+route,body='{"kind":"poll"}',time=String(Math.floor(Date.now()/1000)),nonce="a".repeat(32);
    const request=key=>fetch(url,{method:"POST",headers:{"Content-Type":"application/json","X-Eloadoa-Timestamp":time,"X-Eloadoa-Nonce":nonce,"X-Eloadoa-Signature":sign(key,"POST",route,time,nonce,body)},body});
    assert.equal((await request(secret)).status,401);const response=await request(accessSecret);assert.equal(response.status,200);
    const reply=await response.text();assert.equal(reply,'{"kind":"idle"}');assert.equal(response.headers.get("x-eloadoa-response-signature"),sign(accessSecret,"RESPONSE",route,time,nonce,reply));
    assert.equal((await request(accessSecret)).status,401);
  }finally{q.close();await new Promise(resolve=>server.close(resolve));}
});

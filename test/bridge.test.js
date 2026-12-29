import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {once} from "node:events";
import {loadConfig} from "../src/config.js";
import {createStatusBoard,loadBoardState,saveBoardState,statusBoardPayload,STATUS_MARKER} from "../src/status-board.js";
import {privateIpv4,sign,createAuthenticator,createSnapshots,createLinks,startBridge,validateSnapshot} from "../src/bridge.js";
import {compareMilestones,createMilestonePublisher} from "../src/milestones.js";
import {foremanLive,guildLive} from "../src/live-ui.js";
const discord="123456789012345678",second="123456789012345679",channelId="123456789012345680",bot="123456789012345681",msg="123456789012345682",guild="00000000-0000-4000-8000-000000000001",player="00000000-0000-4000-8000-000000000002",player2="00000000-0000-4000-8000-000000000003";
const env={DISCORD_BOT_TOKEN:"token",SMP_BOT_API_KEY:"key",SMP_BOT_GUILD_ID:discord,SMP_BOT_CHANNEL_ID:second,SMP_SERVER_IP:"example.com",SMP_STATUS_CHANNEL_ID:channelId};
const now=1700000000000,secret="a".repeat(64);
const config=loadConfig(env);
const snapshot=(time=now)=>({schema:1,server:"eloadoa",generatedAt:time,players:3,foreman:{built:1,unlocked:1,materials:["spruce-log","spruce-plank","stone","chain","iron","amethyst","lantern"].map(key=>({key,current:1,target:10,next:3}))},guilds:[{id:guild,name:"Test Guild",tag:"TG",xp:0,members:1}]});
function temp(t){const dir=fs.mkdtempSync(path.join(os.tmpdir(),"eloadoa-bridge-"));t.after(()=>fs.rmSync(dir,{force:true,recursive:true}));return dir;}
const log={info(){},error(){}};
test("status config is separate, private status probe does not replace public address, bridge defaults off",()=>{
  assert.equal(config.statusIntervalMs,60000);assert.equal(config.bridgeEnabled,false);
  assert.throws(()=>loadConfig({...env,SMP_STATUS_CHANNEL_ID:second}));
  const c=loadConfig({...env,SMP_STATUS_QUERY_HOST:"192.168.1.2",SMP_STATUS_QUERY_PORT:"1234"});
  assert.equal(c.host,"example.com");assert.equal(c.queryHost,"192.168.1.2");assert.equal(c.queryPort,1234);
  assert.throws(()=>loadConfig({...env,SMP_BRIDGE_ENABLED:"true",SMP_BRIDGE_BIND:"0.0.0.0",SMP_BRIDGE_SECRET:secret}));
  assert.throws(()=>loadConfig({...env,SMP_BRIDGE_ENABLED:"true",SMP_BRIDGE_BIND:"8.8.8.8",SMP_BRIDGE_SECRET:secret}));
  assert.throws(()=>loadConfig({...env,SMP_BRIDGE_ENABLED:"true",SMP_ENABLE_JAVA_ACCEPTANCE:"true",SMP_BRIDGE_SECRET:secret}));
  assert.equal(loadConfig({...env,SMP_BRIDGE_ENABLED:"true",SMP_BRIDGE_BIND:"0.0.0.0",SMP_BRIDGE_ALLOWED_IP:"192.168.1.2",SMP_BRIDGE_SECRET:secret}).bridgeEnabled,true);
});
test("one persistent status message updates in place, is recreated if deleted, recovers after failed save",async t=>{
  const file=path.join(temp(t),"status.json");let posts=0,edits=0,message=null,status={reachable:true,online:3,max:20,latency:22,checkedAt:now};
  const channel={id:channelId,messages:{fetch:async x=>typeof x==="object"?new Map(message?[[message.id,message]]:[]):message||Promise.reject(Object.assign(new Error("missing"),{code:10008}))},send:async payload=>{
    posts++;message={id:msg,author:{id:bot},embeds:[payload.embeds[0].toJSON()],edit:async p=>{edits++;message.embeds=[p.embeds[0].toJSON()];}};return message;
  }};
  const make=(save=state=>saveBoardState(file,state))=>createStatusBoard({config,getChannel:async()=>channel,status:async()=>status,botId:()=>bot,load:()=>loadBoardState(file),save,log});
  const update=make();await update();await update();assert.equal(posts,1);assert.equal(edits,1);
  assert.equal(loadBoardState(file).messageId,msg);status={reachable:false,checkedAt:now};await make()();assert.equal(posts,1);assert.match(message.embeds[0].description,/UNREACHABLE/);
  message=null;await update();assert.equal(posts,2);
  fs.unlinkSync(file);message=null;const failed=make(()=>{throw Error("disk");});await failed();await make()();assert.equal(posts,3);
});
test("status card reports proxy, not unverified Bedrock transport; backend count separate",()=>{
  const e=statusBoardPayload(config,{reachable:true,online:2,max:20,latency:30,checkedAt:now,backend:snapshot()},now).embeds[0].toJSON();
  assert.equal(e.footer.text,STATUS_MARKER);assert.match(e.fields.find(f=>f.name==="Bedrock Edition").value,/not separately checked/);
  assert.match(e.fields.find(f=>f.name==="Eloadoa SMP").value,/3 players/);
});
test("HMAC uses same UTF-8 vector as Java, validates private IP, rejects replay, body change and old timestamp",()=>{
  assert.equal(sign(secret,"POST","/bridge/v1/link","1700000000","b".repeat(32),Buffer.from('{"test":"é"}')), "786bd1920cd93961b57707a85d4f0b65479a383fc69774423a00a76f525c4d8e");
  for(const ip of ["127.0.0.1","192.168.1.2","172.31.3.4","10.0.0.1","::ffff:10.0.0.1"])assert.ok(privateIpv4(ip));
  for(const ip of ["8.8.8.8","172.32.1.1","192.168.0.256","::1"])assert.ok(!privateIpv4(ip));
  const auth=createAuthenticator(secret,()=>now),route="/bridge/v1/link",time=String(now/1000),nonce="a".repeat(32),body=Buffer.from("{}");
  const h={"x-eloadoa-timestamp":time,"x-eloadoa-nonce":nonce,"x-eloadoa-signature":sign(secret,"POST",route,time,nonce,body)};
  assert.equal(auth("POST",route,h,Buffer.from("[]")),false);assert.equal(auth("POST",route,h,body),true);assert.equal(auth("POST",route,h,body),false);
  assert.equal(auth("POST",route,{...h,"x-eloadoa-timestamp":"1699990000"},body),false);
});
test("snapshot schema rejects corrupt data, aggregates capped donations and sorts by level, expires stale snapshots",()=>{
  let clock=now;const s=createSnapshots(()=>clock),data=snapshot();
  data.foreman.materials[0].current=100;
  const good=s.accept(data);assert.equal(good.guilds[0].level,1);
  assert.match(foremanLive(good).embeds[0].toJSON().fields.find(f=>f.name==="Required mix funded").value,/16 \/ 70/);
  assert.match(guildLive(good).embeds[0].toJSON().description,/Test Guild/);
  assert.throws(()=>s.accept(data));assert.throws(()=>validateSnapshot({...data,foreman:{...data.foreman,unlocked:0}}));
  assert.throws(()=>validateSnapshot({...data,guilds:[{...data.guilds[0],members:200}]}));
  clock+=120001;assert.equal(s.get(),null);
  assert.equal(foremanLive({...good,foreman:null}),null);
});
test("link codes expire, are one-time, unique UUID required, persist and unlink without access grant",t=>{
  let clock=now,n=0;const file=path.join(temp(t),"links.json");
  const links=createLinks(file,()=>clock,()=>String(++n).padStart(12,"0"));
  const first=links.issue(discord);assert.equal(first.kind,"issued");assert.equal(links.issue(discord).kind,"rate");
  assert.equal(links.redeem(first.code,player,"JavaUser").kind,"success");
  assert.equal(links.redeem(first.code,player2,"Other").kind,"invalid");
  const other=links.issue(second);assert.equal(links.redeem(other.code,player,"JavaUser").kind,"linked");
  const retried=createLinks(file,()=>clock);assert.equal(retried.get(discord).uuid,player);assert.equal(retried.get(second),null);
  clock+=600001;assert.equal(links.redeem(other.code,player2,".BedrockUser").kind,"invalid");
  assert.equal(retried.unlink(discord),true);assert.equal(createLinks(file).get(discord),null);
});
test("actual private HTTP listener accepts a signed snapshot and code only once, rejects unsigned requests",async t=>{
  const links=createLinks(path.join(temp(t),"links.json"),Date.now,()=>"abcd1234ef56"),snapshots=createSnapshots();
  const server=startBridge({config:{bridgeBind:"127.0.0.1",bridgePort:0,bridgeSecret:secret,bridgeAllowedIp:"127.0.0.1"},snapshots,links,log});
  await once(server,"listening");t.after(()=>new Promise(r=>server.close(r)));
  let i=0;const root="http://127.0.0.1:"+server.address().port;
  async function post(route,data,signed=true){
    const body=JSON.stringify(data),time=String(Math.floor(Date.now()/1000)),nonce=String(++i).padStart(32,"0");
    return fetch(root+route,{method:"POST",body,headers:{"content-type":"application/json",...(signed?{"x-eloadoa-timestamp":time,"x-eloadoa-nonce":nonce,"x-eloadoa-signature":sign(secret,"POST",route,time,nonce,body)}:{})}});
  }
  const route="/bridge/v1/snapshot";
  assert.equal((await post(route,snapshot(Date.now()),false)).status,401);
  assert.equal((await post(route,snapshot(Date.now()))).status,200);assert.equal(snapshots.get().players,3);
  assert.equal((await post("/bridge/v1/whitelist",{})).status,404);
  assert.equal((await post("/bridge/v1/verify-status",{uuid:player})).status,404);
  const code=links.issue(discord).code, payload={code,uuid:player,name:".BedrockUser"};
  assert.deepEqual(await (await post("/bridge/v1/link",payload)).json(),{kind:"success"});
  assert.deepEqual(await (await post("/bridge/v1/link",payload)).json(),{kind:"invalid"});
});
test("milestone publisher establishes baseline and persists phase and guild events without repeat after restart",async t=>{
  const file=path.join(temp(t),"events.json"),snapshotState=createSnapshots();let sends=[];
  const data=snapshot(Date.now()-2);snapshotState.accept(data);
  const build=()=>createMilestonePublisher({file,snapshots:snapshotState,getChannel:async()=>({send:async p=>sends.push(p.embeds[0].toJSON())}),log});
  await build()();assert.equal(sends.length,0);
  const next=snapshot(data.generatedAt+1);next.foreman.unlocked=2;next.guilds[0].xp=5000;snapshotState.accept(next);
  await build()();assert.equal(sends.length,1);assert.match(sends[0].description,/phase 2/);assert.match(sends[0].description,/level 5/);
  await build()();assert.equal(sends.length,1);
  const missing={...next,guilds:null,foreman:null};assert.deepEqual(compareMilestones({schema:1,phase:2,guilds:[[guild,5]],guildsInitialized:true},missing).events,[]);
});

test("verification requires enabled SMP bridge, distinct IPs and independent secrets",()=>{
  const valid={...env,SMP_BRIDGE_ENABLED:"true",SMP_BRIDGE_BIND:"127.0.0.1",SMP_BRIDGE_ALLOWED_IP:"127.0.0.1",SMP_BRIDGE_SECRET:secret,
    SMP_VERIFY_BRIDGE_ENABLED:"true",SMP_VERIFY_BRIDGE_ALLOWED_IP:"127.0.0.2",SMP_VERIFY_BRIDGE_SECRET:"b".repeat(64)};
  assert.equal(loadConfig(valid).verificationEnabled,true);
  for(const invalid of [{SMP_BRIDGE_ENABLED:"false"},{SMP_BRIDGE_ALLOWED_IP:""},{SMP_VERIFY_BRIDGE_ALLOWED_IP:"127.0.0.1"},{SMP_VERIFY_BRIDGE_ALLOWED_IP:"8.8.8.8"},{SMP_VERIFY_BRIDGE_SECRET:secret.toUpperCase()},{SMP_VERIFY_BRIDGE_SECRET:"bad"}]){
    assert.throws(()=>loadConfig({...valid,...invalid}));
  }
});

test("verification-only source cannot submit SMP snapshots or sign on behalf of SMP",async t=>{
  const {request}=await import("node:http");
  const links=createLinks(path.join(temp(t),"links.json"),Date.now,()=>"abcd1234ef56");
  const snapshots=createSnapshots(), verifySecret="b".repeat(64);
  const server=startBridge({config:{bridgeBind:"127.0.0.1",bridgePort:0,bridgeSecret:secret,bridgeAllowedIp:"127.0.0.1",
    verificationEnabled:true,verificationIp:"127.0.0.2",verificationSecret:verifySecret},snapshots,links,log});
  await once(server,"listening");t.after(()=>new Promise(r=>server.close(r)));
  let i=0;
  function post(route,data,source,key){
    const body=JSON.stringify(data),time=String(Math.floor(Date.now()/1000)),nonce=String(++i).padStart(32,"0");
    return new Promise((resolve,reject)=>{
      const req=request({hostname:"127.0.0.1",port:server.address().port,path:route,method:"POST",localAddress:source,headers:{
        "content-type":"application/json","x-eloadoa-timestamp":time,"x-eloadoa-nonce":nonce,"x-eloadoa-signature":sign(key,"POST",route,time,nonce,body)
      }},res=>{
        let body="";res.setEncoding("utf8");res.on("data",c=>body+=c);res.on("end",()=>resolve({status:res.statusCode,body:JSON.parse(body)}));
      });req.on("error",reject);req.end(body);
    });
  }
  const route="/bridge/v1/verify-link",payload={code:links.issue(discord).code,uuid:player,name:"JavaPlayer"};
  const lookup="/bridge/v1/verify-status",identity={uuid:player};
  assert.equal((await post(lookup,identity,"127.0.0.1",verifySecret)).status,403);
  assert.equal((await post(lookup,identity,"127.0.0.2",secret)).status,401);
  assert.equal((await post(lookup,{uuid:"bad"},"127.0.0.2",verifySecret)).status,400);
  assert.equal((await post(lookup,{...identity,discordId:discord},"127.0.0.2",verifySecret)).status,400);
  assert.deepEqual(await post(lookup,identity,"127.0.0.2",verifySecret),{status:200,body:{kind:"unlinked"}});
  assert.equal((await post(route,payload,"127.0.0.1",verifySecret)).status,403);
  assert.equal((await post(route,payload,"127.0.0.2",secret)).status,401);
  assert.equal((await post("/bridge/v1/snapshot",snapshot(Date.now()),"127.0.0.2",secret)).status,403);
  assert.equal((await post("/bridge/v1/link",payload,"127.0.0.2",verifySecret)).status,403);
  assert.equal(snapshots.get(),null);
  assert.deepEqual(await post(route,payload,"127.0.0.2",verifySecret),{status:200,body:{kind:"success"}});
  assert.deepEqual(await post(route,payload,"127.0.0.2",verifySecret),{status:200,body:{kind:"invalid"}});
  assert.equal(links.get(discord).uuid,player);
  assert.deepEqual(await post(lookup,identity,"127.0.0.2",verifySecret),{status:200,body:{kind:"linked"}});
  assert.deepEqual(await post(lookup,{uuid:player2},"127.0.0.2",verifySecret),{status:200,body:{kind:"unlinked"}});
  assert.equal(links.unlink(discord),true);
  assert.deepEqual(await post(lookup,identity,"127.0.0.2",verifySecret),{status:200,body:{kind:"unlinked"}});
  assert.equal((await post("/bridge/v1/snapshot",snapshot(Date.now()),"127.0.0.1",secret)).status,200);
});

test("link lookup reports only current verified UUID associations, including persisted links",t=>{
  const file=path.join(temp(t),"links.json");
  const links=createLinks(file,Date.now,()=>"abcd1234ef56");
  assert.equal(links.isLinked(player),false);
  assert.equal(links.redeem(links.issue(discord).code,player,"JavaPlayer").kind,"success");
  const restored=createLinks(file);
  assert.equal(restored.isLinked(player),true);
  assert.equal(restored.isLinked(player2),false);
  assert.equal(restored.isLinked(discord),false);
  assert.equal(restored.isLinked(null),false);
  assert.equal(restored.unlink(discord),true);
  assert.equal(restored.isLinked(player),false);
});

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {once} from "node:events";
import {request} from "node:http";
import {createWaitAdmissions,WAIT_MAX_AGE,WAIT_MAX_IDS} from "../src/wait-admissions.js";
import {createSnapshots,createLinks,startBridge,sign} from "../src/bridge.js";
const one="00000000-0000-4000-8000-000000000001",two="00000000-0000-4000-8000-000000000002",secret="a".repeat(64),verify="b".repeat(64);
const log={info(){},error(){}};
function temp(t){const dir=fs.mkdtempSync(path.join(os.tmpdir(),"wait-cache-"));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));return dir;}
test("last-known UUID membership persists privately and expires",t=>{
  let clock=1700000000000;const file=path.join(temp(t),"cache.json"),make=()=>createWaitAdmissions({file,now:()=>clock,log});
  let store=make();assert.equal(store.check(one),"unknown");
  assert.equal(store.accept([one],clock),true);assert.equal(store.check(one),"eligible");assert.equal(store.check(two),"not_listed");
  assert.equal(fs.statSync(file).mode&0o777,0o600);
  store=make();assert.equal(store.check(one),"eligible");
  clock+=WAIT_MAX_AGE+1;assert.equal(store.check(one),"unknown");
  assert.equal(store.check("invalid"),"unknown");
  assert.equal(store.accept([],clock),true);assert.equal(store.check(one),"not_listed");
  fs.writeFileSync(file,"bad");assert.equal(make().check(one),"unknown");
});
test("disabled, missing, malformed and oversized snapshots invalidate old eligibility",t=>{
  let clock=1700000000000;const file=path.join(temp(t),"cache.json"),store=createWaitAdmissions({file,now:()=>clock,log});
  for(const bad of [null,undefined,["name"],[one,one],Array(WAIT_MAX_IDS+1).fill(one),{uuid:one}]){
    store.accept([one],++clock);assert.equal(store.check(one),"eligible");
    assert.equal(store.accept(bad,++clock),true);assert.equal(store.check(one),"unknown");
  }
  store.accept([one],++clock);assert.equal(store.accept([],clock-1),true);assert.equal(store.check(one),"not_listed");
  assert.equal(store.accept([one],clock-120001),false);assert.equal(store.check(one),"not_listed");
});
test("only authenticated exact SMP source populates cache; verification gets one signed result, never a roster",async t=>{
  const dir=temp(t),waitAdmissions=createWaitAdmissions({file:path.join(dir,"cache.json"),log}),snapshots=createSnapshots();
  const server=startBridge({config:{bridgeBind:"127.0.0.1",bridgePort:0,bridgeSecret:secret,bridgeAllowedIp:"127.0.0.1",verificationEnabled:true,verificationIp:"127.0.0.2",verificationSecret:verify},snapshots,links:createLinks(path.join(dir,"links.json")),waitAdmissions,log});
  await once(server,"listening");t.after(()=>new Promise(r=>server.close(r)));
  let i=0;const snapshot="/bridge/v1/snapshot",lookup="/bridge/v1/wait-eligibility";
  function post(route,data,source,key,nonce=String(++i).padStart(32,"0")){
    const body=JSON.stringify(data),time=String(Math.floor(Date.now()/1000));
    return new Promise((resolve,reject)=>{
      const req=request({hostname:"127.0.0.1",port:server.address().port,path:route,method:"POST",localAddress:source,headers:{"content-type":"application/json","x-eloadoa-timestamp":time,"x-eloadoa-nonce":nonce,"x-eloadoa-signature":sign(key,"POST",route,time,nonce,body)}},res=>{
        let raw="";res.setEncoding("utf8");res.on("data",c=>raw+=c);res.on("end",()=>resolve({status:res.statusCode,body:JSON.parse(raw),signed:res.headers["x-eloadoa-response-signature"]===sign(key,"RESPONSE",route,time,nonce,raw)}));
      });req.on("error",reject);req.end(body);
    });
  }
  const snap=()=>({schema:1,server:"eloadoa",generatedAt:Date.now(),players:0,foreman:null,guilds:null,waitAdmissions:[one]});
  const ask=(uuid)=>post(lookup,{uuid},"127.0.0.2",verify);
  assert.deepEqual(await ask(one),{status:200,body:{kind:"unknown"},signed:true});
  assert.equal((await post(snapshot,snap(),"127.0.0.2",verify)).status,403);
  assert.equal((await post(snapshot,snap(),"127.0.0.1",verify)).status,401);
  assert.equal((await post(snapshot,snap(),"127.0.0.1",secret)).status,200);
  assert.ok(!("waitAdmissions" in snapshots.get()));
  assert.deepEqual(await ask(one),{status:200,body:{kind:"eligible"},signed:true});
  assert.deepEqual(await ask(two),{status:200,body:{kind:"not_listed"},signed:true});
  assert.equal((await post(lookup,{uuid:one},"127.0.0.1",verify)).status,403);
  assert.equal((await post(lookup,{uuid:one},"127.0.0.2",secret)).status,401);
  assert.equal((await post(lookup,{uuid:one,name:"player"},"127.0.0.2",verify)).status,400);
  const n="f".repeat(32);
  assert.equal((await post(lookup,{uuid:one},"127.0.0.2",verify,n)).status,200);
  assert.equal((await post(lookup,{uuid:one},"127.0.0.2",verify,n)).status,401);
  assert.equal((await post(snapshot,{...snap(),generatedAt:Date.now()-180000},"127.0.0.1",secret)).status,400);
  assert.equal((await post(snapshot,{...snap(),waitAdmissions:null},"127.0.0.1",secret)).status,200);
  assert.deepEqual(await ask(one),{status:200,body:{kind:"unknown"},signed:true});
});

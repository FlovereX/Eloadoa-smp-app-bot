import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createSnapshots,validateSnapshot } from "../src/bridge.js";
import { validateMaintenance } from "../src/maintenance-schema.js";
import { createMaintenanceMonitor,maintenanceLabel } from "../src/maintenance.js";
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
test("transitions persist through restarts; no repeat on heartbeats or stale backend",async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"maintenance-test-"));
  try {
    const file=path.join(root,"state.json");
    let time=now, current=snapshot(open), notices=[];
    const opts={file,snapshots:{get:()=>current},now:()=>time,getChannel:async()=>({send:async msg=>notices.push(msg.embeds[0].toJSON().title)})};
    let monitor=createMaintenanceMonitor(opts);
    assert.equal(await monitor.update(),true);assert.deepEqual(notices,[]);
    current=snapshot(countdown,++time);await monitor.update();
    assert.deepEqual(notices,["SMP shutdown scheduled"]);
    assert.equal(await monitor.update(),false);
    monitor=createMaintenanceMonitor(opts);assert.deepEqual(monitor.last(),countdown);
    await monitor.update();assert.equal(notices.length,1);
    current=null;await monitor.update();assert.equal(notices.length,1);
    current=snapshot(open,++time);await monitor.update();
    assert.deepEqual(notices,["SMP shutdown scheduled","SMP shutdown canceled"]);
    current=snapshot(locked,++time);await monitor.update();
    current=snapshot(open,++time);await monitor.update();
    assert.deepEqual(notices.slice(-2),["SMP maintenance","SMP maintenance ended"]);
    current=snapshot(undefined,++time);await monitor.update();
    assert.equal(monitor.last(),null);
  } finally {fs.rmSync(root,{recursive:true,force:true});}
});
test("failed Discord send never blocks status persistence or repeats notice",async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"maintenance-fail-"));
  try {
    let calls=0;
    const opts={file:path.join(root,"state.json"),snapshots:{get:()=>snapshot(locked)},getChannel:async()=>{calls++;throw Error("forbidden");},log:{error(){},info(){}}};
    const monitor=createMaintenanceMonitor(opts);
    assert.equal(await monitor.update(),true);assert.deepEqual(monitor.last(),locked);
    assert.equal(await createMaintenanceMonitor(opts).update(),false);assert.equal(calls,1);
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});

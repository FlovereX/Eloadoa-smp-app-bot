import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createPoller } from "../src/poller.js";
import { reviewPayload } from "../src/ui.js";
import { loadState,saveState } from "../src/state.js";
const botId="456789012345678901",staffId="345678901234567890",cfg={channelId:"234567890123456789",notifyApplicants:true};
const aid=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const mid=n=>String(500000000000000000n+BigInt(n));
const app=(n,status="pending")=>({id:aid(n),status,edition:"java",minecraftUsername:"Player"+n,discordUserId:staffId,reason:"original answer",createdAt:"2026-12-20T00:00:00Z"});
function channel(){
  const cards=new Map(),stats={sends:0,edits:0,pages:0},sendOptions=[];
  let ambiguous=false;
  function add(id,a,author=botId){
    const m={id,author:{id:author},embeds:a?reviewPayload(a,cfg).embeds.map(e=>e.toJSON()):[],content:"",components:[],
      async edit(payload){
        if(m.fail)throw Error("Discord failed");
        stats.edits++;m.embeds=(payload.embeds||[]).map(e=>e.toJSON());m.components=(payload.components||[]).map(c=>c.toJSON());m.content=payload.content||"";return m;
      }};
    cards.set(id,m);return m;
  }
  const result={cards,stats,sendOptions,add,failHistory:false,set ambiguous(v){ambiguous=v;},
    messages:{async fetch(arg){
      if(typeof arg==="object"&&!arg.message){
        stats.pages++;
        if(result.failHistory)throw Error("history unavailable");
        const list=[...cards.entries()].filter(([k])=>!arg.before||BigInt(k)<BigInt(arg.before)).sort((a,b)=>BigInt(a[0])>BigInt(b[0])?-1:1).slice(0,arg.limit);
        return new Map(list);
      }
      if(arg?.message){assert.equal(arg.force,true);arg=arg.message;}
      if(!cards.has(arg))throw Object.assign(Error("not found"),{code:10008});
      return cards.get(arg);
    }},
    async send(payload){
      stats.sends++;sendOptions.push(payload);
      const m=add(mid(5000+stats.sends),null);await m.edit(payload);
      if(ambiguous){ambiguous=false;throw Error("lost response");}
      return m;
    }};
  return result;
}
function fixture(apps,ch=channel(),state=new Map(),extra={}){
  const notes=[],persisted=[];
  const options={api:{list:async()=>apps},getChannel:async()=>ch,botId:()=>botId,state,persist:()=>persisted.push([...state]),config:cfg,
    notify:async a=>notes.push(a.id),log:{info(){},error(){}},...extra};
  return {poller:createPoller(options),state,notes,persisted,ch,options};
}
test("reconciliation paginates past 300 messages; blocks new posts until full scan and recovers accepted older cards",async()=>{
  const ch=channel(),pending=app(1),accepted=app(2,"accepted"),fresh=app(3);
  ch.add(mid(1),pending);ch.add(mid(2),accepted);
  for(let n=3;n<=355;n++)ch.add(mid(n),null,staffId);
  const f=fixture([pending,accepted,fresh],ch);
  await f.poller.poll();assert.equal(ch.stats.pages,3);assert.equal(ch.stats.sends,0);assert.equal(f.state.size,0);
  await f.poller.poll();assert.equal(ch.stats.pages,4);assert.equal(ch.stats.sends,1);
  assert.equal(f.state.get(pending.id).messageId,mid(1));assert.equal(f.state.get(accepted.id).messageId,mid(2));assert.equal(f.state.get(accepted.id).status,"accepted");
  assert.equal(f.notes.length,0);assert.equal(ch.cards.get(mid(2)).components[0].components[0].disabled,true);
  assert.equal(ch.sendOptions[0].enforceNonce,true);assert.ok(ch.sendOptions[0].nonce.length<=25);
  await f.poller.poll();assert.equal(ch.stats.sends,1);
});
test("known cards refresh during an incomplete or unavailable history scan",async()=>{
  const ch=channel(),known=app(1),fresh=app(2);ch.add(mid(1),known);ch.failHistory=true;
  const f=fixture([known,fresh],ch,new Map([[known.id,{messageId:mid(1),status:"pending"}]]));
  await f.poller.poll();assert.equal(ch.stats.edits,1);assert.equal(ch.stats.sends,0);
  ch.failHistory=false;await f.poller.poll();assert.equal(ch.stats.sends,1);
});
test("ambiguous send recovered after restart using persisted posting reservation and original card",async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"eloadoa-sync-"));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const file=path.join(dir,"state.json"),a=app(1),ch=channel(),state=new Map();ch.ambiguous=true;
  const f=fixture([a],ch,state,{persist:()=>saveState(file,state)});
  await f.poller.poll();assert.equal(ch.stats.sends,1);assert.deepEqual(loadState(file).get(a.id),{messageId:null,status:"posting"});
  const recoveredState=loadState(file);
  const restart=fixture([a],ch,recoveredState,{persist:()=>saveState(file,recoveredState)});
  await restart.poller.poll();assert.equal(ch.stats.sends,1);assert.deepEqual(recoveredState.get(a.id),{messageId:mid(5001),status:"pending"});
});
test("card failures do not starve other work across 20-card batches",async()=>{
  const ch=channel(),apps=Array.from({length:26},(_,i)=>app(i+1)),state=new Map();
  for(let i=0;i<apps.length;i++){const m=ch.add(mid(i+1),apps[i]);m.fail=i<20;state.set(apps[i].id,{messageId:m.id,status:"pending"});}
  const f=fixture(apps,ch,state);await f.poller.poll();assert.equal(ch.stats.edits,0);
  await f.poller.poll();assert.equal(ch.stats.edits,6);
  ch.cards.get(mid(1)).fail=false;await f.poller.poll();await f.poller.poll();assert.equal(ch.stats.edits,7);
});
test("force refresh rewrites same cards without resending decisions; changed answers refresh even without updatedAt",async()=>{
  const a=app(1,"accepted"),ch=channel();ch.add(mid(1),a);
  const f=fixture([a],ch,new Map([[a.id,{messageId:mid(1),status:"accepted"}]]));
  await f.poller.poll();await f.poller.poll();assert.equal(ch.stats.edits,1);
  a.reason="updated answer";await f.poller.poll();assert.equal(ch.stats.edits,2);
  f.poller.requestSync();await f.poller.poll();assert.equal(ch.stats.edits,3);
  assert.equal(ch.stats.sends,0);assert.deepEqual(f.notes,[]);
});
test("deleted and redacted cards are not resurrected, including after forced sync",async()=>{
  const a=app(1),b=app(2),ch=channel();ch.add(mid(2),b);
  const state=new Map([[a.id,{messageId:mid(1),status:"pending"}],[b.id,{messageId:mid(2),status:"pending"}]]);
  const apps=[a,b],f=fixture(apps,ch,state);
  await f.poller.poll();assert.equal(state.get(a.id).status,"deleted");
  apps.pop();await f.poller.poll();assert.equal(state.get(b.id).status,"removed");assert.equal(ch.cards.get(mid(2)).embeds.length,0);
  apps.push(b);f.poller.requestSync();await f.poller.poll();
  assert.equal(ch.stats.sends,0);assert.equal(state.get(a.id).status,"deleted");assert.equal(state.get(b.id).status,"removed");
});
test("forged or mismatched cards are never edited and do not block other applications",async()=>{
  const a=app(1),b=app(2),ch=channel();ch.add(mid(1),a,staffId);ch.add(mid(2),b);
  const state=new Map([[a.id,{messageId:mid(1),status:"pending"}],[b.id,{messageId:mid(2),status:"pending"}]]);
  const f=fixture([a,b],ch,state);await f.poller.poll();
  assert.equal(ch.stats.edits,1);assert.equal(ch.stats.sends,0);assert.equal(ch.cards.get(mid(1)).components.length,0);
});
test("duplicate or invalid API snapshots do not redact or post any cards",async()=>{
  const a=app(1),b=app(2),ch=channel();ch.add(mid(2),b);
  const f=fixture([a,a],ch,new Map([[b.id,{messageId:mid(2),status:"pending"}]]));
  await f.poller.poll();assert.equal(ch.stats.edits,0);assert.equal(ch.stats.sends,0);
});

test("an interrupted posting whose website record disappeared is recovered and redacted",async()=>{
  const a=app(1),ch=channel();ch.add(mid(1),a);
  const f=fixture([],ch,new Map([[a.id,{messageId:null,status:"posting"}]]));
  await f.poller.poll();
  assert.equal(ch.cards.get(mid(1)).embeds.length,0);assert.deepEqual(f.state.get(a.id),{messageId:mid(1),status:"removed"});
  assert.equal(ch.stats.sends,0);
});

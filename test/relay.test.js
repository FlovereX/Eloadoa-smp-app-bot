import test from "node:test";
import assert from "node:assert/strict";
import {PermissionsBitField} from "discord.js";
import {createCommunity,mirrorDiscordMessage} from "../src/community.js";
import {reviewEmbed,queuePayload,ownApplicationsPayload} from "../src/ui.js";
import {escapeText} from "../src/text.js";
import {informationNotice,reviewNotice} from "../src/onboarding.js";

const guildId="123456789012345678",botId="123456789012345679",staff="123456789012345680",user="123456789012345682",chat="123456789012345683",bug="123456789012345684";
const uuid="00000000-0000-4000-8000-000000000001";
const config={guildId,staffRoleId:staff,feedChannels:{chat,bug}};
/** Simulated clock and Discord. Timers only run when the test advances time. */
function harness({latency=0}={}){
  let time=1700000000000,next=1;const timers=new Map(),sent=[],logs=[];let failing=false;
  const later=(fn,ms)=>{timers.set(next,{fn,at:time+ms});return next++;};
  const flushMicrotasks=async()=>{for(let i=0;i<30;i++)await Promise.resolve();};
  const make=id=>({id,guild:{id:guildId,roles:{everyone:{id:guildId},cache:new Map([[staff,{permissions:new PermissionsBitField(0n)}]])}},isTextBased:()=>true,isThread:()=>false,
    permissionsFor:()=>new PermissionsBitField(0n),permissionOverwrites:{cache:new Map([[staff,{type:0,id:staff,allow:new PermissionsBitField(PermissionsBitField.Flags.ViewChannel)}]])},
    async send(p){if(latency)await new Promise(r=>later(r,latency));if(failing)throw Error("simulated outage");sent.push({id,p,time});return {};}});
  const channels={chat:make(chat),bug:make(bug)};
  const community=createCommunity({config,links:{get:id=>id===user?{uuid}:null},getChannel:k=>channels[k],botId:()=>botId,discordMember:async()=>({displayName:"Friend"}),
    now:()=>time,setTimer:later,clearTimer:id=>timers.delete(id),log:{error:m=>logs.push(m),warn:m=>logs.push(m),info(){}}});
  async function advance(ms){
    const end=time+ms;await flushMicrotasks();
    for(;;){const due=[...timers].filter(([,t])=>t.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];if(!due)break;timers.delete(due[0]);time=Math.max(time,due[1].at);due[1].fn();await flushMicrotasks();}
    time=end;await flushMicrotasks();
  }
  return {community,sent,logs,advance,fail:v=>failing=v,chat:()=>sent.filter(s=>s.id===chat),text:()=>sent.filter(s=>s.id===chat).map(s=>s.p.content).join("\n")};
}
let counter=0;
const event=(kind,text,player="Player")=>({id:(++counter).toString(16).padStart(32,"0"),kind,player,text});

test("200 chat lines in a minute all arrive in order, and a bug report still gets through",async()=>{
  const h=harness();
  for(let i=0;i<200;i++){
    assert.equal((await h.community.receive(event("chat","line-"+i+"."))).kind,"ok","line "+i);
    if(i===150)assert.equal((await h.community.receive(event("bug","The shop is broken"))).kind,"ok");
    await h.advance(300);
  }
  await h.advance(5000);
  assert.deepEqual([...h.text().matchAll(/line-(\d+)\./g)].map(m=>+m[1]),[...Array(200).keys()]);
  assert.equal(h.sent.filter(s=>s.id===bug).length,1);
  assert.ok(h.chat().length<=55,"Discord allows about one message a second: "+h.chat().length);
});
test("combined messages respect Discord's length limit and never ping",async()=>{
  const h=harness();
  for(let i=0;i<30;i++)assert.equal((await h.community.receive(event("chat",i+" @everyone "+"*".repeat(200)))).kind,"ok");
  await h.advance(60000);
  for(const {p} of h.chat()){assert.ok(p.content.length<=2000);assert.deepEqual(p.allowedMentions.parse,[]);assert.equal(p.flags,4);}
  assert.equal([...h.text().matchAll(/@everyone/g)].length,30);
});
test("a quiet chat line is delivered at once and only confirmed after Discord accepted it",async()=>{
  const h=harness();
  assert.equal((await h.community.receive(event("chat","Hello"))).kind,"ok");assert.equal(h.chat().length,1);
  await h.advance(10000);h.fail(true);
  assert.equal((await h.community.receive(event("chat","Lost"))).kind,"uncertain");
});
test("a flood is bounded, refused lines are counted once a minute, and chat recovers",async()=>{
  const h=harness();const results=[];
  for(let i=0;i<1000;i++)results.push((await h.community.receive(event("chat","flood "+i))).kind);
  assert.ok(results.includes("busy"));assert.ok(results.filter(r=>r==="ok").length<=300);
  assert.equal((await h.community.receive(event("bug","Still works"))).kind,"ok");
  await h.advance(61000);
  const lost=h.logs.filter(l=>/not mirrored/.test(l));assert.equal(lost.length,1);assert.match(lost[0],new RegExp("\\b"+results.filter(r=>r==="busy").length+"\\b"));
  assert.equal((await h.community.receive(event("chat","back again"))).kind,"ok");
});
test("a failed combined message is counted and does not block later chat",async()=>{
  const h=harness();await h.community.receive(event("chat","one"));
  h.fail(true);await h.community.receive(event("chat","two"));await h.community.receive(event("chat","three"));await h.advance(3000);
  h.fail(false);await h.community.receive(event("chat","four"));await h.advance(61000);
  assert.match(h.text(),/one/);assert.match(h.text(),/four/);assert.doesNotMatch(h.text(),/two|three/);
  assert.match(h.logs.join("\n"),/2 chat lines were not mirrored/);
});
test("slow Discord replies never cause overlapping or reordered chat messages",async()=>{
  const h=harness({latency:4000});void h.community.receive(event("chat","n1."));
  for(let i=2;i<=20;i++){await h.advance(500);void h.community.receive(event("chat","n"+i+"."));}
  await h.advance(60000);
  assert.deepEqual([...h.text().matchAll(/n(\d+)\./g)].map(m=>+m[1]),[...Array(20).keys()].map(i=>i+1));
});
test("stopping the bot delivers chat that was already accepted",async()=>{
  const h=harness();await h.community.receive(event("chat","first"));await h.community.receive(event("chat","second"));
  await h.community.close();assert.match(h.text(),/second/);
  assert.equal((await h.community.receive(event("chat","late"))).kind,"busy");
});

/** True when Discord would still see an unescaped "](" pair, following CommonMark backslash rules. */
function maskedLink(text){
  let open=false;
  for(let i=0;i<text.length;i++){
    if(text[i]==="\\"){i++;continue;}
    if(text[i]==="[")open=true;
    else if(text[i]==="]"&&open&&text[i+1]==="(")return true;
  }
  return false;
}
const disguises=["[Free ranks](https://evil.example/login)","[a](https://evil.example) [b](https://evil.example/x)","\\[Free\\](https://evil.example)","\\\\[Free](https://evil.example)","[[x]](https://evil.example)","[Free \\](https://evil.example)"];
test("the link check itself recognises working links",()=>{assert.ok(maskedLink("[a](b)"));assert.ok(maskedLink("\\\\[a](b)"));assert.ok(!maskedLink("\\[a\\](b)"));});
test("player and applicant text can never become a disguised link",async()=>{
  for(const text of disguises){
    assert.ok(!maskedLink(escapeText(text)),text);
    const h=harness();await h.community.receive(event("chat",text));await h.community.receive(event("bug",text));
    const a={id:"x",status:"denied",edition:"java",minecraftUsername:text,discordUsername:text,howHeard:text,reason:text,experience:text,message:text,denyReason:text,informationRequest:text,informationResponse:text,notes:text};
    const outputs=[h.text(),...h.sent.flatMap(s=>(s.p.embeds??[]).map(e=>e.toJSON().description)),
      ...[reviewEmbed(a,text),...queuePayload([{...a,status:"pending"}]).embeds,...ownApplicationsPayload([a,{...a,status:"pending"}]).embeds,...reviewNotice(a).embeds,...informationNotice({...a,status:"pending"}).embeds]
        .flatMap(e=>{const j=e.toJSON();return [j.description??"",...(j.fields??[]).map(f=>f.value)];})];
    for(const out of outputs)assert.ok(!maskedLink(out.replaceAll("**[Minecraft]","")),out);
  }
});
test("ordinary text and plain web addresses stay readable",()=>{
  assert.equal(escapeText("Hello there, 100% fine!"),"Hello there, 100% fine!");
  assert.equal(escapeText("see https://floverex.dev/eloadoa-smp"),"see https://floverex.dev/eloadoa-smp");
  assert.equal(escapeText("*bold*"),"\\*bold\\*");
});

const args={userId:user,guildId,channelId:chat};
const relayed=async(text)=>{const h=harness();const kind=await h.community.enqueueChat({...args,text});const batch=await h.community.pollChat(3);return kind==="queued"?Buffer.from(batch.messages[0].text,"base64").toString():kind;};
test("joined emoji and multi-line Discord messages reach the game as plain single lines",async()=>{
  assert.equal(await relayed("👨‍👩‍👧 hi"),"👨👩👧 hi");
  assert.equal(await relayed("first line\nsecond line"),"first line second line");
  assert.equal(await relayed("a \r\n\r\n  b"),"a b");
  assert.equal(await relayed("tab\there"),"tab here");
  assert.equal(await relayed("\n\n"),"invalid");
  assert.equal(await relayed("hidden\u202etext"),"invalid");
  assert.equal(await relayed("§csecret"),"invalid");
  assert.equal(await relayed("x".repeat(241)),"invalid");
});
test("a Discord message that cannot be relayed gets a reaction; a relayed one does not",async()=>{
  const h=harness();
  const message=(content,id=user)=>{const m={content,author:{id,bot:false},guildId,channelId:chat,attachments:{size:0},reactions:[],async react(e){this.reactions.push(e);}};return m;};
  const ok=message("Hello\nthere");await mirrorDiscordMessage(h.community,ok,false);assert.deepEqual(ok.reactions,[]);
  const fast=message("Again");await mirrorDiscordMessage(h.community,fast,false);assert.deepEqual(fast.reactions,["⏳"]);
  const stranger=message("Hi",staff);await mirrorDiscordMessage(h.community,stranger,false);assert.deepEqual(stranger.reactions,["🔗"]);
  const long=message("x".repeat(300));await mirrorDiscordMessage(h.community,long,false);assert.deepEqual(long.reactions,["⚠️"]);
  const forbidden=message("x".repeat(300));forbidden.react=async()=>{throw Error("Missing Permissions");};await mirrorDiscordMessage(h.community,forbidden,false);
});

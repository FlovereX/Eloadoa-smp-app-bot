import test from "node:test";
import assert from "node:assert/strict";
import {once} from "node:events";
import {request} from "node:http";
import {PermissionsBitField,EmbedBuilder} from "discord.js";
import {createCommunity,validateEvent,validText,bugPermission} from "../src/community.js";
import {loadConfig} from "../src/config.js";
import {startBridge,createSnapshots,sign} from "../src/bridge.js";
import {projectBoardPayload,isProjectBoard} from "../src/live-ui.js";
import {compareMilestones} from "../src/milestones.js";
const guildId="123456789012345678",botId="123456789012345679",staff="123456789012345680",review="123456789012345681",user="123456789012345682",chat="123456789012345683",bug="123456789012345684",death="123456789012345685",achievement="123456789012345686",auction="123456789012345687",alert="123456789012345688",consoleChannel="123456789012345689",project="123456789012345690";
const uuid="00000000-0000-4000-8000-000000000001";
const env={DISCORD_BOT_TOKEN:"token",SMP_BOT_API_KEY:"key",SMP_BOT_GUILD_ID:guildId,SMP_BOT_CHANNEL_ID:review,SMP_BRIDGE_ENABLED:"true",SMP_BRIDGE_ALLOWED_IP:"127.0.0.1",SMP_BRIDGE_SECRET:"a".repeat(64)};
const config={guildId,staffRoleId:staff,feedChannels:{chat,bug,death,achievement,auction,alert,console:consoleChannel,project}};
const permissions=PermissionsBitField.Flags;
const log={error(){},info(){}};
function harness(){
  let clock=1700000000000,link={uuid,name:"Player"},counter=0,publicStaff=false,member={displayName:"Test Discord",username:"testdiscord"};
  const sent=[],channels=new Map(),messages=new Map();
  for(const id of Object.values(config.feedChannels)){
    const c={id,guild:{id:guildId,roles:{everyone:{id:guildId},cache:new Map([[staff,{permissions:new PermissionsBitField(0n)}]])}},
      isTextBased:()=>true,isThread:()=>false,permissionsFor:()=>new PermissionsBitField(publicStaff?permissions.ViewChannel:0n),
      permissionOverwrites:{cache:new Map([[staff,{type:0,id:staff,allow:new PermissionsBitField(permissions.ViewChannel)}]])},
      async send(p){
        const m={id:String(100000000000000000n+BigInt(++counter)),channelId:id,author:{id:botId},embeds:(p.embeds??[]).map(e=>e.toJSON()),async edit(v){this.embeds=v.embeds.map(e=>e.toJSON());this.components=v.components;return this;}};
        sent.push({id,p,m});messages.set(m.id,m);return m;
      },messages:{fetch:async ({message})=>messages.get(message)}};
    channels.set(id,c);
  }
  const links={get:id=>id===user?link:null};
  const community=createCommunity({config,links,getChannel:kind=>channels.get(config.feedChannels[kind]),botId:()=>botId,discordMember:async()=>member,now:()=>clock,log});
  return {community,links,sent,channels,advance:ms=>clock+=ms,unlink:()=>link=null,openStaff:()=>publicStaff=true,setMember:value=>member=value};
}
const event=(kind,id=1,text="Test event")=>({kind,id:id.toString(16).padStart(32,"0"),player:"Player",text});
test("event schema accepts only named feed types and bounded plain text",()=>{
  assert.ok(validateEvent(event("chat",1,"Hello 🎮")));
  assert.ok(!validateEvent(event("command")));
  assert.ok(!validateEvent({...event("bug"),channelId:review}));
  assert.ok(!validateEvent(event("chat",1,"x".repeat(241))));
  assert.ok(!validText("x\ny"));assert.ok(!validText("§csecret"));assert.ok(!validText("\ud800"));
});
test("feed channels are opt-in, independent, require trusted source and cannot reuse reviews/status",()=>{
  assert.equal(loadConfig(env).feedChannels.chat,undefined);
  assert.equal(loadConfig({...env,SMP_CHAT_CHANNEL_ID:chat}).feedChannels.chat,chat);
  for(const extra of [{SMP_CHAT_CHANNEL_ID:review},{SMP_CHAT_CHANNEL_ID:chat,SMP_DEATH_CHANNEL_ID:chat},{SMP_CHAT_CHANNEL_ID:chat,SMP_BRIDGE_ALLOWED_IP:""},{SMP_CHAT_CHANNEL_ID:chat,SMP_BRIDGE_ENABLED:"false"},{SMP_CHAT_DISCORD_MESSAGES:"true"}])
    assert.throws(()=>loadConfig({...env,...extra}));
});
test("routes approved events exclusively to the configured channel and suppresses pings",async()=>{
  const h=harness();
  for(const [kind,destination] of Object.entries({chat,death,achievement,auction,bug,alert,lifecycle:consoleChannel})){
    assert.deepEqual(await h.community.receive(event(kind,h.sent.length+1,"@everyone *message*")),{kind:"ok"});
    assert.equal(h.sent.at(-1).id,destination);assert.deepEqual(h.sent.at(-1).p.allowedMentions.parse,[]);
  }
  assert.deepEqual(await h.community.receive(event("chat",1)),{kind:"duplicate"});
  h.openStaff();assert.deepEqual(await h.community.receive(event("bug",999)),{kind:"uncertain"});
  assert.equal(h.sent.length,7);
});
test("staff bug buttons acknowledge/resolve persisted card, reject forged authors and stale action",async()=>{
  const h=harness();await h.community.receive(event("bug"));
  const m=h.sent[0].m,interaction={customId:"bug_ack_"+event("bug").id,guildId,channelId:bug,member:{roles:[staff]},message:m};
  assert.ok(bugPermission(interaction,config));
  assert.equal(await h.community.bugAction({...interaction,member:{roles:[]}}),"forbidden");
  assert.equal(await h.community.bugAction({...interaction,message:{...m,author:{id:user}}}),"forbidden");
  assert.equal(await h.community.bugAction(interaction),"acknowledged");assert.equal(m.embeds[0].fields[1].value,"Acknowledged");
  assert.equal(await h.community.bugAction(interaction),"unchanged");
  assert.equal(await h.community.bugAction({...interaction,customId:"bug_resolve_"+event("bug").id}),"resolved");
  assert.equal(m.embeds[0].fields[1].value,"Resolved");assert.equal(m.components[0].toJSON().components[1].disabled,true);
});
test("chat uses exact linked UUID, channel and bounded expiry; revoked link drops queued message",async()=>{
  const h=harness();const args={userId:user,guildId,channelId:chat,text:"Hello"};
  assert.equal(await h.community.enqueueChat({...args,channelId:review}),"invalid");
  assert.equal(await h.community.enqueueChat({...args,isBot:true}),"invalid");
  assert.equal(await h.community.enqueueChat({...args,userId:staff}),"link");
  assert.equal(await h.community.enqueueChat(args),"queued");
  assert.equal(await h.community.enqueueChat(args),"busy");
  assert.deepEqual(await h.community.pollChat(),{kind:"message",uuid,text:"SGVsbG8="});
  assert.deepEqual(await h.community.pollChat(),{kind:"none"});
  h.advance(8000);assert.equal(await h.community.enqueueChat(args),"queued");h.advance(30001);
  assert.deepEqual(await h.community.pollChat(),{kind:"none"});
  assert.equal(await h.community.enqueueChat(args),"queued");h.unlink();assert.deepEqual(await h.community.pollChat(),{kind:"none"});
});
test("schema 2 uses fresh trusted Discord member name; denies timeouts, departures and revoked membership",async()=>{
  const h=harness();const args={userId:user,guildId,channelId:chat,text:"Hello"};
  assert.equal(await h.community.enqueueChat({...args,timedOut:true}),"invalid");
  assert.equal(await h.community.enqueueChat({...args,displayName:"Spoof"}),"queued");
  h.setMember({displayName:"Renamed",username:"discorduser"});
  assert.deepEqual(await h.community.pollChat(2),{kind:"message",uuid,text:"SGVsbG8=",display:Buffer.from("Renamed").toString("base64")});
  h.advance(2001);assert.equal(await h.community.enqueueChat(args),"queued");
  h.setMember(null);assert.deepEqual(await h.community.pollChat(2),{kind:"none"});
  h.advance(2001);assert.equal(await h.community.enqueueChat(args),"queued");
  h.setMember({displayName:"bad\nname",username:"discorduser"});
  assert.deepEqual(await h.community.pollChat(2),{kind:"message",uuid,text:"SGVsbG8=",display:Buffer.from("discorduser").toString("base64")});
});
test("schema 3 drains at most four messages in FIFO order without replay; old schemas stay compatible",async()=>{
  const h=harness(),args={userId:user,guildId,channelId:chat};
  for(let i=0;i<5;i++){
    assert.equal(await h.community.enqueueChat({...args,text:"Message "+i}),"queued");
    assert.equal(await h.community.enqueueChat({...args,text:"Spam"}),"busy");
    h.advance(2001);
  }
  const batch=await h.community.pollChat(3);
  assert.equal(batch.kind,"batch");assert.equal(batch.messages.length,4);
  assert.deepEqual(batch.messages.map(m=>Buffer.from(m.text,"base64").toString()),["Message 0","Message 1","Message 2","Message 3"]);
  assert.ok(batch.messages.every(m=>m.uuid===uuid&&Buffer.from(m.display,"base64").toString()==="Test Discord"));
  const last=await h.community.pollChat(2);
  assert.equal(Buffer.from(last.text,"base64").toString(),"Message 4");
  assert.deepEqual(await h.community.pollChat(3),{kind:"none"});
});
test("batch moderation checks are concurrent and fresh; revoke, timeout and expiry fail closed independently",async()=>{
  const ids=[user,staff,review,botId],records=new Map(ids.map((id,i)=>[id,{uuid:"00000000-0000-4000-8000-00000000000"+(i+1)}]));
  let time=1700000000000;
  const pending=new Map(),contexts=new Set();
  const c=createCommunity({config,links:{get:id=>records.get(id)},getChannel:()=>null,botId:()=>botId,now:()=>time,log,
    discordMember:(id,context)=>{contexts.add(context);return new Promise(resolve=>pending.set(id,resolve));}});
  for(let i=0;i<4;i++)assert.equal(await c.enqueueChat({userId:ids[i],guildId,channelId:chat,text:"Message "+i}),"queued");
  const poll=c.pollChat(3);
  assert.equal(pending.size,4);assert.equal(contexts.size,1);
  assert.deepEqual(await c.pollChat(3),{kind:"none"});
  // The eligible message is retained even though a member is no longer allowed and another link is revoked.
  records.delete(staff);
  pending.get(botId)({displayName:"Fourth"});
  pending.get(review)(null);
  pending.get(staff)({displayName:"Revoked"});
  pending.get(user)({displayName:"First"});
  const batch=await poll;
  assert.deepEqual(batch.messages.map(m=>Buffer.from(m.text,"base64").toString()),["Message 0","Message 3"]);
  time+=2001;
  assert.equal(await c.enqueueChat({userId:user,guildId,channelId:chat,text:"Expired in flight"}),"queued");
  const next=c.pollChat(3);
  assert.equal(contexts.size,2);time+=30001;
  pending.get(user)({displayName:"First"});
  assert.deepEqual(await next,{kind:"none"});
});
test("event rates are bounded independently",async()=>{
  const h=harness();for(let i=1;i<=8;i++)assert.equal((await h.community.receive(event("bug",i))).kind,"ok");
  assert.equal((await h.community.receive(event("bug",9))).kind,"busy");
  assert.equal((await h.community.receive(event("death",10))).kind,"ok");
  h.advance(60001);assert.equal((await h.community.receive(event("bug",11))).kind,"ok");
});
test("project board ownership and stale report, milestone routing separates project and guild",()=>{
  const p=projectBoardPayload({},null);assert.match(p.embeds[0].toJSON().description,/Waiting for fresh/);
  assert.ok(isProjectBoard({author:{id:botId},embeds:[p.embeds[0].toJSON()]},botId));
  assert.ok(!isProjectBoard({author:{id:user},embeds:[p.embeds[0].toJSON()]},botId));
  const r=compareMilestones({schema:1,phase:1,guilds:[[uuid,1]],guildsInitialized:true},{foreman:{unlocked:2},guilds:[{id:uuid,name:"Test",level:5}]});
  assert.equal(r.projectEvents.length,1);assert.equal(r.guildEvents.length,1);assert.equal(r.events.length,2);
});
test("private HTTP community routes bind exact SMP IP and sign response; verification cannot access",async t=>{
  const h=harness(),secret="a".repeat(64),verify="b".repeat(64);
  const server=startBridge({config:{bridgeBind:"127.0.0.1",bridgePort:0,bridgeAllowedIp:"127.0.0.1",bridgeSecret:secret,verificationEnabled:true,verificationIp:"127.0.0.2",verificationSecret:verify},snapshots:createSnapshots(),links:h.links,community:h.community,log});
  await once(server,"listening");t.after(()=>new Promise(r=>server.close(r)));
  let i=0;const feed="/bridge/v1/event",poll="/bridge/v1/chat-poll";
  function post(route,data,source,key,nonce=String(++i).padStart(32,"0")){
    const body=JSON.stringify(data),time=String(Math.floor(Date.now()/1000));
    return new Promise((resolve,reject)=>{
      const req=request({hostname:"127.0.0.1",port:server.address().port,path:route,method:"POST",localAddress:source,headers:{"content-type":"application/json","x-eloadoa-timestamp":time,"x-eloadoa-nonce":nonce,"x-eloadoa-signature":sign(key,"POST",route,time,nonce,body)}},res=>{
        let raw="";res.setEncoding("utf8");res.on("data",c=>raw+=c);res.on("end",()=>resolve({status:res.statusCode,body:JSON.parse(raw),signed:res.headers["x-eloadoa-response-signature"]===sign(key,"RESPONSE",route,time,nonce,raw)}));
      });req.on("error",reject);req.end(body);
    });
  }
  assert.equal((await post(feed,event("death"),"127.0.0.2",verify)).status,403);
  assert.equal((await post(feed,event("death"),"127.0.0.1",verify)).status,401);
  assert.deepEqual(await post(feed,event("death"),"127.0.0.1",secret),{status:200,body:{kind:"ok"},signed:true});
  assert.equal((await post(poll,{},"127.0.0.2",secret)).status,403);
  assert.equal((await post(poll,{command:"op"},"127.0.0.1",secret)).status,400);
  await h.community.enqueueChat({userId:user,guildId,channelId:chat,text:"Hello"});
  const nonce="f".repeat(32);
  assert.deepEqual(await post(poll,{},"127.0.0.1",secret,nonce),{status:200,body:{kind:"message",uuid,text:"SGVsbG8="},signed:true});
  assert.equal((await post(poll,{},"127.0.0.1",secret,nonce)).status,401);
  assert.equal((await post(poll,{schema:4},"127.0.0.1",secret)).status,400);
  h.advance(2001);
  await h.community.enqueueChat({userId:user,guildId,channelId:chat,text:"Hello"});
  assert.deepEqual(await post(poll,{schema:2},"127.0.0.1",secret),{status:200,body:{kind:"message",uuid,text:"SGVsbG8=",display:Buffer.from("Test Discord").toString("base64")},signed:true});
  h.advance(2001);
  await h.community.enqueueChat({userId:user,guildId,channelId:chat,text:"One"});
  h.advance(2001);
  await h.community.enqueueChat({userId:user,guildId,channelId:chat,text:"Two"});
  assert.equal((await post(poll,{schema:3},"127.0.0.2",verify)).status,403);
  const batch=await post(poll,{schema:3},"127.0.0.1",secret);
  assert.equal(batch.status,200);assert.equal(batch.signed,true);
  assert.equal(batch.body.kind,"batch");
  assert.deepEqual(batch.body.messages.map(m=>Buffer.from(m.text,"base64").toString()),["One","Two"]);
  assert.deepEqual(await post(poll,{schema:3},"127.0.0.1",secret),{status:200,body:{kind:"none"},signed:true});
});

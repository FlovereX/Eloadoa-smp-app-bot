import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { validateMaintenance } from "./maintenance-schema.js";

const UUID=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const DISCORD_ID=/^\d{17,20}$/;
const TOKEN=/^[0-9a-f]{12}$/i;
const NONCE=/^[0-9a-f]{32}$/;
const SIGNATURE=/^[0-9a-f]{64}$/;
const NAME=/^(?:[A-Za-z0-9_]{1,16}|\.[\p{L}\p{M}\p{N}_]+(?:#[0-9]{1,14})?)$/u;
const MATERIALS=["spruce-log","spruce-plank","stone","chain","iron","amethyst","lantern"];
const MAX_BODY=200000, STALE_MS=120000;
export function privateIpv4(address) {
  const ip=String(address||"").replace(/^::ffff:/,"");
  if(!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(ip))return false;
  const [a,b,c,d]=ip.split(".").map(Number);
  if([a,b,c,d].some(n=>n>255))return false;
  return a===127||a===10||(a===172&&b>=16&&b<=31)||(a===192&&b===168);
}
export function sign(secret, method, route, time, nonce, body) {
  return crypto.createHmac("sha256",secret).update(method+"\n"+route+"\n"+time+"\n"+nonce+"\n").update(body).digest("hex");
}
export function createAuthenticator(secret, now=Date.now) {
  const seen=new Map();
  return (method,route,headers,body)=>{
    const time=headers["x-eloadoa-timestamp"],nonce=headers["x-eloadoa-nonce"],sig=headers["x-eloadoa-signature"];
    if(typeof time!=="string"||!/^\d{10,12}$/.test(time)||typeof nonce!=="string"||!NONCE.test(nonce)||typeof sig!=="string"||!SIGNATURE.test(sig))return false;
    const current=now();
    if(Math.abs(current-Number(time)*1000)>60000)return false;
    for(const [old,expires] of seen)if(expires<=current)seen.delete(old);
    if(seen.has(nonce)||seen.size>=3000)return false;
    if(!crypto.timingSafeEqual(Buffer.from(sign(secret,method,route,time,nonce,body),"hex"),Buffer.from(sig,"hex")))return false;
    seen.set(nonce,current+120000);return true;
  };
}
function number(n,min,max) { return Number.isSafeInteger(n)&&n>=min&&n<=max; }
export function validPlayerName(name){return typeof name==="string"&&name.length<=33&&NAME.test(name);}
export function validateSnapshot(value){
  if(!value||value.schema!==1||value.server!=="eloadoa"||!number(value.generatedAt,1,Number.MAX_SAFE_INTEGER)||!number(value.players,0,100000))throw new Error("Invalid snapshot");
  let foreman=null,guilds=null;
  if(value.foreman!==null){
    const f=value.foreman;
    if(!f||!number(f.built,1,5)||!number(f.unlocked,f.built,5)||!Array.isArray(f.materials)||f.materials.length!==7)throw new Error("Invalid Foreman");
    const seen=new Set();
    const materials=f.materials.map(m=>{
      if(!m||!MATERIALS.includes(m.key)||seen.has(m.key)||!number(m.current,0,100000000)||!number(m.target,0,100000000)||!number(m.next,0,m.target))throw new Error("Invalid material");
      seen.add(m.key);return {key:m.key,current:m.current,target:m.target,next:m.next};
    });
    foreman={built:f.built,unlocked:f.unlocked,materials};
  }
  if(value.guilds!==null){
    if(!Array.isArray(value.guilds)||value.guilds.length>500)throw new Error("Invalid guild snapshot");
    const seen=new Set();
    guilds=value.guilds.map(g=>{
      if(!g||!UUID.test(g.id||"")||seen.has(g.id)||typeof g.name!=="string"||!/^[A-Za-z0-9][A-Za-z0-9 _-]{2,23}$/.test(g.name)||
        typeof g.tag!=="string"||!/^(?:[A-Z0-9]{2,6})?$/.test(g.tag)||!number(g.xp,0,612500)||!number(g.members,1,40))throw new Error("Invalid guild");
      seen.add(g.id);let level=1;while(level<50&&g.xp>=250*level*(level+1))level++;
      return {id:g.id,name:g.name,tag:g.tag,xp:g.xp,members:g.members,level};
    }).sort((a,b)=>b.xp-a.xp||a.name.localeCompare(b.name)||a.id.localeCompare(b.id));
  }
  return {schema:1,server:"eloadoa",generatedAt:value.generatedAt,players:value.players,foreman,guilds,
    ...(value.maintenance===undefined?{}:{maintenance:validateMaintenance(value.maintenance,value.generatedAt)})};
}
export function createSnapshots(now=Date.now){
  let latest=null;
  return { accept(value){
    const item=validateSnapshot(value),current=now();
    if(Math.abs(item.generatedAt-current)>STALE_MS||latest&&item.generatedAt<=latest.generatedAt)throw new Error("Stale snapshot");
    latest={...item,receivedAt:current};return latest;
  }, get(){return latest&&now()-latest.receivedAt<=STALE_MS?latest:null;} };
}
export function atomicJson(file, value) {
  fs.mkdirSync(path.dirname(file),{recursive:true});
  const tmp=file+"."+process.pid+".tmp";
  try{fs.writeFileSync(tmp,JSON.stringify(value,null,2),{mode:0o600});fs.renameSync(tmp,file);}
  finally{if(fs.existsSync(tmp))fs.unlinkSync(tmp);}
}
function readLinks(file) {
  try {
    const data=JSON.parse(fs.readFileSync(file,"utf8"));
    if(data?.schema!==1||!Array.isArray(data.links))throw new Error("Invalid link store");
    const users=new Set(),players=new Set();
    for(const l of data.links){
      if(!l||!DISCORD_ID.test(l.discordId)||!UUID.test(l.uuid)||!validPlayerName(l.name)||!number(l.linkedAt,1,Number.MAX_SAFE_INTEGER)||users.has(l.discordId)||players.has(l.uuid))throw new Error("Invalid link entry");
      users.add(l.discordId);players.add(l.uuid);
    }
    return data.links;
  }catch(error){if(error.code==="ENOENT")return [];throw new Error("Link state is corrupt; restore its backup.");}
}
export function createLinks(file, now=Date.now, random=()=>crypto.randomBytes(6).toString("hex")){
  let records=readLinks(file);
  const codes=new Map(),lastIssue=new Map(),attempts=new Map();
  function prune(){
    const current=now();
    for(const [code,entry] of codes)if(entry.expires<=current)codes.delete(code);
    for(const [key,time] of lastIssue)if(time+60000<=current)lastIssue.delete(key);
    for(const [key,entry] of attempts)if(entry.expires<=current)attempts.delete(key);
  }
  function save(next){atomicJson(file,{schema:1,links:next});records=next;}
  const find=discordId=>records.find(l=>l.discordId===discordId)||null;
  return {
    issue(discordId){
      prune();
      if(!DISCORD_ID.test(discordId))return {kind:"invalid"};
      if(find(discordId))return {kind:"linked"};
      if(lastIssue.has(discordId)||codes.size>=5000)return {kind:"rate"};
      for(const [key,entry] of codes)if(entry.discordId===discordId)codes.delete(key);
      let code;do{code=random().toLowerCase();}while(codes.has(code));
      if(!TOKEN.test(code))throw new Error("Invalid generated link code");
      codes.set(code,{discordId,expires:now()+600000});lastIssue.set(discordId,now());return {kind:"issued",code};
    },
    redeem(code,uuid,name){
      prune();
      if(!TOKEN.test(code||"")||!UUID.test(uuid||"")||!validPlayerName(name))return {kind:"invalid"};
      uuid=uuid.toLowerCase();code=code.toLowerCase();
      let a=attempts.get(uuid);if(!a){if(attempts.size>=10000)return {kind:"rate"};a={count:0,expires:now()+60000};attempts.set(uuid,a);}
      if(++a.count>5)return {kind:"rate"};
      const info=codes.get(code);if(!info)return {kind:"invalid"};
      if(records.some(l=>l.uuid===uuid||l.discordId===info.discordId))return {kind:"linked"};
      if(records.length>=50000)return {kind:"rate"};
      save([...records,{discordId:info.discordId,uuid,name,linkedAt:now()}]);codes.delete(code);
      return {kind:"success"};
    },
    get:find,
    isLinked(uuid){return typeof uuid==="string"&&UUID.test(uuid)&&records.some(l=>l.uuid.toLowerCase()===uuid.toLowerCase());},
    unlink(discordId){
      if(!find(discordId))return false;
      save(records.filter(l=>l.discordId!==discordId));
      return true;
    }
  };
}
export function startBridge({config,snapshots,links,access,waitAdmissions,community,log=console}){
  const authenticate=createAuthenticator(config.bridgeSecret);
  const verifyAuthenticate=config.verificationEnabled?createAuthenticator(config.verificationSecret):null;
  const accessAuthenticate=config.accessEnabled&&access?createAuthenticator(config.accessSecret):null;
  const server=http.createServer({requestTimeout:10000,headersTimeout:5000,maxHeaderSize:8192},async(req,res)=>{
    let responseSecret=null;
    function respond(code,object){if(res.destroyed)return;const body=JSON.stringify(object),headers={"Content-Type":"application/json","Cache-Control":"no-store","Connection":"close"};
      if(responseSecret)headers["X-Eloadoa-Response-Signature"]=sign(responseSecret,"RESPONSE",req.url,req.headers["x-eloadoa-timestamp"],req.headers["x-eloadoa-nonce"],body);
      res.writeHead(code,headers);res.end(body);}
    try{
      const remote=String(req.socket.remoteAddress||"").replace(/^::ffff:/,"");
      if(!privateIpv4(remote))return respond(403,{error:"forbidden"});
      if(req.method!=="POST"||!["/bridge/v1/snapshot","/bridge/v1/link","/bridge/v1/verify-link","/bridge/v1/verify-status","/bridge/v1/wait-eligibility","/bridge/v1/access","/bridge/v1/event","/bridge/v1/chat-poll"].includes(req.url))return respond(404,{error:"not found"});
      const isAccess=req.url==="/bridge/v1/access";
      const feedEvent=req.url==="/bridge/v1/event",chatPoll=req.url==="/bridge/v1/chat-poll";
      if((feedEvent||chatPoll)&&(!community||!config.bridgeAllowedIp))return respond(404,{error:"not found"});
      if(isAccess&&(!accessAuthenticate||!config.bridgeAllowedIp))return respond(404,{error:"not found"});
      const waitLookup=req.url==="/bridge/v1/wait-eligibility";
      if(waitLookup&&(!waitAdmissions||!config.bridgeAllowedIp))return respond(404,{error:"not found"});
      const verification=req.url==="/bridge/v1/verify-link"||req.url==="/bridge/v1/verify-status"||waitLookup;
      if(verification&&!verifyAuthenticate)return respond(404,{error:"not found"});
      const allowed=verification?config.verificationIp:config.bridgeAllowedIp;
      if(allowed&&remote!==allowed)return respond(403,{error:"forbidden"});
      if(!allowed&&verification)return respond(403,{error:"forbidden"});
      if(!/^application\/json(?:;|$)/i.test(req.headers["content-type"]||""))return respond(415,{error:"unsupported content"});
      if(Number(req.headers["content-length"])>MAX_BODY)return respond(413,{error:"too large"});
      const chunks=[];let size=0;for await(const chunk of req){size+=chunk.length;if(size>MAX_BODY){req.destroy();return;}chunks.push(chunk);}
      const body=Buffer.concat(chunks);
      if(!(isAccess?accessAuthenticate:verification?verifyAuthenticate:authenticate)(req.method,req.url,req.headers,body))return respond(401,{error:"unauthorized"});
      responseSecret=isAccess?config.accessSecret:waitLookup?config.verificationSecret:(chatPoll||feedEvent)?config.bridgeSecret:null;
      const data=JSON.parse(body.toString("utf8"));
      if(isAccess)return respond(200,access.receive(data));
      if(feedEvent)return respond(200,await community.receive(data));
      if(chatPoll){
        if(!data||typeof data!=="object"||Array.isArray(data)||!(Object.keys(data).length===0||Object.keys(data).length===1&&[2,3].includes(data.schema)))return respond(400,{error:"invalid request"});
        return respond(200,await community.pollChat(data.schema??1));
      }
      if(req.url.endsWith("/snapshot")){
        const accepted=snapshots.accept(data);
        // Never include the membership list in the shared live/status snapshot.
        if(waitAdmissions&&config.bridgeAllowedIp)waitAdmissions.accept(data.waitAdmissions,accepted.generatedAt);
        return respond(200,{kind:"ok"});
      }
      if(waitLookup){
        if(!data||typeof data.uuid!=="string"||!UUID.test(data.uuid)||Object.keys(data).length!==1)return respond(400,{error:"invalid request"});
        return respond(200,{kind:waitAdmissions.check(data.uuid.toLowerCase())});
      }
      if(req.url==="/bridge/v1/verify-status"){
        if(!data||typeof data.uuid!=="string"||!UUID.test(data.uuid)||Object.keys(data).length!==1)return respond(400,{error:"invalid request"});
        return respond(200,{kind:links.isLinked(data.uuid)?"linked":"unlinked"});
      }
      return respond(200,links.redeem(data.code,data.uuid,data.name));
    }catch{respond(400,{error:"invalid request"});}
  });
  server.maxConnections=20;
  server.on("error",()=>log.error("Minecraft bridge listener error; check the configured private bind and port."));
  server.listen(config.bridgePort,config.bridgeBind,()=>log.info("Minecraft bridge listening on configured private interface."));
  return server;
}

import test from "node:test";
import assert from "node:assert/strict";
import { createSiteApi } from "../src/site-api.js";
import { reviewPayload, ownApplicationsPayload, moderationModal, slashCommands } from "../src/ui.js";
import { parseReviewAction, acceptanceProblem } from "../src/review.js";
import { reviewNotice, informationNotice } from "../src/onboarding.js";
const id="00000000-0000-4000-8000-000000000009", userId="123456789012345678";
const a={id,status:"pending",edition:"java",minecraftUsername:"Player",discordUserId:userId,notes:"private reviewer note",informationRequest:"What will you build?"};
const deadline="2027-01-05T12:00:00.000Z";
test("staff controls remain on existing cards; acceptance pauses for outstanding information",()=>{
 const payload=reviewPayload(a,{});
 const buttons=payload.components.flatMap(row=>row.toJSON().components);
 assert.equal(buttons.find(b=>b.label==="Accept").disabled,true);
 assert.equal(buttons.find(b=>b.label==="Request Information").disabled,true);
 assert.equal(Boolean(buttons.find(b=>b.label==="Staff Notes").disabled),false);
 assert.equal(Boolean(buttons.find(b=>b.label==="Refresh").disabled),false);
 assert.equal(acceptanceProblem({...a,informationResponse:"Market"}),null);
 assert.ok(acceptanceProblem({...a,requiresClaim:true,discordUserId:null}));
 assert.deepEqual(parseReviewAction("smp_request_input_"+id),{action:"request_input",id});
 assert.equal(moderationModal(id,"note").toJSON().custom_id,"smp_note_input_"+id);
 assert.ok(slashCommands.some(c=>c.name==="applicationreply"));
});
test("applicant summaries and DMs never expose private notes; denial displays deadline; requests show question",()=>{
 const own=JSON.stringify(ownApplicationsPayload([a]));
 assert.ok(own.includes(a.informationRequest));assert.ok(!own.includes(a.notes));
 const denied={...a,status:"denied",denyReason:"Please improve your answers.",reapplyAfter:deadline};
 for(const msg of [ownApplicationsPayload([denied]),reviewNotice(denied)]){
  const json=JSON.stringify(msg);assert.ok(json.includes(denied.denyReason));assert.ok(json.includes("Reapply after"));assert.ok(!json.includes(a.notes));
 }
 assert.ok(!JSON.stringify(informationNotice(a)).includes(a.notes));
 const huge="**".repeat(3000);
 const full={...denied,minecraftUsername:huge,discordUsername:huge,reason:huge,experience:huge,message:huge,howHeard:huge,notes:huge,informationRequest:huge,informationResponse:huge,denyReason:huge};
 const p=reviewPayload(full,{},"Moderator",{link:huge,access:huge,grant:false,refresh:true,revoke:true});
 const e=p.embeds[0].toJSON();assert.ok(e.fields.reduce((n,f)=>n+f.name.length+f.value.length,0)+e.title.length+e.footer.text.length<=6000);
});
test("API returns cooldown/duplicate claim outcomes and binds moderation requests to authenticated actor",async()=>{
 const calls=[];
 const api=createSiteApi({site:"https://example.test",apiKey:"test"},async(url,opts)=>{
  const body=JSON.parse(opts.body);calls.push(body);
  const result=body.action==="claim"?{kind:"cooldown",reapplyAfter:deadline}:body.action==="review"?{kind:"blocked",application:a}:{kind:"success",application:a};
  return new Response(JSON.stringify(result));
 });
 assert.deepEqual(await api.claim(userId,"a".repeat(32)),{kind:"cooldown",reapplyAfter:deadline});
 assert.equal((await api.moderate(id,"note","note",userId)).kind,"success");
 assert.deepEqual(calls[1],{action:"note",userId,id,text:"note"});
 assert.equal((await api.update(id,"accepted",undefined,userId)).kind,"blocked");
 await assert.rejects(api.moderate(id,"reply","x".repeat(501),userId),/Invalid/);
});

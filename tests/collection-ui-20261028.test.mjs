import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {pathToFileURL,fileURLToPath} from "node:url";
import {runInNewContext} from "node:vm";
import {createOrderService} from "../order-service.mjs";

const base=fileURLToPath(new URL("../",import.meta.url));
const {defaultSiteSettings,getOrderingStatus,mergeSettings}=await import(pathToFileURL(base+"site-settings.mjs").href);
const {getCollectionWindow,validateCollectionTime}=await import(pathToFileURL(base+"collection-time.mjs").href);
const source=await readFile(base+"script.js","utf8");
const ux=await readFile(base+"ux-refinements.css","utf8");
const manager=await readFile(base+"admin-refinements.css","utf8");
const html=await readFile(base+"index.html","utf8");
const terms=await readFile(base+"terms.html","utf8");
const date=s=>new Date(s);
const now=date("2026-10-28T10:00:20Z");
const expectedNotice="Earliest collection is 10:16 (London time).";

test("collection requires at least 15 full minutes, including fractional seconds",()=>{
  assert.equal(defaultSiteSettings.ordering.preparationMinutes,20);
  assert.equal(getCollectionWindow(date("2026-10-28T10:00:00Z")).min,"10:15");
  assert.equal(getCollectionWindow(date("2026-10-28T10:00:00.001Z")).min,"10:16");
  assert.equal(getCollectionWindow(date("2026-10-28T10:59:59.999Z")).min,"11:15");
  const w=getCollectionWindow(now,defaultSiteSettings);
  assert.equal(w.available,true);
  assert.equal(w.min,"10:16");
  assert.equal(w.message,expectedNotice);
});
test("customers can choose a minute anywhere within the collection window",()=>{
  for(const time of ["10:16","10:17","10:45","16:50","17:00"]){
    assert.equal(validateCollectionTime(time,now,defaultSiteSettings),"",time);
  }
  for(const time of ["09:59","10:00","10:01","10:14","10:15","17:01"]){
    assert.match(validateCollectionTime(time,now),/between 10:16 and 17:00/,time);
  }
});
test("collection time is mandatory, including for the server",()=>{
  for(const value of ["","bad","24:01",null]) assert.match(validateCollectionTime(value,now,defaultSiteSettings),/Choose your preferred collection time/);
  assert.match(html,/<input name="time" type="time" required autocomplete="off"/);
  assert.match(source,/name === "time"\) message = validateCollectionTime\(field\.value/);
});
test("London opening and last-order times hold on weekdays and on Sundays in British Summer Time",()=>{
  for(const [opens,first,lastOrder,last] of [
    ["2026-10-28T09:00:00Z","09:15","2026-10-28T16:45:00Z","17:00"],
    ["2026-07-19T09:00:00Z","10:15","2026-07-19T13:45:00Z","15:00"],
  ]){
    assert.equal(getCollectionWindow(new Date(Date.parse(opens)-1)).available,false);
    assert.equal(getCollectionWindow(date(opens)).min,first);
    const final=getCollectionWindow(date(lastOrder));
    assert.equal(final.available,true);
    assert.equal(final.min,last);
    assert.equal(final.max,last);
    assert.equal(validateCollectionTime(last,date(lastOrder)),"");
    const after=new Date(Date.parse(lastOrder)+1);
    assert.equal(getOrderingStatus(after).isOpen,false);
    assert.equal(getCollectionWindow(after).available,false);
  }
});
test("stored preparation estimates never change the 15-minute minimum",()=>{
  for(const value of [undefined,null,0,15,"15",19,20.5,61,"bad",[30]]){
    const settings=structuredClone(defaultSiteSettings);
    settings.ordering.preparationMinutes=value;
    assert.equal(mergeSettings(defaultSiteSettings,settings).ordering.preparationMinutes,20);
    assert.equal(getCollectionWindow(now,settings).min,"10:16");
  }
  for(const value of [20,"30",60]){
    const settings=mergeSettings(defaultSiteSettings,{ordering:{preparationMinutes:value}});
    assert.equal(settings.ordering.preparationMinutes,Number(value));
    assert.equal(getCollectionWindow(now,settings).min,"10:16");
  }
});
test("both checkout paths reject a time just under 15 minutes before saving or charging",async()=>{
  const forbid=()=>assert.fail("Early checkout must not price, save, notify or charge");
  const settings=structuredClone(defaultSiteSettings);
  settings.ordering.preparationMinutes=15;
  const service=createOrderService({
    store:{get:async()=>null,insert:forbid,cas:forbid},loadSettings:async()=>settings,
    buildMenuData:forbid,createStripeSession:forbid,notify:forbid,
    origin:"https://example.invalid",now:()=>now,
  });
  const request={
    attemptId:"b515e44c-725b-4f7e-992e-648387ce1cc6",
    customer:{name:"Synthetic Test",phone:"07000000000",collectionTime:"10:15"},
    items:[{productId:"pasta-tomato-pasta",quantity:1}],
  };
  for(const method of ["collection","checkout"]){
    await assert.rejects(service[method](request),{status:422,message:/between 10:16 and 17:00/});
  }
});
function simulate(clock,fieldValue){
  const input={value:fieldValue,required:true,disabled:false,min:"",max:"",error:"before",setCustomValidity(x){this.error=x;}};
  const hint={}, estimate={}, payment={};
  const fields={"#collectionTimeHint":hint,"#preparationDuration":estimate,"#paymentCollectionTime":payment};
  const start=source.indexOf("function syncCollectionTime(");
  const end=source.indexOf("\nfunction validateCollectionForm()",start);
  assert.ok(start>=0&&end>start);
  const ctx={activeSettings:defaultSiteSettings,collectionTimeInput:input,
    automaticCollection:!fieldValue,attemptFingerprint:"",paymentPending:false,
    getCollectionWindow,document:{querySelector:selector=>fields[selector]}};
  const sync=runInNewContext("("+source.slice(start,end)+")",ctx);
  sync(clock);
  return {input,hint,estimate,payment,sync,ctx};
}
test("earliest time is filled and refreshed on the form and payment review",()=>{
  const r=simulate(now,"");
  assert.equal(r.input.min,"10:16");
  assert.equal(r.input.value,"10:16");
  assert.equal(r.input.max,"17:00");
  assert.equal(r.input.disabled,false);
  assert.match(r.hint.textContent,/Earliest time selected/);
  assert.equal(r.estimate.textContent,"20 minutes");
  r.sync(date("2026-10-28T10:02:20Z"));
  assert.equal(r.input.value,"10:18");
  assert.match(r.payment.textContent,/10:18/);
  assert.equal(r.ctx.automaticCollection,true);
});
test("later choices stay put, and a time that becomes too early returns to automatic",()=>{
  const r=simulate(now,"10:45");
  assert.equal(r.input.value,"10:45");
  assert.equal(r.hint.textContent,expectedNotice);
  assert.equal(r.ctx.automaticCollection,false);
  r.sync(date("2026-10-28T10:31:20Z"));
  assert.equal(r.input.value,"10:47");
  assert.equal(r.ctx.automaticCollection,true);
});
test("do not overwrite an unfinished edit or a submitted manual choice",()=>{
  const r=simulate(now,"10:45");
  r.ctx.document.activeElement=r.input;
  r.input.value="10:11";
  r.sync(now);
  assert.equal(r.input.value,"10:11");
  r.sync(now,true);
  assert.equal(r.input.value,"10:16");
  const previous=simulate(now,"10:45");
  previous.ctx.attemptFingerprint="submitted";
  previous.sync(date("2026-10-28T10:31:20Z"));
  assert.equal(previous.input.value,"10:45");
  assert.equal(previous.ctx.automaticCollection,false);
});
test("when closed no time is offered, but the preparation estimate is still shown",()=>{
  const r=simulate(date("2026-10-28T08:00:00Z"),"09:40");
  assert.equal(r.input.disabled,true);
  assert.equal(r.input.value,"");
  assert.equal(r.estimate.textContent,"20 minutes");
  assert.equal(r.payment.textContent,"");
  r.sync(now);
  assert.equal(r.input.value,"10:16");
});
test("a fresh order defaults to automatic and submits a stable request",()=>{
  assert.match(source,/function clearCheckoutAttempt\(\) \{[\s\S]*?automaticCollection = true;[\s\S]*?collectionTimeInput\.value = "";/);
  assert.match(source,/collectionTime: automaticCollection \? AUTOMATIC_COLLECTION : form\.get\("time"\)/);
});
test("20-minute notice stays above the scrollable basket, details and payment steps",()=>{
  const notice=html.indexOf('id="collectionEstimate"');
  assert.ok(notice>html.indexOf('id="cartDrawer"')&&notice<html.indexOf('class="cart-drawer-body"'));
  assert.match(html,/<strong id="preparationDuration">20 minutes<\/strong>/);
  assert.match(html,/aria-describedby="collectionEstimate error-time collectionTimeHint"/);
  assert.match(ux,/\.cart-drawer \.collection-estimate\s*\{[^}]*background: #ffedc6;/);
  assert.match(terms,/allow 20 minutes for preparation/);
  assert.match(terms,/at least 15 minutes/);
});
test("actual final enabled payment button still has gold styling",()=>{
  assert.match(html,/id="stripeCheckoutButton"/);
  assert.match(ux,/#paymentStep \.button\.stripe:not\(:disabled\)/);
  assert.match(ux,/background:linear-gradient\(120deg,#f6d17a 0%,#e3ad39 100%\)/);
});
test("manager order action contrast remains corrected",()=>{
  assert.match(manager,/\.order-history-card \.status-button \{ color:#142b3c/);
  assert.match(manager,/\.order-history-card \.status-button\.is-active/);
});

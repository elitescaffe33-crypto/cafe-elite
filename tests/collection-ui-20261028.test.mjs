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
const expectedNotice="Earliest collection is 10:21 (London time). Allow at least 20 minutes, longer when busy.";

test("collection requires at least 20 full minutes, including fractional seconds",()=>{
  assert.equal(defaultSiteSettings.ordering.preparationMinutes,20);
  assert.equal(getCollectionWindow(date("2026-10-28T10:00:00Z")).min,"10:20");
  assert.equal(getCollectionWindow(date("2026-10-28T10:00:00.001Z")).min,"10:21");
  assert.equal(getCollectionWindow(date("2026-10-28T10:59:59.999Z")).min,"11:20");
  const w=getCollectionWindow(now,defaultSiteSettings);
  assert.equal(w.available,true);
  assert.equal(w.min,"10:21");
  assert.equal(w.message,expectedNotice);
});
test("customers can choose a minute anywhere within the collection window",()=>{
  for(const time of ["10:21","10:22","10:45","16:50","17:05"]){
    assert.equal(validateCollectionTime(time,now,defaultSiteSettings),"",time);
  }
  for(const time of ["09:59","10:00","10:15","10:19","10:20","17:06"]){
    assert.match(validateCollectionTime(time,now),/between 10:21 and 17:05/,time);
  }
});
test("collection time is mandatory, including for the server",()=>{
  for(const value of ["","bad","24:01",null]) assert.match(validateCollectionTime(value,now,defaultSiteSettings),/Choose your preferred collection time/);
  assert.match(html,/<input name="time" type="time" required autocomplete="off"/);
  assert.match(source,/name === "time"\) message = validateCollectionTime\(field\.value/);
});
test("London opening and last-order times hold on weekdays and on Sundays in British Summer Time",()=>{
  for(const [opens,first,lastOrder,last] of [
    ["2026-10-28T09:00:00Z","09:20","2026-10-28T16:45:00Z","17:05"],
    ["2026-07-19T09:00:00Z","10:20","2026-07-19T13:45:00Z","15:05"],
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
test("stale and invalid preparation settings cannot override the minimum",()=>{
  for(const value of [undefined,null,0,15,"15",19,20.5,61,"bad",[30]]){
    const settings=structuredClone(defaultSiteSettings);
    settings.ordering.preparationMinutes=value;
    assert.equal(mergeSettings(defaultSiteSettings,settings).ordering.preparationMinutes,20);
    assert.equal(getCollectionWindow(now,settings).min,"10:21");
  }
  for(const value of [20,"30",60]){
    const settings=mergeSettings(defaultSiteSettings,{ordering:{preparationMinutes:value}});
    assert.equal(settings.ordering.preparationMinutes,Number(value));
    assert.match(getCollectionWindow(now,settings).message,new RegExp("at least "+value+" minutes"));
  }
  const longer=mergeSettings(defaultSiteSettings,{ordering:{preparationMinutes:30}});
  assert.equal(getCollectionWindow(now,longer).min,"10:31");
  assert.match(validateCollectionTime("10:30",now,longer),/between 10:31/);
  assert.equal(validateCollectionTime("10:31",now,longer),"");
});
test("both checkout paths reject a time just under 20 minutes before saving or charging",async()=>{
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
    customer:{name:"Synthetic Test",phone:"07000000000",collectionTime:"10:20"},
    items:[{productId:"pasta-tomato-pasta",quantity:1}],
  };
  for(const method of ["collection","checkout"]){
    await assert.rejects(service[method](request),{status:422,message:/between 10:21 and 17:05/});
  }
});
function simulate(clock,fieldValue){
  const input={value:fieldValue,required:true,disabled:false,min:"",max:"",error:"before",setCustomValidity(x){this.error=x;}};
  const classes={};
  const hint={textContent:"",classList:{toggle(k,val){classes[k]=val;}}};
  const FixedDate=class extends Date {constructor(...args){super(...(args.length?args:[clock.getTime()]));}};
  const start=source.indexOf("function syncCollectionTime(");
  const end=source.indexOf("\nfunction validateCollectionForm()",start);
  assert.ok(start>=0&&end>start);
  const ctx={Date:FixedDate,activeSettings:defaultSiteSettings,collectionTimeInput:input,
    getCollectionWindow,validateCollectionTime,document:{querySelector(selector){assert.equal(selector,"#collectionTimeHint");return hint;}}};
  const sync=runInNewContext("("+source.slice(start,end)+")",ctx);
  const window=sync();
  return {input,hint,classes,window};
}
test("client leaves time blank until customer chooses it",()=>{
  const result=simulate(now,"");
  assert.equal(result.input.value,"");
  assert.equal(result.input.min,"10:21");
  assert.equal(result.input.max,"17:05");
  assert.equal(result.input.error,"");
  assert.equal(result.input.disabled,false);
  assert.equal(result.hint.textContent,expectedNotice);
  assert.equal(result.classes["is-preparation-notice"],true);
});
test("client never overwrites manually chosen time",()=>{
  const result=simulate(date("2026-10-28T10:02:30Z"),"10:45");
  assert.equal(result.input.value,"10:45");
  assert.equal(result.input.error,"");
});
test("client does not auto-correct an already past choice",()=>{
  const result=simulate(now,"09:59");
  assert.equal(result.input.value,"09:59");
  assert.equal(result.input.error,"");
  assert.match(validateCollectionTime(result.input.value,now),/between/);
});
test("an unavailable window disables the time input",()=>{
  const result=simulate(date("2026-10-28T08:00:00Z"),"");
  assert.equal(result.input.disabled,true);
  assert.equal(result.classes["is-preparation-notice"],false);
});
test("time is reset for a fresh order, not inferred or automatically chosen",()=>{
  assert.match(source,/collectionTimeInput\.value = ""; \/\/ Each order requires an explicit collection-time choice/);
  assert.match(source,/function clearCheckoutAttempt\(\) \{[\s\S]*?collectionTimeInput\.value = "";/);
  assert.doesNotMatch(source,/collectionTimeManuallyChosen/);
  assert.doesNotMatch(source,/collectionTimeInput\.value = availability\.min/);
});
test("one warning sits immediately below the time selector, before order notes",()=>{
  const selector=html.indexOf('id="field-time"');
  const warning=html.indexOf('id="collectionTimeHint"');
  const notes=html.indexOf('id="field-notes"');
  assert.ok(selector>=0&&warning>selector&&notes>warning);
  assert.equal((html.match(/id="collectionTimeHint"/g)||[]).length,1);
  assert.match(html,/<small class="field-hint" id="collectionTimeHint"><\/small>/);
});
test("only the short requested notice is shown, in readable red",()=>{
  assert.equal(getCollectionWindow(now).message,expectedNotice);
  assert.match(ux,/#collectionTimeHint\.is-preparation-notice\s*\{\s*color:#ff9d92;/);
  assert.doesNotMatch(getCollectionWindow(now).message,/Today,|time between/);
  assert.match(terms,/Choose a preferred collection time when ordering/);
  assert.match(terms,/at least 20 minutes/);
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

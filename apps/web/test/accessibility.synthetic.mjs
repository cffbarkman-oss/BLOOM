import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
import test from "node:test";
import {chromium} from "playwright-core";
import {contractServer} from "../dist/src/preview.js";
import {titles} from "../dist/src/screens.js";
import {readExamples} from "../dist/src/read-status.js";

test("contract screens preserve keyboard access, blocked actions and accessibility across read states",async t=>{
  const server=await contractServer();
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage({reducedMotion:"reduce"});
  page.setDefaultTimeout(5000);
  const errors=[];
  page.on("pageerror",error=>errors.push(error.message));
  const origin="http://127.0.0.1:"+server.address().port;
  await page.route("**/*",route=>{
    const req=route.request(), url=new URL(req.url());
    if(req.method()==="GET" && url.origin===origin &&
      (["/","/ui.js","/style.css"].includes(url.pathname) || url.pathname.startsWith("/v1/views/"))) return route.continue();
    errors.push(req.method()+" "+url.pathname);return route.abort();
  });
  const engine=readFileSync(createRequire(import.meta.url).resolve("accessibility-checker-engine"),"utf8");
  await page.addInitScript({content:engine+"\nwindow.ace=ace;"});
  await page.goto(origin);
  async function visit(name){
    await page.evaluate(hash=>{location.hash=hash;},name);
    await page.getByRole("heading",{level:1,name:titles[name],exact:true}).waitFor();
  }
  async function condition(value){
    await page.getByRole("button",{name:"Preview details"}).click();
    await page.getByLabel("Fixture read condition").selectOption(value);
    await page.getByRole("button",{name:"Close",exact:true}).click();
  }
  async function audit(label){
    const failures=await page.evaluate(async ()=>{
      const report=await new ace.Checker().check(document,["IBM_Accessibility"]);
      if(!(report.numExecuted>0)) throw Error("No accessibility rules executed");
      return report.results.filter(row=>row.level==="violation").map(row=>[row.ruleId,row.message,row.path.dom]);
    });
    assert.deepEqual(failures,[],label);
    assert.deepEqual(errors,[]);
    assert.equal(await page.getByRole("button",{name:/^(authorize|approve|confirm|send|sign transaction|pay|execute|submit transaction)/i}).count(),0,label);
  }
  async function tabTo(locator){
    await locator.waitFor();
    for(let i=0;i<100;i++){
      if(await locator.evaluate(el=>el===document.activeElement)) return;
      await page.keyboard.press("Tab");
    }
    assert.fail("Unreachable keyboard target "+locator);
  }
  async function activate(locator){await tabTo(locator);await page.keyboard.press("Enter");}
  async function enter(label,text){
    await tabTo(page.getByLabel(label,{exact:true}));
    await page.keyboard.type(text);
  }
  const button=name=>page.getByRole("button",{name,exact:true});
  const pages=Object.keys(titles).filter(key=>key!=="reference");
  // Binding is in memory only. Select the actual project returned by discovery before visiting scoped screens.
  await page.getByRole("link",{name:"synthetic-project",exact:true}).click();
  // The actual inspection controls take arbitrary integer text to read-only review.
  await page.getByText(/Recorded stage · published.*synthetic-fixture/).waitFor();
  const units="9007199254740993";
  for(const side of ["Buy","Sell"]){
    await tabTo(page.getByRole("combobox",{name:"Side",exact:true}));
    await page.keyboard.press(side==="Buy" ? "Home" : "End");
    await tabTo(page.getByLabel("Requested base units"));
    await page.keyboard.press("Control+a");await page.keyboard.type(units);
    await activate(button("Inspect trade disclosures"));
    await page.getByRole("heading",{name:side+" intent"}).waitFor();
    await page.getByText(new RegExp(units+" requested base units")).waitFor();
    await page.getByText(/Quote incomplete — cannot authorize/).waitFor();
    await audit(side+" review");
    await activate(page.getByRole("link",{name:"Correct "+side.toLowerCase()+" intent"}));
  }
  await activate(page.getByRole("link",{name:"Claims ledger"}));
  await activate(button("Inspect claim disclosures"));
  await page.getByRole("heading",{name:"Claim intent"}).waitFor();
  await audit("Claim review");
  await activate(page.getByRole("link",{name:"Launch studio",exact:true}));
  await enter("Project name","Synthetic Alder");await enter("Symbol","ALD");await enter("Fixed supply in base units",units);
  await activate(button("Preview draft"));await activate(button("Inspect creation disclosures"));
  await page.getByRole("heading",{name:"Create intent"}).waitFor();
  await audit("Create review");
  await activate(page.getByRole("link",{name:"Account and recovery",exact:true}));
  await activate(button("Inspect recovery and exit"));await page.getByText(/No recovery request submitted/).waitFor();
  await audit("Recovery inspection");
  await visit("terminal");await tabTo(page.getByLabel(/Input base units/));await page.keyboard.type(units);
  await activate(button("Preview route"));
  await page.getByText(/All-in cost and validity unknown/).waitFor();
  await audit("Non-binding route preview");
  await visit("paper");
  await activate(page.getByRole("link",{name:"Inspect ledger receipt · order-recorded"}));
  await page.locator('[data-contract-result="R2-09"]').waitFor();
  await activate(page.locator("summary").filter({hasText:"Inspect ledger receipt"}));
  await page.getByText("order-recorded",{exact:true}).waitFor();
  await audit("Paper receipt");
  for(const state of ["archive","empty","partial","stale","unavailable",...Object.keys(readExamples).filter(
    key=>!["archive","empty","partial","stale","unavailable"].includes(key))]){
    await condition(state);
    for(const name of pages){
      await visit(name);
      if(["archive","empty","partial","stale","unavailable"].includes(state)){
        await page.locator("[data-contract-result]").waitFor();
      }else await page.locator("main [role=status],main [role=alert]").filter({hasText:titles[name]}).first().waitFor();
      await audit(name+" / "+state);
      if(state==="archive" && name!=="embed"){
        const action=page.locator("[data-money-action]");
        assert.equal(await action.getAttribute("data-money-action"),"blocked");
        await tabTo(action);
        await page.keyboard.press("Enter");
        await page.keyboard.press("Space");
        assert.equal(await action.getAttribute("data-money-action"),"blocked");
      }
    }
  }
  await page.goto(origin+"/?scenario=compliance-pending");
  await activate(page.getByRole("link",{name:"synthetic-project",exact:true}));
  for(const name of pages){
    await visit(name);await page.locator("[data-contract-result]").waitFor();
    if(name==="social" || name==="community") assert.equal(await page.locator("[data-contract-result]").getAttribute("data-contract-result"),"blocked");
    await audit(name+" / compliance-pending");
  }
});

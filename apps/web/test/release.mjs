import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "playwright-core";
import { fixtureServer } from "../dist/src/preview.js";

test("release-one fixture journeys preserve identity, correction, disclosure and access", async t => {
  const server = fixtureServer();
  await new Promise(resolve => server.listen(0,"127.0.0.1",resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width:320,height:800}});
  page.setDefaultTimeout(5000);
  const origin = "http://127.0.0.1:"+server.address().port;
  const unexpected = [];
  await page.route("**/*",route => {
    const req = route.request();
    if (new URL(req.url()).origin === origin && req.method()==="GET") return route.continue();
    unexpected.push(req.method()); return route.abort();
  });
  const errors = [];
  page.on("pageerror",err=>errors.push(err.message));
  async function screen(title) {
    await page.getByRole("heading",{level:1,name:title,exact:true}).waitFor();
    assert.equal(await page.getByRole("heading",{level:1}).count(),1);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth));
    const tree = await page.locator("body").ariaSnapshot();
    for (const label of ["Workspace disclosures","Synthetic observations","Fees"]) assert.ok(tree.includes(label));
    assert.deepEqual(await page.locator("button,input,select,a").evaluateAll(els=>els.filter(el=>el.checkVisibility() &&
      !(el.labels?.length || el.textContent.trim() || el.getAttribute("aria-label"))).map(el=>el.tagName)),[]);
  }
  async function link(name) {await page.getByRole("link",{name,exact:true}).first().click();}
  await page.goto(origin);
  await screen("Launchpad");
  await link("Launch studio"); await screen("Launch studio");
  await page.getByLabel("Project name").fill("Synthetic Alder");
  await page.getByLabel("Symbol",{exact:true}).fill("ALD");
  await page.getByLabel("Fixed supply in base units").fill("9007199254740993");
  await page.getByRole("button",{name:"Preview draft"}).click();
  await page.getByRole("region",{name:"Draft preview"}).getByText(/9007199254740993/).waitFor();
  await page.getByRole("button",{name:"Inspect creation disclosures"}).click();
  await screen("Quote review"); await link("Correct create intent");
  assert.equal(await page.getByLabel("Project name").inputValue(),"Synthetic Alder");
  await page.getByRole("combobox",{name:/^Template/}).selectOption("Advanced");
  await page.getByLabel("Launch path").selectOption("Direct pool");
  await page.getByRole("button",{name:"Preview draft"}).click();
  await page.getByText("Upfront liquidity requirement unknown.").waitFor();
  await page.getByRole("button",{name:"Save local fixture draft"}).click();
  await page.getByText(/Saved locally with 9007199254740993 base units/).waitFor();
  await link("Project register"); await link("Copper Finch"); await screen("Curve terminal");
  await page.getByLabel("Requested base units").fill("300");
  await page.getByRole("button",{name:"Inspect trade disclosures"}).click();
  await screen("Quote review");
  for (const label of ["Service","Creator","Restricted support","Venue or LP","Provider","Gas","Bridge","Spread or impact","Financing",
    "Original aggregate retry cap","Remaining aggregate retry cap","Minimum net spendable receipt per recipient, leg and asset","Quote ID and full hash"]) {
    await page.getByText(label,{exact:true}).waitFor({state:"visible"});
  }
  assert.equal(await page.getByRole("button",{name:/authorize|approve|confirm/i}).count(),0);
  await link("Correct buy intent");
  assert.equal(await page.getByLabel("Requested base units").inputValue(),"300");
  assert.equal(await page.locator(":focus").getAttribute("id"),"trade-units");
  await page.getByLabel("Side").selectOption("Sell");
  await page.getByRole("button",{name:"Inspect trade disclosures"}).click();
  await link("Correct sell intent");
  assert.equal(await page.getByLabel("Side").inputValue(),"Sell");
  await link("Lifecycle and migration"); await screen("Lifecycle and migration");
  await page.getByText("Copper Finch",{exact:true}).waitFor();
  await page.getByText("Recorded state · awaiting-reconciliation").waitFor();
  await page.goBack();
  await page.waitForFunction(()=>document.activeElement?.id==="related-lifecycle");
  await page.keyboard.press("Enter");
  await screen("Lifecycle and migration");
  await page.getByLabel("Archived lifecycle step").selectOption({label:"migrating"});
  await page.getByText("Confirmation · confirmed · Finality · Unknown").waitFor();
  await link("Curve terminal"); await link("Claims ledger"); await screen("Claims ledger");
  await page.getByRole("button",{name:"Inspect claim disclosures"}).click();
  await page.getByText(/Requested amount unknown/).waitFor();
  await link("Correct claim intent");
  await link("Activity and receipts"); await screen("Activity and receipts");
  await page.getByRole("button",{name:"Inspect synthetic claim receipt"}).click();
  await page.getByText("Destination spendability",{exact:true}).waitFor();
  await link("Account and recovery"); await screen("Account and recovery");
  await page.getByRole("button",{name:"Inspect recovery and exit"}).click();
  await page.getByText(/No recovery request submitted/).waitFor();
  await link("Project register"); await link("Copper Finch"); await link("Project community"); await screen("Project community");
  await link("Inspect appeal support options"); await screen("Support inbox");
  await page.getByRole("button",{name:"View receipt inquiry"}).click();
  await page.getByText(/Support requested reconciliation review/).waitFor();
  await page.getByRole("button",{name:"Prepare fixture case"}).click();
  assert.equal(await page.getByLabel("Case category").inputValue(),"Moderation");
  await page.getByLabel("Case category").selectOption("Recovery");
  await page.getByRole("button",{name:"Record local example"}).click();
  await page.getByRole("heading",{name:"Recovery · Local case"}).waitFor();
  await page.getByRole("button",{name:"Append fixture correction"}).click();
  await page.getByRole("button",{name:"Record fixture escalation"}).click();
  await page.getByText(/original entry is retained/).waitFor();
  await page.getByText(/asked for independent assessment/).waitFor();
  await page.goto(origin+"/#project"); await page.reload();
  await page.getByText(/Select a project/).waitFor();
  assert.deepEqual(unexpected,[]); assert.deepEqual(errors,[]);
});

test("fixture read faults preserve disclosures and denial clears the selected project", async t => {
  const server = fixtureServer();
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const browser = await chromium.launch();
  t.after(()=>browser.close());
  const page = await browser.newPage();
  await page.goto("http://127.0.0.1:"+server.address().port);
  await page.getByRole("link",{name:"Copper Finch"}).click();
  async function condition(value) {
    await page.getByRole("button",{name:"Preview details"}).click();
    await page.getByLabel("Fixture read condition").selectOption(value);
    await page.getByRole("button",{name:"Close",exact:true}).click();
  }
  for (const [value,message] of [["invalid","response failed validation"],["limited","Request limit reached"],
    ["conflicting","Sources disagree"],["stale","Archived observation"],["denied","Eligibility not established"]]) {
    await condition(value);
    await page.getByText(new RegExp(message)).waitFor();
    await page.getByRole("region",{name:"Workspace disclosures"}).waitFor();
    if (value!=="stale") assert.equal(await page.getByLabel("Requested base units").count(),0);
  }
  await condition("archive"); await page.getByText(/Select a project/).waitFor();
});

test("test host binds corrected disclosure and consumes the F3 transfer exactly once", async t => {
  const {reviewFixture} = await import("./f3-review.synthetic.mjs");
  const {build} = await import("esbuild-wasm");
  const {readFile} = await import("node:fs/promises");
  const fixture = reviewFixture();
  const records = JSON.parse(await readFile(new URL("../fixtures/f3-transfer.synthetic.json",import.meta.url),"utf8"));
  assert.deepEqual(records,fixture.records);
  const bundle = await build({entryPoints:[new URL("./client.synthetic.tsx",import.meta.url).pathname], write:false, bundle:true, format:"esm",
    define:{"process.env.NODE_ENV":'"production"'}});
  const server = fixtureServer();
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const browser = await chromium.launch();
  t.after(()=>browser.close());
  const page = await browser.newPage({viewport:{width:320,height:800}});
  const origin="http://127.0.0.1:"+server.address().port;
  const calls=[];
  const {spawnSync}=await import("node:child_process");
  for(const profile of ["devnet","localnet"]){
    const loader=new URL("./f3-review.synthetic.mjs",import.meta.url).href;
    const run=spawnSync(process.execPath,["--input-type=module","-e","const m=await import("+JSON.stringify(loader)+");m.reviewFixture()"],
      {env:{...process.env,BARK_FRONTIER_PROFILE:profile},encoding:"utf8"});
    assert.equal(run.status,1);
    assert.match(run.stderr,/OwnerDecisionPending/);
  }
  await page.exposeBinding("fixtureSelect",({frame},id)=>{
    assert.equal(new URL(frame.url()).origin,origin);
    if (id!==null) assert.equal(frame.url(),origin+"/#review");
    fixture.select(id);
  });
  await page.exposeBinding("fixtureConsume",({frame},id)=>{
    assert.equal(frame.url(),origin+"/#review"); calls.push(id); return fixture.consume(id);
  });
  await page.route("**/*",route=>{
    assert.equal(route.request().method(),"GET");
    assert.equal(new URL(route.request().url()).origin,origin);
    return route.request().url()===origin+"/ui.js" ? route.fulfill({contentType:"text/javascript",body:bundle.outputFiles[0].text}) : route.continue();
  });
  await page.goto(origin+"/#review");
  const region=page.getByRole("region",{name:"Separate transfer example"});
  const inspect=region.getByRole("button",{name:"Inspect transfer terms"});
  await inspect.click();
  const consume=region.getByRole("button",{name:"Consume synthetic transfer consent"});
  assert.equal(await consume.isDisabled(),true);
  await region.getByRole("button",{name:"Correct transfer input"}).click();
  await region.getByLabel("Transfer input").selectOption("1");
  await assert.rejects(fixture.consume(records[0].digest),/invalidated/);
  await inspect.click();
  for (const [label,value] of records[1].rows) {
    const row=region.locator("dl > div").filter({has:page.getByText(label,{exact:true})});
    assert.equal(await row.locator("dd").innerText(),value);
    assert.ok(await row.isVisible());
  }
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth),true);
  await region.getByLabel("I reviewed the cost and loss disclosures").check();
  assert.equal(await consume.isDisabled(),true);
  await region.getByLabel("Use this transfer grant once in the test store").check();
  await consume.click();
  await region.getByText(/Consent consumed once/).waitFor();
  assert.deepEqual(calls,[records[1].digest]);
  await assert.rejects(fixture.consume(records[1].digest),/invalidated/);
  assert.equal(await consume.count(),0);
});

test("every R1 screen preserves disclosures, target sizes and reflow across archived conditions", async t=>{
  const server=fixtureServer();
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  const browser=await chromium.launch();
  t.after(async()=>{ await browser.close(); await new Promise(resolve=>server.close(resolve)); });
  const page=await browser.newPage({reducedMotion:"reduce"});
  page.setDefaultTimeout(5000);
  const screens={register:"Launchpad", studio:"Launch studio",project:"Curve terminal",review:"Quote review",
    activity:"Activity and receipts", lifecycle:"Lifecycle and migration", claims:"Claims ledger",account:"Account and recovery",
    community:"Project community",support:"Support inbox"};
  await page.goto("http://127.0.0.1:"+server.address().port);
  await page.getByRole("link",{name:"Copper Finch"}).click();
  async function visit(name){
    await page.evaluate(hash=>{location.hash=hash},name);
    await page.getByRole("heading",{level:1,name:screens[name],exact:true}).waitFor();
  }
  async function scan(context){
    const issues=await page.evaluate(()=>{
      const issues=[];
      if(document.documentElement.scrollWidth>innerWidth) issues.push("horizontal overflow: "+[...document.querySelectorAll("body *")].filter(el=>el.checkVisibility() && el.getBoundingClientRect().right>innerWidth+1).slice(0,8).map(el=>el.tagName+"."+el.className).join(", "));
      for(const el of document.querySelectorAll("main button, main a, main input, main select, main summary")){
        if(!el.checkVisibility()) continue;
        const rect=el.getBoundingClientRect();
        if(rect.width<24 || rect.height<24 || !(el.labels?.length || el.textContent.trim() || el.getAttribute("aria-label"))) issues.push(el.outerHTML);
      }
      return issues;
    });
    assert.deepEqual(issues,[],context);
    assert.ok(await page.getByRole("region",{name:"Workspace disclosures"}).isVisible());
  }
  for(const [name] of Object.entries(screens)){
    await visit(name);
    if(name==="project" || name==="studio") assert.ok(await page.getByLabel("Display density").isDisabled());
    if(name==="register") await page.getByRole("button",{name:"Preview details"}).click();
    const picker=page.getByLabel("Archived "+name+" condition");
    for(const label of (await picker.locator("option").allTextContents()).slice(1)){
      await picker.selectOption({label});
      const status=picker.locator("xpath=ancestor::section[1]").getByRole("status");
      assert.ok((await status.innerText()).trim().length>0,label);
      for(const width of [320,768,1440]){
        await page.setViewportSize({width,height:800});
        await scan(name+" · "+label+" · "+width);
      }
    }
    if(name==="register") await page.keyboard.press("Escape");
  }
  await page.setViewportSize({width:320,height:800});
  await page.emulateMedia({forcedColors:"active"});
  await page.evaluate(()=>{ document.documentElement.style.fontSize="200%"; });
  assert.equal(await page.evaluate(()=>getComputedStyle(document.documentElement).fontSize),"32px");
  for(const condition of ["loading","empty","partial","unknown","unavailable","conflicting","stale","invalid",
    "missing","offline","limited","expired","mismatch","denied","pending","signedOut","wrongGrant","paperReader","eventReader","liveReader"]){
    await page.getByRole("button",{name:"Preview details"}).click();
    await page.getByLabel("Fixture read condition").selectOption(condition);
    await page.getByRole("button",{name:"Close",exact:true}).click();
    for(const name of Object.keys(screens)){
      await visit(name);
      await page.locator("main .banner").filter({hasText:screens[name]+" · "}).first().waitFor();
      await scan(name+" · "+condition);
      if (condition.endsWith("Reader")) {
        assert.match(await page.locator("header").innerText(),/Simulation · (Paper|Event|Live) · Synthetic/);
        assert.doesNotMatch(await page.getByRole("main").innerText(),/Copper Finch|Synthetic Alder/);
      }
      assert.equal(await page.getByRole("button",{name:"Consume synthetic transfer consent"}).count(),0);
    }
  }
});

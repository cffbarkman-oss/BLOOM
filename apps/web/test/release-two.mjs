import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "playwright-core";
import { fixtureServer } from "../dist/src/preview.js";
import { releaseTwoTitles } from "../dist/src/release-two.js";

test("release two fixture journeys keep evidence, scope, disclosures and paper receipts distinct", async t=>{
  const server=fixtureServer();
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:320,height:800}});
  page.setDefaultTimeout(5000);
  const errors=[],origin="http://127.0.0.1:"+server.address().port;
  page.on("pageerror",error=>errors.push(error.message));
  await page.route("**/*",route=>{
    if (new URL(route.request().url()).origin===origin && route.request().method()==="GET") return route.continue();
    errors.push("Unexpected request");return route.abort();
  });
  await page.goto(origin+"/#market");
  await page.getByLabel("Public token search").fill("fixture-FIN");
  await page.getByRole("button",{name:"Search catalog"}).click();
  await page.getByText(/exact-address/).waitFor();
  await page.getByRole("link",{name:/Copper Finch · fixture-FIN/}).click();
  const amount=page.getByLabel(/Input base units/);
  await amount.fill("9007199254740993");
  await page.getByRole("button",{name:"Preview route"}).click();
  await page.getByText(/All-in cost and validity unknown/).waitFor();
  assert.match(await page.locator("main").innerText(),/9007199254740993/);
  await amount.fill("2");assert.equal(await page.getByText(/All-in cost and validity unknown/).count(),0);
  await page.getByRole("link",{name:"Project intelligence"}).click();
  await page.getByText(/Truncated token-account sample/).waitFor();
  async function visit(name){
    await page.evaluate(hash=>{location.hash=hash;},name);
    await page.getByRole("heading",{name:releaseTwoTitles[name],exact:true,level:1}).waitFor();
  }
  for(const [route,title] of Object.entries(releaseTwoTitles)){
    await visit(route);
    await page.locator("main .card").first().waitFor();
    for(const width of [320,768,1440]){
      await page.setViewportSize({width,height:800});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),title+" at "+width);
      const tree=await page.locator("main").ariaSnapshot();
      assert.ok(tree.includes("Workspace disclosures") && tree.includes("Warnings") && tree.includes("Fees"),title);
    }
    const unnamed=await page.locator("main button,main a,main input,main select").evaluateAll(els=>
      els.filter(e=>e.checkVisibility() && !(e.labels?.length || e.textContent.trim() || e.getAttribute("aria-label"))).map(e=>e.tagName));
    assert.deepEqual(unnamed,[]);
    if(route==="listing"){
      const appeal=page.getByRole("button",{name:"Submit listing appeal",description:/policy-pending \(Q07\)/});
      assert.ok(await appeal.isDisabled());
      const history=page.getByRole("table",{name:"Recorded decisions and appeal"});
      await history.getByRole("rowheader",{name:"Independent review · reconsideration-requested"}).waitFor();
      assert.match(await page.locator("main").innerText(),/Retained listing request: rejected/);
      assert.equal(await history.getByRole("button").count(),0);
    }
    if(route==="social") {
      await page.getByText(/December field notes/).waitFor();
      assert.doesNotMatch(await page.locator("body").innerText(),/Private fixture journal|Suppressed fixture original/);
    }
    if(route==="profile") await page.getByText("Orchard observer").waitFor();
    if(route==="moderation") await page.getByText(/Appeal pending/).waitFor();
    if(route==="paper" || route==="practice"){
      await page.getByRole("note").getByText(/simulated results only/i).waitFor();
      await page.getByText(/reference-naive · Model seed 42/).waitFor();
      await page.getByRole("button",{name:route==="paper" ? "Inspect reset history" : "Inspect ledger receipt"}).click();
      await page.getByText(route==="paper" ? /Prior account · retired/ : /Simulated fill recorded/).waitFor();
    }
  }
  await visit("paper");
  for(const state of ["loading","empty","partial","unknown","unavailable","conflicting","stale","invalid","missing","offline","limited","denied","pending"]){
    await page.getByRole("button",{name:"Preview details"}).click();
    await page.getByLabel("Fixture read condition").selectOption(state);
    await page.getByRole("button",{name:"Close",exact:true}).click();
    await page.getByRole("note").getByText(/simulated results only/i).waitFor();
    if(state==="denied") assert.doesNotMatch(await page.locator("main").innerText(),/Ending cash|reference-naive/);
  }
  assert.deepEqual(errors,[]);
});

test("every release-two screen retains disclosures throughout the read-state matrix",async t=>{
  const server=fixtureServer();
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:320,height:640}});
  await page.goto("http://127.0.0.1:"+server.address().port+"/#market");
  for(const state of ["loading","empty","partial","unknown","unavailable","conflicting","stale","invalid","missing","offline","limited","expired","mismatch","denied","pending"]){
    await page.getByRole("button",{name:"Preview details"}).click();
    await page.getByLabel("Fixture read condition").selectOption(state);
    await page.getByRole("button",{name:"Close",exact:true}).click();
    for(const [route,title] of Object.entries(releaseTwoTitles)){
      await page.evaluate(hash=>{location.hash=hash;},route);
      await page.getByRole("heading",{name:title,level:1,exact:true}).waitFor();
      const main=page.getByRole("main");
      assert.match(await main.innerText(),/Synthetic observations/);
      const feedback=main.locator('[role="alert"],[role="status"]').filter({hasText:title+" · "});
      await feedback.first().waitFor();
      if(route==="paper" || route==="practice") await main.getByRole("note").getByText(/simulated results only/i).waitFor();
      if(route==="listing" && ["expired","mismatch","denied"].includes(state)){
        assert.equal(await main.getByRole("table",{name:"Recorded decisions and appeal"}).count(),0);
        assert.doesNotMatch(await main.innerText(),/fixture-oriole|reconsideration-requested/);
      }
      if(route==="terminal") await main.getByRole("note").getByText(/Non-binding/).waitFor();
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),route+" "+state);
    }
  }
});

test("scenario feedback follows the observation and withholds a mislabeled fresh fixture", async t => {
  const server=fixtureServer();
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage();
  const origin="http://127.0.0.1:"+server.address().port;
  await page.goto(origin+"/#market");
  async function select(condition) {
    await page.getByRole("button",{name:"Preview details"}).click();
    await page.getByLabel("Fixture read condition").selectOption(condition);
    await page.getByRole("button",{name:"Close",exact:true}).click();
  }
  await select("partial");
  await page.getByRole("status").filter({hasText:"Examined 2 / unknown"}).waitFor();
  assert.match(await page.locator("header").innerText(),/Demo · Synthetic/);
  await select("stale");
  await page.getByRole("status").filter({hasText:"2026-12-02T14:00:00.000Z"}).waitFor();
  await select("archive");
  const {fixtureEnvelope} = await import("../dist/src/fixture-envelope.synthetic.js");
  await page.route("**/fixtures/stale.synthetic.json", async route => {
    const fresh={observedAt:Date.parse("2026-12-03T14:00:00Z")/1000,examined:2,total:2};
    const body=await fixtureEnvelope(new URL(route.request().url()),"test",fresh);
    await route.fulfill({json:body,headers:{"x-bark-synthetic":"true"}});
  });
  await select("stale");
  await page.getByRole("alert").filter({hasText:"Fixture record unavailable"}).waitFor();
  assert.doesNotMatch(await page.getByRole("main").innerText(),/Its age exceeds|Listed project snapshot/);
  assert.doesNotMatch(await page.locator("header").innerText(),/Synthetic/);
});

test("compact catalog reads expose scope, header context and field errors", async t => {
  const server = fixtureServer();
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width:320,height:800}});
  const origin = "http://127.0.0.1:" + server.address().port;
  let reads = 0;
  await page.route("**/market/discovery?*", route => {
    reads++;
    return reads === 1 ? route.fulfill({status:429}) : route.continue();
  });
  await page.goto(origin + "/#market");
  await page.getByRole("alert").filter({hasText:"Request limit reached."}).waitFor();
  assert.equal(await page.locator("[data-fixture-synthetic]").count(), 0);
  await page.getByRole("button",{name:"Retry fixture read"}).click();
  await page.getByText(/matches displayed/).waitFor();
  assert.match(await page.getByRole("main").innerText(), /Synthetic fixture · Execution profile · test/);
  assert.match(await page.getByRole("main").innerText(), /Catalog coverage · Examined/);
  const search = page.getByLabel("Public token search");
  await search.fill("x".repeat(129));
  await page.getByRole("button",{name:"Search catalog"}).click();
  assert.equal(await search.getAttribute("aria-invalid"), "true");
  assert.equal(await search.evaluate(el=>el===document.activeElement && !!document.getElementById(el.getAttribute("aria-describedby"))), true);
  assert.equal(reads, 2);
  await page.getByRole("link",{name:/Copper Finch · fixture-FIN/}).click();
  const amount = page.getByLabel(/Input base units/);
  await amount.fill("0");
  await page.getByRole("button",{name:"Preview route"}).click();
  assert.equal(await amount.getAttribute("aria-invalid"), "true");
  assert.equal(await amount.evaluate(el=>el===document.activeElement && !!document.getElementById(el.getAttribute("aria-describedby"))), true);
  assert.equal(await page.title(), "Market project · Bark");
  const cells = page.locator("tbody tr").first().locator("th,td");
  assert.equal(await cells.count(),4);
  for (const cell of await cells.all()) assert.ok(await cell.locator(".mobile-label").isVisible());
});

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
  await link("Lifecycle and migration"); await screen("Lifecycle and migration");
  await page.getByText("Copper Finch",{exact:true}).waitFor();
  await page.getByText("Recorded state · awaiting-reconciliation").waitFor();
  await page.getByLabel("Archived lifecycle step").selectOption({label:"migrating"});
  await page.getByText("Confirmation · confirmed · Finality · Unknown").waitFor();
  await link("Curve terminal"); await link("Claims ledger"); await screen("Claims ledger");
  await link("Activity and receipts"); await screen("Activity and receipts");
  await page.getByRole("button",{name:"Inspect synthetic claim receipt"}).click();
  await page.getByText("Destination spendability",{exact:true}).waitFor();
  await link("Account and recovery"); await screen("Account and recovery");
  await page.getByRole("button",{name:"Inspect recovery and exit"}).click();
  await page.getByText(/No recovery request submitted/).waitFor();
  await link("Project register"); await link("Copper Finch"); await link("Project community"); await screen("Project community");
  await link("Support inbox"); await screen("Support inbox");
  await page.getByRole("button",{name:"View receipt inquiry"}).click();
  await page.getByText(/Support requested reconciliation review/).waitFor();
  await page.getByRole("button",{name:"Prepare fixture case"}).click();
  await page.getByLabel("Case category").selectOption("Recovery");
  await page.getByRole("button",{name:"Record local example"}).click();
  await page.getByRole("heading",{name:"Recovery · Local case"}).waitFor();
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

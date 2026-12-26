// What a visitor sees before, during and without the script. Synthetic contract host, local Chromium.
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
import test from "node:test";
import {chromium} from "playwright-core";
import {contractServer} from "../dist/src/preview.js";

const LATE="If this text stays, the page could not finish loading.";
async function open(t){
  const server=await contractServer();
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}));
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  return {browser,origin:"http://127.0.0.1:"+server.address().port};
}
const headerBoxes=page=>page.evaluate(()=>["header","header .brand","header .brand + span"].map(name=>{
  const {x,y,width,height}=document.querySelector(name).getBoundingClientRect();return [x,y,width,height];}));

test("the starting text is accessible and gives way without an empty frame or a moved header",async t=>{
  const {browser,origin}=await open(t);
  const engine=readFileSync(createRequire(import.meta.url).resolve("accessibility-checker-engine"),"utf8");
  for(const [width,height] of [[1440,900],[768,900],[390,844],[320,640]]){
    const page=await browser.newPage({viewport:{width,height}});
    const errors=[];page.on("pageerror",error=>errors.push(error.message));
    let release;const held=new Promise(resolve=>{release=resolve;});
    await page.route("**/ui.js",async route=>{await held;await route.continue();});
    await page.addInitScript({content:engine+"\nwindow.ace=ace;"});
    await page.goto(origin,{waitUntil:"commit"});
    await page.getByText("Loading the workspace.",{exact:true}).waitFor();
    assert.equal(await page.getByText(LATE).isVisible(),false);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    assert.deepEqual(await page.evaluate(async()=>(await new ace.Checker().check(document,["IBM_Accessibility"])).results
      .filter(row=>row.level==="violation").map(row=>[row.ruleId,row.message,row.path.dom])),[]);
    const before=await headerBoxes(page);
    await page.evaluate(()=>{
      window.empty=0;window.shift=0;
      new PerformanceObserver(list=>{for(const entry of list.getEntries()) window.shift+=entry.value;}).observe({type:"layout-shift",buffered:true});
      const frame=()=>{if(!document.getElementById("root").innerText.trim()) window.empty++;requestAnimationFrame(frame);};frame();
    });
    release();
    await page.locator("[data-contract-result]").waitFor();
    assert.deepEqual(await headerBoxes(page),before,"header moved at "+width);
    assert.equal(await page.evaluate(()=>window.empty),0);
    assert.equal(await page.evaluate(()=>window.shift),0);
    assert.equal(await page.getByText("Loading the workspace.").count(),0);
    assert.equal(await page.locator("main").count(),1);
    assert.deepEqual(errors,[]);
    await page.close();
  }
});

test("a script that never arrives leaves words that say so, and no script leaves no promise",async t=>{
  const {browser,origin}=await open(t);
  const page=await browser.newPage();
  await page.route("**/ui.js",route=>route.abort());
  await page.goto(origin);
  await page.getByText(LATE).waitFor({timeout:10000});
  assert.equal(await page.locator("[data-contract-result]").count(),0);
  const bare=await (await browser.newContext({javaScriptEnabled:false})).newPage();
  await bare.goto(origin);
  // Playwright's text locators skip noscript, so ask for its box.
  assert.ok((await bare.locator("noscript").boundingBox())?.height>0);
  assert.equal(await bare.getByText("Loading the workspace.").isVisible(),false);
});

test("repeat visits ask before reusing the script and never reuse a page or a read",async t=>{
  const {browser,origin}=await open(t);
  const context=await browser.newContext();
  const page=await context.newPage();
  const session=await context.newCDPSession(page);
  await session.send("Network.enable");
  const answers=[];
  const names=new Map();
  session.on("Network.responseReceived",event=>names.set(event.requestId,[new URL(event.response.url).pathname,event.response.fromDiskCache]));
  session.on("Network.responseReceivedExtraInfo",event=>answers.push([event.requestId,event.statusCode]));
  for(let visit=0;visit<5;visit++){
    await page.goto(origin);
    await page.locator("[data-contract-result]").waitFor();
  }
  const seen=path=>answers.filter(([id])=>names.get(id)?.[0]===path).map(([,status])=>status);
  assert.deepEqual(seen("/ui.js"),[200,304,304,304,304]);
  assert.deepEqual(seen("/style.css"),[200,304,304,304,304]);
  assert.deepEqual(seen("/"),[200,200,200,200,200]);
  const reads=[...names.values()].filter(([path])=>path.startsWith("/v1/views/"));
  assert.ok(reads.length>=5);
  assert.ok(reads.every(([,cached])=>!cached));
});

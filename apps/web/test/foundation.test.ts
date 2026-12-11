import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import fc from "fast-check";
import { discoveryFixture, readDiscovery, amountText } from "../src/data.js";
import { Amount, StateBanner, states, type ReadState } from "../src/components.js";
import { openWorkspace } from "../src/index.js";

test("the public entry refuses release while Q13 and G9 are open", () => {
  assert.throws(openWorkspace, {name:"OwnerDecisionPending"});
});

test("discovery preserves fixture provenance, coverage and unknown evidence through OpenAPI validation", async () => {
  assert.deepEqual(await readDiscovery(), discoveryFixture);
  for (const body of [null, {}, {...discoveryFixture, mode:"live"}, {...discoveryFixture, synthetic:undefined},
    {...discoveryFixture, evidence:{...discoveryFixture.evidence, value:{items:[{}]}}}]) {
    await assert.rejects(readDiscovery(body));
  }
  const changed = structuredClone(discoveryFixture);
  changed.evidence.value.items[0].commitment = "finalized";
  await assert.rejects(readDiscovery(changed));
});

test("exact display preserves all supplied digits and asset for three repeatable seed sequences", () => {
  for (const seed of [20261203, 42, 314159]) fc.assert(fc.property(fc.bigInt({min:0n,max:2n**128n}),
    fc.array(fc.integer({min:0,max:9}),{maxLength:30}), (units, digits) => {
      const decimal = String(units) + (digits.length ? "." + digits.join("") : "");
      assert.equal(amountText({status:"observed", decimal, decimals:digits.length, asset:"fixture:ORC"}), decimal + " fixture:ORC");
    }), {seed,numRuns:1000});
});

test("missing, malformed and pending money remain explicit in rendered output", () => {
  for (const decimal of ["1e9","1,0","NaN","01","-1","1.0001",""]) {
    assert.equal(amountText({status:"observed",decimal,decimals:3,asset:"fixture:ORC"}), "Unknown amount");
  }
  assert.equal(renderToStaticMarkup(createElement(Amount,{value:{status:"frontier-pending",item:"F3"}})),
    '<span class="amount">Frontier pending · F3</span>');
  assert.equal(amountText({status:"unknown"}), "Unknown amount");
});

test("each named read state exposes its reason to assistive technology", () => {
  for (const [state,title] of Object.entries(states)) {
    const markup = renderToStaticMarkup(createElement(StateBanner,{state:state as ReadState,children:"Fixture reason"}));
    assert.ok(markup.includes(title) && markup.includes("Fixture reason"));
    assert.ok(markup.includes(state === "error" ? 'role="alert"' : 'role="status"'));
  }
});

test("Night Orchard text and outlines pass unrounded contrast on every surface", () => {
  const css = readFileSync(new URL("../../style.css",import.meta.url),"utf8");
  const values = new Map(Array.from(css.matchAll(/--([\w-]+):#([\da-f]{6})/gi), m => [m[1],m[2]]));
  function luminance(token: string) {
    const channels = values.get(token)!.match(/../g)!.map(hex => parseInt(hex,16)/255)
      .map(c => c <= 0.04045 ? c/12.92 : ((c+0.055)/1.055)**2.4);
    return channels[0]*0.2126 + channels[1]*0.7152 + channels[2]*0.0722;
  }
  for (const bg of ["canvas","surface","raised"]) for (const fg of ["text","muted","accent","warning","error","outline"]) {
    assert.ok((luminance(fg)+0.05)/(luminance(bg)+0.05) >= (fg === "outline" ? 3 : 4.5), fg+" on "+bg);
  }
});

test("the fixture server fails closed under production and unknown frontier profiles", async () => {
  const {spawnSync} = await import("node:child_process");
  const entry = new URL("../src/preview.js", import.meta.url).href;
  for (const environment of [{NODE_ENV:"production"}, {BARK_FRONTIER_PROFILE:"unknown"}]) {
    const run = spawnSync(process.execPath, ["--input-type=module","-e",
      'const {fixtureServer} = await import('+JSON.stringify(entry)+'); fixtureServer();'],
      {env:{...process.env,...environment}, encoding:"utf8"});
    assert.equal(run.status,1);
    assert.match(run.stderr,/OwnerDecisionPending/);
  }
});

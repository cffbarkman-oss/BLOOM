import { classifySimulation, honeypotFactor } from "@bark/simulate";
import { SellRisk, sellExample } from "../src/sell-risk.synthetic.js";
import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ReleaseScreen, type Page } from "../src/screens.js";
import { discoveryFixture } from "../src/data.js";
import { readExamples, ReadStatus, type Example } from "../src/read-status.js";

function render(page:Page,project:string|null=null) {
  return renderToStaticMarkup(createElement(ReleaseScreen,{page,project}));
}
test("a missing in-memory project binding reveals no scoped record", () => {
  for (const page of ["project","lifecycle","claims","community"] as const) {
    assert.match(render(page),/Select a project/);
    assert.doesNotMatch(render(page),/Orchard Almanac|Copper Finch|Requested base units/);
    assert.match(render(page,"Copper Finch"),/Copper Finch/);
  }
});
test("blocked review retains the complete waterfall, caps and recovery terms without authority", () => {
  const markup = render("review");
  for (const label of ["Service","Creator","Restricted support","Venue or LP","Provider","Gas","Bridge",
    "Spread or impact","Financing","Maximum gross debit per payer, source and asset","Quote ID and full hash",
    "Original aggregate retry cap","Remaining aggregate retry cap","Cancellation and recovery conditions"]) {
    assert.ok(markup.includes("<dt>"+label+"</dt><dd>Unknown — no observation</dd>"),label);
  }
  assert.doesNotMatch(markup,/<button|type="checkbox"|type="submit"/);
});
test("each injected read condition gives a named, accessible response across release-one pages", () => {
  for (const page of ["register","studio","project","review","activity","lifecycle","claims","account","community","support"] as const) {
    for (const example of Object.keys(readExamples) as Example[]) {
      const html = renderToStaticMarkup(createElement(ReadStatus,{page,example}));
      if (example==="archive") assert.equal(html,"");
      else assert.match(html,/role="(?:alert|status)"/);
    }
  }
});

test("claim, recovery and case inspection never expose payout or credential inputs", () => {
  for (const [page,expected] of [["claims","Inspect claim disclosures"],["account","Inspect recovery and exit"],
    ["support","View receipt inquiry"],["community","Inspect appeal support options"]] as const) {
    const html=render(page,"Copper Finch");
    assert.ok(html.includes(expected));
    assert.doesNotMatch(html,/<input|type="password"|<textarea/);
  }
  const offline=renderToStaticMarkup(createElement(ReleaseScreen,{page:"claims",project:"Copper Finch",available:false}));
  assert.match(offline,/<button disabled="">Inspect claim disclosures/);
});

test("creation, curve and claims disclose loss and liquidity risk before inspection", async t => {
  await t.test("synthetic sell risk retains the scanner verdict and severity", () => {
    const result = classifySimulation({value: {err: {InstructionError: [0, {Custom: 42}]}}});
    assert.deepEqual([result.verdict, result.sellable, result.honeypot],
      [sellExample.verdict, sellExample.sellable, sellExample.honeypot]);
    const factor = honeypotFactor(result);
    const html = renderToStaticMarkup(createElement(SellRisk, {result}));
    assert.equal(factor.severity, "high");
    assert.match(html, /High severity/);
    assert.ok(html.includes(factor.sentence));
    assert.doesNotMatch(html, /successfully|safe/i);
    assert.match(renderToStaticMarkup(createElement(SellRisk, {})), /Sellability unknown/);
  });
  for (const [page, control] of [["studio","Template"],["project","Requested base units"],["claims","Inspect claim disclosures"]] as const) {
    const html = render(page, "Copper Finch");
    assert.ok(html.includes(control));
    const before = html.slice(0, html.indexOf(control));
    assert.match(before, /lose funds/);
    assert.match(before, /liquidity/i);
    assert.match(before, /fees.*unknown/i);
  }
});

test("an unobserved project cannot inherit archive provenance", () => {
  const html = render("project", "unobserved");
  assert.doesNotMatch(html, /Orchard fixture archive|2026-12-03 14:00 UTC, confirmed/);
  assert.match(html, /Source unknown/);
  const original = discoveryFixture.evidence.value.items[0];
  const observation = {...original, commitment:"fixture-commitment", facts:{...original.facts,
    stage:{...original.facts.stage, source:"Scoped fixture", coverage:"truncated" as const, observedAt:"2026-12-01T10:01:00Z"}}};
  const observed = renderToStaticMarkup(createElement(ReleaseScreen,{page:"project",project:original.id,observation}));
  for (const metadata of ["Scoped fixture","truncated stage coverage","fixture-commitment","2026-12-01T10:01:00Z"]) {
    assert.ok(observed.includes(metadata), metadata);
  }
});

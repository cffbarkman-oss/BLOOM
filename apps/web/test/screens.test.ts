import { classifySimulation, honeypotFactor, type VerdictDetail } from "@bark/simulate";
import { SPL_TOKEN_PROGRAM } from "@bark/solana";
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
    assert.deepEqual(sellExample.reasons, result.reasons);
  });
  await t.test("every sell-risk branch keeps the classifier sentence and never merges not simulated with could not be simulated", () => {
    const sellRisk = (result?: VerdictDetail) =>
      renderToStaticMarkup(createElement(SellRisk, {result})).replaceAll("&quot;", "\"").replaceAll("&#x27;", "'");
    const tokenProgram = SPL_TOKEN_PROGRAM.toBase58();
    const tokenFailure = {value: {err: {InstructionError: [0, {Custom: 42}]},
      logs: ["Program " + tokenProgram + " invoke [1]", "Program " + tokenProgram + " failed: custom program error: 0x2a"]}};
    const context = {tokenProgram, instructionPrograms: [tokenProgram]};
    const ranLogs = ["Program " + tokenProgram + " invoke [1]", "Program " + tokenProgram + " success"];
    const cases = [
      ["ran at a slot", classifySimulation({context: {slot: 7}, value: {err: null, logs: ranLogs}}, context),
        /^<p><strong>Sellability unknown<\/strong> · the sell ran in simulation at slot 7; proceeds not checked<\/p>$/],
      ["ran at an unknown slot", classifySimulation({value: {err: null, logs: ranLogs}}),
        /^<p><strong>Sellability unknown<\/strong> · the sell ran in simulation at an unknown slot; proceeds not checked<\/p>$/],
      ["attributed revert", classifySimulation(tokenFailure, context), /^<p><strong>High severity<\/strong> · a sell of this size reverted in simulation<\/p>$/],
      ["unattributed revert", classifySimulation(tokenFailure), /^<p><strong>High severity<\/strong> · the sell simulation reverted for an unattributed reason<\/p>$/],
      ["built-in instruction error", classifySimulation({value: {err: {InstructionError: [0, "ProgramFailedToComplete"]}}}),
        /^<p><strong>High severity<\/strong> · the sell simulation reverted for an unattributed reason<\/p>$/],
      ["success without logs", classifySimulation({value: {err: null}}), /could not be simulated: simulation reported success without program logs/],
      ["no simulation value", classifySimulation({}), /^<p><strong>Sellability unknown<\/strong> · the sell path could not be simulated: /],
      ["missing execution result", classifySimulation({value: {}}), /could not be simulated: simulation execution result is missing/],
      ["expired blockhash", classifySimulation({value: {err: "BlockhashNotFound"}}), /could not be simulated: blockhash expired/],
      ["fee payer", classifySimulation({value: {err: "InsufficientFundsForFee"}}), /could not be simulated: the test wallet cannot pay/],
      ["missing account", classifySimulation({value: {err: "AccountNotFound"}}), /could not be simulated: an account in the transaction/],
      ["unclassified", classifySimulation({value: {err: {Odd: 1}}}), /could not be simulated: simulation failed for an unclassified reason/],
    ] as const;
    assert.equal(cases[0][1].verdict, "ran-proceeds-unchecked");
    assert.equal(cases[2][1].honeypot, true);
    assert.equal(cases[3][1].honeypot, "unattributed");
    for (const [name, result, expected] of cases) {
      const html = sellRisk(result);
      assert.match(html, expected, name);
      assert.ok(html.includes(honeypotFactor(result).sentence), name);
      assert.doesNotMatch(html, /not simulated|inconsistent/, name);
      assert.doesNotMatch(html, /successfully|safe/i, name);
      // Q28 A: a run with proceeds unchecked carries no rating, like honeypotFactor's null severity.
      if (honeypotFactor(result).severity === null) assert.doesNotMatch(html, /severity/i, name);
    }
    // No result at all: the sell path was not simulated, which is a different state from a failed attempt.
    const none = sellRisk();
    assert.equal(none, "<p><strong>Sellability unknown</strong> · the sell path was not simulated</p>");
    assert.doesNotMatch(none, /could not be simulated|ran in simulation|successfully|safe/i);
    // Results the classifier never returns: any sign of a revert stays high (as honeypotFactor), the
    // rest reads as inconsistent, never as a success or a weaker warning.
    const ran = cases[0][1];
    const unknown = cases[5][1];
    const odd = (result: object) => sellRisk(result as VerdictDetail);
    const inconsistent = "<p><strong>Sellability unknown</strong> · the simulation result is inconsistent and was not used</p>";
    for (const result of [{...ran, sellable: true}, {...ran, honeypot: false}, {...unknown, honeypot: false},
      {...ran, verdict: "sellable", sellable: true, honeypot: false}, {...unknown, verdict: "sellable", sellable: true, honeypot: false}]) {
      const html = odd(result);
      assert.equal(html, inconsistent);
      assert.doesNotMatch(html, /successfully|safe/i);
    }
    for (const result of [{...ran, honeypot: "unattributed"}, {...ran, verdict: "reverts"}, {...unknown, honeypot: true},
      {...cases[2][1], verdict: "unknown"}, {...cases[2][1], verdict: "ran-proceeds-unchecked"}]) {
      const html = odd(result);
      assert.match(html, /^<p><strong>High severity<\/strong> · /);
      assert.ok(html.includes(honeypotFactor(result as VerdictDetail).sentence));
      assert.doesNotMatch(html, /successfully|safe/i);
    }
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

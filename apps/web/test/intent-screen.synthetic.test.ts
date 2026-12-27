// Offline server-render tests for the shared intent forms. All records are synthetic; no wallet, venue or network is read.
import assert from "node:assert/strict";
import test from "node:test";
import { Children, createElement, isValidElement, useRef, useState, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { discoveryFixture } from "../src/data.js";
import { Facts, IntentScreen, Links, type IntentScreenProps } from "../src/intent-screen.js";
import type { ProjectRow } from "../src/register.js";
import { titles, type Page } from "../src/screen-titles.js";

const UNKNOWN = "Unknown — no observation";
// Written out here, not imported: a dropped, renamed or reordered disclosure must fail this file.
const WATERFALL = ["Service", "Creator", "Restricted support", "Venue or LP", "Provider", "Gas", "Bridge",
  "Spread or impact", "Financing"];
const BOUNDS = [
  "Route identity and version", "Quote ID and full hash", "Payer and physical source",
  "Required recipients and fund classes", "Requested debit and asset decimals",
  "Maximum gross debit per payer, source and asset", "Minimum net spendable receipt per recipient, leg and asset",
  "Expected receipt", "Original aggregate retry cap", "Remaining aggregate retry cap",
  "Maximum attempts including failures", "Fee sheet, basis, order and rounding", "Fixed and conditional expense",
  "Predicted variable expense", "Potential expense including failure", "Reconciled incurred expense",
  "Recoverable reserve and fee bearer", "Creation gas and minimums", "Graduation funding", "Direct-pool principal",
  "Cancellation and recovery conditions", "Quoted at and expires at (UTC)", "Remaining validity and chain freshness",
  "Disclosure, policy and session revision",
];
const PROJECT_FACTS = ["Fixed supply", "Sold and remaining inventory", "Team inventory", "Net pool reserves",
  "Actual quote backing", "Virtual pricing reserves", "Final-fill evidence", "Venue pause", "LP protection"];
const CLAIM_FACTS = ["User funds", "Restricted programme funds", "Beneficiary liabilities", "Bark operating money",
  "Earned creator fees", "Restricted support", "Protected LP principal", "Recoverable reserves",
  "Beneficiary and split instruction", "Accrual period", "Fractional carry", "Allocated backing", "Reserved requests",
  "Disputed residual", "Charge and threshold", "Native asset owed", "Funded entitlement", "Delivered and reconciled"];
const ACCOUNT_FACTS = ["Identity proof", "Selected chain binding", "Spending grant", "Proof freshness", "Qualified balances"];
const PROJECT_PAGES = ["project", "lifecycle", "claims", "community"] as const;
const BLOCKED = '<div class="banner" data-state="blocked" role="status"><strong>Access blocked</strong> '
  + '<span>Select a project in the <a href="#register">project register</a>.</span></div>';
const row = discoveryFixture.evidence.value.items[1] satisfies ProjectRow;

const factsMarkup = (labels: readonly string[]) =>
  `<dl class="facts">${labels.map(label => `<div><dt>${label}</dt><dd>${UNKNOWN}</dd></div>`).join("")}</dl>`;
const factLists = (html: string) => html.match(/<dl class="facts">.*?<\/dl>/g) ?? [];
const text = (html: string) => html.replace(/<[^>]*>/g, " ");
const render = (props: IntentScreenProps) => renderToStaticMarkup(createElement(IntentScreen, props));

test("Facts pairs each label with the unknown state, never a number", () => {
  for (const labels of [WATERFALL, BOUNDS, PROJECT_FACTS, CLAIM_FACTS, ACCOUNT_FACTS]) {
    const html = renderToStaticMarkup(createElement(Facts, {labels}));
    assert.equal(html, factsMarkup(labels));
    assert.doesNotMatch(html, /\d/);
  }
  assert.equal(renderToStaticMarkup(createElement(Facts, {labels: []})), '<dl class="facts"></dl>');
  // A label that looks like a value or like markup stays a label: escaped, and still without an observation.
  assert.equal(renderToStaticMarkup(createElement(Facts, {labels: ["Gas 0.5 SOL", "<b>Safe</b>"]})),
    factsMarkup(["Gas 0.5 SOL", "&lt;b&gt;Safe&lt;/b&gt;"]));
});

test("Links renders one titled anchor per page, in the supplied order", () => {
  const pages = ["support", "activity", "lifecycle", "register"] satisfies Page[];
  assert.equal(renderToStaticMarkup(createElement(Links, {pages})),
    '<nav class="related" aria-label="Related screens">'
    + '<a id="related-support" href="#support">Support inbox</a>'
    + '<a id="related-activity" href="#activity">Activity and receipts</a>'
    + '<a id="related-lifecycle" href="#lifecycle">Lifecycle and migration</a>'
    + '<a id="related-register" href="#register">Launchpad</a></nav>');
  const all = Object.keys(titles) as Page[];
  const html = renderToStaticMarkup(createElement(Links, {pages: all}));
  assert.deepEqual([...html.matchAll(/<a id="related-([^"]+)" href="#([^"]+)">([^<]+)<\/a>/g)].map(m => m.slice(1)),
    all.map(page => [page, page, titles[page]]));
  assert.equal(renderToStaticMarkup(createElement(Links, {pages: []})),
    '<nav class="related" aria-label="Related screens"></nav>');
});

test("project-scoped pages without a project show only the blocked banner", () => {
  for (const page of PROJECT_PAGES) {
    for (const project of [null, ""]) {
      // Neither an observation nor an archive may leak a record past the missing binding.
      const archive = () => assert.fail("archive called without a project");
      assert.equal(render({page, project, observation: row, archive}), BLOCKED, page);
      assert.equal(render({page, project, available: false}), BLOCKED, page);
    }
    assert.doesNotMatch(render({page, project: row.id, archive: info => info}), /Access blocked/, page);
  }
  for (const page of ["studio", "review", "account"] as const) {
    assert.doesNotMatch(render({page, project: null}), /Access blocked/, page);
  }
});

test("a bound project without a matching observation keeps every field unknown", () => {
  const unknownInfo = '<section class="card"><h2>Discovery observation</h2><p>Project · Copper Finch</p>'
    + "<p>Recorded stage · Unknown. Source unknown · Time unknown · Commitment unknown · unknown stage coverage. "
    + "Age and freshness unknown.</p><p>Authority · Mint and freeze control unknown.</p>"
    + "<dl><div><dt>Token attachment</dt><dd>unknown</dd></div><div><dt>Pool attachment</dt><dd>unknown</dd></div></dl></section>";
  const other = discoveryFixture.evidence.value.items[0];
  assert.notEqual(other.id, row.id);
  for (const page of ["project", "claims"] as const) {
    const omitted = render({page, project: row.id});
    assert.ok(omitted.startsWith(unknownInfo), page);
    assert.equal(render({page, project: row.id, observation: undefined}), omitted);
    // Another project's observation must never be attributed to the bound project.
    assert.equal(render({page, project: row.id, observation: other}), omitted);
  }
});

test("a matching observation shows its provenance and keeps attachment states apart", () => {
  const observation: ProjectRow = {...row, commitment: "finalized", facts: {...row.facts,
    stage: {state: "observed", value: "migrating", source: "Scoped fixture", observedAt: "2026-12-01T10:01:00Z", coverage: "truncated"},
    tokenId: {state: "observed", value: {chain: "solana", address: "SyntheticToken"}, source: "Scoped fixture",
      observedAt: "2026-12-01T10:01:00Z", coverage: "observed"},
    poolId: {state: "unavailable", value: null, source: "Scoped fixture", observedAt: null, coverage: "unknown"}}};
  for (const page of ["project", "claims"] as const) {
    const html = render({page, project: row.id, observation});
    assert.ok(html.includes("<p>Recorded stage · migrating. Scoped fixture · 2026-12-01T10:01:00Z · finalized · "
      + "truncated stage coverage. Age and freshness unknown.</p>"), page);
    assert.ok(html.includes("<dt>Token attachment</dt><dd>solana / SyntheticToken</dd>"), page);
    assert.ok(html.includes("<dt>Pool attachment</dt><dd>unavailable</dd>"), page);
    // An observed stage fills in none of the unobserved facts.
    assert.deepEqual(factLists(html), [factsMarkup(page === "project" ? PROJECT_FACTS : CLAIM_FACTS)], page);
  }
  const hostile = render({page: "project", project: "<img src=x>"});
  assert.ok(hostile.includes("<p>Project · &lt;img src=x&gt;</p>"));
  assert.doesNotMatch(hostile, /<img/);
});

test("pages owned by the archive receive the observation panel and render nothing without it", () => {
  for (const page of ["lifecycle", "community"] as const) {
    assert.equal(render({page, project: row.id}), "", page);
    const html = render({page, project: row.id, observation: row, archive: info => createElement("main", null, info)});
    assert.match(html, /^<main><section class="card"><h2>Discovery observation<\/h2><p>Project · Copper Finch<\/p>/);
    assert.ok(html.includes("Recorded stage · migrating. Orchard fixture archive"), page);
  }
  assert.equal(render({page: "activity", project: null, archive: () => null}), "");
});

test("mode defaults to Demo and an alternate mode replaces it", () => {
  const omitted = render({page: "account", project: null});
  assert.ok(omitted.includes("<p>Signed out · Demo simulation · No approved wallet host.</p>"));
  assert.equal(render({page: "account", project: null, mode: "Demo"}), omitted);
  const paper = render({page: "account", project: null, mode: "Paper"});
  assert.equal(paper, omitted.replace("Demo simulation", "Paper simulation"));
  assert.doesNotMatch(paper, /Demo/);
  assert.deepEqual(factLists(paper), [factsMarkup(ACCOUNT_FACTS)]);
});

test("the unavailable state disables trade and claim inspection but keeps warnings and recovery", () => {
  const trade = render({page: "project", project: row.id});
  const button = '<button id="trade-inspect">Inspect trade disclosures</button>';
  assert.ok(trade.includes(button));
  assert.equal(render({page: "project", project: row.id, available: true}), trade);
  assert.equal(render({page: "project", project: row.id, available: false}),
    trade.replace(button, '<button id="trade-inspect" disabled="">Inspect trade disclosures</button>'));

  const claims = render({page: "claims", project: row.id});
  const offline = render({page: "claims", project: row.id, available: false});
  assert.ok(claims.includes('<button id="claim-inspect">Inspect claim disclosures</button>'));
  assert.ok(offline.includes('<button disabled="">Inspect claim disclosures</button>'));
  for (const html of [claims, offline]) {
    assert.ok(html.includes('<div class="banner" data-state="frontier-pending" role="status"><strong>Frontier pending</strong> '
      + "<span>Claimability unknown. F5 and F10 payout evidence unavailable. "
      + "Receipt records alone cannot establish entitlement.</span></div>"));
    assert.deepEqual(factLists(html), [factsMarkup(CLAIM_FACTS)]);
  }
  // Recovery information is never withheld. The blocked review offers no control in either state.
  const account = render({page: "account", project: null, available: false});
  assert.equal(account, render({page: "account", project: null}));
  assert.match(account, /<button aria-expanded="false">Inspect recovery and exit<\/button>/);
  assert.equal(render({page: "review", project: null, available: false}), render({page: "review", project: null}));
});

function assertReviewTerms(html: string) {
  assert.equal(WATERFALL.length, 9);
  assert.equal(BOUNDS.length, 24);
  assert.ok(html.includes("<h2>Fee waterfall</h2>" + factsMarkup(WATERFALL)
    + "<h2>Terms and bounds</h2>" + factsMarkup(BOUNDS)));
  assert.equal(factLists(html).length, 2);
  assert.ok(html.includes('data-state="frontier-pending"'));
  assert.ok(html.includes("Quote incomplete — cannot authorize."));
  assert.doesNotMatch(html, /<button|<input|<form|<select/);
}

test("review shows nine fee categories and twenty-four bounds as unknown", () => {
  const html = render({page: "review", project: null});
  assertReviewTerms(html);
  assert.match(html, /^<section class="card"><h2>No selected intent<\/h2><p>Token prices and liquidity can change\./);
  // "F3 binding" names a gate; no other digit may appear before an observation or request.
  assert.doesNotMatch(text(html).replace("F3 binding", ""), /\d/);
  assert.doesNotMatch(html, /Simulation \/|>Correct /);
  assert.ok(html.endsWith(renderToStaticMarkup(createElement(Links, {pages: ["activity", "support"]})) + "</section>"));
  assert.equal(render({page: "review", project: row.id, observation: row}), html);
});

// The forms keep their state in hooks. The harness runs IntentScreen's hooks as its own and calls the real
// handlers while rendering, which the server renderer supports by rendering again with the updated state.
// No browser is involved: focus and effects stay covered by the browser suites.
type Props = {children?: ReactNode; id?: string; disabled?: boolean; href?: string;
  onSubmit?: (event: object) => void; onChange?: (event: object) => void; onClick?: () => void};
type Step = (tree: ReactNode) => void;

function elements(node: ReactNode): ReactElement<Props>[] {
  return Children.toArray(node).flatMap(child =>
    isValidElement<Props>(child) ? [child, ...elements(child.props.children)] : []);
}
function one(tree: ReactNode, name: string, match: (element: ReactElement<Props>) => boolean) {
  const found = elements(tree).filter(match);
  assert.equal(found.length, 1, name);
  return found[0]!.props;
}
const enter = (label: string, value: string): Step => tree => {
  const field = one(tree, label, e => e.type === "label" && Children.toArray(e.props.children)[0] === label);
  one(field.children, label, e => e.props.onChange !== undefined).onChange!({target: {value}});
};
const submit: Step = tree => one(tree, "form", e => e.type === "form").onSubmit!({preventDefault() {}});
const press = (name: string): Step => tree => {
  const button = one(tree, name, e => e.type === "button" && e.props.children === name);
  assert.notEqual(button.disabled, true, name);
  button.onClick!();
};
const follow = (href: string): Step => tree => {
  one(tree, href, e => e.type === "a" && e.props.href === href).onClick!();
  window.location.hash = href;
};

/** Renders the screen named by the location hash after each step has run once, in order. */
function drive(start: Page, props: Omit<IntentScreenProps, "page">, steps: readonly Step[]): {html: string; page: string} {
  const location = {hash: "#" + start};
  let ran = 0;
  function Harness() {
    const next = useRef(0);
    const [, again] = useState(0);
    const tree = IntentScreen({...props, page: location.hash.replace("#", "") as Page});
    const step = steps[next.current];
    if (step) {
      next.current += 1;
      ran += 1;
      step(tree);
      again(ran);
    }
    return tree;
  }
  const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", {value: {location}, configurable: true});
  try {
    const html = renderToStaticMarkup(createElement(Harness));
    assert.equal(ran, steps.length, "every step ran once");
    return {html, page: location.hash.replace("#", "")};
  } finally {
    if (previous) Object.defineProperty(globalThis, "window", previous);
    else Reflect.deleteProperty(globalThis, "window");
  }
}

test("a selected trade reaches review with exact units, its mode and every unknown term", () => {
  // Above 2^53 and above u64: a conversion through a JavaScript number would change the digits.
  const units = "340282366920938463463374607431768211457";
  const steps = [enter("Side", "Sell"), enter("Requested base units", units), submit];
  for (const [mode, label] of [[undefined, "Demo"], ["Demo", "Demo"], ["Paper", "Paper"]] as const) {
    const {html, page} = drive("project", {project: row.id, observation: row, ...(mode ? {mode} : {})}, steps);
    assert.equal(page, "review");
    assert.ok(html.startsWith(`<section class="card"><h2>Sell intent</h2><p>Copper Finch · ${units} requested base units · Simulation / ${label}</p>`));
    assert.ok(html.includes('<a href="#project">Correct sell intent</a>'));
    assertReviewTerms(html);
    // The requested amount is echoed once, never copied into a fee, bound or receipt.
    assert.doesNotMatch(text(html).replace("F3 binding", "").replace(units, ""), /\d/);
  }
});

test("invalid trade units stay on the project page with an error", () => {
  for (const units of ["", "0", "01", "-1", "+1", "1.5", "1e9", "0x10", " 1", "1 ", "1\n", "1,000", "١", "NaN"]) {
    const {html, page} = drive("project", {project: row.id}, [enter("Requested base units", units), submit]);
    assert.equal(page, "project", JSON.stringify(units));
    assert.ok(html.includes('<p id="ticket-error" role="alert">Enter a positive whole number of base units.</p>'), JSON.stringify(units));
    assert.match(html, /<input id="trade-units" aria-invalid="true" aria-describedby="ticket-error"/);
  }
});

test("a claim reaches review with an unknown amount and correcting it clears the intent", () => {
  const inspect = press("Inspect claim disclosures");
  const {html, page} = drive("claims", {project: row.id}, [inspect]);
  assert.equal(page, "review");
  assert.ok(html.includes("<h2>Claim intent</h2>"));
  assert.ok(html.includes("<p>Copper Finch · Requested amount unknown · Simulation / Demo</p>"));
  assertReviewTerms(html);
  const corrected = drive("claims", {project: row.id}, [inspect, follow("#claims")]);
  assert.equal(corrected.page, "claims");
  assert.equal(corrected.html, render({page: "claims", project: row.id}));
  const reopened = drive("claims", {project: row.id}, [inspect, follow("#claims"), () => { window.location.hash = "review"; }]);
  assert.equal(reopened.html, render({page: "review", project: row.id}));
});

test("a creation draft previews, saves only when available and reaches review", () => {
  const draft = [enter("Project name", "Dusk Wren"), enter("Symbol", "WREN"), enter("Fixed supply in base units", "1000000001"), submit];
  const save = "Save local fixture draft";
  const saved = drive("studio", {project: null}, [...draft, press(save)]).html;
  assert.ok(saved.includes("<p>Dusk Wren (WREN) · Quick · Curve</p><p>1000000001 synthetic token base units · 0 decimals</p>"));
  assert.ok(saved.includes('<p role="status">Dusk Wren · Saved locally with 1000000001 base units. No token or pool created.</p>'));

  const offline = drive("studio", {project: null, available: false}, draft).html;
  assert.ok(offline.includes(`<button disabled="">${save}</button>`));
  assert.doesNotMatch(offline, /Saved locally/);

  const {html, page} = drive("studio", {project: null, mode: "Paper"}, [...draft, press("Inspect creation disclosures")]);
  assert.equal(page, "review");
  assert.ok(html.includes("<h2>Create intent</h2><p>Dusk Wren · 1000000001 requested base units · Simulation / Paper</p>"));
  assert.ok(html.includes('<a href="#studio">Correct create intent</a>'));
  assertReviewTerms(html);

  const refused = drive("studio", {project: null}, [...draft.slice(0, 2), enter("Fixed supply in base units", "0"), submit]).html;
  assert.ok(refused.includes('<p id="draft-error" role="alert">Enter a name, symbol and positive whole number of base units.</p>'));
  assert.doesNotMatch(refused, /Draft preview/);
});

import { neutralText } from "@bark/evidence";
import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { RiskPanel, riskRow, riskStateWords, type RiskFact } from "../src/risk-panel.js";
import { RiskExample, riskExample } from "../src/risk-panel.synthetic.js";
import { ReleaseScreen } from "../src/screens.js";

function panel(facts: readonly RiskFact[], caption = "Test risk facts"): string {
  return renderToStaticMarkup(createElement(RiskPanel, {facts, caption}));
}
// The table body without the hidden mobile labels (one of them reads "Observed at (UTC)").
function body(html: string): string {
  const match = /<tbody>(.*)<\/tbody>/s.exec(html);
  assert.ok(match, "the panel renders a table body");
  return match[1].replace(/<span class="mobile-label" aria-hidden="true">[^<]*<\/span>/g, "");
}
function fact(reading: unknown): RiskFact {
  return {label: "Mint authority", reading: reading as RiskFact["reading"], source: "Test record", observedAt: "2026-12-14T09:00:00Z"};
}

const malformed: readonly unknown[] = [
  undefined, null, 0, 1, "observed", "unknown", true, [], ["observed"], {},
  {state: "Observed"}, {state: "OBSERVED"}, {state: " observed"}, {state: "unknown "}, {state: "safe"}, {state: null},
  {state: "observed"}, {state: "observed", value: null}, {state: "observed", value: undefined},
  {state: "observed", value: true}, {state: "observed", value: "present"}, {state: "observed", value: {}},
  {state: "observed", value: {present: "true"}}, {state: "observed", value: {present: 1}},
  {state: "observed", value: {present: null, detail: "a delegate exists"}},
  {state: "observed", value: {present: "false", detail: "no delegate"}},
  {value: {present: true, detail: "no state field"}},
];

test("every malformed reading renders as unknown, never as observed, present or not present", () => {
  for (const reading of malformed) {
    const label = String(JSON.stringify(reading));
    const row = riskRow(fact(reading));
    assert.equal(row.state, "unknown", label);
    assert.equal(row.stateText, "Unknown — reading invalid and not used", label);
    assert.equal(row.reading, "Not established", label);
    const html = panel([fact(reading)]);
    const cells = body(html);
    assert.match(cells, /<tr data-state="unknown">/, label);
    assert.match(cells, /Unknown — reading invalid and not used/, label);
    assert.doesNotMatch(cells, /Observed|Present|Not present|observed/, label);
    assert.match(html, /<strong>0 of 1 facts observed<\/strong> · 1 unknown · 0 unavailable/, label);
  }
});

test("well-formed observed readings still read as present or not present", () => {
  const present = riskRow(fact({state: "observed", value: {present: true, detail: "a delegate exists"}}));
  assert.deepEqual(present, {state: "observed", stateText: "Observed", reading: "Present · a delegate exists"});
  const absent = riskRow(fact({state: "observed", value: {present: false, detail: "no delegate"}}));
  assert.deepEqual(absent, {state: "observed", stateText: "Observed", reading: "Not present · no delegate"});
});

test("unknown and unavailable render different words and different states", () => {
  assert.notEqual(riskStateWords.unknown, riskStateWords.unavailable);
  const unknown = riskRow(fact({state: "unknown"}));
  const unavailable = riskRow(fact({state: "unavailable"}));
  assert.deepEqual(unknown, {state: "unknown", stateText: "Unknown — no observation", reading: "Not established"});
  assert.deepEqual(unavailable, {state: "unavailable", stateText: "Unavailable — source could not supply this read", reading: "Not established"});
  const unknownCells = body(panel([fact({state: "unknown"})]));
  const unavailableCells = body(panel([fact({state: "unavailable"})]));
  assert.notEqual(unknownCells, unavailableCells);
  assert.match(unknownCells, /data-state="unknown".*Unknown — no observation/s);
  assert.doesNotMatch(unknownCells, /Unavailable/);
  assert.match(unavailableCells, /data-state="unavailable".*Unavailable — source could not supply this read/s);
  assert.doesNotMatch(unavailableCells, /Unknown/);
  // Neither state, nor the invalid fallback, is spelled like a pass.
  for (const words of [riskStateWords.unknown, riskStateWords.unavailable, riskRow(fact(null)).stateText]) {
    assert.ok(neutralText(words), words);
    assert.doesNotMatch(words, /pass|ok\b|observed/i, words);
  }
});

// The panel shows a detail its wording screen admits and withholds any other.
function admitted(text: string): boolean {
  const shown = riskRow(fact({state: "observed", value: {present: true, detail: text}})).reading;
  if (shown === "Present · " + text) return true;
  assert.equal(shown, "Present · Detail withheld by evidence policy", text);
  return false;
}

// The panel is stricter than neutralText in one way: it withholds any text that holds a format character (\p{Cf}).
// neutralText admits those that only draw nothing, because emoji and Persian need them.
const expected = (text: string): boolean => neutralText(text) && !/\p{Cf}/u.test(text);

test("the panel withholds every format character and otherwise agrees with neutralText from @bark/evidence", () => {
  const samples = [
    "", " ", "\t", "\n", "a delegate exists", "no transfer fee extension", "Safe", "unsafe", "SCAM", "CleanUp",
    "trusted source", "ｓａｆｅ", "ＳＣＡＭ", "ſafe", "ﬆrusted", "safe", "sa fe",
    "line\nbreak", "tab\there", "bell\u0007", "del\u007F", "\u0000", "nbsp ", "é", "Ⅻ",
  ];
  for (const text of samples) assert.equal(admitted(text), neutralText(text), JSON.stringify(text));
  // Both screens refuse a split listed word, a blank text and a character that breaks or reorders the line.
  for (const text of ["s\u200bafe", "s\ufe0fafe", "s\u2800afe", "\u3164", "\u200b", "\u0085next line", "a\u2028b", "a\u202eb"]) {
    assert.equal(neutralText(text), false, JSON.stringify(text));
    assert.equal(admitted(text), false, JSON.stringify(text));
  }
  // Both admit these. A variation selector is not a format character.
  for (const text of ["\u2764\ufe0f", "caf\u00e9"]) {
    assert.equal(neutralText(text), true, JSON.stringify(text));
    assert.equal(admitted(text), true, JSON.stringify(text));
  }
  // Only the panel withholds these: each holds a format character that draws nothing.
  for (const text of ["Mead\u200bow", "\u{1f9d1}\u200d\u{1f4bb}", "\u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645"]) {
    assert.equal(neutralText(text), true, JSON.stringify(text));
    assert.equal(admitted(text), false, JSON.stringify(text));
  }
  // Every character either screen treats specially, inside wording, inside a listed word and alone.
  const special = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800]/u;
  for (let code = 0; code <= 0x10ffff; code++) {
    const c = String.fromCodePoint(code);
    if (!special.test(c)) continue;
    for (const text of ["one" + c + "two", "s" + c + "afe", c]) assert.equal(admitted(text), expected(text), code.toString(16));
  }
  for (const seed of [20261215, 42, 314159]) {
    fc.assert(fc.property(fc.oneof(fc.string({unit: "binary", maxLength: 24}),
      fc.constantFrom("safe", "clean", "trusted", "scam", "ｓａｆｅ", "ſafe").chain(word =>
        fc.tuple(fc.string({maxLength: 6}), fc.string({maxLength: 6})).map(([a, b]) => a + word + b)),
      fc.array(fc.constantFrom("s", "a", "f", "e", "safe", "\u200b", "\u200d", "\ufe0f", "\u2800", "\u3164", "\u202e", "\u2028", " "),
        {maxLength: 10}).map(parts => parts.join(""))),
    text => admitted(text) === expected(text)), {seed, numRuns: 400});
  }
});

test("labels, sources and the caption pass the same wording screen", () => {
  const html = panel([{label: "Safe token", reading: {state: "unknown"}, source: "Trusted feed", observedAt: "yesterday"}], "Clean caption");
  assert.doesNotMatch(html, /Safe token|Trusted feed|Clean caption|yesterday/);
  assert.match(html, /Fact label withheld/);
  assert.match(html, /Source unknown/);
  assert.match(html, /<caption>Token risk facts<\/caption>/);
  assert.match(html, /Time unknown/);
});

test("the panel renders each synthetic example fact row in order", () => {
  const html = panel(riskExample.facts, "Synthetic token risk facts");
  const cells = body(html);
  const states = [...cells.matchAll(/<tr data-state="([a-z]+)">/g)].map(match => match[1]);
  assert.deepEqual(states, ["unknown", "unknown", "observed", "observed", "unavailable", "unavailable"]);
  let from = 0;
  for (const {label} of riskExample.facts) {
    const at = cells.indexOf(">" + label + "</th>", from);
    assert.ok(at >= from, label);
    from = at;
  }
  assert.match(cells, /Not present · no transfer fee extension in the synthetic mint record/);
  assert.match(cells, /Present · a delegate can move tokens out of any holder account/);
  assert.match(cells, /Synthetic lock registry/);
  assert.equal(cells.split("2026-12-14T09:00:00Z").length - 1, 2);
  assert.match(html, /<strong>2 of 6 facts observed<\/strong> · 2 unknown · 2 unavailable\./);
  assert.match(html, /A fact that was not observed is not a pass\./);
  assert.match(html, /<caption>Synthetic token risk facts<\/caption>/);
});

test("the synthetic example is labelled as unbound and shows only on the project screen", () => {
  assert.equal(riskExample.synthetic, true);
  const example = renderToStaticMarkup(createElement(RiskExample, {project: "Copper Finch"}));
  assert.match(example, /Synthetic example · Test profile · Not read from Copper Finch\. No token or chain read\./);
  assert.match(example, /aria-label="Token risk facts"/);
  const screen = renderToStaticMarkup(createElement(ReleaseScreen, {page: "project", project: "Copper Finch"}));
  assert.ok(screen.includes(example), "the project screen carries the labelled example");
  for (const html of [renderToStaticMarkup(createElement(ReleaseScreen, {page: "project", project: null})),
    renderToStaticMarkup(createElement(ReleaseScreen, {page: "claims", project: "Copper Finch"}))]) {
    assert.doesNotMatch(html, /Token risk facts/);
  }
});

test("an empty fact list reads as unknown and never as a clean result", () => {
  const html = panel([]);
  assert.equal(html, "<p><strong>Risk facts unknown</strong> · no risk fact was read</p>");
});

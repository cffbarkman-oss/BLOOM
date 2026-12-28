import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { RiskPanel, riskRow, type RiskFact } from "../src/risk-panel.js";

const WITHHELD = "Present · Detail withheld by evidence policy";
const INVALID = {state: "unknown", stateText: "Unknown — reading invalid and not used", reading: "Not established"};
const WORDS = ["safe", "clean", "trusted", "scam"];

function fact(extra: Partial<Record<keyof RiskFact, unknown>> = {}): RiskFact {
  return {label: "Mint authority", reading: {state: "unknown"}, source: "Test record", observedAt: "2026-12-14T09:00:00Z", ...extra} as RiskFact;
}
function detail(text: string): string {
  return riskRow(fact({reading: {state: "observed", value: {present: true, detail: text}}})).reading;
}
function panel(facts: readonly RiskFact[], caption = "Test risk facts"): string {
  return renderToStaticMarkup(createElement(RiskPanel, {facts, caption}));
}
function timeCell(observedAt: unknown): string {
  const match = /Observed at \(UTC\)<\/span>([^<]*)<\/td>/.exec(panel([fact({observedAt})]));
  assert.ok(match, "the panel renders a time cell");
  return match[1];
}
function chars(ranges: readonly (readonly [number, number])[]): string[] {
  return ranges.flatMap(([from, to]) => Array.from({length: to - from + 1}, (_, i) => String.fromCodePoint(from + i)));
}
const code = (text: string) => [...text].map(char => "U+" + char.codePointAt(0)!.toString(16)).join(" ");

// Written out from the Unicode tables, not copied from the patterns in the panel.
// Refused: controls, soft hyphen, bidirectional controls, zero-width characters, separators, invisible operators, tags.
const refused = chars([[0x00, 0x1f], [0x7f, 0x9f], [0xad, 0xad], [0x61c, 0x61c], [0x180e, 0x180e], [0x200b, 0x200f], [0x2028, 0x202e],
  [0x2060, 0x2064], [0x2066, 0x206f], [0xfeff, 0xfeff], [0xfff9, 0xfffb], [0xe0001, 0xe0001], [0xe0020, 0xe007f]]);
// Drawn as nothing: joiners, blank fillers, variation selectors, reserved ignorable code points, blank braille.
const blank = chars([[0x34f, 0x34f], [0x115f, 0x1160], [0x17b4, 0x17b5], [0x180b, 0x180d], [0x180f, 0x180f], [0x2065, 0x2065], [0x2800, 0x2800],
  [0x3164, 0x3164], [0xfe00, 0xfe0f], [0xffa0, 0xffa0], [0xfff0, 0xfff8], [0xe0000, 0xe0000], [0xe0002, 0xe001f], [0xe0080, 0xe0fff]]);

test("a control, format or separator character withholds the whole text wherever it stands", () => {
  for (const char of refused) {
    for (const text of [char + "no delegate", "no " + char + "delegate", "no delegate" + char, char]) {
      assert.equal(detail(text), WITHHELD, code(text));
    }
  }
  assert.equal(detail("no delegate"), "Present · no delegate");
});

test("no invisible character can split a listed word or stand in for wording", () => {
  for (const char of [...refused, ...blank]) {
    assert.equal(detail(char + " " + char), WITHHELD, code(char));
    for (const word of WORDS) {
      assert.equal(detail(word[0] + char + word.slice(1)), WITHHELD, code(char) + " in " + word);
      assert.equal(detail([...word.toUpperCase()].join(char)), WITHHELD, code(char) + " through " + word);
    }
  }
});

test("a spoofed listed word is withheld in the detail, label, source and caption", () => {
  const spoofs = WORDS.flatMap(word => [
    ...["\u200b", "\u200d", "\u2060", "\ufeff", "\u00ad", "\u0085", "\u202c", "\ufe0f", "\u{e0080}"].map(char => word[0] + char + word.slice(1)),
    "\u202e" + [...word].reverse().join("") + "\u202c", "\u2067" + word + "\u2069",
    [...word].map(char => String.fromCodePoint(char.codePointAt(0)! + 0xfee0)).join("\ufe0f"),
  ]);
  for (const text of [...spoofs, "\u017fafe"]) {
    assert.equal(detail(text), WITHHELD, code(text));
    const html = panel([fact({label: text, source: text})], text);
    assert.ok(!html.includes(text), code(text));
    assert.match(html, /<caption>Token risk facts<\/caption>/);
    assert.match(html, /Fact label withheld<\/th>/);
    assert.match(html, /Source unknown<\/td>/);
  }
});

test("visible wording in any script is shown unchanged", () => {
  for (const text of ["a delegate exists", "détail vérifié", "Преобразование комиссии", "مفوض دائم", "永久代理", "수수료 없음",
    "fee 1.5 % (max)", "a\u00a0b", "🔒 locked", "\u2764\ufe0f holders", "sa fe"]) {
    assert.equal(detail(text), "Present · " + text, code(text));
    const html = panel([fact({label: text, source: text})], text);
    assert.equal(html.split(text).length - 1, 3, code(text));
  }
});

test("an impossible calendar time reads as unknown", () => {
  for (const time of ["2026-99-99T99:99:99Z", "2026-02-30T12:00:00Z", "2026-02-29T00:00:00Z", "1900-02-29T00:00:00Z", "2026-00-10T00:00:00Z",
    "2026-13-10T00:00:00Z", "2026-01-00T00:00:00Z", "2026-01-32T00:00:00Z", "2026-04-31T00:00Z", "2026-12-14T24:00:00Z", "2026-12-14T24:00Z",
    "2026-12-14T25:00:00Z", "2026-12-14T09:60:00Z", "2026-12-14T09:60Z", "2026-12-14T09:00:60Z", "2026-12-14T09:00:00", "2026-12-14T09:00:00+00:00",
    "2026-12-14", "2026-12-14T09:00:00Z\n", " 2026-12-14T09:00:00Z", "2026-12-14T09:00:00.000Z", "", null, undefined, 0, 1765702800, {},
    ["2026-12-14T09:00:00Z"]]) {
    assert.equal(timeCell(time), "Time unknown", JSON.stringify(time));
  }
});

test("a real UTC time is shown exactly as supplied", () => {
  for (const time of ["2024-02-29T00:00:00Z", "2000-02-29T23:59:59Z", "2026-12-14T09:00:00Z", "2026-12-14T09:00Z", "2026-12-31T23:59:59Z", "2026-01-01T00:00Z"]) {
    assert.equal(timeCell(time), time);
  }
});

test("the time check agrees with an independent day-count model", () => {
  const part = (value: number, width = 2) => String(value).padStart(width, "0");
  const seen = {real: 0, impossible: 0};
  fc.assert(fc.property(fc.integer({min: 1900, max: 2199}), fc.integer({min: 0, max: 13}), fc.integer({min: 0, max: 32}),
    fc.integer({min: 0, max: 25}), fc.integer({min: 0, max: 61}), fc.option(fc.integer({min: 0, max: 61})), (year, month, day, hour, minute, second) => {
      const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
      const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1] ?? 0;
      const real = day >= 1 && day <= days && hour < 24 && minute < 60 && (second === null || second < 60);
      const time = part(year, 4) + "-" + part(month) + "-" + part(day) + "T" + part(hour) + ":" + part(minute) + (second === null ? "" : ":" + part(second)) + "Z";
      seen[real ? "real" : "impossible"]++;
      assert.equal(timeCell(time), real ? time : "Time unknown", time);
    }), {seed: 20261227, numRuns: 1500});
  assert.ok(seen.real > 300 && seen.impossible > 300, JSON.stringify(seen));
});

test("an inherited field is never read as part of a reading", () => {
  const value = {present: true, detail: "a delegate exists"};
  const readings: readonly unknown[] = [
    Object.create({state: "observed", value}), Object.create({state: "unavailable"}), Object.create({state: "unknown"}),
    Object.assign(Object.create({value}) as object, {state: "observed"}), Object.assign(Object.create({state: "observed"}) as object, {value}),
    {state: "observed", value: Object.create(value)}, {state: "observed", value: Object.assign(Object.create({present: false}) as object, {detail: "no delegate"})},
  ];
  for (const [i, reading] of readings.entries()) assert.deepEqual(riskRow(fact({reading})), INVALID, String(i));
  const inheritedDetail = Object.assign(Object.create({detail: "a delegate exists"}) as object, {present: true});
  assert.equal(riskRow(fact({reading: {state: "observed", value: inheritedDetail}})).reading, WITHHELD);
  const bare = Object.assign(Object.create(null) as object, {state: "observed", value: Object.assign(Object.create(null) as object, value)});
  assert.equal(riskRow(fact({reading: bare})).reading, "Present · a delegate exists");
});

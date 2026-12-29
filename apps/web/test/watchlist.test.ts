import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { RiskPanel, riskRow, type RiskFact } from "../src/risk-panel.js";
import { ReleaseScreen, titles, type Page } from "../src/screens.js";
import { changeText, priceText, riskBadge, WatchlistTable, type WatchlistRead, type WatchObservation } from "../src/watchlist.js";
import { WatchlistExample, watchlistExample } from "../src/watchlist.synthetic.js";

const INVALID = "Unknown — reading invalid and not used";
const UNKNOWN = "Unknown — no observation";
const UNAVAILABLE = "Unavailable — source could not supply this read";
const at = "2026-12-16T09:00:00Z";

function table(read: WatchlistRead, caption = "Test watchlist"): string {
  return renderToStaticMarkup(createElement(WatchlistTable, {read, caption}));
}
// The table body without the hidden mobile labels (one of them reads "Observed at (UTC)").
function body(html: string): string {
  const match = /<tbody>(.*)<\/tbody>/s.exec(html);
  assert.ok(match, "the watchlist renders a table body");
  return match[1].replace(/<span class="mobile-label" aria-hidden="true">[^<]*<\/span>/g, "");
}
function price(reading: unknown): string { return priceText(reading as Parameters<typeof priceText>[0]); }
function change(reading: unknown): string { return changeText(reading as Parameters<typeof changeText>[0]); }
function observation(projectId: string, extra: Partial<WatchObservation> = {}): WatchObservation {
  return {projectId, name: "Test project", price: {state: "observed", value: {decimal: "2.5", quote: "fixture-credit"}},
    change: {state: "observed", value: {bps: 250, windowHours: 24}}, risk: [], source: "Test record", observedAt: at, ...extra};
}
function ready(projectIds: unknown, observations: readonly WatchObservation[]): WatchlistRead {
  return {status: "ready", list: {id: "test-list", projectIds} as never, observations};
}
function riskFact(reading: unknown, label = "Mint authority"): RiskFact {
  return {label, reading: reading as RiskFact["reading"], source: "Test record", observedAt: at};
}
const observedPrice = (value: unknown) => ({state: "observed", value});
// Explicit arguments only: a default value would turn a tested `undefined` window into 24.
const observedChange = (bps: unknown, windowHours: unknown) => ({state: "observed", value: {bps, windowHours}});
// The watchlist's own row headings (the expanded risk panel inside a row has rows of its own).
function rows(html: string): string[] {
  return [...html.matchAll(/<th scope="row"><span class="mobile-label" aria-hidden="true">Project<\/span>([^<]*)<\/th>/g)].map(match => match[1]);
}

test("malformed price readings read as invalid, never as a number", () => {
  const readings: readonly unknown[] = [
    undefined, null, 0, 1.5, "0.5", "observed", true, [], ["observed"], {},
    {state: "Observed"}, {state: "OBSERVED"}, {state: " observed"}, {state: "unknown "}, {state: "safe"}, {state: null},
    {state: "observed"}, {state: "observed", value: null}, {state: "observed", value: "1.5 fixture-credit"}, {state: "observed", value: 1.5},
    {value: {decimal: "1.5", quote: "fixture-credit"}},
    ...["NaN", "Infinity", "-Infinity", "-1", "-0.5", "+1", "1e3", "1E-3", "00", "01", "1.", ".5", " 1", "1 ", "0x1", "", "1,5", "1.2.3", "١"]
      .map(decimal => observedPrice({decimal, quote: "fixture-credit"})),
    ...[NaN, Infinity, -1, 1.5, 0, null, undefined, 15n, ["1.5"], {value: "1.5"}]
      .map(decimal => observedPrice({decimal, quote: "fixture-credit"})),
    ...[undefined, null, 7, "", " ", "safe", "Safe credit", "trusted-credit", "ｓａｆｅ", "line\nbreak", "x".repeat(129)]
      .map(quote => observedPrice({decimal: "1.5", quote})),
    observedPrice({decimal: "1".repeat(65), quote: "fixture-credit"}),
  ];
  for (const reading of readings) {
    const label = String(JSON.stringify(reading, (_key, value: unknown) => typeof value === "bigint" ? String(value) + "n" : value));
    assert.equal(price(reading), INVALID, label);
  }
  // A generated decimal that is not plain whole or fixed-point digits is never printed as a price.
  fc.assert(fc.property(fc.string({maxLength: 12}), decimal => {
    const shown = price(observedPrice({decimal, quote: "fixture-credit"}));
    return /^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/.test(decimal) ? shown === decimal + " fixture-credit" : shown === INVALID;
  }), {seed: 20261216, numRuns: 500});
});

test("well-formed prices print exactly as given, never scaled or rounded", () => {
  assert.equal(price(observedPrice({decimal: "0.000042", quote: "fixture-credit"})), "0.000042 fixture-credit");
  assert.equal(price(observedPrice({decimal: "0", quote: "fixture-credit"})), "0 fixture-credit");
  assert.equal(price(observedPrice({decimal: "123456789012345678901234567890.100000", quote: "fixture-credit"})),
    "123456789012345678901234567890.100000 fixture-credit");
});

test("malformed change readings read as invalid, never as a number", () => {
  const readings: readonly unknown[] = [
    undefined, null, 0, 250, "250", "observed", true, [], {}, {state: "Observed"}, {state: "observed"},
    {state: "observed", value: null}, {state: "observed", value: 250}, {state: "observed", value: [250, 24]},
    {value: {bps: 250, windowHours: 24}},
    ...[NaN, Infinity, -Infinity, -10001, -20000, 1.5, -0.5, "250", "-5", null, undefined, 25n, Number.MAX_SAFE_INTEGER + 1, [250], {}]
      .map(bps => observedChange(bps, 24)),
    ...[NaN, Infinity, 0, -1, -24, 1.5, 8761, "24", null, undefined, 24n, [24]].map(hours => observedChange(250, hours)),
    {state: "observed", value: {bps: 250}}, {state: "observed", value: {windowHours: 24}},
  ];
  for (const reading of readings) {
    const label = String(JSON.stringify(reading, (_key, value: unknown) => typeof value === "bigint" ? String(value) + "n" : value));
    assert.equal(change(reading), INVALID, label);
  }
});

test("well-formed changes keep their sign, whole basis points and window", () => {
  assert.equal(change(observedChange(1234, 24)), "+12.34% over 24 h");
  assert.equal(change(observedChange(1, 24)), "+0.01% over 24 h");
  assert.equal(change(observedChange(-1, 1)), "−0.01% over 1 h");
  assert.equal(change(observedChange(-500, 24)), "−5.00% over 24 h");
  assert.equal(change(observedChange(-10000, 8760)), "−100.00% over 8760 h");
  assert.equal(change(observedChange(0, 24)), "0.00% over 24 h");
  fc.assert(fc.property(fc.integer({min: -10000, max: 1_000_000}), fc.integer({min: 1, max: 8760}), (bps, hours) => {
    const shown = change(observedChange(bps, hours));
    const match = /^([+−]?)(\d+)\.(\d{2})% over (\d+) h$/.exec(shown);
    if (!match) return false;
    const sign = bps > 0 ? "+" : bps < 0 ? "−" : "";
    return match[1] === sign && Number(match[2]) * 100 + Number(match[3]) === Math.abs(bps) && Number(match[4]) === hours;
  }), {seed: 20261216, numRuns: 500});
});

test("unknown and unavailable keep their own words, never merged or shown as zero", () => {
  for (const read of [price, change]) {
    assert.equal(read({state: "unknown"}), UNKNOWN);
    assert.equal(read({state: "unavailable"}), UNAVAILABLE);
    // A value next to a missing state is never used.
    assert.equal(read({state: "unknown", value: {decimal: "0", quote: "fixture-credit", bps: 0, windowHours: 24}}), UNKNOWN);
    assert.equal(read({state: "unavailable", value: {decimal: "0", quote: "fixture-credit", bps: 0, windowHours: 24}}), UNAVAILABLE);
  }
  assert.notEqual(UNKNOWN, UNAVAILABLE);
  for (const words of [UNKNOWN, UNAVAILABLE, INVALID]) assert.doesNotMatch(words, /\d|zero|pass|safe/i, words);

  const unknownRow = observation("project-unknown", {name: "Dusk Wren", price: {state: "unknown"} as WatchObservation["price"],
    change: {state: "unknown"} as WatchObservation["change"], source: null, observedAt: null});
  const unavailableRow = observation("project-unavailable", {name: "Dusk Wren", price: {state: "unavailable"} as WatchObservation["price"],
    change: {state: "unavailable"} as WatchObservation["change"], source: null, observedAt: null});
  const unknownCells = body(table(ready(["project-unknown"], [unknownRow])));
  const unavailableCells = body(table(ready(["project-unavailable"], [unavailableRow])));
  assert.equal(unknownCells.split(UNKNOWN).length - 1, 2);
  assert.doesNotMatch(unknownCells, /Unavailable/);
  assert.equal(unavailableCells.split(UNAVAILABLE).length - 1, 2);
  assert.doesNotMatch(unavailableCells, /Unknown — no observation/);
  for (const cells of [unknownCells, unavailableCells]) {
    assert.doesNotMatch(cells, /<td>[^<]*\b0(?:\.0+)?(?:%| fixture-credit)/, "a missing reading is never printed as zero");
    assert.doesNotMatch(cells, /fixture-credit|%/);
    assert.match(cells, /Source unknown/);
    assert.match(cells, /Time unknown/);
  }
});

test("the risk badge only counts row states and never says safe", () => {
  const present = riskFact({state: "observed", value: {present: true, detail: "a delegate exists"}}, "Permanent delegate");
  const absent = riskFact({state: "observed", value: {present: false, detail: "no mint authority"}});
  const unknown = riskFact({state: "unknown"}, "Transfer hook");
  const unavailable = riskFact({state: "unavailable"}, "Locked liquidity");
  const malformed = riskFact({state: "observed", value: {present: "true"}}, "Freeze authority");

  assert.deepEqual(riskBadge([]), {state: "unknown", text: "Risk facts unknown · none read"});
  assert.deepEqual(riskBadge(null as never), {state: "unknown", text: "Risk facts unknown · none read"});
  assert.deepEqual(riskBadge([absent]), {state: "observed", text: "0 present · 1 of 1 observed · 0 unknown · 0 unavailable"});
  assert.deepEqual(riskBadge([present, absent]), {state: "observed", text: "1 present · 2 of 2 observed · 0 unknown · 0 unavailable"});
  assert.deepEqual(riskBadge([absent, unknown]), {state: "unknown", text: "0 present · 1 of 2 observed · 1 unknown · 0 unavailable"});
  assert.deepEqual(riskBadge([present, absent, unknown, unavailable]),
    {state: "unavailable", text: "1 present · 2 of 4 observed · 1 unknown · 1 unavailable"});
  // A malformed reading is counted as unknown, never as observed or present.
  assert.deepEqual(riskBadge([malformed]), {state: "unknown", text: "0 present · 0 of 1 observed · 1 unknown · 0 unavailable"});

  const pool = [present, absent, unknown, unavailable, malformed,
    riskFact({state: "observed", value: {present: false, detail: "safe and clean"}}, "Safe token"),
    riskFact({state: "unknown"}, "Trusted audit")];
  fc.assert(fc.property(fc.array(fc.constantFrom(...pool), {maxLength: 8}), facts => {
    const badge = riskBadge(facts);
    const counts = /^(\d+) present · (\d+) of (\d+) observed · (\d+) unknown · (\d+) unavailable$/.exec(badge.text);
    if (facts.length > 0 && (!counts || Number(counts[2]) + Number(counts[4]) + Number(counts[5]) !== facts.length ||
      Number(counts[3]) !== facts.length || Number(counts[1]) > Number(counts[2]))) return false;
    if (facts.length > 0 && Number(counts![2]) === facts.length && badge.state !== "observed") return false;
    const html = table(ready(["project-risk"], [observation("project-risk", {risk: facts})]));
    return !/safe/i.test(badge.text) && !/safe/i.test(html) && !/trusted|clean|scam/i.test(badge.text);
  }), {seed: 20261216, numRuns: 300});

  // Every badge state renders without the word, and the badge expands to the same risk panel rows.
  for (const facts of [[], [absent], [absent, unknown], [present, absent, unknown, unavailable], [malformed]]) {
    const html = table(ready(["project-risk"], [observation("project-risk", {risk: facts})]));
    assert.doesNotMatch(html, /safe/i);
    assert.match(html, new RegExp('<span class="chip" data-state="' + riskBadge(facts).state + '">' + riskBadge(facts).text + "</span>"));
    if (facts.length > 0) assert.match(html, /<details><summary>.*<\/summary>.*<caption>Risk facts · Test project · project-risk<\/caption>/s);
    else assert.doesNotMatch(html, /<details>/);
  }
});

// One watched project with a risk fact, read back cell by cell from the rendered table.
function shown(extra: Partial<Record<keyof WatchObservation, unknown>>, caption = "Test watchlist") {
  const html = table(ready(["project-a"], [observation("project-a", {risk: [riskFact({state: "unknown"})], ...extra} as Partial<WatchObservation>)]), caption);
  const cell = (label: string): string => {
    const match = [...html.matchAll(/aria-hidden="true">([^<]*)<\/span>([^<]*)<\/td>/g)].filter(found => found[1] === label).at(-1);
    assert.ok(match, "the row renders a cell for " + label);
    return match[2];
  };
  return {html, name: rows(html)[0], price: cell("Indicative price"), source: cell("Source"), time: cell("Observed at (UTC)"),
    captions: [...html.matchAll(/<caption>([^<]*)<\/caption>/g)].map(match => match[1])};
}
const quoted = (quote: unknown) => ({price: {state: "observed", value: {decimal: "2.5", quote}}});
const code = (text: string) => [...text].map(char => "U+" + char.codePointAt(0)!.toString(16)).join(" ");

test("hidden characters and impossible times are withheld in every watchlist cell", () => {
  const plain = shown({});
  assert.deepEqual({...plain, html: ""}, {html: "", name: "Test project · project-a", price: "2.5 fixture-credit", source: "Test record", time: at,
    captions: ["Test watchlist", "Risk facts · Test project · project-a"]});
  // In order: C1 control, soft hyphen, zero-width space, direction override, line separator, variation selector,
  // blank braille cell inside a listed word, blank filler on its own.
  for (const text of ["Amber\u0085Wren", "Amber\u00adWren", "Amber\u200bWren", "\u202eAmber Wren\u202c", "Amber\u2028Wren",
    "s\ufe0fafe", "tru\u2800sted", "\u3164"]) {
    // One field at a time: the bad text goes and every other cell stays the same.
    for (const [extra, caption, cells] of [
      [{name: text}, undefined, {name: "project-a", captions: ["Test watchlist", "Risk facts · project-a"]}],
      [{source: text}, undefined, {source: "Source unknown"}],
      [quoted(text), undefined, {price: INVALID}],
      [{}, text, {captions: ["Watchlist", plain.captions[1]]}],
    ] as const) {
      const row = shown(extra, caption);
      assert.deepEqual({...row, html: ""}, {...plain, html: "", ...cells}, code(text));
      assert.ok(!row.html.includes(text), code(text));
    }
  }
  for (const time of ["2026-99-99T99:99:99Z", "2026-02-30T12:00:00Z", "2026-02-29T00:00:00Z", "2026-12-16T24:00:00Z"]) {
    const row = shown({observedAt: time});
    assert.deepEqual({...row, html: ""}, {...plain, html: "", time: "Time unknown"}, time);
    assert.ok(!row.html.includes(time), time);
  }
  for (const time of ["2028-02-29T00:00:00Z", "2026-12-16T09:00Z"]) assert.equal(shown({observedAt: time}).time, time);
});

test("visible wording within the length cap is shown unchanged in every watchlist cell", () => {
  for (const text of ["Wren d\u2019été", "Преобразование", "مفوض دائم", "永久代理", "수수료 없음", "a\u00a0b", "\u2764\ufe0f Wren", "x".repeat(128)]) {
    const row = shown({name: text, source: text, ...quoted(text)}, text);
    assert.deepEqual({...row, html: ""}, {html: "", name: text + " · project-a", price: "2.5 " + text, source: text, time: at,
      captions: [text, "Risk facts · " + text + " · project-a"]}, code(text));
  }
  // The cap is the watchlist's own, and a value that is not text is never printed.
  const withheld = {html: "", name: "project-a", price: INVALID, source: "Source unknown", time: at, captions: ["Watchlist", "Risk facts · project-a"]};
  for (const value of ["x".repeat(129), "", " ", null, undefined, 7, true, {}, ["Amber Wren"]]) {
    assert.deepEqual({...shown({name: value, source: value, ...quoted(value)}, (value ?? null) as string), html: ""}, withheld, String(JSON.stringify(value)));
  }
});

test("the watchlist and the risk panel admit the same text and the same times", () => {
  const seen = {shown: 0, withheld: 0, real: 0, impossible: 0};
  const odd = fc.constantFrom("\u0000", "\u0085", "\u00ad", "\u200d", "\u2029", "\u2066", "\ufeff", "\ufe0f", "\u034f", "\u2800", "\u{e0041}", " ", "-", "é");
  const text = fc.oneof(fc.string({unit: "binary", maxLength: 24}), fc.string({unit: "grapheme", maxLength: 24}),
    fc.tuple(fc.constantFrom("safe", "Clean", "TRUSTED", "scam", "ｓａｆｅ", "wren"), fc.nat({max: 3}), odd)
      .map(([word, at, char]) => word.slice(0, at) + char + word.slice(at)));
  fc.assert(fc.property(text, value => {
    const watch = price(observedPrice({decimal: "1", quote: value})) === "1 " + value;
    const panel = riskRow(riskFact({state: "observed", value: {present: true, detail: value}})).reading === "Present · " + value;
    seen[watch ? "shown" : "withheld"]++;
    assert.equal(watch, panel, code(value));
  }), {seed: 20261227, numRuns: 2000});
  const part = (max: number) => fc.nat({max}).map(value => String(value).padStart(2, "0"));
  fc.assert(fc.property(fc.integer({min: 1900, max: 2199}), part(13), part(32), part(24), part(60), (year, month, day, hour, minute) => {
    const observedAt = year + "-" + month + "-" + day + "T" + hour + ":" + minute + "Z";
    const {time} = shown({observedAt});
    const panel = renderToStaticMarkup(createElement(RiskPanel, {facts: [{...riskFact({state: "unknown"}), observedAt}], caption: "Test risk facts"}));
    seen[time === observedAt ? "real" : "impossible"]++;
    assert.ok(time === observedAt || time === "Time unknown", observedAt);
    assert.ok(panel.includes(">" + (time === observedAt ? observedAt : "Time unknown") + "</td>"), observedAt);
  }), {seed: 20261227, numRuns: 500});
  assert.ok(Math.min(...Object.values(seen)) > 50, JSON.stringify(seen));
});

test("rows follow list order, duplicates are removed and off-list observations are not shown", () => {
  const html = table(ready(["project-c", "project-a", "project-c", "project-b", "project-a"], [
    observation("project-b", {name: "Birch"}), observation("project-off", {name: "Off Record"}), observation("project-a", {name: "Alder"}),
    observation("project-c", {name: "Cedar"}), observation("project-a", {name: "Second Alder"})]));
  const cells = body(html);
  assert.deepEqual(rows(html), ["Cedar · project-c", "Alder · project-a", "Birch · project-b"]);
  assert.match(html, /<strong>3 watched projects<\/strong>/);
  assert.doesNotMatch(html, /Off Record|project-off|Second Alder/);

  // A watched project with no observation reads unknown; so does every row when observations are not a list.
  const gaps = body(table(ready(["project-a", "project-z"], [observation("project-a", {name: "Alder"})])));
  assert.match(gaps, /<tr data-state="unknown"><th scope="row">project-z<\/th><td colSpan="5">No observation for this project · price, change and risk facts unknown<\/td><\/tr>/);
  const none = body(table({status: "ready", list: {id: "test-list", projectIds: ["project-a", "project-b"]}, observations: null as never}));
  assert.equal(none.split("No observation for this project").length - 1, 2);
  assert.match(table(ready(["project-a"], [observation("project-a")])), /<strong>1 watched project<\/strong>/);
});

test("every state banner renders with its own words", () => {
  const banner = (state: string, role: string, title: string, words: string) =>
    '<div class="banner" data-state="' + state + '" role="' + role + '"><strong>' + title + "</strong> <span>" + words + "</span></div>";
  assert.equal(table({status: "loading"}),
    banner("loading", "status", "Loading", "Watchlist observations are loading. Prices, changes and risk facts not shown yet."));
  assert.equal(table({status: "unavailable"}),
    banner("error", "alert", "Read failed", "Watchlist source unavailable. Membership, prices and risk facts unknown."));
  assert.equal(table({status: "ready", list: null, observations: []}),
    banner("empty", "status", "Empty result", "No watchlist with this id. Membership unknown."));
  assert.equal(table(ready([], [observation("project-a")])), banner("empty", "status", "Empty result", "No projects on this watchlist."));
  const invalid = banner("error", "alert", "Read failed", "Watchlist record invalid and not used. Membership unknown.");
  for (const projectIds of [undefined, null, "project-a", {}, ["project-a", ""], ["project-a", " "], ["project-a", 7], [null]]) {
    assert.equal(table(ready(projectIds, [observation("project-a")])), invalid, String(JSON.stringify(projectIds)));
  }
  for (const read of [{status: "loading"}, {status: "unavailable"}, {status: "ready", list: null, observations: []}] as const) {
    assert.doesNotMatch(table(read), /<table|fixture-credit|safe/i);
  }
});

test("the synthetic example is labelled, shows every state and hides the off-list observation", () => {
  assert.equal(watchlistExample.synthetic, true);
  assert.equal(watchlistExample.profile, "test");
  const html = renderToStaticMarkup(createElement(WatchlistExample));
  assert.match(html, /aria-label="Watchlist prices and risk facts"/);
  assert.match(html, /Synthetic example · Test profile · No account binding\. Not read from any account, venue or chain\./);
  assert.match(html, /<caption>Synthetic watchlist<\/caption>/);
  const cells = body(html);
  assert.deepEqual(rows(html), ["Lantern Moth · synthetic-lantern-moth", "Quill Heron · synthetic-quill-heron",
    "Amber Wren · synthetic-amber-wren", "Slate Fox · synthetic-slate-fox", "synthetic-ash-vole"]);
  for (const words of ["0.000042 fixture-credit", "+12.34% over 24 h", "−5.00% over 24 h", UNKNOWN, UNAVAILABLE,
    "1 present · 2 of 4 observed · 1 unknown · 1 unavailable", "Risk facts unknown · none read", "No observation for this project"]) {
    assert.ok(cells.includes(words), words);
  }
  assert.doesNotMatch(html, /Off List|synthetic-off-list|safe/i);
});

test("the synthetic example appears on the watchlist page only", () => {
  const example = renderToStaticMarkup(createElement(WatchlistExample));
  const watchlist = renderToStaticMarkup(createElement(ReleaseScreen, {page: "watchlist", project: null}));
  assert.ok(watchlist.includes(example), "the watchlist page carries the labelled example");
  assert.equal(watchlist.split("Synthetic watchlist").length - 1, 1);
  for (const page of Object.keys(titles) as Page[]) {
    if (page === "watchlist") continue;
    for (const project of [null, "Copper Finch"]) {
      const html = renderToStaticMarkup(createElement(ReleaseScreen, {page, project}));
      assert.doesNotMatch(html, /Synthetic watchlist|Watchlist prices and risk facts|synthetic-lantern-moth/, page + " " + String(project));
    }
  }
});

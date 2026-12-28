import assert from "node:assert/strict";
import { test } from "node:test";
import { renderCandlesSvg } from "@bark/chart";
import { escapeHtml, renderHtmlPage, type PageHtmlView, type VenueRow } from "../src/html.js";

// Synthetic fixtures only: no captured venue data, no network, no environment reads.
const view: PageHtmlView & { readonly synthetic: true } = {
  synthetic: true,
  mint: "SyntheticMint111",
  facts: [{ label: "trades", value: "3" }],
  risks: [],
  missing: [],
  svg: null,
  store: "synthetic store",
  generatedAt: "2026-12-20T00:00:00.000Z",
};
const venue: VenueRow = { venue: "synthetic venue", pairs: 2, liquidityUsd: 1234.5, volume24hUsd: 0 };
const spread = { low: 0.5, high: 0.75, lowVenue: "venue a", highVenue: "venue b", ratio: 1.5 };

/** Runtime values the TypeScript types cannot stop: captured JSON may carry anything. */
const forced = (value: unknown) => value as number;

function refuses(candidate: PageHtmlView, kind: typeof TypeError | typeof RangeError, message: string, label: string): void {
  assert.throws(() => renderHtmlPage(candidate), (error: unknown) => {
    assert.ok(error instanceof kind, label + ": expected " + kind.name + ", got " + String(error));
    assert.equal(error.message, message, label);
    return true;
  }, label);
}

function refusesText(value: unknown, kind: typeof TypeError | typeof RangeError, message: string, label: string): void {
  assert.throws(() => escapeHtml(value as string), (error: unknown) => {
    assert.ok(error instanceof kind, label + ": expected " + kind.name + ", got " + String(error));
    assert.equal(error.message, message, label);
    return true;
  }, label);
}

test("escapeHtml keeps well-formed text, surrogate pairs included, and escapes the five markup characters", () => {
  assert.equal(escapeHtml(""), "");
  assert.equal(escapeHtml("dog \u{1F436} <b>&'\""), "dog \u{1F436} &lt;b&gt;&amp;&#39;&quot;");
  // Code units just outside the surrogate block are ordinary characters.
  assert.equal(escapeHtml("\uD7FF\uE000\uFFFD"), "\uD7FF\uE000\uFFFD");
  assert.equal(escapeHtml("tab\tnewline\ncarriage\r"), "tab\tnewline\ncarriage\r");
});

test("escapeHtml refuses every non-string input with a TypeError that names only the type", () => {
  const cases: Array<[unknown, string]> = [
    [undefined, "undefined"], [null, "null"], [42, "number"], [42n, "bigint"], [true, "boolean"],
    [Symbol("synthetic"), "symbol"], [{}, "object"], [["<b>"], "object"], [new String("boxed"), "object"],
    [() => "<b>", "function"],
  ];
  for (const [value, kind] of cases) {
    refusesText(value, TypeError, "escapeHtml expects a string, got " + kind, "input of type " + kind);
  }
});

test("escapeHtml refuses an object whose own replace method would hand back raw markup", () => {
  // Before this change the chain called forged.replace five times, got forged back, and the
  // caller's string concatenation then printed its toString output unescaped.
  const forged: Record<string, unknown> = { toString: () => "<script>alert(1)</script>" };
  forged["replace"] = () => forged;
  refusesText(forged, TypeError, "escapeHtml expects a string, got object", "forged replace");
  refuses({ ...view, facts: [{ label: "note", value: forged as unknown as string }] },
    TypeError, "escapeHtml expects a string, got object", "forged fact value");
});

test("escapeHtml refuses NUL and lone surrogates with a RangeError", () => {
  const nul = "escapeHtml refuses a NUL character";
  const lone = "escapeHtml refuses a lone UTF-16 surrogate";
  const cases: Array<[string, string, string]> = [
    ["\u0000", nul, "NUL alone"],
    ["synthetic\u0000tail", nul, "NUL inside text"],
    ["\uD800", lone, "lowest high half"],
    ["\uDBFF", lone, "highest high half"],
    ["\uDC00", lone, "lowest low half"],
    ["\uDFFF", lone, "highest low half"],
    ["tail \uD83D", lone, "high half at the end"],
    ["\uDE36\uD83D", lone, "pair halves in the wrong order"],
    ["\uD83D\uD83D\uDE36", lone, "high half before a full pair"],
    ["\uD83D\uDE36\uDE36", lone, "low half after a full pair"],
    ["\uD800\u0000", nul, "NUL is reported before a lone half"],
  ];
  for (const [value, message, label] of cases) refusesText(value, RangeError, message, label);
});

test("a NUL or lone surrogate anywhere in the page text refuses the whole page", () => {
  const nul = "escapeHtml refuses a NUL character";
  const lone = "escapeHtml refuses a lone UTF-16 surrogate";
  refuses({ ...view, facts: [{ label: "trades", value: "3\u0000" }] }, RangeError, nul, "fact value");
  refuses({ ...view, store: "store \uDC00" }, RangeError, lone, "store");
  refuses({ ...view, risks: [{ id: "x", severity: "low", sentence: "\uD83D" }] }, RangeError, lone, "risk sentence");
  refuses({ ...view, venues: [{ ...venue, venue: "venue\u0000" }] }, RangeError, nul, "venue name");
  refuses({ ...view, venues: [venue], spread: { ...spread, highVenue: "\uDBFF" } }, RangeError, lone, "spread venue");
});

test("the title keeps a surrogate pair whole when it falls on the eighth character", () => {
  const html = renderHtmlPage({ ...view, mint: "abcdefg\u{1F436}tail" });
  assert.ok(html.includes("    <title>abcdefg\u{1F436} - Bark</title>"));
  assert.ok(html.includes("<h1>Token abcdefg\u{1F436}tail</h1>"));
  // An ordinary base58 mint is still cut at eight characters.
  assert.ok(renderHtmlPage({ ...view, mint: "8KWea9MNs6rz" }).includes("<title>8KWea9MN - Bark</title>"));
  assert.ok(renderHtmlPage({ ...view, mint: "short" }).includes("<title>short - Bark</title>"));
});

test("non-finite venue totals are refused before any NaN or Infinity can be printed", () => {
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    refuses({ ...view, venues: [{ ...venue, liquidityUsd: bad }] }, RangeError,
      "venues[0].liquidityUsd must be a finite nonnegative number", "liquidity " + bad);
    refuses({ ...view, venues: [venue, { ...venue, volume24hUsd: bad }] }, RangeError,
      "venues[1].volume24hUsd must be a finite nonnegative number", "second venue volume " + bad);
  }
});

test("negative venue totals are refused, and a negative zero prints as a plain zero", () => {
  for (const bad of [-1, -0.4, -Number.MIN_VALUE, -Number.MAX_VALUE]) {
    refuses({ ...view, venues: [{ ...venue, liquidityUsd: bad }] }, RangeError,
      "venues[0].liquidityUsd must be a finite nonnegative number", "liquidity " + bad);
  }
  const html = renderHtmlPage({ ...view, venues: [{ ...venue, pairs: -0, liquidityUsd: -0, volume24hUsd: -0 }] });
  // Without the zero fix toLocaleString prints "-0 USD liquidity" for a negative zero.
  assert.ok(html.includes("<tr><th>synthetic venue</th><td>0 pair(s), 0 USD liquidity, 0 USD 24h</td></tr>"));
  assert.equal(/-0 USD/.test(html), false);
});

test("venue pair counts must be nonnegative safe integers", () => {
  const message = "venues[0].pairs must be a nonnegative safe integer";
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, -1, 1.5, Number.MIN_VALUE, 2 ** 53, Number.MAX_VALUE]) {
    refuses({ ...view, venues: [{ ...venue, pairs: bad }] }, RangeError, message, "pairs " + bad);
  }
  const html = renderHtmlPage({ ...view, venues: [{ ...venue, pairs: 0 }, { ...venue, pairs: Number.MAX_SAFE_INTEGER }] });
  assert.ok(html.includes("<td>0 pair(s), "));
  assert.ok(html.includes("<td>9007199254740991 pair(s), "));
});

test("spread ratio, low and high must each be finite positive numbers", () => {
  const withVenue = { ...view, venues: [venue] };
  const cases: Array<["low" | "high" | "ratio", number]> = [
    ["ratio", Number.NaN], ["ratio", Number.POSITIVE_INFINITY], ["ratio", 0], ["ratio", -1.5],
    ["low", Number.NaN], ["low", Number.NEGATIVE_INFINITY], ["low", 0], ["low", -0], ["low", -0.5],
    ["high", Number.NaN], ["high", Number.POSITIVE_INFINITY], ["high", 0], ["high", -0.75],
  ];
  for (const [field, bad] of cases) {
    refuses({ ...withVenue, spread: { ...spread, [field]: bad } }, RangeError,
      "spread." + field + " must be a finite positive number", field + " " + bad);
  }
});

test("spread endpoints must be ordered, the ratio at least one and its percentage printable", () => {
  const withVenue = { ...view, venues: [venue] };
  refuses({ ...withVenue, spread: { ...spread, low: 0.75, high: 0.5 } }, RangeError,
    "spread.low must not exceed spread.high", "low above high");
  refuses({ ...withVenue, spread: { ...spread, ratio: 0.99 } }, RangeError,
    "spread.ratio must be at least 1", "ratio below one");
  refuses({ ...withVenue, spread: { ...spread, ratio: Number.MAX_VALUE } }, RangeError,
    "spread.ratio is too large to print as a percentage", "ratio overflows as a percentage");
  const flat = renderHtmlPage({ ...withVenue, spread: { ...spread, low: 0.5, high: 0.5, ratio: 1 } });
  assert.ok(flat.includes("<p>Spread 0.00% between venue a (low 0.5) and venue b (high 0.5). Reported, not averaged.</p>"));
  const wide = renderHtmlPage({ ...withVenue, spread: { ...spread, ratio: 1e300 } });
  assert.equal(/NaN|Infinity/.test(wide), false);
});

test("non-number venue and spread fields are refused with a TypeError naming the field", () => {
  const cases: Array<[PageHtmlView, string]> = [
    [{ ...view, venues: [{ ...venue, pairs: forced("3") }] }, "venues[0].pairs must be a number, got string"],
    [{ ...view, venues: [{ ...venue, liquidityUsd: forced(null) }] }, "venues[0].liquidityUsd must be a number, got null"],
    [{ ...view, venues: [{ ...venue, volume24hUsd: forced(undefined) }] }, "venues[0].volume24hUsd must be a number, got undefined"],
    [{ ...view, venues: [{ ...venue, liquidityUsd: forced(5n) }] }, "venues[0].liquidityUsd must be a number, got bigint"],
    [{ ...view, venues: [{ ...venue, pairs: forced([2]) }] }, "venues[0].pairs must be a number, got array"],
    [{ ...view, venues: [venue], spread: { ...spread, ratio: forced("1.5") } }, "spread.ratio must be a number, got string"],
    [{ ...view, venues: [venue], spread: { ...spread, low: forced({}) } }, "spread.low must be a number, got object"],
    [{ ...view, venues: [null as unknown as VenueRow] }, "venues[0] must be an object, got null"],
    [{ ...view, venues: [venue, "row" as unknown as VenueRow] }, "venues[1] must be an object, got string"],
    [{ ...view, venues: { length: 1 } as unknown as VenueRow[] }, "venues must be an array, got object"],
  ];
  for (const [candidate, message] of cases) refuses(candidate, TypeError, message, message);
  // A hole in a sparse list is an invalid row and is never skipped.
  const sparse: VenueRow[] = [venue];
  sparse.length = 2;
  refuses({ ...view, venues: sparse }, TypeError, "venues[1] must be an object, got undefined", "sparse hole");
});

test("a malformed spread is refused even when no venue row would print it", () => {
  for (const venues of [undefined, []]) {
    refuses({ ...view, venues, spread: { ...spread, ratio: Number.NaN } }, RangeError,
      "spread.ratio must be a finite positive number", "venues " + String(venues));
  }
  // An absent or null spread is a stated absence, not a malformed one.
  assert.match(renderHtmlPage({ ...view, venues: [venue], spread: null }), /No spread measured/);
  assert.match(renderHtmlPage({ ...view, venues: [venue] }), /No spread measured/);
});

test("a well-formed venue snapshot renders its exact rows, sub-dollar volume included", () => {
  const html = renderHtmlPage({
    ...view,
    venues: [
      { venue: "orca", pairs: 10, liquidityUsd: 392847, volume24hUsd: 311355 },
      { venue: "raydium", pairs: 1, liquidityUsd: 1234.5, volume24hUsd: 0.49 },
    ],
    spread: { low: 0.000002056, high: 0.000002719, lowVenue: "orca", highVenue: "raydium", ratio: 1.3225 },
  });
  assert.ok(html.includes("    <tr><th>orca</th><td>10 pair(s), 392,847 USD liquidity, 311,355 USD 24h</td></tr>"));
  assert.ok(html.includes("    <tr><th>raydium</th><td>1 pair(s), 1,235 USD liquidity, less than 1 USD 24h</td></tr>"));
  assert.ok(html.includes("    <p>Spread 32.25% between orca (low 0.000002056) and raydium (high 0.000002719). Reported, not averaged.</p>"));
});

test("the chart slot is still checked alongside the venue numbers", () => {
  const chart = renderCandlesSvg([]);
  const html = renderHtmlPage({ ...view, svg: chart, venues: [venue], spread });
  assert.ok(html.includes('<div class="chart">' + chart + "</div>"));
  assert.throws(() => renderHtmlPage({ ...view, svg: '<svg><circle r="2"/></svg>', venues: [venue], spread }), /invalid chart SVG/);
  assert.throws(() => renderHtmlPage({ ...view, svg: "<svg><script>alert(1)</script></svg>" }), /invalid chart SVG/);
});

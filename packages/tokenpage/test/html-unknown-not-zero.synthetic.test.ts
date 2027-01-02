import assert from "node:assert/strict";
import { test } from "node:test";
import { renderCandlesSvg } from "@bark/chart";
import { renderHtmlPage, type PageHtmlView, type VenueRow } from "../src/html.js";

// Synthetic fixtures only: no captured venue data, no network, no environment reads.
const view: PageHtmlView & { readonly synthetic: true } = {
  synthetic: true,
  mint: "SyntheticMint111",
  facts: [{ label: "trades", value: "3" }],
  risks: [],
  missing: [],
  svg: null,
  store: "synthetic store",
  generatedAt: "2026-12-28T00:00:00.000Z",
};
const venue: VenueRow = { venue: "synthetic venue", pairs: 2, liquidityUsd: 0, volume24hUsd: 0 };
const NO_TRADES = "No trades for this mint in this store.";

/** The text of each venue cell, in row order. */
function venueCells(venues: VenueRow[]): string[] {
  const html = renderHtmlPage({ ...view, venues });
  const section = html.slice(html.indexOf("<h2>Venues</h2>"), html.indexOf("<h2>Not shown</h2>"));
  return [...section.matchAll(/<td>(.*?)<\/td>/g)].map((match) => match[1]!);
}

function venueCell(row: Partial<VenueRow>): string {
  const cells = venueCells([{ ...venue, ...row }]);
  assert.equal(cells.length, 1);
  return cells[0]!;
}

/** Everything the chart section holds when no chart was drawn. */
function chartNote(missing: string[]): string {
  const html = renderHtmlPage({ ...view, missing });
  const match = /<section><h2>Chart<\/h2><p class="muted">(.*?)<\/p><\/section>/s.exec(html);
  assert.ok(match, "the page has one muted chart note");
  return match[1]!;
}

function refuses(row: Record<string, unknown>, kind: typeof TypeError | typeof RangeError, message: string, label: string): void {
  // Runtime values the TypeScript types cannot stop: captured JSON may carry anything.
  const venues = [venue, { ...venue, ...row }] as unknown as VenueRow[];
  assert.throws(() => renderHtmlPage({ ...view, venues }), (error: unknown) => {
    assert.ok(error instanceof kind, label + ": expected " + kind.name + ", got " + String(error));
    assert.equal(error.message, message, label);
    return true;
  }, label);
}

test("a venue with no known pair prints liquidity unknown and no liquidity number", () => {
  assert.equal(venueCell({ pairs: 1, liquidityUnknownPairs: 1 }), "1 pair(s), liquidity unknown, 0 USD 24h");
  assert.equal(venueCell({ pairs: 3, volume24hUsd: 1234.5, liquidityUnknownPairs: 3 }), "3 pair(s), liquidity unknown, 1,235 USD 24h");
  assert.equal(
    venueCell({ pairs: Number.MAX_SAFE_INTEGER, liquidityUnknownPairs: Number.MAX_SAFE_INTEGER }),
    "9007199254740991 pair(s), liquidity unknown, 0 USD 24h",
  );
});

test("a partial sum prints as a lower bound with its unknown pair count", () => {
  assert.equal(
    venueCell({ pairs: 10, liquidityUsd: 392847, volume24hUsd: 311355, liquidityUnknownPairs: 3 }),
    "10 pair(s), at least 392,847 USD liquidity (3 pair(s) unknown), 311,355 USD 24h",
  );
  // One known pair, and one unknown pair, are both still a partial sum.
  assert.equal(venueCell({ pairs: 3, liquidityUsd: 5, liquidityUnknownPairs: 2 }), "3 pair(s), at least 5 USD liquidity (2 pair(s) unknown), 0 USD 24h");
  assert.equal(venueCell({ pairs: 3, liquidityUsd: 5, liquidityUnknownPairs: 1 }), "3 pair(s), at least 5 USD liquidity (1 pair(s) unknown), 0 USD 24h");
  // The known pairs measured zero: the sum says nothing about the unknown one.
  assert.equal(venueCell({ liquidityUsd: 0, liquidityUnknownPairs: 1 }), "2 pair(s), at least 0 USD liquidity (1 pair(s) unknown), 0 USD 24h");
  assert.equal(venueCell({ liquidityUsd: -0, liquidityUnknownPairs: 1 }), "2 pair(s), at least 0 USD liquidity (1 pair(s) unknown), 0 USD 24h");
});

test("a lower bound rounds down; a full total still rounds to the nearest dollar", () => {
  for (const [usd, floor, nearest] of [[1234.5, "1,234", "1,235"], [999.99, "999", "1,000"], [0.6, "0", "1"], [7, "7", "7"]] as const) {
    assert.equal(venueCell({ liquidityUsd: usd, liquidityUnknownPairs: 1 }), "2 pair(s), at least " + floor + " USD liquidity (1 pair(s) unknown), 0 USD 24h");
    assert.equal(venueCell({ liquidityUsd: usd }), "2 pair(s), " + nearest + " USD liquidity, 0 USD 24h");
  }
});

test("an absent, undefined or zero count keeps a measured zero as 0 USD liquidity", () => {
  const measured = "2 pair(s), 0 USD liquidity, 0 USD 24h";
  assert.equal(venueCell({}), measured);
  assert.equal(venueCell({ liquidityUnknownPairs: undefined }), measured);
  assert.equal(venueCell({ liquidityUnknownPairs: 0 }), measured);
  assert.equal(venueCell({ liquidityUnknownPairs: -0 }), measured);
});

test("a row with 0 pairs prints a plain zero, not unknown", () => {
  // Zero of zero pairs also equals the pair count, so the order of the two checks matters here.
  for (const row of [{}, { liquidityUnknownPairs: 0 }]) {
    assert.equal(venueCell({ pairs: 0, ...row }), "0 pair(s), 0 USD liquidity, 0 USD 24h");
  }
});

test("each venue row states its own coverage", () => {
  assert.deepEqual(venueCells([
    { venue: "orca", pairs: 2, liquidityUsd: 500, volume24hUsd: 10 },
    { venue: "raydium", pairs: 2, liquidityUsd: 400, volume24hUsd: 20, liquidityUnknownPairs: 1 },
    { venue: "pumpfun", pairs: 1, liquidityUsd: 0, volume24hUsd: 30, liquidityUnknownPairs: 1 },
  ]), [
    "2 pair(s), 500 USD liquidity, 10 USD 24h",
    "2 pair(s), at least 400 USD liquidity (1 pair(s) unknown), 20 USD 24h",
    "1 pair(s), liquidity unknown, 30 USD 24h",
  ]);
});

test("an unknown count that is negative, fractional, non-finite or above pairs throws RangeError", () => {
  const message = "venues[1].liquidityUnknownPairs must be a safe integer from 0 to pairs";
  const cases: Array<[number, number]> = [
    [1, -1], [1, 2], [1, 0.5], [1, Number.NaN], [1, Number.POSITIVE_INFINITY], [1, Number.NEGATIVE_INFINITY],
    [0, 1], [2, 1.5], [Number.MAX_SAFE_INTEGER, 2 ** 53],
  ];
  for (const [pairs, bad] of cases) {
    refuses({ pairs, liquidityUnknownPairs: bad }, RangeError, message, bad + " of " + pairs);
  }
});

test("a non-number unknown count is refused with a TypeError naming only its type", () => {
  const cases: Array<[unknown, string]> = [
    [null, "null"], ["1", "string"], [true, "boolean"], [false, "boolean"], ["", "string"],
    [1n, "bigint"], [[1], "array"], [{}, "object"],
  ];
  for (const [bad, kind] of cases) {
    refuses({ liquidityUnknownPairs: bad }, TypeError, "venues[1].liquidityUnknownPairs must be a number, got " + kind, "count of type " + kind);
  }
});

test("a stated chart reason replaces the no-trades sentence", () => {
  // These are the entries the server's page route sends today.
  for (const entry of [
    "chart (stored trade history for this mint is invalid)",
    "chart (trades in more than one quote denomination; not merged into one series)",
    "chart (no trade with a known price is stored)",
    "chart (trades with an unknown price excluded: 3)",
  ]) {
    const reason = entry.slice("chart (".length, -1);
    assert.equal(chartNote(["risk", entry, "authenticity"]), "Not shown: " + reason);
    const html = renderHtmlPage({ ...view, missing: ["risk", entry] });
    assert.equal(html.includes(NO_TRADES), false, reason);
    assert.ok(html.includes("      <li>" + entry + "</li>"), "the entry stays listed under Not shown");
  }
});

test("the chart reason is escaped, and unwritable text is refused", () => {
  const hostile = 'chart (<script>alert("1")</script> & \'x\')';
  assert.equal(chartNote([hostile]), "Not shown: &lt;script&gt;alert(&quot;1&quot;)&lt;/script&gt; &amp; &#39;x&#39;");
  assert.equal(/<script/i.test(renderHtmlPage({ ...view, missing: [hostile] })), false);
  assert.throws(() => renderHtmlPage({ ...view, missing: ["chart (\u0000)"] }), /refuses a NUL character/);
  assert.throws(() => renderHtmlPage({ ...view, missing: ["chart (\uD800)"] }), /refuses a lone UTF-16 surrogate/);
  assert.throws(() => renderHtmlPage({ ...view, missing: [null as unknown as string] }), /escapeHtml expects a string, got null/);
});

test("only a complete outer wrapper is removed; any other entry is printed whole", () => {
  assert.equal(chartNote(["chart (a (b) c)"]), "Not shown: a (b) c");
  assert.equal(chartNote(["chart (not closed"]), "Not shown: chart (not closed");
  assert.equal(chartNote(["chart (closed) then more"]), "Not shown: chart (closed) then more");
  assert.equal(chartNote(["chart ()"]), "Not shown: chart ()");
  assert.equal(chartNote(["chart ( )"]), "Not shown: chart ( )");
  assert.equal(chartNote(["chart ("]), "Not shown: chart (");
});

test("without a chart reason the no-trades sentence is kept", () => {
  for (const missing of [
    [], ["identity", "authenticity"], ["history (bounded window)"],
    // Near misses: the entry must start with the exact prefix.
    ["chart"], ["chart(no space)"], ["Chart (capital)"], ["candle chart (inside)"], [" chart (leading space)"],
  ]) {
    assert.equal(chartNote(missing), NO_TRADES, JSON.stringify(missing));
  }
});

test("a chart entry that only qualifies a drawn chart does not replace it", () => {
  const svg = renderCandlesSvg([
    { time: 1_700_000_000, open: 1, high: 2, low: 1, close: 2, volumeBase: 1n, volumeQuote: 2n, trades: 1 },
  ]);
  const html = renderHtmlPage({ ...view, svg, missing: ["chart (trades with an unknown price excluded: 1)"] });
  assert.ok(html.includes('<div class="chart">' + svg + "</div>"));
  assert.equal(html.includes("Not shown: "), false);
  assert.equal(html.includes(NO_TRADES), false);
  assert.ok(html.includes("<li>chart (trades with an unknown price excluded: 1)</li>"));
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { renderHtmlPage, type PageHtmlView, type VenueRow } from "../src/html.js";

// Synthetic fixtures only: no captured data, no network, no environment reads, no file writes.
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
const venue: VenueRow = { venue: "venue a", pairs: 2, liquidityUsd: 500, volume24hUsd: 10 };
const spread = { low: 0.5, high: 0.75, lowVenue: "venue a", highVenue: "venue b", ratio: 1.5 };
const CAPTURED = "2026-12-27T12:00:00.000Z";

const EMPTY_LINE = '    <p class="muted">The supplied snapshot held no venue rows.</p>';
const UNDATED_LINE = '    <p class="muted">Snapshot time not supplied.</p>';
const DATED_LINE = '    <p class="muted">Snapshot captured ' + CAPTURED + ".</p>";
// The page is generated twelve hours after the capture.
const STALE_LINE = "    <p><strong>Stale</strong>: this snapshot is more than 60 s old, so it may be outdated.</p>";
const AGE_LINE = '    <p class="muted">Snapshot age 12 h 0 min at 2026-12-28T00:00:00.000Z.</p>';
const TABLE_LINES = [
  "    <table>",
  "    <tr><th>venue a</th><td>2 pair(s), 500 USD liquidity, 10 USD 24h</td></tr>",
  "    </table>",
];

const SPREADS: Array<{ name: string; value: PageHtmlView["spread"]; line: string }> = [
  { name: "undefined", value: undefined, line: '    <p class="muted">No spread measured: no spread result was supplied.</p>' },
  { name: "null", value: null, line: '    <p class="muted">No spread measured: fewer than two venues quoted a price.</p>' },
  { name: "valid", value: spread, line: "    <p>Spread 50.00% between venue a (low 0.5) and venue b (high 0.75). Reported, not averaged.</p>" },
];
const CAPTURES: Array<{ name: string; value: string | undefined; label: string[]; lines: string[] }> = [
  { name: "undated", value: undefined, label: [], lines: [UNDATED_LINE] },
  { name: "dated", value: CAPTURED, label: [STALE_LINE], lines: [DATED_LINE, AGE_LINE] },
];

/** Every line of the Venues section, tags included, or null when the page has no such section. */
function venueLines(candidate: PageHtmlView): string[] | null {
  const lines = renderHtmlPage(candidate).split("\n");
  const heading = lines.indexOf("    <h2>Venues</h2>");
  if (heading === -1) return null;
  return lines.slice(heading - 1, lines.indexOf("  </section>", heading) + 1);
}

const section = (...body: string[]) => ["  <section>", "    <h2>Venues</h2>", ...body, "  </section>"];

test("without a snapshot the page is byte-identical whatever the spread or capture time", () => {
  const plain = renderHtmlPage(view);
  assert.equal(/Venues|snapshot|spread/i.test(plain), false);
  for (const held of SPREADS) {
    for (const capture of CAPTURES) {
      const html = renderHtmlPage({ ...view, venues: undefined, spread: held.value, venuesCapturedAt: capture.value });
      assert.equal(html, plain, "spread " + held.name + ", " + capture.name);
    }
  }
});

test("an empty snapshot says it held no rows, with no table and no spread", () => {
  for (const held of SPREADS) {
    for (const capture of CAPTURES) {
      assert.deepEqual(
        venueLines({ ...view, venues: [], spread: held.value, venuesCapturedAt: capture.value }),
        section(...capture.label, EMPTY_LINE, ...capture.lines),
        "spread " + held.name + ", " + capture.name,
      );
    }
  }
});

test("a filled snapshot states its spread result and its capture time in every combination", () => {
  for (const held of SPREADS) {
    for (const capture of CAPTURES) {
      assert.deepEqual(
        venueLines({ ...view, venues: [venue], spread: held.value, venuesCapturedAt: capture.value }),
        section(...capture.label, ...TABLE_LINES, held.line, ...capture.lines),
        "spread " + held.name + ", " + capture.name,
      );
    }
  }
});

test("a null venue list from captured JSON is no snapshot, not an empty one", () => {
  const venues = null as unknown as VenueRow[];
  assert.equal(renderHtmlPage({ ...view, venues, spread: null }), renderHtmlPage(view));
});

test("only a positive amount that rounds to zero prints as less than 1 USD", () => {
  const cases: Array<[number, string]> = [
    [0, "0"], [-0, "0"], [Number.MIN_VALUE, "less than 1"], [0.01, "less than 1"], [0.49, "less than 1"],
    [0.49999999999999994, "less than 1"], [0.5, "1"], [1, "1"], [1.49, "1"], [1234.5, "1,235"],
  ];
  for (const [usd, text] of cases) {
    assert.deepEqual(
      venueLines({ ...view, venues: [{ ...venue, liquidityUsd: usd, volume24hUsd: usd }], spread: null })?.[3],
      "    <tr><th>venue a</th><td>2 pair(s), " + text + " USD liquidity, " + text + " USD 24h</td></tr>",
      "amount " + (Object.is(usd, -0) ? "-0" : String(usd)),
    );
  }
});

test("a sub-dollar lower bound stays at least 0, because less than 1 would be an upper bound", () => {
  assert.equal(
    venueLines({ ...view, venues: [{ ...venue, liquidityUsd: 0.49, volume24hUsd: 0.49, liquidityUnknownPairs: 1 }] })?.[3],
    "    <tr><th>venue a</th><td>2 pair(s), at least 0 USD liquidity (1 pair(s) unknown), less than 1 USD 24h</td></tr>",
  );
});

test("a malformed spread refuses the page in every snapshot state, printed or not", () => {
  for (const venues of [undefined, [], [venue]]) {
    for (const venuesCapturedAt of [undefined, CAPTURED]) {
      assert.throws(
        () => renderHtmlPage({ ...view, venues, venuesCapturedAt, spread: { ...spread, low: 0.75, high: 0.5 } }),
        { name: "RangeError", message: "spread.low must not exceed spread.high" },
      );
    }
  }
});

test("hostile venue, spread and capture text is escaped and never becomes a script tag", () => {
  const attack = "<script>alert('x')</script>";
  const escaped = "&lt;script&gt;alert(&#39;x&#39;)&lt;/script&gt;";
  const filled = renderHtmlPage({
    ...view,
    venues: [{ ...venue, venue: attack }],
    spread: { ...spread, lowVenue: attack, highVenue: attack },
    venuesCapturedAt: attack,
  });
  assert.equal(/<script/i.test(filled), false);
  assert.equal(filled.split(escaped).length - 1, 4);
  const empty = renderHtmlPage({ ...view, venues: [], venuesCapturedAt: attack });
  assert.equal(/<script/i.test(empty), false);
  assert.ok(empty.includes("Snapshot captured " + escaped + ".</p>"));
});

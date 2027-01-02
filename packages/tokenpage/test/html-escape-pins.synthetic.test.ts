import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { renderBelievePage } from "../src/believe-page.js";
import { parseBelieveCoinRecord, type BelieveCoinRecord } from "../src/believe-record.js";
import { renderDemoPage } from "../src/demo.js";
import { escapeHtml, renderHtmlPage, type PageHtmlView, type VenueRow } from "../src/html.js";

// Synthetic fixtures only: no captured data, no network, no environment reads, no file writes.

/**
 * Breaks out of an attribute in either quote style, opens a tag and starts an entity. Its seven
 * characters fit in the page title, which prints only the first eight of a mint.
 */
const PROBE = `'"><b>&`;
const PROBE_ESCAPED = "&#39;&quot;&gt;&lt;b&gt;&amp;";
/** Harmless text that no fixture and no template contains. */
const PLAIN = "zqxjkvw";

/** Every field set. `Required` makes a new view field a compile error until it is set here. */
const fullView: Required<PageHtmlView> = {
  mint: "SyntheticMint111",
  venues: [{ venue: "venue a", pairs: 2, liquidityUsd: 500, volume24hUsd: 10, liquidityUnknownPairs: 1 }],
  spread: { low: 0.5, high: 0.75, lowVenue: "venue a", highVenue: "venue b", ratio: 1.5 },
  venuesCapturedAt: "2026-12-28T12:00:00.000Z",
  observedAt: "2026-12-29T00:00:30.000Z",
  tradePanel: {
    network: "devnet",
    reading: {
      network: "devnet",
      mint: "SyntheticMint111",
      tokenDecimals: 6,
      quote: { mint: "SyntheticQuote111", symbol: "synSOL", decimals: 9 },
      price: { status: "observed", value: { quoteUnits: 3n, tokenUnits: 2n }, source: "synthetic price", observedAt: 1_798_502_425 },
      liquidity: { status: "observed", value: { quoteAtomic: 5n }, source: "synthetic pool", observedAt: 1_798_502_425 },
      trades: { status: "observed", source: "synthetic trades", observedAt: 1_798_502_425, value: [{
        network: "devnet", mint: "SyntheticMint111", side: "buy", tokenUnits: 7n, quoteUnits: 8n, at: 1_798_502_400, signature: "5".repeat(88),
      }] },
      buying: { status: "observed", value: true, source: "synthetic venue", observedAt: 1_798_502_425 },
      selling: { status: "unavailable", reason: "synthetic pause" },
    },
    previewPath: "/market/preview",
  },
  facts: [{ label: "trades", value: "3" }],
  risks: [{ id: "mint-authority", severity: "high", sentence: "synthetic risk sentence" }],
  authenticity: { verified: false, warnings: ["synthetic caution"] },
  missing: ["identity"],
  svg: null,
  store: "synthetic store",
  generatedAt: "2026-12-29T00:00:00.000Z",
};

const fullRecord: Required<BelieveCoinRecord> = {
  mint: "SyntheticMint222",
  ticker: "SYN",
  name: "Synthetic coin",
  status: "LIVE",
  verificationStatus: "VERIFIED",
  tokenCategory: "BELIEF",
  vanityId: "VanityX1",
  blockCreatorFees: false,
  coinHealth: "TBD",
  source: "IOS",
  totalSupply: 1_000_000,
  marketSummary: null,
  mintedAt: "2026-12-01T00:00:00.000Z",
  version: 4,
};

type Path = readonly (string | number)[];

/** The path of every string in a plain JSON value. */
function stringPaths(value: unknown, at: Path = []): Path[] {
  if (typeof value === "string") return [at];
  if (value === null || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([key, held]) => stringPaths(held, [...at, key]));
}

/** A copy of `source` with the value at `path` replaced; `source` itself is left alone. */
function withValue<T>(source: T, path: Path, value: unknown): T {
  const copy = structuredClone(source);
  let holder = copy as Record<string, unknown>;
  for (const key of path.slice(0, -1)) holder = holder[key] as Record<string, unknown>;
  const last = path.at(-1)!;
  assert.ok(Object.hasOwn(holder, last), "the fixture sets " + path.join("."));
  holder[last] = value;
  return copy;
}

/**
 * Puts the probe in every string slot in turn and returns how often each slot is printed.
 *
 * Swapping the escaped probe back for plain text must give, byte for byte, the page that plain text
 * renders. So the probe added no tag or attribute, was escaped exactly once, and appears nowhere raw.
 */
function printedSlots<T>(source: T, render: (value: T) => string): Record<string, number> {
  const printed: Record<string, number> = {};
  for (const path of stringPaths(source)) {
    const slot = path.join(".");
    const hostile = render(withValue(source, path, PROBE));
    const plain = render(withValue(source, path, PLAIN));
    assert.equal(hostile.replaceAll(PROBE_ESCAPED, PLAIN), plain, slot);
    printed[slot] = hostile.split(PROBE_ESCAPED).length - 1;
  }
  return printed;
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    for (const held of Object.values(value)) deepFreeze(held);
    Object.freeze(value);
  }
  return value;
}

/** The text of a `<dt>label</dt>` row on the Believe page. */
function believeRow(record: BelieveCoinRecord, label: string): string | undefined {
  return new RegExp("<dt>" + label + "</dt><dd>(.*?)</dd>").exec(renderBelievePage(record))?.[1];
}

describe("HTML escaping", () => {
  test("only the five markup characters change, over every code unit an encoder can write", () => {
    const changed: Record<string, string> = {};
    for (let unit = 1; unit <= 0xffff; unit += 1) {
      if (unit >= 0xd800 && unit <= 0xdfff) continue;
      const character = String.fromCharCode(unit);
      const escaped = escapeHtml(character);
      if (escaped !== character) changed[character] = escaped;
    }
    assert.deepEqual(changed, { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" });
  });

  test("text that already looks escaped is escaped again", () => {
    assert.equal(escapeHtml("&lt;b&gt; &amp; &#39; &quot;"), "&amp;lt;b&amp;gt; &amp;amp; &amp;#39; &amp;quot;");
    const html = renderHtmlPage({ ...fullView, facts: [{ label: "note", value: "&lt;script&gt;" }] });
    assert.ok(html.includes("<tr><th>note</th><td>&amp;lt;script&amp;gt;</td></tr>"));
  });

  test("every occurrence is escaped, not only the first", () => {
    assert.equal(escapeHtml(PROBE.repeat(3)), PROBE_ESCAPED.repeat(3));
  });

  test("every text slot of the token page is escaped wherever it is printed", () => {
    assert.deepEqual(printedSlots(fullView, renderHtmlPage), {
      mint: 2, // title and heading
      "venues.0.venue": 1,
      "spread.lowVenue": 1,
      "spread.highVenue": 1,
      venuesCapturedAt: 1,
      observedAt: 0, // read as a time, never printed as text
      // With a changed network or mint it is a reading of something else, and none of it is printed.
      "tradePanel.network": 0,
      "tradePanel.reading.network": 0,
      "tradePanel.reading.mint": 0,
      "tradePanel.reading.quote.mint": 1,
      "tradePanel.reading.quote.symbol": 5, // price, its amounts, liquidity, payment asset and trade
      "tradePanel.reading.price.status": 0, // any other status is unknown
      "tradePanel.reading.price.source": 1,
      "tradePanel.reading.liquidity.status": 0,
      "tradePanel.reading.liquidity.source": 1,
      "tradePanel.reading.trades.status": 0,
      "tradePanel.reading.trades.source": 1,
      // A changed trade is malformed or of another token, so it is counted and not printed.
      "tradePanel.reading.trades.value.0.network": 0,
      "tradePanel.reading.trades.value.0.mint": 0,
      "tradePanel.reading.trades.value.0.side": 0,
      "tradePanel.reading.trades.value.0.signature": 0,
      "tradePanel.reading.buying.status": 0,
      "tradePanel.reading.buying.source": 1,
      "tradePanel.reading.selling.status": 0,
      "tradePanel.reading.selling.reason": 1,
      "tradePanel.previewPath": 0, // not a path on this site, so never a link
      "facts.0.label": 1,
      "facts.0.value": 1,
      "risks.0.id": 1,
      "risks.0.severity": 2, // class attribute and label
      "risks.0.sentence": 1,
      "authenticity.warnings.0": 1,
      "missing.0": 1,
      store: 1,
      generatedAt: 1,
    });
  });

  test("every text slot of the Believe page is escaped wherever it is printed", () => {
    assert.deepEqual(printedSlots(fullRecord, renderBelievePage), {
      mint: 1,
      ticker: 1,
      name: 2, // title and heading
      status: 1,
      verificationStatus: 1,
      tokenCategory: 0, // not printed
      vanityId: 1,
      coinHealth: 1,
      source: 1,
      mintedAt: 1,
    });
  });

  test("every text slot of the demo page's Believe card and alerts is escaped", () => {
    const apiBase = "https://example.invalid";
    assert.deepEqual(printedSlots(fullRecord, (believe) => renderDemoPage({ apiBase, believe })), {
      mint: 1,
      ticker: 1,
      name: 1,
      status: 0, // only the presale and unverified values add a badge
      verificationStatus: 0,
      tokenCategory: 0,
      vanityId: 1,
      coinHealth: 1,
      source: 1,
      mintedAt: 0,
    });
    const html = renderDemoPage({ apiBase, alerts: [{ title: PROBE, delivery: { [PROBE]: PROBE } }] });
    assert.ok(html.includes("<h3>" + PROBE_ESCAPED + "</h3>"));
    // JSON puts a backslash before the double quote; the quote itself is still escaped.
    const quoted = "&quot;" + PROBE_ESCAPED.replace("&quot;", "\\&quot;") + "&quot;";
    assert.ok(html.includes("  " + quoted + ": " + quoted + "\n"));
  });
});

describe("unknown numbers", () => {
  test("a missing or null number in any numeric slot refuses the token page", () => {
    const slots: Path[] = [
      ["venues", 0, "pairs"], ["venues", 0, "liquidityUsd"], ["venues", 0, "volume24hUsd"],
      ["spread", "low"], ["spread", "high"], ["spread", "ratio"],
    ];
    for (const path of slots) {
      const field = path.join(".").replace(".0.", "[0].");
      for (const [value, kind] of [[undefined, "undefined"], [null, "null"]] as const) {
        assert.throws(() => renderHtmlPage(withValue(fullView, path, value)),
          { name: "TypeError", message: field + " must be a number, got " + kind });
      }
    }
  });

  test("an unknown fact value is refused as text, never printed as an empty or zero cell", () => {
    for (const [value, kind] of [[undefined, "undefined"], [null, "null"], [0, "number"]] as const) {
      assert.throws(() => renderHtmlPage(withValue(fullView, ["facts", 0, "value"], value)),
        { name: "TypeError", message: "escapeHtml expects a string, got " + kind });
    }
  });

  test("a stored total never shows beside a venue whose every pair is unknown", () => {
    const cell = (row: Partial<VenueRow>) => {
      const html = renderHtmlPage({ ...fullView, venues: [{ ...fullView.venues[0]!, ...row }] });
      return /<th>venue a<\/th><td>(.*?)<\/td>/.exec(html)?.[1];
    };
    for (const liquidityUsd of [0, 0.4, 987654]) {
      assert.equal(cell({ liquidityUsd, liquidityUnknownPairs: 2 }), "2 pair(s), liquidity unknown, 10 USD 24h");
    }
    // The control: with every pair measured the same rows print a figure, a real zero included too.
    assert.equal(cell({ liquidityUsd: 0, liquidityUnknownPairs: 0 }), "2 pair(s), 0 USD liquidity, 10 USD 24h");
    assert.equal(cell({ liquidityUsd: 987654, liquidityUnknownPairs: 0 }), "2 pair(s), 987,654 USD liquidity, 10 USD 24h");
  });

  test("the Believe page prints unknown for a supply or version it cannot trust", () => {
    const untrusted: unknown[] = [
      undefined, null, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -1, "", "0", false, 0n, [], {},
    ];
    for (const [field, label] of [["totalSupply", "Total supply"], ["version", "Record version"]] as const) {
      for (const [at, value] of untrusted.entries()) {
        assert.equal(believeRow(withValue(fullRecord, [field], value), label), "unknown", field + " case " + at);
      }
      // The control: a measured zero stays a zero, and a negative zero has no sign.
      for (const zero of [0, -0]) assert.equal(believeRow({ ...fullRecord, [field]: zero }, label), "0", field);
    }
    for (const mintedAt of [undefined, null]) {
      assert.equal(believeRow(withValue(fullRecord, ["mintedAt"], mintedAt), "Minted"), "unknown");
    }
  });

  test("a captured record without usable numbers renders as unknown", () => {
    for (const captured of [{}, ...[null, "", "  ", "n/a", false, [], {}, -1].map((value) => ({ totalSupply: value, version: value }))]) {
      const record = parseBelieveCoinRecord({ mintAddress: "SyntheticMint222", ...captured });
      const label = JSON.stringify(captured);
      assert.equal(believeRow(record, "Total supply"), "unknown", label);
      assert.equal(believeRow(record, "Record version"), "unknown", label);
      assert.equal(believeRow(record, "Minted"), "unknown", label);
    }
    const measured = parseBelieveCoinRecord({ mintAddress: "SyntheticMint222", totalSupply: 0, version: 0 });
    assert.equal(believeRow(measured, "Total supply"), "0");
    assert.equal(believeRow(measured, "Record version"), "0");
  });

  test("an unknown amount in a demo delivery prints as null, not as zero", () => {
    const delivery = { missing: null, unmeasured: Number.NaN, measured: 0 };
    const html = renderDemoPage({ apiBase: "https://example.invalid", alerts: [{ title: "Amounts", delivery }] });
    assert.ok(html.includes([
      "<pre>{",
      "  &quot;missing&quot;: null,",
      "  &quot;unmeasured&quot;: null,",
      "  &quot;measured&quot;: 0",
      "}</pre>",
    ].join("\n")));
  });
});

describe("rendering is a pure function of its input", () => {
  const pages: Array<[string, () => { input: unknown; render: () => string }]> = [
    ["token page", () => {
      const input = structuredClone(fullView);
      return { input, render: () => renderHtmlPage(input) };
    }],
    ["Believe page", () => {
      const input = structuredClone(fullRecord);
      return { input, render: () => renderBelievePage(input) };
    }],
    ["demo page", () => {
      const input = { apiBase: "https://example.invalid", believe: structuredClone(fullRecord), alerts: [{ title: PROBE, delivery: { amount: 1n } }] };
      return { input, render: () => renderDemoPage(input) };
    }],
  ];

  test("the same input gives the same bytes at any time and in any order", (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: 0 });
    t.mock.method(Math, "random", () => { throw new Error("a page must not use randomness"); });
    const first = pages.map(([, build]) => build().render());
    t.mock.timers.setTime(Date.parse("2030-06-01T12:34:56.789Z"));
    // A refused page in between leaves no state behind.
    assert.throws(() => renderHtmlPage({ ...fullView, store: "\u0000" }), RangeError);
    for (const [at, [name, build]] of [...pages.entries()].reverse()) {
      const { render } = build();
      assert.equal(render(), first[at], name);
      assert.equal(render(), first[at], name + ", rendered again");
    }
  });

  test("a frozen input renders the same page and an open one is unchanged", () => {
    for (const [name, build] of pages) {
      const open = build();
      const before = structuredClone(open.input);
      const html = open.render();
      assert.deepEqual(open.input, before, name);
      const frozen = build();
      deepFreeze(frozen.input);
      assert.equal(frozen.render(), html, name);
    }
  });
});

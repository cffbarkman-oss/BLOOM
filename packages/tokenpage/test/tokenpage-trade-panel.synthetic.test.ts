import assert from "node:assert/strict";
import { describe, test } from "node:test";
import * as tokenpage from "../src/index.js";
import { renderHtmlPage, type PageHtmlView, type TradePanelInput, type TradePanelReading, type TradePanelTrade } from "../src/index.js";

// Synthetic fixtures only: no captured data, no network, no clock, no file writes.

const MINT = "SyntheticMint1111111111111111111";
const OTHER_MINT = "SyntheticOther111111111111111111";
const QUOTE_MINT = "SyntheticQuote111111111111111111";
/** When the page is read, in Unix seconds. */
const NOW = Date.parse("2026-12-30T09:00:00.000Z") / 1000;
const SIGNATURE = "2".repeat(8) + "3".repeat(72) + "4".repeat(8);
const PATH = "/market/preview";
const U64_MAX = 18_446_744_073_709_551_615n;

const observed = <T>(value: T, ago = 5, source = "synthetic venue") => ({ status: "observed" as const, value, source, observedAt: NOW - ago });
const trade = (over: Partial<Record<keyof TradePanelTrade, unknown>> = {}): TradePanelTrade => ({
  network: "devnet", mint: MINT, side: "buy", tokenUnits: 2_000_000n, quoteUnits: 1_500_000_000n, at: NOW - 60, signature: SIGNATURE, ...over,
}) as TradePanelTrade;
/** The token has six decimals and the payment asset nine. Any field can be replaced, also by a malformed one. */
const reading = (over: Partial<Record<keyof TradePanelReading, unknown>> = {}): TradePanelReading => ({
  network: "devnet", mint: MINT, tokenDecimals: 6, quote: { mint: QUOTE_MINT, symbol: "synSOL", decimals: 9 },
  price: observed({ quoteUnits: 1_500_000_000n, tokenUnits: 2_000_000n }),
  liquidity: observed({ quoteAtomic: 84_250_000_000n }),
  trades: observed([trade()]),
  buying: observed(true),
  selling: observed(true),
  ...over,
}) as TradePanelReading;
const panel = (over: Partial<Record<keyof TradePanelInput, unknown>> = {}): TradePanelInput =>
  ({ network: "devnet", reading: reading(), previewPath: PATH, ...over }) as TradePanelInput;
const view: PageHtmlView = {
  mint: MINT, facts: [{ label: "trades", value: "3" }], risks: [], missing: ["identity"], svg: null,
  store: "synthetic store", generatedAt: "2026-12-30T09:00:00.000Z",
};

const page = (tradePanel: unknown, over: Partial<PageHtmlView> = {}): string =>
  renderHtmlPage({ ...view, ...over, tradePanel: tradePanel as TradePanelInput });
/** Everything between the panel's heading and the end of its section. */
function section(html: string): string {
  const from = html.indexOf("<h2>Marketplace");
  assert.notEqual(from, -1, "the page has a Marketplace section");
  return html.slice(from, html.indexOf("</section>", from));
}
/** The rows of the panel as [label, cell markup], without the wrap points in long runs. */
const rows = (html: string): (readonly [string, string])[] =>
  [...section(html).replaceAll("<wbr>", "").matchAll(/<tr><th>(.*?)<\/th><td>(.*?)<\/td><\/tr>/g)].map((match) => [match[1]!, match[2]!] as const);
function row(html: string, label: string): string {
  const found = rows(html).filter(([name]) => name === label);
  assert.equal(found.length, 1, "one row is labelled " + label);
  return found[0]![1];
}
const hrefs = (html: string): string[] => [...html.matchAll(/href="([^"]*)"/g)].map((match) => match[1]!);
/** The rows that hold one trade each. */
const tradeRows = (html: string) => rows(html).filter(([label]) => /^\d{4}-/.test(label));
/** A warning as the panel marks it. It also works as a pattern. */
const warned = (text: string): string => '<span class="risk medium"><strong>' + text + "</strong></span>";
const small = (text: string): string => '<br><small class="muted">' + text + "</small>";
const withReading = (over: Parameters<typeof reading>[0]) => page(panel({ reading: reading(over) }));

/** Neither link works, both still stand on the page as disabled links, and the reason comes before the figures. */
function assertLinksOff(html: string, reason: string, message?: string): void {
  assert.deepEqual(hrefs(html), [], message);
  assert.equal(html.split('<a role="link" aria-disabled="true">').length - 1, 2, message);
  const before = section(html).slice(0, section(html).indexOf("<table>"));
  assert.ok(before.includes("<p>" + warned("Preview links are off") + ". " + reason + "</p>"), message);
}

describe("a current reading", () => {
  test("shows price, liquidity, fee, availability and trades, with a preview link for each side", () => {
    const html = page(panel());
    assert.ok(html.includes("<h2>Marketplace (devnet)</h2>"));
    const evidence = small("Read 5 s ago. Source: synthetic venue");
    const link = (side: string) => '<br><a href="/market/preview?network=devnet&amp;mint=' + MINT + "&amp;side=" + side + '">Preview a ' + side + "</a>";
    assert.deepEqual(rows(html), [
      ["Latest price", "0.75 synSOL per token" + small("Based on 2 tokens for 1.5 synSOL.") + evidence],
      ["Available liquidity", "84.25 synSOL" + small("What the pool holds to pay sellers.") + evidence],
      ["Bark fee", "0% (0 bps)" + small("Venue and network fees are extra and not shown here.")],
      ["Buying", "Available" + link("buy") + evidence],
      ["Selling", "Available" + link("sell") + evidence],
      ["Payment asset", "synSOL" + small("Mint " + QUOTE_MINT)],
      ["Recent trades", "1 trade" + evidence],
      ["2026-12-30 08:59:00", "Buy: 2 tokens for 1.5 synSOL" + small("Transaction 22222222\u202644444444")],
    ]);
    assert.doesNotMatch(section(html), /Preview links are off|class="risk|Unknown|Not shown/);
    assert.ok(section(html).includes("Ages are as of 2026-12-30 09:00:00 UTC. This page does not update itself."));
  });

  test("a link names this token, this network and its own side", () => {
    for (const network of ["devnet", "localnet"] as const) {
      const html = page(panel({ network, reading: reading({ network, trades: observed([]) }) }));
      const targets = hrefs(html).map((href) => new URL(href.replaceAll("&amp;", "&"), "https://host.invalid/tokens/x/page"));
      assert.deepEqual(targets.map((target) => [target.origin, target.pathname, Object.fromEntries(target.searchParams)]),
        ["buy", "sell"].map((side) => ["https://host.invalid", PATH, { network, mint: MINT, side }]));
    }
  });

  test("a side that is not available has no link, and the other side keeps its own", () => {
    const html = withReading({ selling: observed(false) });
    assert.ok(row(html, "Selling").startsWith(warned("Closed") + "<br>" + '<span class="muted"><a role="link" aria-disabled="true">' + "Preview a sell</a> (off)</span>" +
      small("The venue takes no sell orders now.")));
    assert.deepEqual(hrefs(html).map((href) => href.slice(-4)), ["=buy"]);
    assert.deepEqual(hrefs(withReading({ buying: observed(false), selling: observed(false) })), []);
  });

  test("the panel stands before the other market data and only when it was supplied", () => {
    const html = page(panel(), { venues: [], risks: [{ id: "synthetic", severity: "low", sentence: "synthetic" }] });
    const order = ["Facts", "Marketplace", "Venues", "Risks", "Not shown", "Chart"].map((heading) => html.indexOf("<h2>" + heading));
    assert.ok(order.every((at) => at > 0));
    assert.deepEqual(order, [...order].sort((a, b) => a - b));
    const plain = renderHtmlPage(view);
    assert.doesNotMatch(plain, /Marketplace|color-scheme/);
    for (const absent of [undefined, null]) assert.equal(page(absent), plain);
  });

  test("the style block that the server allows by its hash stays the same", () => {
    const style = (html: string) => /<style>[\s\S]*?<\/style>/.exec(html)?.[0];
    const html = page(panel());
    assert.ok(style(html));
    assert.equal(style(html), style(renderHtmlPage(view)));
    assert.doesNotMatch(section(html), /\sstyle=/);
    // Without it a browser draws links in dark blue on this dark page.
    assert.ok(html.includes('<meta name="color-scheme" content="dark">'));
  });
});

describe("data for another token or network", () => {
  /** None of the numbers, names or trades of the supplied reading. */
  function assertNothingShown(html: string, reason: string, message?: string): void {
    assert.ok(section(html).includes("<p>" + warned("Not shown") + ": " + reason + "</p>"), message);
    assert.doesNotMatch(section(html), /synSOL|synthetic|0\.75|84\.25|Available<|22222222/, message);
    for (const label of ["Latest price", "Available liquidity", "Recent trades"]) assert.equal(row(html, label), warned("Unknown"), message);
    for (const label of ["Buying", "Selling"]) assert.match(row(html, label), new RegExp("^" + warned("Unknown") + "<br><span"), message);
    assert.match(row(html, "Bark fee"), /^0% \(0 bps\)</, message);
    assertLinksOff(html, "No marketplace data is shown.", message);
  }

  test("a reading of another mint is withheld and the other mint is not repeated", () => {
    for (const mint of [OTHER_MINT, MINT.toLowerCase(), MINT + " ", "", undefined, null, [MINT]]) {
      const html = withReading({ mint });
      assertNothingShown(html, "The marketplace reading is for another token.", String(mint));
      assert.ok(!html.includes(OTHER_MINT));
    }
    // The same reading on the other token's page: only the page decides which token it is about.
    assertNothingShown(page(panel(), { mint: OTHER_MINT }), "The marketplace reading is for another token.");
  });

  test("a reading of another network is withheld", () => {
    for (const network of ["localnet", "mainnet-beta", "Devnet", undefined, null]) {
      assertNothingShown(withReading({ network }), "The marketplace reading is for another network.", String(network));
    }
  });

  test("a network other than devnet or localnet is refused even when the reading agrees with it", () => {
    for (const network of ["mainnet-beta", "mainnet", "testnet", "", undefined, null, 1]) {
      const html = page(panel({ network, reading: reading({ network }) }));
      assertNothingShown(html, "This panel supports devnet and localnet only.", String(network));
      assert.ok(html.includes("<h2>Marketplace</h2>"));
      assert.doesNotMatch(html, /mainnet|testnet/);
    }
  });

  test("trades of another token or network are only counted", () => {
    const foreign = [trade({ mint: OTHER_MINT, quoteUnits: 999_000_000_000n }), trade({ network: "localnet", quoteUnits: 888_000_000_000n })];
    const html = withReading({ trades: observed([foreign[0], trade(), foreign[1]]) });
    assert.equal(tradeRows(html).length, 1);
    assert.match(row(html, "Recent trades"), /^1 trade<br><small class="muted">2 more not shown: unreadable, or for another token or network\.</);
    assert.doesNotMatch(html, /999|888/);
    assert.match(row(withReading({ trades: observed(foreign) }), "Recent trades"), /^No trade could be shown<br>/);
  });

  test("no reading, or one without usable assets, shows no number", () => {
    for (const absent of [null, undefined]) {
      assertNothingShown(page(panel({ reading: absent })), "There is no marketplace reading for this token.");
    }
    const assets = "The marketplace reading does not name its assets and decimals.";
    for (const over of [
      { tokenDecimals: undefined }, { tokenDecimals: -1 }, { tokenDecimals: 19 }, { tokenDecimals: 1.5 }, { tokenDecimals: "6" },
      { quote: undefined }, { quote: null }, { quote: { mint: MINT, symbol: "synSOL", decimals: 9 } },
      { quote: { mint: "two words", symbol: "synSOL", decimals: 9 } }, { quote: { mint: QUOTE_MINT, symbol: "synSOL", decimals: Number.NaN } },
    ]) assertNothingShown(withReading(over), assets, JSON.stringify(over));
    for (const garbage of ["text", 7, [], {}, true]) assert.match(section(page(garbage)), /<strong>Not shown<\/strong>/);
    assertNothingShown(page(panel(), { mint: "two words" }), "This page does not name a readable token address.");
  });
});

describe("stale and unknown data", () => {
  const FACTS = [["price", "Latest price"], ["liquidity", "Available liquidity"], ["trades", "Recent trades"],
    ["buying", "Buying"], ["selling", "Selling"]] as const;
  const ALL_OUTDATED = "Stale or unknown: latest price, available liquidity, buying, selling, recent trades.";
  const labelled = (status: string) => new RegExp("^" + warned(status) + ": ");

  test("one stale, unknown or unavailable reading is labelled in its own row and turns both links off", () => {
    for (const [key, label] of FACTS) {
      const { value } = reading()[key] as { value: unknown };
      for (const [fact, status, detail] of [
        [observed(value, 61), "Stale", "Read 1 min 1 s ago. Source: synthetic venue"],
        [observed(value, -1), "Age unknown", "The time of this reading does not fit the page's time. Source: synthetic venue"],
        [{ status: "unknown" }, "Unknown", "The source did not say."],
        [{ status: "synthetic" }, "Unknown", "The source did not say."],
        [undefined, "Unknown", "The source did not say."],
        [{ status: "unavailable", reason: "synthetic outage" }, "Unavailable", "synthetic outage"],
        [{ status: "unavailable" }, "Unavailable", "The source gave no reason."],
      ] as const) {
        const html = withReading({ [key]: fact });
        const hasValue = status === "Stale" || status === "Age unknown";
        assert.ok(row(html, label).startsWith(warned(status) + (hasValue ? ": " : "<br>")), key + " " + status);
        assert.ok(row(html, label).endsWith(small(detail.replaceAll("'", "&#39;"))), key + " " + status);
        assertLinksOff(html, "Stale or unknown: " + label.toLowerCase() + ".", key);
        // The other rows stay as they were: one warning above the figures and one in this row.
        assert.equal(section(html).split('class="risk').length - 1, 2, key);
      }
    }
  });

  test("a reading of 60 seconds is current and one of 61 is stale", () => {
    for (const [ago, printed] of [[0, "0 s"], [59, "59 s"], [60, "1 min 0 s"]] as const) {
      const html = withReading({ price: observed({ quoteUnits: 1n, tokenUnits: 1n }, ago) });
      assert.ok(row(html, "Latest price").includes("Read " + printed + " ago."));
      assert.equal(hrefs(html).length, 2);
    }
    const early = { generatedAt: "2026-12-30T09:00:55.001Z" };
    // Rounded up, 60.001 seconds is 61: the printed age and the label agree.
    assert.match(row(page(panel(), early), "Latest price"), labelled("Stale"));
    assert.ok(row(page(panel(), early), "Latest price").includes("Read 1 min 1 s ago."));
    assert.equal(hrefs(page(panel(), { generatedAt: "2026-12-30T09:00:55.000Z" })).length, 2);
  });

  test("a page that is read again later measures the age at that later time", () => {
    const html = page(panel(), { observedAt: "2026-12-30T10:00:00.000Z" });
    for (const [, label] of FACTS) assert.match(row(html, label), labelled("Stale"));
    assertLinksOff(html, ALL_OUTDATED);
    assert.ok(section(html).includes("Ages are as of 2026-12-30 10:00:00 UTC."));
    // An observation time before the page was made cannot make a reading look younger.
    assert.match(row(page(panel(), { generatedAt: "2026-12-30T09:10:00.000Z", observedAt: "2026-12-30T09:00:00.000Z" }), "Latest price"), labelled("Stale"));
  });

  test("a page without a readable time knows no age", () => {
    const html = page(panel(), { generatedAt: "synthetic time" });
    for (const [, label] of FACTS) assert.match(row(html, label), labelled("Age unknown"));
    assertLinksOff(html, ALL_OUTDATED);
    assert.ok(section(html).includes("This page has no readable time, so no age is known."));
  });

  test("a malformed reading is unknown, and never a zero or a leftover figure", () => {
    const price = { quoteUnits: 1n, tokenUnits: 1n };
    const cases: [keyof TradePanelReading, string, unknown[]][] = [
      ["price", "Latest price", [undefined, null, 0.75, "0.75", { quoteUnits: 0n, tokenUnits: 1n }, { quoteUnits: 1n, tokenUnits: 0n },
        { quoteUnits: -1n, tokenUnits: 1n }, { quoteUnits: 1, tokenUnits: 1 }, { quoteUnits: U64_MAX + 1n, tokenUnits: 1n }, { quoteUnits: 1n }]],
      ["liquidity", "Available liquidity", [undefined, null, 0, 84n, { quoteAtomic: -1n }, { quoteAtomic: 1 }, { quoteAtomic: "1" }, { quoteAtomic: U64_MAX + 1n }, {}]],
      ["trades", "Recent trades", [undefined, null, {}, "[]", { length: 1, 0: trade() }, Array.from({ length: 1001 }, () => trade())]],
      ["buying", "Buying", [undefined, null, 1, 0, "true", {}]],
      ["selling", "Selling", [undefined, null, 1, 0, "true", {}]],
    ];
    for (const [key, label, values] of cases) {
      for (const [at, value] of values.entries()) {
        const html = withReading({ [key]: observed(value) });
        const cell = row(html, label);
        assert.ok(cell.startsWith(warned("Unknown") + "<br>"), key + " case " + at);
        assert.ok(cell.endsWith(small("The reading is malformed and is not used.")), key + " case " + at);
        assert.doesNotMatch(cell.replaceAll(/<[^>]*>/g, ""), /\d|undefined|null|NaN/, key + " case " + at);
        assertLinksOff(html, "Stale or unknown: " + label.toLowerCase() + ".", key + " case " + at);
      }
    }
    // A good value is no evidence without a named source and a real time.
    for (const over of [{ source: "" }, { source: "two\nlines" }, { source: undefined }, { source: "\ud800" }, { source: "s".repeat(201) }, { observedAt: "now" },
      { observedAt: 1.5 }, { observedAt: -1 }, { observedAt: NOW * 1000 }, { observedAt: undefined }]) {
      const html = withReading({ price: { ...observed(price), ...over } });
      assert.ok(row(html, "Latest price").startsWith(warned("Unknown") + "<br>"), JSON.stringify(over));
      assertLinksOff(html, "Stale or unknown: latest price.");
    }
  });

  test("a measured zero is a zero, and an empty trade list is not an unknown one", () => {
    const html = withReading({ liquidity: observed({ quoteAtomic: 0n }), trades: observed([]) });
    assert.match(row(html, "Available liquidity"), /^0 synSOL<br>/);
    assert.match(row(html, "Recent trades"), /^No trades in this reading<br>/);
    assert.ok(!html.includes("Time (UTC)"));
    const unknown = withReading({ liquidity: { status: "unknown" }, trades: { status: "unknown" } });
    for (const label of ["Available liquidity", "Recent trades"]) assert.equal(row(unknown, label), warned("Unknown") + small("The source did not say."));
  });

  test("an inherited field is not part of a reading", () => {
    const bare = Object.assign(Object.create({ price: observed({ quoteUnits: 1n, tokenUnits: 1n }) }) as object, reading());
    delete (bare as { price?: unknown }).price;
    assert.equal(row(page(panel({ reading: bare })), "Latest price"), warned("Unknown") + small("The source did not say."));
  });
});

describe("exact amounts", () => {
  const price = (quoteUnits: bigint, tokenUnits: bigint, tokenDecimals = 6, decimals = 9): string =>
    row(withReading({ price: observed({ quoteUnits, tokenUnits }), tokenDecimals, quote: { mint: QUOTE_MINT, symbol: "synSOL", decimals } }), "Latest price")
      .split(" synSOL per token")[0]!;

  test("a price is exact, or rounded to the nearest at six digits and marked", () => {
    assert.equal(price(1_000_000_000n, 1_000_000n), "1");
    assert.equal(price(1n, 8n, 0, 0), "0.125");
    assert.equal(price(1n, 3n, 0, 0), "about 0.333333");
    assert.equal(price(2n, 3n, 0, 0), "about 0.666667");
    assert.equal(price(1_999_999n, 2_000_000n, 0, 0), "about 1");
    assert.equal(price(1_234_567_890n, 1n, 0, 0), "1,234,567,890");
    assert.equal(price(1n, U64_MAX), "about 0." + "0".repeat(22) + "542101");
    assert.equal(price(1n, 1n, 18, 0), "1," + Array.from({ length: 6 }, () => "000").join(","));
    assert.equal(price(1n, 1n, 0, 18), "0." + "0".repeat(17) + "1");
    assert.equal(price(U64_MAX, 1n, 0, 0), "18,446,744,073,709,551,615");
  });

  test("a printed price is within half of its last digit, and exact unless it says about", () => {
    // A fixed pseudo-random sequence: every run checks the same cases.
    let seed = 20_261_230n;
    const next = (limit: bigint) => (seed = (seed * 6_364_136_223_846_793_005n + 1_442_695_040_888_963_407n) % 2n ** 64n) % limit;
    let rounded = 0;
    for (let run = 0; run < 400; run += 1) {
      const quoteUnits = next(10n ** (next(19n) + 1n)) + 1n;
      const tokenUnits = next(10n ** (next(19n) + 1n)) + 1n;
      const tokenDecimals = Number(next(19n));
      const decimals = Number(next(19n));
      const text = price(quoteUnits, tokenUnits, tokenDecimals, decimals);
      const [whole, fraction = ""] = text.replace("about ", "").replaceAll(",", "").split(".");
      // Compare text × 10^places with quote × 10^tokenDecimals ÷ (token × 10^decimals), cross-multiplied.
      const shown = BigInt(whole! + fraction) * tokenUnits * 10n ** BigInt(decimals);
      const exact = quoteUnits * 10n ** BigInt(tokenDecimals + fraction.length);
      const gap = shown > exact ? shown - exact : exact - shown;
      const about = text.startsWith("about ");
      assert.equal(gap !== 0n, about, text);
      // Half a unit of the sixth digit is within 5 millionths of any price.
      assert.ok(gap * 1_000_000n <= exact * 5n, text);
      assert.ok(BigInt(whole! + fraction) > 0n, "a price is never shown as zero");
      if (about) rounded += 1;
    }
    assert.ok(rounded > 100 && rounded < 400, "both kinds were checked");
  });

  test("amounts keep every base unit up to the largest token amount", () => {
    const html = withReading({
      liquidity: observed({ quoteAtomic: U64_MAX }),
      trades: observed([trade({ tokenUnits: U64_MAX, quoteUnits: 1n }), trade({ tokenUnits: 1n, quoteUnits: 0n, side: undefined })]),
    });
    assert.match(row(html, "Available liquidity"), /^18,446,744,073\.709551615 synSOL</);
    assert.deepEqual(tradeRows(html).map(([, cell]) => cell.split("<br>")[0]), [
      "Buy: 18,446,744,073,709.551615 tokens for 0.000000001 synSOL",
      "Side unknown: 0.000001 tokens for 0 synSOL",
    ]);
  });
});

describe("recent trades", () => {
  test("the newest ten are shown, newest first, with the full count", () => {
    const supplied = Array.from({ length: 37 }, (_, at) => trade({ at: NOW - 1000 + ((at * 17) % 37), side: at % 2 === 0 ? "buy" : "sell" }));
    const before = structuredClone(supplied);
    const html = withReading({ trades: observed(supplied) });
    assert.match(row(html, "Recent trades"), /^The newest 10 of 37 trades</);
    assert.deepEqual(tradeRows(html).map(([time]) => time),
      Array.from({ length: 10 }, (_, at) => new Date((NOW - 964 - at) * 1000).toISOString().slice(0, 19).replace("T", " ")));
    assert.deepEqual(supplied, before, "the host's list keeps its own order");
    assert.match(row(withReading({ trades: observed(supplied.slice(0, 10)) }), "Recent trades"), /^10 trades</);
  });

  test("a malformed trade is counted and the rest stay", () => {
    const broken: unknown[] = [null, 7, {}, trade({ side: "BUY" }), trade({ side: null }), trade({ tokenUnits: 0n }), trade({ tokenUnits: 1 }),
      trade({ quoteUnits: -1n }), trade({ quoteUnits: U64_MAX + 1n }), trade({ at: Number.NaN }), trade({ at: 253_402_300_800 }), trade({ at: 1.5 }),
      trade({ signature: "short" }), trade({ signature: "0".repeat(88) }), trade({ signature: undefined })];
    for (const [at, entry] of broken.entries()) {
      const html = withReading({ trades: observed([entry, trade()]) });
      assert.equal(tradeRows(html).length, 1, "case " + at);
      assert.match(row(html, "Recent trades"), /^1 trade<br><small class="muted">1 more not shown: /, "case " + at);
    }
    const sparse = [trade(), trade(), trade()];
    delete sparse[1];
    assert.match(row(withReading({ trades: observed(sparse) }), "Recent trades"), /^2 trades<br><small class="muted">1 more not shown: /);
  });
});

describe("escaping and links", () => {
  const PROBE = `'"><img src=x onerror=1>&`;
  const ESCAPED = "&#39;&quot;&gt;&lt;img src=x onerror=1&gt;&amp;";

  test("hostile names, sources and reasons are printed as text", () => {
    const html = withReading({
      quote: { mint: PROBE.replaceAll(" ", "_"), symbol: PROBE, decimals: 9 },
      price: observed({ quoteUnits: 1n, tokenUnits: 1n }, 5, PROBE),
      liquidity: { status: "unavailable", reason: PROBE },
    });
    assert.doesNotMatch(html, /<img/);
    // Two in the price row, one for its source, one for the reason, one for the asset and one in the trade.
    assert.equal(html.split(ESCAPED).length - 1, 6);
    assert.ok(row(html, "Payment asset").includes("Mint " + ESCAPED.replaceAll(" ", "_")));
  });

  test("a page address with markup in it stays inside the link's own parameter", () => {
    const mint = `x'"&side=sell#<b>`;
    const html = page(panel({ reading: reading({ mint, trades: observed([]) }) }), { mint });
    assert.equal(hrefs(html).length, 2);
    for (const [at, side] of ["buy", "sell"].entries()) {
      const target = new URL(hrefs(html)[at]!.replaceAll("&amp;", "&").replaceAll("&#39;", "'"), "https://host.invalid/");
      assert.deepEqual([...target.searchParams], [["network", "devnet"], ["mint", mint], ["side", side]]);
      assert.equal(target.hash, "");
    }
  });

  test("a symbol that breaks the line gives way to the mint", () => {
    for (const symbol of ["syn\nSOL", "syn\u202eSOL", "\u200b", "", "s".repeat(33), undefined, 7, "\u0000", "\udc00"]) {
      const html = withReading({ quote: { mint: QUOTE_MINT, symbol, decimals: 9 } });
      assert.match(row(html, "Available liquidity"), new RegExp("^84\\.25 " + QUOTE_MINT + "<"), JSON.stringify(symbol));
      assert.equal(hrefs(html).length, 2);
    }
  });

  test("a long mint can wrap on a narrow screen and stays whole when read or copied", () => {
    assert.ok(page(panel()).includes("Mint <wbr>SyntheticQuote11<wbr>1111111111111111</small>"));
    // Amounts have their own separators, so a figure like this one never wraps.
    assert.match(section(withReading({ liquidity: observed({ quoteAtomic: U64_MAX }) })), /<td>18,446,744,073\.709551615 synSOL</);
    // The cut falls between whole characters and never inside an entity.
    for (const [character, printed] of [["&", "&amp;"], ["\u{1f436}", "\u{1f436}"]] as const) {
      assert.ok(withReading({ buying: observed(true, 5, character.repeat(40)) }).includes(
        "Source: <wbr>" + [16, 16, 8].map((count) => printed.repeat(count)).join("<wbr>") + "</small>"), character);
    }
  });

  test("a reason that breaks the line is dropped, and the row still says unavailable", () => {
    for (const reason of ["two\nlines", "", "\ud800", "\u0000", "r".repeat(201), 7, null]) {
      assert.equal(row(withReading({ price: { status: "unavailable", reason } }), "Latest price"), warned("Unavailable") + small("The source gave no reason."));
    }
  });

  test("only a plain path on this site becomes a link", () => {
    for (const previewPath of ["/p", "/market/preview", "/a-b/c_d/~e/f.html", "/v1/9"]) {
      assert.deepEqual(hrefs(page(panel({ previewPath }))).map((href) => href.split("?")[0]), [previewPath, previewPath]);
    }
    for (const previewPath of [
      "", "/", "market/preview", "./preview", "../preview", "//host.invalid/x", "/\\host.invalid", "\\\\host.invalid", "https://host.invalid/x",
      "javascript:alert(1)", "data:text/html,x", "/a//b", "/a/", "/a/../b", "/a/./b", "/..", "/%2e%2e/b", "/a%2fb", "/a?x=1", "/a#x", "/a b", "/a\tb",
      "/a\n", "\t/a", "/a\u0000", "/\u0430", "/a:b", "/a@b", '/a"b', "/a'b", "/<b>", "/" + "a".repeat(200), 7, {}, ["/a"], true,
    ]) {
      const html = page(panel({ previewPath }));
      assertLinksOff(html, "The trade preview address is not a path on this site.", JSON.stringify(previewPath));
      // Only the links change: the data stays, and the refused address is not repeated.
      assert.match(row(html, "Latest price"), /^0\.75 synSOL per token/);
      assert.doesNotMatch(html, /host\.invalid|javascript:|data:/);
    }
  });

  test("without a preview address both links are disabled and the data still shows", () => {
    for (const previewPath of [undefined, null]) {
      const html = page(panel({ previewPath }));
      assertLinksOff(html, "This site has no trade preview yet.");
      assert.match(row(html, "Latest price"), /^0\.75 synSOL per token/);
    }
  });
});

describe("read-only and free", () => {
  const states: [string, unknown][] = [
    ["current", panel()], ["no path", panel({ previewPath: undefined })], ["no reading", panel({ reading: null })],
    ["stale", panel({ reading: reading({ price: observed({ quoteUnits: 1n, tokenUnits: 1n }, 3600) }) })],
    ["other token", panel({ reading: reading({ mint: OTHER_MINT }) })], ["other network", panel({ network: "mainnet-beta" })], ["empty", {}],
  ];

  test("every state shows a Bark fee of exactly zero, whatever fee the input claims", () => {
    for (const [name, state] of states) {
      const claimed = structuredClone(state) as Record<string, unknown>;
      Object.assign(claimed, { barkFeeBps: 68 });
      if (typeof claimed.reading === "object" && claimed.reading !== null) Object.assign(claimed.reading, { barkFeeBps: 68, barkFee: 68n });
      for (const input of [state, claimed]) {
        assert.match(row(page(input), "Bark fee"), /^0% \(0 bps\)<br>/, name);
        assert.doesNotMatch(page(input), /68/, name);
      }
    }
    assert.equal(tokenpage.buildTradePanel(panel(), { mint: MINT, atMs: NOW * 1000, staleAfterSeconds: 60 }).barkFeeBps, 0);
  });

  test("no state holds a control, a script or a wallet link", () => {
    for (const [name, state] of states) {
      const html = page(state);
      assert.doesNotMatch(html, /<(form|button|input|select|textarea|dialog|script|iframe|object|embed|link|base)\b/i, name);
      assert.doesNotMatch(html, /\son[a-z]+\s*=|\s(action|formaction|contenteditable|target|ping)\s*=|javascript:|solana:|wc:/i, name);
      assert.doesNotMatch(section(html), /undefined|null|NaN|Infinity|<td>\s*<\/td>|-0\b/, name);
    }
  });

  test("the input is never changed and the same input gives the same page", () => {
    const freeze = <T>(value: T): T => {
      if (typeof value === "object" && value !== null) Object.values(Object.freeze(value)).forEach(freeze);
      return value;
    };
    for (const [name, state] of states) {
      const open = structuredClone(state);
      const html = page(open);
      assert.deepEqual(open, state, name);
      assert.equal(page(freeze(structuredClone(state))), html, name);
    }
  });
});

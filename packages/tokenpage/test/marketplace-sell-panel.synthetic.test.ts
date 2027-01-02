import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { buildTradePanel, type GraduationReadings, type TradePanelInput, type TradePanelPage, type TradePanelReading } from "../src/index.js";
import { marketplaceSellPanel, type MarketplaceSellPanel } from "../src/marketplace-sell-panel.js";

// Synthetic fixtures only: no captured data, no network, no clock, no file writes.

const MINT = "SyntheticMint1111111111111111111";
const OTHER_MINT = "SyntheticOther111111111111111111";
const QUOTE_MINT = "SyntheticQuote111111111111111111";
const CURVE = "SyntheticCurve111111111111111111";
const POOL = "SyntheticPoo11111111111111111111";
const PATH = "/market/preview";
const HREF = "/market/preview?network=devnet&mint=" + MINT + "&side=sell";
/** When the page is read, in Unix seconds. */
const NOW = Date.parse("2026-12-30T09:00:00.000Z") / 1000;
const LIMIT = 60;

type Over<T> = Partial<Record<keyof T, unknown>>;
const observed = (value: unknown, ago = 5, source = "synthetic venue") => ({ status: "observed", value, source, observedAt: NOW - ago });
/** One good value for each fact of a reading, and the name that a reason gives it. */
const FACTS = {
  price: { name: "latest price", value: { quoteUnits: 1_500_000_000n, tokenUnits: 2_000_000n } },
  liquidity: { name: "available liquidity", value: { quoteAtomic: 84_250_000_000n } },
  buying: { name: "buying", value: true },
  selling: { name: "selling", value: true },
  trades: { name: "recent trades", value: [] },
} as const;
type Fact = keyof typeof FACTS;
const FACT_KEYS = Object.keys(FACTS) as Fact[];
/** Any field of these fixtures can be replaced, also by a malformed one. */
const reading = (over: Over<TradePanelReading> = {}) => ({
  network: "devnet", mint: MINT, tokenDecimals: 6, quote: { mint: QUOTE_MINT, symbol: "synSOL", decimals: 9 },
  ...Object.fromEntries(FACT_KEYS.map((key) => [key, observed(FACTS[key].value)])), ...over,
}) as TradePanelReading;
const input = (over: Over<TradePanelInput> = {}) => ({ network: "devnet", reading: reading(), previewPath: PATH, ...over }) as TradePanelInput;
const page = (over: Over<TradePanelPage> = {}) => ({ mint: MINT, atMs: NOW * 1000, staleAfterSeconds: LIMIT, ...over }) as TradePanelPage;
const withReading = (over: Over<TradePanelReading>, at = page()) => marketplaceSellPanel(input({ reading: reading(over) }), at);

const AVAILABLE: MarketplaceSellPanel = {
  mint: MINT, network: "devnet", state: "available", reason: null, source: "synthetic venue", ageSeconds: 5,
  link: { state: "on", href: HREF, reason: null }, barkFeeBps: 0,
};
/** Selling is not available, the link is off for the same reason, and no part of the reading is shown. */
function assertOff(panel: MarketplaceSellPanel, state: MarketplaceSellPanel["state"], reason: string, over: Partial<MarketplaceSellPanel> = {}): void {
  assert.deepEqual(panel, {
    mint: MINT, network: "devnet", state, reason, source: null, ageSeconds: null, link: { state: "off", href: null, reason }, barkFeeBps: 0, ...over,
  });
}

describe("current facts", () => {
  test("allow the sell link, which names this token, its network and the sell side", () => {
    assert.deepEqual(marketplaceSellPanel(input(), page()), AVAILABLE);
    assert.deepEqual(marketplaceSellPanel(input({ network: "localnet", reading: reading({ network: "localnet" }) }), page()), {
      ...AVAILABLE, network: "localnet", link: { state: "on", href: HREF.replace("devnet", "localnet"), reason: null },
    });
  });

  test("a venue that takes no sell orders reads closed, with the source and age of that answer", () => {
    assertOff(withReading({ selling: observed(false, 7, "synthetic status") }), "closed", "The venue takes no sell orders now.",
      { source: "synthetic status", ageSeconds: 7 });
    // Closed buying does not stop a holder who wants to leave.
    assert.deepEqual(withReading({ buying: observed(false) }), AVAILABLE);
  });

  test("an empty pool is not available, even if its venue takes sell orders now", () => {
    assertOff(withReading({ liquidity: observed({ quoteAtomic: 0n }, 9, "synthetic pool") }), "no-liquidity", "The pool holds nothing to pay a seller with.",
      { source: "synthetic pool", ageSeconds: 9 });
    assert.deepEqual(withReading({ liquidity: observed({ quoteAtomic: 1n }) }), AVAILABLE);
    assert.equal(withReading({ liquidity: observed({ quoteAtomic: 0n }), selling: observed(false) }).state, "closed");
  });

  test("without a usable preview path selling stays available and only the link is off", () => {
    const off = (reason: string) => ({ ...AVAILABLE, link: { state: "off", href: null, reason } });
    for (const previewPath of [undefined, null]) assert.deepEqual(marketplaceSellPanel(input({ previewPath }), page()), off("This site has no trade preview yet."));
    for (const previewPath of ["//host.invalid/x", "https://host.invalid/x", "/a/../b", "/a?x=1", "javascript:0", "", 7]) {
      assert.deepEqual(marketplaceSellPanel(input({ previewPath }), page()), off("The trade preview address is not a path on this site."), String(previewPath));
    }
    // The facts come first: a stale one is the reason even without a path.
    assertOff(marketplaceSellPanel(input({ previewPath: undefined, reading: reading({ selling: observed(true, 61) }) }), page()),
      "stale", "Not current: selling (stale).");
  });
});

describe("facts that are not current", () => {
  test("any one stale fact turns the sell link off", () => {
    for (const key of FACT_KEYS) {
      assertOff(withReading({ [key]: observed(FACTS[key].value, LIMIT + 1) }), "stale", "Not current: " + FACTS[key].name + " (stale).");
      assert.equal(withReading({ [key]: observed(FACTS[key].value, LIMIT) }).state, "available", key + " at the limit");
    }
  });

  test("a reading that was current turns stale as the page's time moves on", () => {
    const states = [0, 55_000, 55_001, 600_000].map((later) => marketplaceSellPanel(input(), page({ atMs: NOW * 1000 + later })));
    assert.deepEqual(states.map(({ state, link }) => [state, link.state]), [["available", "on"], ["available", "on"], ["stale", "off"], ["stale", "off"]]);
  });

  test("an unknown, unreadable, undated or malformed fact turns the link off and keeps its own name", () => {
    for (const key of FACT_KEYS) {
      const { name, value } = FACTS[key];
      const cases: [unknown, MarketplaceSellPanel["state"], string][] = [
        [undefined, "unknown", "unknown"],
        [null, "unknown", "unknown"],
        [{ status: "unknown" }, "unknown", "unknown"],
        [{ ...observed(value), status: "current" }, "unknown", "unknown"],
        [observed("yes"), "unknown", "unknown"],
        [observed(null), "unknown", "unknown"],
        [{ ...observed(value), source: undefined }, "unknown", "unknown"],
        [{ ...observed(value), observedAt: undefined }, "unknown", "unknown"],
        [{ status: "unavailable", reason: "synthetic outage" }, "unavailable", "unavailable"],
        [observed(value, -1), "age-unknown", "age unknown"],
      ];
      for (const [fact, state, words] of cases) assertOff(withReading({ [key]: fact }), state, "Not current: " + name + " (" + words + ").");
    }
  });

  test("the page needs a readable time and a readable age limit", () => {
    const all = "Not current: " + FACT_KEYS.map((key) => FACTS[key].name + " (age unknown)").join(", ") + ".";
    for (const atMs of [null, undefined, Number.NaN]) assertOff(marketplaceSellPanel(input(), page({ atMs })), "age-unknown", all);
    for (const staleAfterSeconds of [undefined, null, Number.NaN, Number.POSITIVE_INFINITY, -1, 0.5, "60"]) {
      assertOff(marketplaceSellPanel(input(), page({ staleAfterSeconds })), "unknown", "The page does not say after how many seconds a reading is stale.");
    }
  });

  test("in all 3125 mixes only current facts turn the link on. The weakest fact names the state", () => {
    const WEAKEST_LAST = ["current", "stale", "age-unknown", "unavailable", "unknown"] as const;
    const as = (key: Fact, status: (typeof WEAKEST_LAST)[number]) => status === "unavailable" || status === "unknown" ? { status }
      : observed(FACTS[key].value, { current: 5, stale: 61, "age-unknown": -5 }[status]);
    let on = 0;
    for (let mix = 0; mix < 5 ** FACT_KEYS.length; mix++) {
      const ranks = FACT_KEYS.map((_, at) => Math.floor(mix / 5 ** at) % 5);
      const panel = withReading(Object.fromEntries(FACT_KEYS.map((key, at) => [key, as(key, WEAKEST_LAST[ranks[at]!]!)])));
      const weakest = WEAKEST_LAST[Math.max(...ranks)]!;
      assert.equal(panel.state, weakest === "current" ? "available" : weakest, ranks.join());
      assert.equal(panel.link.state, weakest === "current" ? "on" : "off", ranks.join());
      // The reason names each fact that is not current and no others at all.
      FACT_KEYS.forEach((key, at) => assert.equal(panel.reason?.includes(FACTS[key].name + " (") ?? false, ranks[at] !== 0, ranks.join()));
      if (panel.link.state === "on") on++;
    }
    assert.equal(on, 1);
  });
});

describe("a reading of something else", () => {
  test("one of another mint is not shown, and the panel does not repeat it", () => {
    for (const mint of [OTHER_MINT, MINT.toLowerCase(), MINT + " ", "", undefined, null, [MINT]]) {
      assertOff(withReading({ mint }), "withheld", "The marketplace reading is for another token.");
    }
    // The same reading works on the page of its own token. So only the mint keeps it off this one.
    const other = input({ reading: reading({ mint: OTHER_MINT }) });
    assert.equal(marketplaceSellPanel(other, page({ mint: OTHER_MINT })).link.state, "on");
    assert.doesNotMatch(JSON.stringify(marketplaceSellPanel(other, page())), /SyntheticOther|synthetic venue|synSOL/);
  });

  test("one of another network or without its assets is not shown", () => {
    for (const network of ["localnet", "mainnet-beta", undefined]) {
      assertOff(withReading({ network }), "withheld", "The marketplace reading is for another network.");
    }
    for (const over of [{ tokenDecimals: undefined }, { quote: undefined }, { quote: { mint: MINT, symbol: "synSOL", decimals: 9 } }]) {
      assertOff(withReading(over), "withheld", "The marketplace reading does not name its assets and decimals.");
    }
  });

  test("only a test network and a readable page token are supported", () => {
    for (const network of ["mainnet-beta", "testnet", "", undefined]) {
      assertOff(marketplaceSellPanel(input({ network, reading: reading({ network }) }), page()), "withheld",
        "This panel supports devnet and localnet only.", { network: null });
    }
    for (const mint of ["", "two words", undefined]) {
      for (const held of [reading({ mint }), null]) {
        assertOff(marketplaceSellPanel(input({ reading: held }), page({ mint })), "withheld", "This page does not name a readable token address.", { mint: null });
      }
    }
  });

  test("no reading at all is unknown rather than withheld", () => {
    for (const none of [null, undefined]) {
      assertOff(marketplaceSellPanel(input({ reading: none }), page()), "unknown", "There is no marketplace reading for this token.");
    }
  });
});

describe("with the launch's graduation readings", () => {
  const TARGET = 85_000_000_000n;
  const curve = (over: Record<string, unknown> = {}, raisedUnits = TARGET / 2n, ago = 5) => ({
    network: "devnet", mint: MINT, curve: CURVE, quote: { mint: QUOTE_MINT, symbol: "synSOL", decimals: 9 },
    amounts: observed({ raisedUnits, targetUnits: TARGET, open: true, coverage: "complete" }, ago), ...over,
  });
  const evidence = (over: Record<string, unknown> = {}) => ({
    network: "devnet", mint: MINT, curve: CURVE, pool: POOL, signature: "2".repeat(8) + "3".repeat(72) + "4".repeat(8), slot: 534_224_955,
    commitment: "finalized", succeeded: true, source: "synthetic migration read", observedAt: NOW - 5, ...over,
  });
  const launched = (market: string, graduation: unknown) =>
    marketplaceSellPanel(input({ reading: reading({ market }), graduation: graduation as GraduationReadings }), page());
  const UNPLACED = "Where this token trades now is not known. ";

  test("the link names the curve, and after a finalized graduation it names the pool", () => {
    const on = (kind: string, address: string) =>
      ({ ...AVAILABLE, link: { state: "on", href: HREF + "&market=" + kind + "&marketAddress=" + address, reason: null } });
    assert.deepEqual(launched(CURVE, { curve: curve(), evidence: null }), on("curve", CURVE));
    assert.deepEqual(launched(POOL, { curve: curve({}, TARGET), evidence: evidence() }), on("pool", POOL));
  });

  test("a reading of a market that the token has left is not shown", () => {
    assertOff(launched(CURVE, { curve: curve(), evidence: evidence() }), "withheld",
      "This token has graduated, and the marketplace reading is not of the pool it trades in now.");
    assertOff(launched(POOL, { curve: curve(), evidence: null }), "withheld", "The marketplace reading is not of the bonding curve that this token trades on.");
  });

  test("selling is unknown while nobody knows where the token trades", () => {
    assertOff(launched(CURVE, { curve: null, evidence: null }), "unknown", UNPLACED + "There is no curve reading for this token.");
    assertOff(launched(CURVE, { curve: curve({}, 1n, 61), evidence: null }), "unknown", UNPLACED + "The curve reading is more than 60 s old.");
    assertOff(launched(CURVE, { curve: curve({}, TARGET), evidence: null }), "unknown", UNPLACED + "The target is reached, but no graduation is verified yet.");
    assertOff(launched(POOL, { curve: curve(), evidence: evidence({ commitment: "confirmed" }) }), "unknown",
      UNPLACED + "A graduation was reported but is not verified: its transaction is not finalized.");
  });

  test("graduation readings of another mint keep everything off", () => {
    assertOff(launched(CURVE, { curve: curve({ mint: OTHER_MINT }), evidence: null }), "withheld", "The curve reading is for another token.");
    assertOff(launched(POOL, { curve: curve(), evidence: evidence({ mint: OTHER_MINT }) }), "withheld", "The graduation evidence is for another token.");
  });
});

describe("what the panel never does", () => {
  const INPUTS: readonly (readonly [string, TradePanelInput])[] = [
    ["current", input()], ["no path", input({ previewPath: undefined })], ["no reading", input({ reading: null })],
    ["closed", input({ reading: reading({ selling: observed(false) }) })], ["other mint", input({ reading: reading({ mint: OTHER_MINT }) })],
    ["mainnet", input({ network: "mainnet-beta" })], ["no graduation known", input({ graduation: { curve: null, evidence: null } })],
    ...FACT_KEYS.flatMap((key) => [observed(FACTS[key].value, 61), { status: "unknown" }]
      .map((fact, at) => [key + " " + at, input({ reading: reading({ [key]: fact }) })] as const)),
  ];

  test("its link never differs from the sell link of the trade panel on the same page", () => {
    for (const [name, each] of INPUTS) assert.equal(marketplaceSellPanel(each, page()).link.href, buildTradePanel(each, page()).sellHref, name);
    // One case is stricter here: the trade panel shows an empty pool as 0 and leaves its link on.
    const empty = input({ reading: reading({ liquidity: observed({ quoteAtomic: 0n }) }) });
    assert.equal(marketplaceSellPanel(empty, page()).link.href, null);
    assert.equal(buildTradePanel(empty, page()).sellHref, HREF);
  });

  test("the Bark fee is 0 in every state, whatever number the host sends", () => {
    const fees = { barkFeeBps: 100, feeBps: 100, platformFeeBps: 100 };
    for (const [name, each] of INPUTS) {
      const plain = marketplaceSellPanel(each, page());
      assert.equal(plain.barkFeeBps, 0, name);
      const charged = { ...each, ...fees, reading: each.reading === null ? null : { ...each.reading, ...fees } } as TradePanelInput;
      assert.deepEqual(marketplaceSellPanel(charged, page()), plain, name);
    }
  });

  test("it reads each field of the caller once and then keeps that value", () => {
    const reads: Record<string, number> = {};
    /** The same plain data behind getters that count. */
    const counted = (value: unknown, path: string): unknown => typeof value !== "object" || value === null || Array.isArray(value) ? value
      : Object.defineProperties({}, Object.fromEntries(Object.entries(value).map(([key, field]) => [key, { enumerable: true, get: () => {
        reads[path + key] = (reads[path + key] ?? 0) + 1;
        return counted(field, path + key + ".");
      } }])));
    assert.deepEqual(marketplaceSellPanel(counted(input(), "input.") as TradePanelInput, counted(page(), "page.") as TradePanelPage), AVAILABLE);
    assert.deepEqual(Object.entries(reads).filter(([, count]) => count !== 1), []);
    for (const path of ["input.reading.mint", "input.reading.selling.value", "input.reading.liquidity.value.quoteAtomic", "page.mint", "page.staleAfterSeconds"]) {
      assert.equal(reads[path], 1, path);
    }
  });

  test("it never throws and never changes its input", () => {
    const malformed = "The marketplace reading is malformed and is not used.";
    const throwing = Object.defineProperty({}, "value", { enumerable: true, get: () => { throw new Error("synthetic"); } });
    const unusable: [unknown, unknown][] = [
      [input({ reading: reading({ selling: throwing }) }), page()], [input({ reading: new Proxy(reading(), {}) }), page()],
      [input({ reading: reading({ selling: () => true }) }), page()], [input(), null], [input(), page({ atMs: 1n })],
    ];
    for (const [held, at] of unusable) {
      assertOff(marketplaceSellPanel(held as TradePanelInput, at as TradePanelPage), "unknown", malformed, { mint: null, network: null });
    }
    for (const held of [null, undefined, 7, "devnet", []]) assert.equal(marketplaceSellPanel(held as unknown as TradePanelInput, page()).link.state, "off");
    // An inherited fact is no part of the reading.
    const { selling, ...rest } = reading();
    assertOff(marketplaceSellPanel(input({ reading: Object.assign(Object.create({ selling }), rest) }), page()), "unknown", "Not current: selling (unknown).");

    const frozen = <T>(value: T): T => {
      if (typeof value === "object" && value !== null) Object.values(Object.freeze(value)).forEach(frozen);
      return value;
    };
    assert.deepEqual(marketplaceSellPanel(frozen(input()), frozen(page())), AVAILABLE);
  });
});

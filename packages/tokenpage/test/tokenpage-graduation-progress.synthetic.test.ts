import assert from "node:assert/strict";
import { describe, test } from "node:test";
import * as tokenpage from "../src/index.js";
import {
  buildGraduationSection, buildTradePanel, composeTokenPage, GRADUATION_STALE_AFTER_SECONDS, graduationFacts, renderHtmlPage,
  type GraduationCurveAmounts, type GraduationCurveReading, type GraduationEvidence, type GraduationProgressInput, type GraduationSection,
  type PageHtmlView, type TokenPage, type TokenPageInput, type TradePanelInput, type TradePanelReading,
} from "../src/index.js";

// Synthetic fixtures only: no captured data, no network, no clock, no file writes.

const MINT = "SyntheticMint1111111111111111111";
const OTHER_MINT = "SyntheticOther111111111111111111";
const QUOTE_MINT = "SyntheticQuote111111111111111111";
const CURVE = "SyntheticCurve111111111111111111";
const POOL = "SyntheticPoo11111111111111111111";
/** When the page is read, in Unix seconds. */
const NOW = Date.parse("2026-12-30T09:00:00.000Z") / 1000;
const SIGNATURE = "2".repeat(8) + "3".repeat(72) + "4".repeat(8);
const SOL = 1_000_000_000n;
const TARGET = 85n * SOL;
const U64_MAX = 18_446_744_073_709_551_615n;

type Over<T> = Partial<Record<keyof T, unknown>>;
const observed = <T>(value: T, ago = 5, source = "synthetic source") => ({ status: "observed" as const, value, source, observedAt: NOW - ago });
/** Any field of these fixtures can be replaced, also by a malformed one. */
const amounts = (over: Over<GraduationCurveAmounts> = {}) =>
  ({ raisedUnits: 0n, targetUnits: TARGET, open: true, coverage: "complete", ...over }) as GraduationCurveAmounts;
const curve = (over: Over<GraduationCurveReading> = {}) => ({
  network: "devnet", mint: MINT, curve: CURVE, quote: { mint: QUOTE_MINT, symbol: "synSOL", decimals: 9 }, amounts: observed(amounts()), ...over,
}) as GraduationCurveReading;
const raised = (raisedUnits: unknown, over: Over<GraduationCurveAmounts> = {}, ago = 5) => curve({ amounts: observed(amounts({ raisedUnits, ...over }), ago) });
const evidence = (over: Over<GraduationEvidence> = {}) => ({
  network: "devnet", mint: MINT, curve: CURVE, pool: POOL, signature: SIGNATURE, slot: 534_224_955, commitment: "finalized", succeeded: true,
  source: "synthetic migration read", observedAt: NOW - 5, ...over,
}) as GraduationEvidence;
const readings = (over: Over<GraduationProgressInput> = {}) =>
  ({ network: "devnet", curve: raised(TARGET / 2n), evidence: null, ...over }) as GraduationProgressInput;

/** A page whose launch amounts say "target-reached" by themselves. So a phase that ignores the readings would show. */
const pageInput = (graduation?: unknown, over: Partial<TokenPageInput> = {}): TokenPageInput => ({
  identity: { mint: MINT, symbol: "SYN", name: "Synthetic", decimals: 6 }, tradeSubject: { mint: MINT, chain: "solana" },
  candles: [], markers: [], risks: [], concentration: { holders: 0, top10Bps: 0, hhi: 0 },
  cost: { platformFeeBps: 0, priorityLamports: 0n, rentLamports: 0n, totalLamports: 0n },
  flow: { lateBuyerNetLamports: 0n, earlyBuyerNetLamports: 0n, topClusterVolumeBps: 0 },
  launch: { targetLamports: TARGET, raisedLamports: TARGET, reservedReleasedBps: 0 },
  authenticity: { verified: false, warnings: [] }, now: NOW,
  ...(graduation === undefined ? {} : { graduation: graduation as GraduationProgressInput }), ...over,
});
/** The page that a host composes, with the section that every surface reads. */
function composed(graduation: unknown, over: Partial<TokenPageInput> = {}): { page: TokenPage; section: GraduationSection } {
  const page = composeTokenPage(pageInput(graduation, over));
  assert.ok(page.graduation);
  return { page, section: page.graduation };
}
const section = (over: Over<GraduationProgressInput> = {}): GraduationSection => composed(readings(over)).section;
/** The rows as the HTML page prints them. */
function printed(shown: GraduationSection): Record<string, string> {
  const view: PageHtmlView = { mint: MINT, facts: graduationFacts(shown), risks: [], missing: [], svg: null, store: "synthetic", generatedAt: "2026-12-30T09:00:00.000Z" };
  const found = [...renderHtmlPage(view).matchAll(/<tr><th>(.*?)<\/th><td>(.*?)<\/td><\/tr>/g)].map((match) => [match[1]!, match[2]!]);
  assert.deepEqual(found.pop(), ["authenticity", "cautions unavailable"]);
  return Object.fromEntries(found) as Record<string, string>;
}
/** Progress is absent everywhere, both in the section and in the printed rows. */
function assertUnknown(shown: GraduationSection, reason: string, message?: string): void {
  assert.deepEqual([shown.state, shown.progress, shown.market, shown.migration, shown.reason], ["unknown", null, null, null, reason], message);
  const rows = printed(shown);
  assert.deepEqual(Object.keys(rows), ["graduation", "curve progress", "where it trades"], message);
  assert.deepEqual([rows["curve progress"], rows["where it trades"]], ["Unknown", "Unknown"], message);
  assert.equal(rows["graduation"], "Unknown. " + reason.replaceAll("'", "&#39;"), message);
  assert.doesNotMatch(Object.values(rows).join(" "), /%|Graduated/, message);
}

describe("curve progress", () => {
  test("0, the middle and the exact target are shown exactly", () => {
    const start = section({ curve: raised(0n) });
    assert.deepEqual(start.progress, { raisedUnits: 0n, targetUnits: TARGET, remainingUnits: TARGET, percent: "0%", amounts: "0 of 85 synSOL",
      source: "synthetic source", ageSeconds: 5 });
    const middle = section({ curve: raised(42_500_000_000n) });
    assert.deepEqual([middle.progress?.percent, middle.progress?.amounts, middle.progress?.remainingUnits], ["50%", "42.5 of 85 synSOL", 42_500_000_000n]);
    for (const shown of [start, middle]) {
      assert.deepEqual([shown.state, shown.market, shown.reason], ["on-curve", { kind: "curve", address: CURVE }, null]);
    }
    assert.deepEqual(printed(middle), {
      graduation: "Not graduated",
      "curve progress": "50% of the graduation target: 42.5 of 85 synSOL raised. Read 5 s before this page was made. Source: synthetic source",
      "where it trades": "On its bonding curve: " + CURVE,
    });

    for (const open of [true, false]) {
      const full = section({ curve: raised(TARGET, { open }) });
      assert.deepEqual([full.state, full.progress?.percent, full.progress?.amounts, full.progress?.remainingUnits], ["target-reached", "100%", "85 of 85 synSOL", 0n]);
      // A full curve takes no more buys, and nothing shows a pool yet.
      assert.deepEqual([full.market, full.migration, full.reason], [null, null, "The target is reached, but no graduation is verified yet."]);
      assert.equal(printed(full)["graduation"], "The target is reached, but no graduation is verified yet.");
    }
  });

  test("one base unit on either side of the target decides", () => {
    const before = section({ curve: raised(TARGET - 1n) });
    assert.deepEqual([before.state, before.progress?.percent, before.progress?.amounts, before.progress?.remainingUnits],
      ["on-curve", "over 99.99%", "84.999999999 of 85 synSOL", 1n]);
    const past = section({ curve: raised(TARGET + 1n) });
    assert.deepEqual([past.state, past.progress?.percent, past.progress?.amounts, past.progress?.remainingUnits],
      ["target-reached", "100%", "85.000000001 of 85 synSOL", 0n]);
  });

  test("a percentage is exact, or cut and marked, and never reads as 0% or 100% by rounding", () => {
    const percent = (raisedUnits: bigint, targetUnits: bigint) => section({ curve: raised(raisedUnits, { targetUnits }) }).progress?.percent;
    assert.deepEqual([[1n, 8n], [1n, 3n], [2n, 3n], [1n, 10_000n], [1n, 10_001n], [1n, U64_MAX], [U64_MAX - 1n, U64_MAX], [U64_MAX, U64_MAX], [U64_MAX, 1n]]
      .map(([part, whole]) => percent(part!, whole!)),
    ["12.5%", "over 33.33%", "over 66.66%", "0.01%", "less than 0.01%", "less than 0.01%", "over 99.99%", "100%", "100%"]);

    // A fixed pseudo-random sequence: every run checks the same cases.
    let seed = 20_261_230n;
    const next = (limit: bigint) => (seed = (seed * 6_364_136_223_846_793_005n + 1_442_695_040_888_963_407n) % 2n ** 64n) % limit;
    const kinds = { exact: 0, cut: 0, small: 0 };
    for (let run = 0; run < 400; run += 1) {
      const targetUnits = next(10n ** (next(19n) + 1n)) + 2n;
      const raisedUnits = next(run % 4 === 0 ? targetUnits / 20_000n + 1n : targetUnits - 1n) + 1n;
      const text = percent(raisedUnits, targetUnits)!;
      const [, mark = "", whole, fraction = ""] = /^(over |less than )?(\d+)(?:\.(\d+))?%$/.exec(text)!;
      // The printed figure in hundredths of a percent, times the target. Below it the raise in the same unit.
      const shown = BigInt(whole! + fraction.padEnd(2, "0")) * targetUnits;
      const exact = raisedUnits * 10_000n;
      if (mark === "") assert.equal(shown, exact, text);
      else if (mark === "over ") assert.ok(shown < exact && exact < shown + targetUnits && shown > 0n, text);
      else assert.ok(exact < shown && text === "less than 0.01%", text);
      kinds[mark === "" ? "exact" : mark === "over " ? "cut" : "small"] += 1;
      assert.notEqual(text, "0%");
      assert.notEqual(text, "100%");
    }
    assert.ok(kinds.exact > 5 && kinds.cut > 100 && kinds.small > 20, JSON.stringify(kinds));
  });

  test("amounts keep every base unit at any number of decimals", () => {
    const text = (raisedUnits: bigint, decimals: number) =>
      section({ curve: { ...raised(raisedUnits, { targetUnits: U64_MAX }), quote: { mint: QUOTE_MINT, symbol: "synSOL", decimals } } }).progress?.amounts;
    assert.equal(text(1n, 9), "0.000000001 of 18,446,744,073.709551615 synSOL");
    assert.equal(text(1n, 0), "1 of 18,446,744,073,709,551,615 synSOL");
    assert.equal(text(1n, 18), "0.000000000000000001 of 18.446744073709551615 synSOL");
  });
});

describe("a reading that cannot be used", () => {
  test("a stale one is unknown, and 60 seconds is the limit", () => {
    assert.equal(GRADUATION_STALE_AFTER_SECONDS, 60);
    assert.equal(section({ curve: raised(TARGET / 2n, {}, 60) }).progress?.ageSeconds, 60);
    for (const raisedUnits of [0n, TARGET / 2n, TARGET]) {
      assertUnknown(section({ curve: raised(raisedUnits, {}, 61) }), "The curve reading is more than 60 s old.");
    }
    // A page that is composed later finds the same reading stale.
    assertUnknown(composed(readings(), { now: NOW + 56 }).section, "The curve reading is more than 60 s old.");
  });

  test("a time that contradicts the page's own is never fresh", () => {
    const reason = "The time of the curve reading does not match the page's own time.";
    assertUnknown(section({ curve: raised(TARGET / 2n, {}, -1) }), reason);
    for (const now of [Number.NaN, Number.POSITIVE_INFINITY]) assertUnknown(composed(readings(), { now }).section, reason);
    // Less than a second ahead is a page clock that counts whole seconds.
    assert.equal(composed(readings(), { now: NOW - 5.5 }).section.progress?.ageSeconds, 0);
  });

  test("a partial one is unknown and not 0%", () => {
    const reason = "The curve reading is partial and is not used.";
    for (const raisedUnits of [0n, TARGET]) {
      for (const over of [{ coverage: "partial" }, { coverage: undefined }, { coverage: "truncated" }]) {
        assertUnknown(section({ curve: raised(raisedUnits, over) }), reason, JSON.stringify(over));
      }
    }
    for (const field of ["raisedUnits", "targetUnits", "open"]) {
      for (const gap of [undefined, null]) assertUnknown(section({ curve: raised(0n, { [field]: gap }) }), reason, field);
      const { [field as "open"]: _, ...rest } = amounts();
      assertUnknown(section({ curve: curve({ amounts: observed(rest) }) }), reason, field);
    }
  });

  test("a missing, unread or malformed one is unknown and says why", () => {
    for (const none of [null, undefined]) assertUnknown(section({ curve: none }), "There is no curve reading for this token.");
    assertUnknown(section({ curve: curve({ amounts: { status: "unknown" } }) }), "The curve reading is unknown. The source did not say.");
    assertUnknown(section({ curve: curve({ amounts: undefined }) }), "The curve reading is unknown. The source did not say.");
    assertUnknown(section({ curve: curve({ amounts: { status: "unavailable", reason: "synthetic outage" } }) }), "The curve could not be read: synthetic outage");

    const malformed = "The curve reading is unknown. The reading is malformed and is not used.";
    for (const over of [{ raisedUnits: -1n }, { raisedUnits: 0 }, { raisedUnits: "0" }, { raisedUnits: U64_MAX + 1n }, { targetUnits: 0n },
      { targetUnits: -1n }, { targetUnits: 85 }, { targetUnits: U64_MAX + 1n }, { open: 1 }, { open: "true" }]) {
      assertUnknown(section({ curve: curve({ amounts: observed(amounts(over)) }) }), malformed, String(Object.keys(over)));
    }
    for (const value of [null, undefined, 0n, "0"]) assertUnknown(section({ curve: curve({ amounts: observed(value) }) }), malformed, String(value));
    for (const over of [{ source: "" }, { source: "two\nlines" }, { source: "\ud800" }, { observedAt: undefined }, { observedAt: 1.5 }, { observedAt: NOW * 1000 }]) {
      assertUnknown(section({ curve: curve({ amounts: { ...observed(amounts()), ...over } }) }), malformed, JSON.stringify(over));
    }
    for (const over of [{ curve: undefined }, { curve: "two words" }, { curve: MINT }, { quote: undefined }, { quote: { mint: MINT, symbol: "synSOL", decimals: 9 } },
      { quote: { mint: QUOTE_MINT, symbol: "synSOL", decimals: 19 } }]) {
      assertUnknown(section({ curve: curve(over) }), "The curve reading is malformed and is not used.", JSON.stringify(over));
    }
  });

  test("a closed and drained curve is unknown, not back at 0%", () => {
    for (const raisedUnits of [0n, TARGET - 1n]) {
      assertUnknown(section({ curve: raised(raisedUnits, { open: false }) }), "The curve closed below its target, and no graduation is verified.");
    }
  });
});

describe("graduation", () => {
  test("verified evidence shows graduated and names the pool, not the curve", () => {
    const { page, section: shown } = composed(readings({ evidence: evidence() }), { launch: { targetLamports: TARGET, raisedLamports: 0n, reservedReleasedBps: 0 } });
    assert.equal(page.phase, "graduated", "the evidence decides, not the launch amounts");
    assert.deepEqual(shown, {
      network: "devnet", state: "graduated", progress: null, reason: null, barkFeeBps: 0,
      migration: { curve: CURVE, pool: POOL, signature: SIGNATURE, slot: 534_224_955, source: "synthetic migration read" },
      market: { kind: "pool", address: POOL },
    });
    const rows = printed(shown);
    assert.deepEqual(rows, {
      graduation: "Graduated. The bonding curve is closed.",
      "where it trades": "In the pool it graduated to, no longer on the curve: " + POOL,
      "graduation evidence": "Finalized transaction 22222222\u202644444444 in slot 534224955. Source: synthetic migration read",
    });
    assert.ok(!JSON.stringify(rows).includes(CURVE));
  });

  test("a finalized graduation stands whatever the curve reading says, and however old it is", () => {
    for (const reading of [null, raised(0n, { open: false }), raised(TARGET / 2n, {}, 3600), raised(TARGET / 2n), curve({ amounts: { status: "unknown" } })]) {
      const shown = section({ curve: reading, evidence: evidence({ observedAt: NOW - 86_400 * 30 }) });
      assert.deepEqual([shown.state, shown.market, shown.progress], ["graduated", { kind: "pool", address: POOL }, null]);
    }
  });

  test("evidence that does not verify never shows graduated, on a page whose amounts would", () => {
    const malformed = "the evidence is incomplete or malformed";
    const time = "the age of the evidence cannot be measured";
    const cases: [Over<GraduationEvidence>, string][] = [
      [{ commitment: "confirmed" }, "its transaction is not finalized"], [{ commitment: "processed" }, "its transaction is not finalized"],
      [{ succeeded: false }, "its transaction failed"], [{ curve: OTHER_MINT }, "the evidence names another curve"], [{ observedAt: NOW + 1 }, time],
      ...[{ commitment: undefined }, { commitment: "Finalized" }, { succeeded: undefined }, { succeeded: 1 }, { signature: undefined }, { signature: "short" },
        { signature: "0".repeat(88) }, { slot: 0 }, { slot: 1.5 }, { slot: undefined }, { slot: "534224955" }, { pool: undefined }, { pool: CURVE }, { pool: MINT },
        { curve: undefined }, { curve: MINT }, { source: "" }, { observedAt: undefined }].map((over): [Over<GraduationEvidence>, string] => [over, malformed]),
    ];
    for (const [over, why] of cases) {
      for (const reading of [raised(TARGET), raised(TARGET / 2n)]) {
        const { page, section: shown } = composed(readings({ curve: reading, evidence: evidence(over) }));
        const label = JSON.stringify(over);
        assert.equal(page.phase, "unknown", label);
        assert.deepEqual([shown.state, shown.market, shown.migration], ["unknown", null, null], label);
        assert.equal(shown.reason, "A graduation was reported but is not verified: " + why + ".", label);
        // What the curve itself showed still stands.
        assert.match(shown.progress!.percent, /^(?:50|100)%$/, label);
        const rows = printed(shown);
        assert.doesNotMatch(Object.values(rows).join(" "), /Graduated|the pool/, label);
        assert.equal(rows["where it trades"], "Unknown", label);
      }
    }
    // A page without a readable time cannot place the evidence either.
    assert.equal(composed(readings({ evidence: evidence() }), { now: Number.NaN }).section.state, "unknown");
  });

  test("a full or closed curve without evidence is not a graduation", () => {
    for (const [reading, phase] of [[raised(TARGET), "target-reached"], [raised(TARGET, { open: false }), "target-reached"],
      [raised(TARGET + 1n), "target-reached"], [raised(0n, { open: false }), "unknown"], [null, "unknown"]] as const) {
      for (const none of [null, undefined]) {
        const { page, section: shown } = composed(readings({ curve: reading, evidence: none }));
        assert.equal(page.phase, phase);
        assert.notEqual(shown.state, "graduated");
        assert.equal(shown.market, null);
      }
    }
  });

  test("the page's phase follows the section's state, whatever the launch amounts may say", () => {
    const cases: [GraduationProgressInput, GraduationSection["state"], TokenPage["phase"]][] = [
      [readings({ curve: raised(0n) }), "on-curve", "curve"],
      [readings({ curve: raised(TARGET - 1n) }), "on-curve", "curve"],
      [readings({ curve: raised(TARGET) }), "target-reached", "target-reached"],
      [readings({ evidence: evidence() }), "graduated", "graduated"],
      // Old, partial, unread and early readings are unknown, and never "curve".
      [readings({ curve: raised(TARGET / 2n, {}, 61) }), "unknown", "unknown"],
      [readings({ curve: raised(TARGET, {}, 61) }), "unknown", "unknown"],
      [readings({ curve: raised(TARGET / 2n, { coverage: "partial" }) }), "unknown", "unknown"],
      [readings({ curve: curve({ amounts: { status: "unknown" } }) }), "unknown", "unknown"],
      [readings({ curve: curve({ amounts: { status: "unavailable", reason: "synthetic outage" } }) }), "unknown", "unknown"],
      [readings({ curve: raised(TARGET / 2n, {}, -1) }), "unknown", "unknown"],
      [readings({ curve: null }), "unknown", "unknown"],
      [readings({ evidence: evidence({ commitment: "confirmed" }) }), "unknown", "unknown"],
      [readings({ curve: curve({ mint: OTHER_MINT }), evidence: evidence({ mint: OTHER_MINT }) }), "refused", "unknown"],
      [readings({ evidence: evidence({ network: "localnet" }) }), "refused", "unknown"],
      [readings({ network: "mainnet-beta" }), "refused", "unknown"],
    ];
    for (const [supplied, state, phase] of cases) {
      for (const raisedLamports of [0n, TARGET - 1n, TARGET, TARGET * 2n]) {
        const { page, section: shown } = composed(supplied, { launch: { targetLamports: TARGET, raisedLamports, reservedReleasedBps: 0 } });
        assert.deepEqual([shown.state, page.phase], [state, phase], state + " at " + raisedLamports);
      }
    }
  });
});

describe("a reading for something else", () => {
  function assertRefused(shown: GraduationSection, reason: string, message?: string): void {
    assert.deepEqual([shown.state, shown.reason, shown.progress, shown.migration, shown.market], ["refused", reason, null, null, null], message);
    assert.deepEqual(printed(shown), { graduation: "Not shown. " + reason }, message);
  }

  test("another mint is refused, in either reading, and is not repeated", () => {
    for (const mint of [OTHER_MINT, MINT.toLowerCase(), MINT + " ", "", undefined, null, [MINT]]) {
      const label = String(mint);
      assertRefused(section({ curve: curve({ mint }) }), "The curve reading is for another token.", label);
      assertRefused(section({ evidence: evidence({ mint }) }), "The graduation evidence is for another token.", label);
      // Good evidence next to a mixed-up curve reading is refused too.
      const both = composed(readings({ curve: curve({ mint }), evidence: evidence() }));
      assertRefused(both.section, "The curve reading is for another token.", label);
      assert.equal(both.page.phase, "unknown", label);
    }
    // The same readings on the other token's page: only the page decides which token it is about.
    const other = composed(readings({ evidence: evidence() }), { identity: { mint: OTHER_MINT, symbol: "SYN", name: "Synthetic", decimals: 6 },
      tradeSubject: { mint: OTHER_MINT, chain: "solana" } });
    assertRefused(other.section, "The curve reading is for another token.");
    assert.ok(!JSON.stringify(graduationFacts(other.section)).includes(MINT));
  });

  test("another network is refused, in either reading", () => {
    for (const network of ["localnet", "mainnet-beta", "Devnet", undefined, null]) {
      assertRefused(section({ curve: curve({ network }) }), "The curve reading is for another network.", String(network));
      assertRefused(section({ evidence: evidence({ network }) }), "The graduation evidence is for another network.", String(network));
    }
    const local = section({ network: "localnet", curve: curve({ network: "localnet" }), evidence: evidence({ network: "localnet" }) });
    assert.deepEqual([local.network, local.state], ["localnet", "graduated"]);
  });

  test("mainnet is refused even when every reading agrees with it", () => {
    for (const network of ["mainnet-beta", "mainnet", "testnet", "", undefined, null, 1]) {
      const { page, section: shown } = composed(readings({ network, curve: curve({ network }), evidence: evidence({ network }) }));
      assertRefused(shown, "This section supports devnet and localnet only.", String(network));
      assert.deepEqual([shown.network, page.phase], [null, "unknown"]);
    }
  });

  test("a page without a readable mint is refused", () => {
    const at = { mint: "two words", atMs: NOW * 1000, staleAfterSeconds: 60 };
    assertRefused(buildGraduationSection(readings({ curve: curve({ mint: at.mint }) }), at), "This page does not name a readable token address.");
  });
});

describe("the trade panel", () => {
  const reading = (over: Over<TradePanelReading> = {}) => ({
    network: "devnet", mint: MINT, market: CURVE, tokenDecimals: 6, quote: { mint: QUOTE_MINT, symbol: "synSOL", decimals: 9 },
    price: observed({ quoteUnits: 1_500_000_000n, tokenUnits: 2_000_000n }), liquidity: observed({ quoteAtomic: 84_250_000_000n }),
    trades: observed([]), buying: observed(true), selling: observed(true), ...over,
  }) as TradePanelReading;
  const input = (graduation: unknown, over: Over<TradePanelReading> = {}): TradePanelInput =>
    ({ network: "devnet", reading: reading(over), previewPath: "/market/preview", graduation }) as TradePanelInput;
  const at = { mint: MINT, atMs: NOW * 1000, staleAfterSeconds: 60 };
  const html = (tradePanel: TradePanelInput) => renderHtmlPage({ mint: MINT, facts: [], risks: [], missing: [], svg: null, store: "synthetic",
    generatedAt: "2026-12-30T09:00:00.000Z", tradePanel });
  const queries = (tradePanel: TradePanelInput) => [...html(tradePanel).matchAll(/href="([^"]*)"/g)]
    .map((match) => Object.fromEntries(new URL(match[1]!.replaceAll("&amp;", "&"), "https://host.invalid").searchParams));

  test("before graduation both links open the curve, and afterwards both open the pool", () => {
    const link = (side: string, market: string, marketAddress: string) => ({ network: "devnet", mint: MINT, side, market, marketAddress });
    assert.deepEqual(queries(input(readings())), [link("buy", "curve", CURVE), link("sell", "curve", CURVE)]);
    const graduated = input(readings({ evidence: evidence() }), { market: POOL });
    assert.deepEqual(queries(graduated), [link("buy", "pool", POOL), link("sell", "pool", POOL)]);
    assert.ok(!html(graduated).includes(CURVE));
    assert.deepEqual(buildTradePanel(graduated, at).graduation, section({ evidence: evidence() }), "the page and the panel show one section");
  });

  test("after graduation a reading of the curve is not shown as the market", () => {
    for (const market of [CURVE, undefined, OTHER_MINT]) {
      const page = html(input(readings({ evidence: evidence() }), { market }));
      assert.ok(page.includes("</strong></span>: This token has graduated, and the marketplace reading is not of the pool it trades in now.</p>"));
      assert.doesNotMatch(page, /href=|0\.75|84\.25|>Available</);
    }
    const early = buildTradePanel(input(readings(), { market: POOL }), at);
    assert.deepEqual([early.withheld, early.buyHref, early.price.value],
      ["The marketplace reading is not of the bonding curve that this token trades on.", null, null]);
  });

  test("while it is not known where the token trades, both links are off and say why", () => {
    for (const [graduation, reason] of [
      [readings({ curve: raised(TARGET / 2n, {}, 61) }), "The curve reading is more than 60 s old."],
      [readings({ curve: raised(TARGET) }), "The target is reached, but no graduation is verified yet."],
      [readings({ evidence: evidence({ commitment: "confirmed" }) }), "A graduation was reported but is not verified: its transaction is not finalized."],
      [readings({ curve: curve({ mint: OTHER_MINT }) }), "The curve reading is for another token."],
      // The panel's own network counts, not the one that the host put next to the readings.
      [readings({ network: "localnet", curve: curve({ network: "localnet" }) }), "The curve reading is for another network."],
      [{}, "There is no curve reading for this token."], ["text", "There is no curve reading for this token."],
    ] as const) {
      const panel = buildTradePanel(input(graduation), at);
      assert.deepEqual([panel.buyHref, panel.sellHref, panel.linksOff], [null, null, "Where this token trades now is not known. " + reason]);
      assert.equal(panel.price.status, "current", "the figures are still a reading of this token");
      assert.ok(html(input(graduation)).includes(reason));
    }
  });

  test("without graduation readings the panel and its links stay the same", () => {
    for (const absent of [undefined, null]) {
      const panel = buildTradePanel(input(absent, { market: undefined }), at);
      assert.deepEqual([panel.graduation, panel.linksOff, panel.buyHref], [null, null, "/market/preview?network=devnet&mint=" + MINT + "&side=buy"]);
    }
  });

  test("an address with markup in it stays inside its link parameter", () => {
    const pool = `x'"&side=sell#<b>`;
    const page = input(readings({ evidence: evidence({ pool }) }), { market: pool });
    assert.doesNotMatch(html(page), /<b>/);
    const target = new URL(buildTradePanel(page, at).buyHref!, "https://host.invalid");
    assert.deepEqual([target.searchParams.get("marketAddress"), target.searchParams.getAll("side"), target.hash], [pool, ["buy"], ""]);
  });
});

describe("the contract", () => {
  test("a page without graduation readings is unchanged", () => {
    const page = composeTokenPage(pageInput());
    assert.ok(!Object.hasOwn(page, "graduation"));
    assert.equal(page.phase, "target-reached", "launch amounts alone still decide there");
    assert.deepEqual(composeTokenPage({ ...pageInput(), graduation: undefined } as unknown as TokenPageInput), page);
    // Bad launch amounts are refused with readings as well.
    assert.throws(() => composed(readings(), { launch: { targetLamports: 0n, raisedLamports: 0n, reservedReleasedBps: 0 } }), RangeError);
  });

  test("Bark's fee is 0 in every state and no input changes it", () => {
    const fee = { barkFeeBps: 95, platformFeeBps: 95, feeBps: 95n };
    const inputs = [readings(), readings({ curve: raised(TARGET) }), readings({ curve: null }), readings({ evidence: evidence() }), readings({ network: "mainnet-beta" })];
    assert.deepEqual(inputs.map((each) => composed(each).section.state), ["on-curve", "target-reached", "unknown", "graduated", "refused"]);
    for (const { curve: held, evidence: shown, network } of inputs) {
      const spiked = { ...fee, network, curve: held === null ? null : { ...held, ...fee }, evidence: shown === null ? null : { ...shown, ...fee } };
      assert.equal(composed(spiked).section.barkFeeBps, 0);
    }
  });

  test("hostile text is printed as text, and text that breaks the line is dropped", () => {
    const probe = `'"><img src=x>&`;
    const rows = printed(section({ curve: { ...raised(0n), quote: { mint: QUOTE_MINT, symbol: probe, decimals: 9 }, amounts: observed(amounts(), 5, probe) } }));
    assert.equal(rows["curve progress"]!.split("&#39;&quot;&gt;&lt;img src=x&gt;&amp;").length - 1, 2);
    assert.match(printed(section({ evidence: evidence({ source: probe }) }))["graduation evidence"]!, /&lt;img src=x&gt;&amp;$/);
    for (const symbol of ["syn\nSOL", "syn\u202eSOL", "", "\udc00", undefined]) {
      assert.equal(section({ curve: { ...raised(0n), quote: { mint: QUOTE_MINT, symbol: symbol as string, decimals: 9 } } }).progress?.amounts, "0 of 85 " + QUOTE_MINT);
    }
  });

  test("garbage never throws and never shows progress or a graduation", () => {
    for (const garbage of ["text", 7, [], {}, true, () => 0]) {
      assert.equal(composed(garbage).section.state, "refused");
      for (const key of ["curve", "evidence"]) assert.equal(section({ [key]: garbage }).state, "refused", key);
      assertUnknown(section({ curve: curve({ amounts: garbage }) }), "The curve reading is unknown. The source did not say.");
    }
  });

  test("an inherited field is not part of a reading", () => {
    const bare = Object.assign(Object.create({ commitment: "finalized" }) as object, evidence());
    delete (bare as { commitment?: unknown }).commitment;
    assert.equal((bare as GraduationEvidence).commitment, "finalized");
    assert.equal(section({ evidence: bare }).state, "unknown");
  });

  test("every supplied field is read once, so a value cannot change between its check and its use", () => {
    const reads: Record<string, number> = {};
    const counted = (value: unknown, at: string): unknown => {
      if (typeof value !== "object" || value === null) return value;
      const copy = {};
      for (const [key, held] of Object.entries(value)) {
        const inner = counted(held, at + "." + key);
        Object.defineProperty(copy, key, { enumerable: true, get: () => { reads[at + "." + key] = (reads[at + "." + key] ?? 0) + 1; return inner; } });
      }
      return copy;
    };
    assert.equal(composed(counted(readings({ evidence: evidence() }), "input")).section.state, "graduated");
    assert.equal(Object.keys(reads).length, 29, "every field of both readings was looked at");
    assert.deepEqual(Object.entries(reads).filter(([, count]) => count !== 1), []);
  });

  test("the package root exports the section and not the shared checks", () => {
    assert.equal(tokenpage.buildGraduationSection, buildGraduationSection);
    for (const name of ["own", "readFact", "readQuote", "isLine", "decimalText", "MAX_TEXT"]) assert.ok(!Object.hasOwn(tokenpage, name), name);
  });
});

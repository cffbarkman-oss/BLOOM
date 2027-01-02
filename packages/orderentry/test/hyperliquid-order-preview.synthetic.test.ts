import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import {
  HYPERLIQUID_PREVIEW_CONFIG, HyperliquidPreviewError, describeHyperliquidPreview, isHyperliquidPreviewFresh, previewHyperliquidOrder,
  type HyperliquidFeeRates, type HyperliquidMarkQuote, type HyperliquidOrderDraft, type HyperliquidPreviewConfig,
  type HyperliquidPreviewRefusal,
} from "../src/hyperliquid-order-preview.js";
import * as packageRoot from "../src/index.js";

// Synthetic, except where a test says that its numbers were observed.
const NOW = 1_767_000_000_000;
const BASE_RATES = { status: "observed", takerRate: "0.00045", makerRate: "0.00015", referralDiscount: "0.0" } as const;

const markOf = (price: string, coin = "ETH", receivedAtMs = NOW - 1_000): HyperliquidMarkQuote =>
  ({ state: "observed", network: "testnet", coin, price, receivedAtMs });

type MarkGap = Extract<HyperliquidMarkQuote, { state: "unknown" }>["reason"];
const gapOf = (reason: MarkGap): HyperliquidMarkQuote => ({ state: "unknown", network: "testnet", coin: "ETH", reason });

function draft(overrides: Partial<HyperliquidOrderDraft> = {}): HyperliquidOrderDraft {
  return {
    network: "testnet", market: { coin: "ETH", sizeDecimals: 4 }, side: "buy", size: "0.5", limitPrice: "3000.5",
    mark: markOf("3001.27"), feeRates: BASE_RATES, ...overrides,
  };
}

/** The cast stands for an untyped caller. */
function refused(
  overrides: Record<string, unknown>, reason: HyperliquidPreviewRefusal, message: RegExp, nowMs = NOW,
  config?: HyperliquidPreviewConfig,
) {
  assert.throws(() => previewHyperliquidOrder(draft(overrides as Partial<HyperliquidOrderDraft>), nowMs, config), (error: unknown) => {
    assert.ok(error instanceof HyperliquidPreviewError, String(error));
    assert.equal(error.name, "HyperliquidPreviewError");
    assert.equal(error.reason, reason, error.message);
    assert.match(error.message, message);
    return true;
  }, JSON.stringify(overrides, (_, value: unknown) => typeof value === "bigint" ? value + "n" : value));
}

function estimate(overrides: Partial<HyperliquidOrderDraft>) {
  const { venueFee } = previewHyperliquidOrder(draft(overrides), NOW);
  assert.ok(venueFee.status === "estimated");
  return venueFee;
}

test("a valid preview shows side, size, limit price, fees and freshness", () => {
  const preview = previewHyperliquidOrder(draft(), NOW);
  // This is the complete object. Nothing in it could be sent as an order.
  assert.deepEqual(preview, {
    network: "testnet", coin: "ETH", side: "buy", size: "0.5", limitPrice: "3000.5", orderValue: "1500.25",
    markPrice: "3001.27", markDistanceBps: "-2.57", venueFee: { status: "estimated", taker: "0.675112", maker: "0.225037" },
    barkFeeBps: 0n, quotedAtMs: NOW - 1_000, freshUntilMs: NOW + 9_000,
  });
  assert.ok(Object.isFrozen(preview) && Object.isFrozen(preview.venueFee));
  assert.equal(describeHyperliquidPreview(preview, NOW),
    "Preview only, no order is placed (testnet). Buy 0.5 ETH at 3000.5 USDC or lower. Order value: 1500.25 USDC. " +
    "Estimated venue fee: 0.675112 USDC if it fills at once, 0.225037 USDC if it rests in the book first. " +
    "Bark fee: 0 USDC (0 bps). Mark price: 3001.27 USDC (limit price: -2.57 bps, below it), fresh.");
});

test("a sell names its floor, and a maker rebate is shown as a rebate", () => {
  const feeRates = { ...BASE_RATES, makerRate: "-0.00003" };
  const preview = previewHyperliquidOrder(draft({ side: "sell", limitPrice: "3100", feeRates }), NOW);
  assert.deepEqual(preview.venueFee, { status: "estimated", taker: "0.6975", maker: "-0.0465" });
  assert.match(describeHyperliquidPreview(preview, NOW),
    /Sell 0\.5 ETH at 3100 USDC or higher\. .* a rebate of 0\.0465 USDC if it rests/);
});

test("fees equal those the venue charged on observed testnet fills", () => {
  // Fills on the public testnet, read on 29 Dec 2026. None of these had a builder fee on top.
  for (const [coin, sizeDecimals, side, price, size, role, venueRate, fee] of [
    ["BTC", 5, "sell", "48278.0", "0.00032", "taker", "0.00045", "0.006952"],
    ["ETH", 4, "buy", "1549.9", "0.0097", "taker", "0.00045", "0.006765"],
    ["ETH", 4, "buy", "1547.7", "0.0129", "taker", "0.0003", "0.005989"],
    ["SOL", 2, "sell", "59.194", "0.33", "taker", "0.000144", "0.002812"],
    ["SOL", 2, "buy", "59.17", "0.67", "maker", "0.00015", "0.005946"],
    ["WLD", 1, "sell", "0.23921", "141.8", "maker", "0.00015", "0.005087"],
    ["BTC", 5, "buy", "48254.0", "0.00032", "maker", "-0.00003", "-0.000463"],
    ["ETH", 4, "sell", "1548.6", "0.0097", "maker", "-0.00003", "-0.00045"],
  ] as const) {
    const feeRates = { ...BASE_RATES, [role === "taker" ? "takerRate" : "makerRate"]: venueRate };
    const actual = estimate({ market: { coin, sizeDecimals }, side, size, limitPrice: price, mark: markOf(price, coin), feeRates });
    assert.equal(actual[role], fee, coin + " " + side + " " + role);
  }
});

test("a sell below the mark is estimated at the mark, a buy never above its limit", () => {
  const at = (side: "buy" | "sell", limitPrice: string) => estimate({ side, size: "1", limitPrice, mark: markOf("3000") });
  // A sell at 1500 fills near 3000. Its fee at the limit would be only half.
  assert.deepEqual(at("sell", "1500"), { status: "estimated", taker: "1.35", maker: "0.225" });
  assert.deepEqual(at("sell", "4000"), { status: "estimated", taker: "1.8", maker: "0.6" });
  assert.deepEqual(at("buy", "4000"), { status: "estimated", taker: "1.8", maker: "0.6" });
  assert.deepEqual(at("buy", "1500"), { status: "estimated", taker: "0.675", maker: "0.225" });
});

test("the referral discount lowers a charge but not a rebate", () => {
  const at = (makerRate: string, referralDiscount: string) =>
    estimate({ size: "1", limitPrice: "3000", feeRates: { ...BASE_RATES, makerRate, referralDiscount } });
  assert.deepEqual(at("0.00015", "0.04"), { status: "estimated", taker: "1.296", maker: "0.432" });
  assert.deepEqual(at("-0.00003", "0.04"), { status: "estimated", taker: "1.296", maker: "-0.09" });
  assert.deepEqual(at("0.0", "1"), { status: "estimated", taker: "0", maker: "0" });
});

test("fees match integer arithmetic for any order", () => {
  const cases = fc.record({
    sizeDecimals: fc.integer({ min: 0, max: 5 }), size: fc.bigInt(1n, 10n ** 12n), price: fc.bigInt(1n, 99_999n),
    pricePlaces: fc.integer({ min: 0, max: 6 }), mark: fc.bigInt(1n, 10n ** 12n), sell: fc.boolean(),
    taker: fc.bigInt(0n, 999n), maker: fc.bigInt(-999n, 999n), discount: fc.bigInt(0n, 100n),
  });
  const fixed = (digits: bigint, places: number): string => {
    const text = (digits < 0n ? -digits : digits).toString().padStart(places + 1, "0");
    return (digits < 0n ? "-" : "") + text.slice(0, text.length - places) + (places > 0 ? "." + text.slice(-places) : "");
  };
  const units = (text: string): bigint => {
    const [whole = "", fraction = ""] = text.split(".");
    assert.ok(fraction.length <= 6 && !fraction.endsWith("0"), text);
    return BigInt(whole + fraction.padEnd(6, "0"));
  };
  fc.assert(fc.property(cases, (c) => {
    const places = Math.min(c.pricePlaces, 6 - c.sizeDecimals);
    // Prices in millionths, rates in hundred-thousandths, the discount in hundredths.
    const limit = c.price * 10n ** BigInt(6 - places), top = c.sell && c.mark > limit ? c.mark : limit;
    // A buy above twice its mark has no preview, so the limit itself stands in for a mark that is too low.
    const mark = c.sell || limit <= 2n * c.mark ? c.mark : limit;
    const actual = estimate({
      market: { coin: "ETH", sizeDecimals: c.sizeDecimals }, side: c.sell ? "sell" : "buy",
      size: fixed(c.size, c.sizeDecimals), limitPrice: fixed(c.price, places), mark: markOf(fixed(mark, 6)),
      feeRates: {
        status: "observed", takerRate: fixed(c.taker, 5), makerRate: fixed(c.maker, 5), referralDiscount: fixed(c.discount, 2),
      },
    });
    const scale = 10n ** BigInt(c.sizeDecimals + 5 + 2), kept = 100n - c.discount;
    assert.equal(units(actual.taker), c.size * top * c.taker * kept / scale);
    assert.equal(units(actual.maker), c.size * limit * c.maker * (c.maker < 0n ? 100n : kept) / scale);
  }), { numRuns: 500, seed: 20261229 });
});

test("a size that is not positive is refused", () => {
  for (const size of ["0", "0.0", "0.0000000", "-0", "-0.5", "-1"]) refused({ size }, "size-not-positive", /size must be above zero/);
  for (const limitPrice of ["0", "0.0", "-3000"]) refused({ limitPrice }, "price-not-positive", /price must be above zero/);
});

test("a missing mark is refused", () => {
  for (const mark of [undefined, null, markOf("0"), markOf("0.0"), markOf("-1")]) refused({ mark }, "missing-mark", /no mark price for ETH/);
  for (const reason of ["missing", "delisted", "not-listed", "something new", undefined]) {
    refused({ mark: gapOf(reason as MarkGap) }, "missing-mark", /no mark price for ETH/);
  }
});

test("a mark of another network, or of none, is refused", () => {
  const { network: _, ...unnamed } = markOf("3001");
  refused({ mark: unnamed }, "network-not-allowed", /mark price of a preview must name the testnet/);
  // A spread copies only own fields, so a network that is merely inherited does not count.
  refused({ mark: Object.assign(Object.create({ network: "testnet" }), unnamed) }, "network-not-allowed", /must name the testnet/);
  for (const network of ["mainnet", "Testnet", "testnet ", "devnet", "", null, undefined, ["testnet"], true]) {
    refused({ mark: { ...markOf("3001"), network } }, "network-not-allowed", /must name the testnet/);
    // Also when the other network has no usable mark. Its gap says nothing about the testnet market.
    for (const reason of ["stale", "missing", "no-snapshot"] as const) {
      refused({ mark: { ...gapOf(reason), network } }, "network-not-allowed", /must name the testnet/);
    }
    refused({ mark: { ...markOf("3001", "ETH", NOW - 86_400_000), network } }, "network-not-allowed", /must name the testnet/);
  }
  assert.equal(previewHyperliquidOrder(draft({ mark: markOf("3001") }), NOW).network, "testnet");
});

const BTC = { coin: "BTC", sizeDecimals: 5 } as const;
/** An order of 0.001 BTC. */
const btc = (side: "buy" | "sell", limitPrice: string, mark = "50000") =>
  ({ market: BTC, side, size: "0.001", limitPrice, mark: markOf(mark, "BTC") });

test("a buy is accepted up to twice the mark and refused above it", () => {
  const top = previewHyperliquidOrder(draft(btc("buy", "100000")), NOW);
  assert.equal(top.markDistanceBps, "10000");
  assert.match(describeHyperliquidPreview(top, NOW), /Mark price: 50000 USDC \(limit price: \+10000 bps, above it\), fresh\.$/);
  refused(btc("buy", "100001"), "price-too-far", /^a buy at 100001 USDC is above 2 times the mark price of 50000 USDC$/);
  refused(btc("buy", "5000000"), "price-too-far", /above 2 times the mark/);
  // The bound is exact. It does not move by the last digit of a mark with a fraction.
  assert.equal(previewHyperliquidOrder(draft(btc("buy", "100000", "50000.000001")), NOW).markDistanceBps, "10000");
  refused(btc("buy", "100000", "49999.999999"), "price-too-far", /above 2 times the mark price of 49999\.999999 USDC/);
  const tiny = (limitPrice: string) => ({ market: { coin: "ETH", sizeDecimals: 0 }, size: "1", limitPrice, mark: markOf("0.000001") });
  assert.equal(previewHyperliquidOrder(draft(tiny("0.000002")), NOW).markDistanceBps, "10000");
  refused(tiny("0.000003"), "price-too-far", /a buy at 0\.000003 USDC/);
  // An old mark is refused as such. It cannot show that a price is too far away.
  refused({ ...btc("buy", "100001"), mark: markOf("50000", "BTC", NOW - 10_001) }, "stale-quote", /not fresh/);
});

test("the configured multiple moves the bound of a buy", () => {
  assert.deepEqual(HYPERLIQUID_PREVIEW_CONFIG, { maxBuyMarkMultiple: "2" });
  assert.ok(Object.isFrozen(HYPERLIQUID_PREVIEW_CONFIG));
  for (const [maxBuyMarkMultiple, highest, above, bps] of [
    ["1", "50000", "50001", "0"], ["1.5", "75000", "75001", "5000"], ["1.00003", "50001", "50002", "0.2"],
    ["2.0", "100000", "100001", "10000"], ["3", "150000", "150001", "20000"],
  ] as const) {
    const config = { maxBuyMarkMultiple };
    assert.equal(previewHyperliquidOrder(draft(btc("buy", highest)), NOW, config).markDistanceBps, bps);
    refused(btc("buy", above), "price-too-far", new RegExp("above " + Number(maxBuyMarkMultiple) + " times the mark"), NOW, config);
    assert.equal(previewHyperliquidOrder(draft(btc("sell", above)), NOW, config).limitPrice, above);
  }
  // The order itself cannot move it.
  refused({ ...btc("buy", "100001"), maxBuyMarkMultiple: "3", config: { maxBuyMarkMultiple: "3" } }, "price-too-far", /above 2 times/);
});

test("a configured multiple that cannot be right is refused, never replaced by the default", () => {
  const config = (value: unknown) => value as HyperliquidPreviewConfig;
  for (const side of ["buy", "sell"] as const) {
    for (const maxBuyMarkMultiple of ["0.999999", "0", "-2"]) {
      refused(btc(side, "50000"), "invalid-input", /multiple of the mark must be at least 1/, NOW, { maxBuyMarkMultiple });
    }
    for (const value of [2, 2n, Infinity, "Infinity", "1e9", "", " 2", "9".repeat(41), null, undefined]) {
      refused(btc(side, "50000"), "invalid-input", /multiple of the mark must be a plain decimal/, NOW, config({ maxBuyMarkMultiple: value }));
    }
    for (const value of [null, "2", 2]) refused(btc(side, "50000"), "invalid-input", /configuration is missing/, NOW, config(value));
  }
});

test("a sell far below the mark is accepted, and its distance is shown", () => {
  const low = previewHyperliquidOrder(draft(btc("sell", "1")), NOW);
  assert.deepEqual([low.limitPrice, low.markPrice, low.markDistanceBps], ["1", "50000", "-9999.8"]);
  assert.match(describeHyperliquidPreview(low, NOW),
    /^Preview only, .* Sell 0\.001 BTC at 1 USDC or higher\. .* Mark price: 50000 USDC \(limit price: -9999\.8 bps, below it\), fresh\.$/);
  const high = previewHyperliquidOrder(draft(btc("sell", "5000000")), NOW);
  assert.equal(high.markDistanceBps, "990000");
  const same = previewHyperliquidOrder(draft(btc("sell", "50000", "50000.0")), NOW);
  assert.equal(same.markDistanceBps, "0");
  assert.match(describeHyperliquidPreview(same, NOW), /\(limit price: 0 bps, equal to it\), fresh\.$/);
});

test("each gap of the live client is a missing mark, for a buy and for a sell", () => {
  // The type of `gapOf` must accept these reasons, or this file does not compile.
  for (const reason of ["no-snapshot", "refused", "not-followed"] as const) {
    for (const side of ["buy", "sell"]) refused({ side, mark: gapOf(reason) }, "missing-mark", /no mark price for ETH/);
    // A price beside a gap is never used.
    refused({ mark: { ...markOf("3001"), ...gapOf(reason) } }, "missing-mark", /no mark price for ETH/);
  }
});

test("the bound and the distance match integer arithmetic for any prices", () => {
  const cases = fc.record({
    sell: fc.boolean(), limit: fc.bigInt(1n, 99_999n), places: fc.integer({ min: 0, max: 6 }),
    // The mark is near the limit in most cases, so that both sides of the bound occur often.
    mark: fc.oneof(fc.bigInt(1n, 200_000n), fc.bigInt(1n, 10n ** 12n)), multiple: fc.bigInt(100n, 400n),
  });
  const fixed = (digits: bigint, places: number): string => {
    const text = digits.toString().padStart(places + 1, "0");
    return text.slice(0, text.length - places) + (places > 0 ? "." + text.slice(-places) : "");
  };
  const seen = { accepted: 0, refused: 0, below: 0 };
  fc.assert(fc.property(cases, ({ sell, limit, places, mark, multiple }) => {
    const order = draft({
      market: { coin: "ETH", sizeDecimals: 0 }, side: sell ? "sell" : "buy", size: "1",
      limitPrice: fixed(limit, places), mark: markOf(fixed(mark, places)),
    });
    const show = () => previewHyperliquidOrder(order, NOW, { maxBuyMarkMultiple: fixed(multiple, 2) }).markDistanceBps;
    if (!sell && limit * 100n > mark * multiple) {
      seen.refused += 1;
      assert.throws(show, (error: unknown) => error instanceof HyperliquidPreviewError && error.reason === "price-too-far");
      return;
    }
    const match = /^(-?)([0-9]+)(?:\.([0-9]{1,2}))?$/.exec(show());
    assert.ok(match !== null && match[3]?.endsWith("0") !== true);
    const hundredths = BigInt(match[2] + (match[3] ?? "").padEnd(2, "0")), gap = limit - mark;
    seen[gap < 0n ? "below" : "accepted"] += 1;
    assert.equal(match[1], gap < 0n ? "-" : "");
    // Never shown smaller than it is, and never a hundredth of a bps larger.
    const exact = (gap < 0n ? -gap : gap) * 1_000_000n, shown = hundredths * mark;
    assert.ok(shown >= exact && shown - exact < mark, limit + " / " + mark);
  }), { numRuns: 1_000, seed: 20270101 });
  for (const [kind, count] of Object.entries(seen)) assert.ok(count > 50, kind + " " + count);
});

test("the package root exports the preview", () => {
  assert.equal(packageRoot.previewHyperliquidOrder, previewHyperliquidOrder);
  assert.equal(packageRoot.describeHyperliquidPreview, describeHyperliquidPreview);
  assert.equal(packageRoot.isHyperliquidPreviewFresh, isHyperliquidPreviewFresh);
  assert.equal(packageRoot.HyperliquidPreviewError, HyperliquidPreviewError);
  assert.equal(packageRoot.HYPERLIQUID_PREVIEW_CONFIG, HYPERLIQUID_PREVIEW_CONFIG);
});

test("a stale quote and a quote from the future are refused", () => {
  const at = (ageMs: number) => ({ mark: markOf("3001", "ETH", NOW - ageMs) });
  for (const ageMs of [10_000, 0, -2_000]) assert.equal(previewHyperliquidOrder(draft(at(ageMs)), NOW).quotedAtMs, NOW - ageMs);
  for (const ageMs of [10_001, 86_400_000, -2_001]) refused(at(ageMs), "stale-quote", /mark price of ETH is not fresh/);
  for (const reason of ["stale", "clock-skew"] as const) {
    refused({ mark: gapOf(reason) }, "stale-quote", /mark price of ETH is not fresh/);
  }
  for (const receivedAtMs of [undefined, null, NaN, Infinity, 0, -1, NOW - 0.5, String(NOW)]) {
    refused({ mark: { ...markOf("3001"), receivedAtMs } }, "invalid-input", /no valid time/);
  }
  for (const nowMs of [NaN, Infinity, 0, NOW + 0.5, String(NOW) as unknown as number]) refused({}, "invalid-input", /current time/, nowMs);
});

test("a preview on screen stops being fresh with its mark", () => {
  const preview = previewHyperliquidOrder(draft(), NOW);
  assert.equal(isHyperliquidPreviewFresh(preview, preview.freshUntilMs), true);
  assert.equal(isHyperliquidPreviewFresh(preview, preview.freshUntilMs + 1), false);
  assert.equal(isHyperliquidPreviewFresh(preview, preview.quotedAtMs - 2_001), false);
  for (const nowMs of [NaN, Infinity, undefined as unknown as number]) assert.equal(isHyperliquidPreviewFresh(preview, nowMs), false);
  assert.match(describeHyperliquidPreview(preview, preview.freshUntilMs), /3001\.27 USDC \(limit price: -2\.57 bps, below it\), fresh\.$/);
  assert.match(describeHyperliquidPreview(preview, preview.freshUntilMs + 1), /3001\.27 USDC \(limit price: -2\.57 bps, below it\), no longer fresh\. Get a new preview\.$/);
});

test("prices and sizes follow the venue's tick and lot rules and are never rounded", () => {
  const shown = (sizeDecimals: number, limitPrice: string, size = "1") => {
    const order = draft({ market: { coin: "ETH", sizeDecimals }, limitPrice, size, mark: markOf("123456") });
    const preview = previewHyperliquidOrder(order, NOW);
    return [preview.limitPrice, preview.size];
  };
  // The examples of the venue's page on tick and lot size.
  assert.deepEqual(shown(0, "1234.5"), ["1234.5", "1"]);
  assert.deepEqual(shown(0, "123456"), ["123456", "1"]);
  assert.deepEqual(shown(0, "0.001234"), ["0.001234", "1"]);
  assert.deepEqual(shown(1, "0.01234"), ["0.01234", "1"]);
  assert.deepEqual(shown(3, "10", "1.001"), ["10", "1.001"]);
  for (const [sizeDecimals, limitPrice] of [[0, "1234.56"], [0, "12345.6"], [0, "0.0012345"], [1, "0.012345"], [6, "1.5"]] as const) {
    refused({ market: { coin: "ETH", sizeDecimals }, limitPrice, size: "1" }, "price-too-precise", /at most 5 significant digits/);
  }
  refused({ market: { coin: "ETH", sizeDecimals: 3 }, size: "1.0001" }, "size-too-precise", /at most 3 decimals/);
  // Trailing zeros carry no precision.
  assert.deepEqual(shown(4, "3000.500000", "1.50000000"), ["3000.5", "1.5"]);
  assert.deepEqual(shown(6, "100.0", "10"), ["100", "10"]);
});

test("an unread venue fee stays unknown, never zero", () => {
  for (const status of ["unknown", "unavailable"] as const) {
    const preview = previewHyperliquidOrder(draft({ feeRates: { status, reason: "no account selected" } }), NOW);
    assert.deepEqual(preview.venueFee, { status, reason: "no account selected" });
    assert.match(describeHyperliquidPreview(preview, NOW), new RegExp("Venue fee: " + status + " \\(no account selected\\)\\. Bark fee: 0 USDC"));
  }
  for (const feeRates of [undefined, null, {}, { status: "unknown" }, { status: "unknown", reason: " " }, { status: "configured" }]) {
    refused({ feeRates }, "invalid-input", /fee/);
  }
});

test("fee rates that cannot be right are refused", () => {
  const cases: readonly [Partial<Record<keyof Extract<HyperliquidFeeRates, { status: "observed" }>, unknown>>, RegExp][] = [
    // The highest and lowest percentages of the venue's fee page, passed as fractions.
    [{ takerRate: "0.045" }, /taker rate must be a fraction below 0\.01/],
    [{ takerRate: "0.0144" }, /taker rate must be a fraction below 0\.01/],
    [{ takerRate: "0.01" }, /taker rate must be a fraction below 0\.01/],
    [{ makerRate: "-0.01" }, /maker rate must be a fraction below 0\.01/],
    [{ takerRate: "-0.00001" }, /taker rate cannot be negative/],
    [{ takerRate: 0.00045 }, /taker rate must be a plain decimal/],
    [{ makerRate: undefined }, /maker rate must be a plain decimal/],
    [{ referralDiscount: undefined }, /referral discount must be a plain decimal/],
    [{ referralDiscount: "1.01" }, /referral discount must be from 0 to 1/],
    [{ referralDiscount: "-0.04" }, /referral discount must be from 0 to 1/],
  ];
  for (const [change, message] of cases) refused({ feeRates: { ...BASE_RATES, ...change } }, "invalid-input", message);
});

test("Bark's fee is zero whatever a caller adds", () => {
  const extra = { barkFeeBps: 5n, builder: { b: "0x00", f: 10 }, feeRates: { ...BASE_RATES, builderFee: "1" } };
  assert.deepEqual(previewHyperliquidOrder(draft(extra as Partial<HyperliquidOrderDraft>), NOW), previewHyperliquidOrder(draft(), NOW));
});

test("other networks, other markets and malformed orders are refused", () => {
  for (const network of ["mainnet", "Testnet", undefined]) refused({ network }, "network-not-allowed", /testnet only/);
  for (const side of ["long", "BUY", undefined, ["buy"]]) refused({ side }, "invalid-input", /buy or sell/);
  for (const coin of ["", "@107", "PURR/USDC", "dex:COIN", "#10", "ETH\n", undefined, ["ETH"]]) {
    refused({ market: { coin, sizeDecimals: 4 } }, "invalid-input", /perpetual coin name/);
  }
  for (const sizeDecimals of [-1, 7, 1.5, NaN, "4", undefined]) refused({ market: { coin: "ETH", sizeDecimals } }, "invalid-input", /size decimals/);
  refused({ market: undefined }, "invalid-input", /market is missing/);
  refused({ mark: markOf("60000", "BTC") }, "invalid-input", /another coin/);
  refused({ mark: { ...markOf("3000"), state: "configured" } }, "invalid-input", /unrecognised state/);
  refused({ mark: "3000" }, "invalid-input", /mark price is missing/);
  for (const text of ["", " 1", "1 ", "1\n", "+1", "01", ".5", "1.", "1e3", "1,5", "0x1", "NaN", "\u0661", "1".repeat(41), 1, 1n, ["1"], null, undefined]) {
    refused({ size: text }, "invalid-input", /size must be a plain decimal/);
    refused({ limitPrice: text }, "invalid-input", /limit price must be a plain decimal/);
    refused({ mark: { ...markOf("1"), price: text } }, "invalid-input", /mark price must be a plain decimal/);
  }
  for (const order of [undefined, null, "order"]) {
    assert.throws(() => previewHyperliquidOrder(order as unknown as HyperliquidOrderDraft, NOW), HyperliquidPreviewError);
  }
});

test("a preview uses no network and no clock, and reads each input once", (t) => {
  const fetched = t.mock.method(globalThis, "fetch", () => { throw new Error("network used"); });
  const clock = t.mock.method(Date, "now", () => { throw new Error("clock used"); });
  // A field that is read twice could change between its check and its use.
  const reads: string[] = [];
  const counted = <T extends object>(name: string, value: T): T => new Proxy(value, {
    get(target, key) { reads.push(name + "." + String(key)); return Reflect.get(target, key); },
  });
  const { market, mark, feeRates, ...rest } = draft();
  const order = counted("order", {
    ...rest, market: counted("market", market), mark: counted("mark", mark), feeRates: counted("rates", feeRates),
  });
  const config = counted("config", { maxBuyMarkMultiple: "2" });
  assert.deepEqual(previewHyperliquidOrder(order, NOW, config), previewHyperliquidOrder(draft(), NOW));
  assert.deepEqual(reads.sort(), [
    "config.maxBuyMarkMultiple", "mark.coin", "mark.network", "mark.price", "mark.receivedAtMs", "mark.state", "market.coin", "market.sizeDecimals",
    "order.feeRates", "order.limitPrice", "order.mark", "order.market", "order.network", "order.side", "order.size",
    "rates.makerRate", "rates.referralDiscount", "rates.status", "rates.takerRate",
  ]);
  assert.deepEqual([fetched.mock.callCount(), clock.mock.callCount()], [0, 0]);
});

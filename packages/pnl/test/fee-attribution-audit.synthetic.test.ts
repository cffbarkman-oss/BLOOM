import assert from "node:assert/strict";
import { test } from "node:test";
import { computePosition, PnlError, portfolio } from "../src/pnl.js";
import { BARK_FEE_BPS, periodFees, positionFees, type FeeAmount, type FeeTotal } from "../src/fee-breakdown.js";
import {
  summarizePnlFeeAttribution,
  type PnlFeeAttributionFill, type PnlFeeAttributionInput, type PnlFeeAttributionSummary,
} from "../src/fee-attribution-audit.js";

// Synthetic fixtures only: no recorded transaction, no key, no network call.
const SOL = "So11111111111111111111111111111111111111112";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const WALLET = "audit-wallet";
const ALPHA = "mint-alpha";
const BETA = "mint-beta";
const GAMMA = "mint-gamma";

const known = (amount: bigint): FeeAmount => ({ status: "known", amount });
const unknown = (reason: string): FeeAmount => ({ status: "unknown", reason });
const complete = (amount: bigint): FeeTotal => ({ status: "complete", amount });
const incomplete = (knownAmount: bigint, count: number): FeeTotal => ({ status: "incomplete", knownAmount, unknown: count });

function fill(id: string, patch: Partial<PnlFeeAttributionFill> = {}): PnlFeeAttributionFill {
  return {
    id, wallet: WALLET, mint: ALPHA, side: "buy", baseSize: 1_000n, quoteSize: 1_000_000n,
    quoteMint: SOL, quoteDecimals: 9, at: 100, slot: 10, signature: "sig-" + id,
    fees: { network: known(5_000n), priority: known(0n), venue: known(10_000n) },
    ...patch,
  };
}

function fees(network: FeeAmount, priority: FeeAmount, venue: FeeAmount, bark?: unknown): PnlFeeAttributionFill["fees"] {
  return bark === undefined ? { network, priority, venue } : { network, priority, venue, bark: bark as FeeAmount };
}

const NO_BARK_OBSERVED = (fills: number) => ({
  bps: 0, amount: 0n, notStated: fills, statedZero: 0, statedUnknown: 0, statedCharged: 0, chargedAmount: 0n, statedInvalid: 0,
});

/** One position: two buys and a partial sell, every fee observed. */
function singlePosition(barks: { buy1?: unknown; buy2?: unknown; sell?: unknown } = {}): PnlFeeAttributionFill[] {
  return [
    fill("buy-1", { fees: fees(known(5_000n), known(20_000n), known(2_500n), barks.buy1) }),
    fill("buy-2", { slot: 20, at: 200, baseSize: 3_000n, quoteSize: 4_500_000n,
      fees: fees(known(5_000n), known(0n), known(11_250n), barks.buy2) }),
    fill("sell-1", { side: "sell", slot: 30, at: 300, baseSize: 2_000n, quoteSize: 3_000_000n,
      fees: fees(known(5_000n), known(1_234n), known(7_500n), barks.sell) }),
  ];
}

const SINGLE_PRICES = { [ALPHA]: { numerator: 4_801n, denominator: 3n } };

/** Three mints; one swap transaction sells ALPHA and buys BETA, so both positions hold its fees. */
function multiAsset(): PnlFeeAttributionFill[] {
  return [
    fill("a-buy", { baseSize: 1_000n, quoteSize: 2_000_000n, fees: fees(known(5_000n), known(10_000n), known(5_000n)) }),
    fill("swap-sell", { side: "sell", slot: 30, at: 300, signature: "sig-swap", baseSize: 1_000n, quoteSize: 2_600_000n,
      fees: fees(known(5_000n), known(40_000n), known(6_500n)) }),
    fill("swap-buy", { mint: BETA, slot: 30, at: 300, signature: "sig-swap", baseSize: 50_000n, quoteSize: 2_500_000n,
      fees: fees(known(5_000n), known(40_000n), known(6_250n)) }),
    fill("g-buy", { mint: GAMMA, slot: 40, at: 400, baseSize: 10n, quoteSize: 300_000n,
      fees: fees(known(5_000n), known(0n), known(750n)) }),
    // Another wallet in the same transaction, stating a different fee: it is not this wallet's to count.
    fill("intruder", { wallet: "someone-else", signature: "sig-swap", fees: fees(known(9_999n), known(1n), known(1n)) }),
  ];
}

const MULTI_PRICES = {
  [ALPHA]: { numerator: 3n, denominator: 1n },
  [BETA]: { numerator: 60n, denominator: 1n },
  [GAMMA]: { numerator: 29_000n, denominator: 1n },
  // Not a mint of this wallet, so it is never read, even though its denominator is 0.
  "mint-elsewhere": { numerator: 1n, denominator: 0n },
};

function audit(fills: PnlFeeAttributionFill[], prices?: PnlFeeAttributionInput["prices"]): PnlFeeAttributionSummary {
  return summarizePnlFeeAttribution(prices === undefined ? { fills, wallet: WALLET } : { fills, wallet: WALLET, prices });
}

function refused(run: () => unknown, message: RegExp): void {
  assert.throws(run, (error: unknown) => error instanceof PnlError && message.test(error.message));
}

test("a wallet without fills is no-fills, not reconciled, with every total at exactly zero", () => {
  for (const fills of [[], [fill("other", { wallet: "someone-else" })]]) {
    assert.deepEqual(audit(fills), {
      purpose: "reporting-only", wallet: WALLET, status: "no-fills", anomalies: [], gaps: [], fillCount: 0, quote: null,
      bark: NO_BARK_OBSERVED(0), positions: [], realizedPnl: 0n, unrealizedPnl: { status: "complete", amount: 0n },
      unvalued: [],
      fees: { transactionCount: 0, network: complete(0n), priority: complete(0n), venue: [], totalLamports: complete(0n), complete: true },
      repeatedAcrossPositions: { transactions: 0, network: complete(0n), priority: complete(0n) },
    });
  }
});

test("one fully observed SOL position reconciles to exact FIFO, valuation and fee figures", () => {
  // Selling 2,000 releases lot 1 at 1,000,000 and a third of lot 2 at 1,500,000, so realized is 500,000.
  // The 2,000 held are worth floor(2,000 * 4,801 / 3) = 3,200,666 against a 3,000,000 cost basis.
  assert.deepEqual(audit(singlePosition(), SINGLE_PRICES), {
    purpose: "reporting-only", wallet: WALLET, status: "reconciled", anomalies: [], gaps: [], fillCount: 3,
    quote: { mint: SOL, decimals: 9 }, bark: NO_BARK_OBSERVED(3),
    positions: [{
      mint: ALPHA, fillCount: 3, baseHeld: 2_000n, costBasis: 3_000_000n, realizedPnl: 500_000n,
      valuation: { status: "valued", marketValue: 3_200_666n, unrealizedPnl: 200_666n },
      oversold: false, orderUnknown: false, sharedTransactions: 0,
      fees: {
        transactionCount: 3, network: complete(15_000n), priority: complete(21_234n),
        venue: [{ quoteMint: SOL, quoteDecimals: 9, fillCount: 3, total: complete(21_250n) }],
        totalLamports: complete(57_484n), complete: true,
      },
    }],
    realizedPnl: 500_000n, unrealizedPnl: { status: "complete", amount: 200_666n }, unvalued: [],
    fees: {
      transactionCount: 3, network: complete(15_000n), priority: complete(21_234n),
      venue: [{ quoteMint: SOL, quoteDecimals: 9, fillCount: 3, total: complete(21_250n) }],
      totalLamports: complete(57_484n), complete: true,
    },
    repeatedAcrossPositions: { transactions: 0, network: complete(0n), priority: complete(0n) },
  });
});

test("a multi-asset portfolio counts a shared swap once for the wallet and states the repeated part", () => {
  const summary = audit(multiAsset(), MULTI_PRICES);
  assert.equal(summary.status, "reconciled");
  assert.deepEqual(summary.anomalies, []);
  assert.deepEqual(summary.gaps, []);
  assert.equal(summary.fillCount, 4);
  assert.deepEqual(summary.positions.map((p) => [p.mint, p.fillCount, p.baseHeld, p.costBasis, p.realizedPnl, p.sharedTransactions]), [
    [ALPHA, 2, 0n, 0n, 600_000n, 1],
    [BETA, 1, 50_000n, 2_500_000n, 0n, 1],
    [GAMMA, 1, 10n, 300_000n, 0n, 0],
  ]);
  assert.deepEqual(summary.positions.map((p) => p.valuation), [
    { status: "closed" },
    { status: "valued", marketValue: 3_000_000n, unrealizedPnl: 500_000n },
    { status: "valued", marketValue: 290_000n, unrealizedPnl: -10_000n },
  ]);
  assert.deepEqual(summary.positions.map((p) => [p.fees.transactionCount, p.fees.network, p.fees.priority, p.fees.totalLamports]), [
    [2, complete(10_000n), complete(50_000n), complete(71_500n)],
    [1, complete(5_000n), complete(40_000n), complete(51_250n)],
    [1, complete(5_000n), complete(0n), complete(5_750n)],
  ]);
  assert.equal(summary.realizedPnl, 600_000n);
  assert.deepEqual(summary.unrealizedPnl, { status: "complete", amount: 490_000n });
  assert.deepEqual(summary.fees, {
    transactionCount: 3, network: complete(15_000n), priority: complete(50_000n),
    venue: [{ quoteMint: SOL, quoteDecimals: 9, fillCount: 4, total: complete(18_500n) }],
    totalLamports: complete(83_500n), complete: true,
  });
  assert.deepEqual(summary.repeatedAcrossPositions, { transactions: 1, network: complete(5_000n), priority: complete(40_000n) });
  // The positions' lamport totals exceed the wallet's by exactly the repeated swap fees.
  const positionLamports = summary.positions.reduce((sum, p) => {
    assert.equal(p.fees.totalLamports?.status, "complete");
    return sum + (p.fees.totalLamports as { amount: bigint }).amount;
  }, 0n);
  assert.equal(positionLamports - 83_500n, 5_000n + 40_000n);
});

test("zero-fee verification: stated Bark zeros confirm 0 bps and change no other figure", () => {
  assert.equal(BARK_FEE_BPS, 0);
  const plain = audit(singlePosition(), SINGLE_PRICES);
  const verified = audit(singlePosition({ buy1: known(0n), sell: known(0n) }), SINGLE_PRICES);
  assert.equal(verified.status, "reconciled");
  assert.deepEqual(verified.bark, {
    bps: 0, amount: 0n, notStated: 1, statedZero: 2, statedUnknown: 0, statedCharged: 0, chargedAmount: 0n, statedInvalid: 0,
  });
  assert.deepEqual({ ...verified, bark: plain.bark }, plain);
});

test("a stated Bark fee above zero, even one base unit, is a charged-fee anomaly", () => {
  const summary = audit(singlePosition({ buy2: known(1n), sell: known(30_000n) }), SINGLE_PRICES);
  assert.equal(summary.status, "anomaly");
  assert.deepEqual(summary.anomalies, [
    { code: "bark-fee-charged", subject: "buy-2", detail: "fill states a Bark fee of 1; Bark charges 0" },
    { code: "bark-fee-charged", subject: "sell-1", detail: "fill states a Bark fee of 30000; Bark charges 0" },
  ]);
  assert.deepEqual(summary.bark, {
    bps: 0, amount: 0n, notStated: 1, statedZero: 0, statedUnknown: 0, statedCharged: 2, chargedAmount: 30_001n, statedInvalid: 0,
  });
  // The charge is reported only, and never folded into the venue or lamport totals.
  const plain = audit(singlePosition(), SINGLE_PRICES);
  assert.deepEqual(summary.fees, plain.fees);
  assert.deepEqual(summary.positions, plain.positions);
});

test("a malformed Bark statement is an invalid-fee anomaly, never a zero", () => {
  const malformed: [string, unknown][] = [
    ["a negative amount, which would be a rebate", known(-1n)],
    ["a number amount", { status: "known", amount: 5 }],
    ["a blank reason", { status: "unknown", reason: "  " }],
    ["no reason", { status: "unknown" }],
    ["null", null],
    ["a string", "0"],
    ["an unrecognised status", { status: "zero", amount: 0n }],
  ];
  for (const [label, bark] of malformed) {
    const summary = audit(singlePosition({ buy1: bark }), SINGLE_PRICES);
    assert.equal(summary.status, "anomaly", label);
    assert.deepEqual(summary.anomalies, [
      { code: "bark-fee-invalid", subject: "buy-1", detail: "stated Bark fee is malformed" },
    ], label);
    assert.equal(summary.bark.statedInvalid, 1, label);
    assert.equal(summary.bark.statedZero, 0, label);
  }
});

test("an unknown Bark observation is only a gap, so the audit stays incomplete", () => {
  const summary = audit(singlePosition({ buy1: unknown("no Bark transfer was decoded") }), SINGLE_PRICES);
  assert.equal(summary.status, "incomplete");
  assert.deepEqual(summary.anomalies, []);
  assert.deepEqual(summary.gaps, [{ code: "bark-fee-unknown", subject: "buy-1" }]);
  assert.equal(summary.bark.statedUnknown, 1);
  // An anomaly outranks a gap, and the gap is still listed.
  const both = audit(singlePosition({ buy1: unknown("no Bark transfer was decoded"), sell: known(7n) }), SINGLE_PRICES);
  assert.equal(both.status, "anomaly");
  assert.deepEqual(both.gaps, [{ code: "bark-fee-unknown", subject: "buy-1" }]);
  assert.deepEqual(both.anomalies.map((a) => a.code), ["bark-fee-charged"]);
});

test("unknown fees, an unpriced holding, an oversold sell and an unknown order each leave a gap", () => {
  const fills = [
    fill("a-1", { fees: fees(known(5_000n), known(0n), unknown("venue fee not in the event")) }),
    fill("a-2", { slot: 20, at: 200, signature: undefined, quoteSize: 1_100_000n,
      fees: fees(unknown("no signature"), unknown("no signature"), known(2_750n)) }),
    fill("b-1", { mint: BETA, fees: fees(known(5_000n), known(0n), known(2_500n)) }),
    fill("b-2", { mint: BETA, side: "sell", slot: 20, at: 200, baseSize: 1_500n, quoteSize: 1_800_000n,
      fees: fees(known(5_000n), known(0n), known(4_500n)) }),
    fill("g-1", { mint: GAMMA, slot: undefined, at: 500, baseSize: 10n, quoteSize: 100_000n, fees: fees(known(5_000n), known(0n), known(250n)) }),
    fill("g-2", { mint: GAMMA, slot: undefined, at: 500, baseSize: 20n, quoteSize: 200_000n, fees: fees(known(5_000n), known(0n), known(500n)) }),
  ];
  const prices = { [GAMMA]: { numerator: 10_000n, denominator: 1n } };
  const summary = audit(fills, prices);
  assert.equal(summary.status, "incomplete");
  assert.deepEqual(summary.anomalies, []);
  assert.deepEqual(summary.gaps, [
    { code: "fee-unknown", subject: ALPHA },
    { code: "unvalued", subject: ALPHA },
    { code: "oversold", subject: BETA },
    { code: "order-unknown", subject: GAMMA },
  ]);
  // The oversold sell credits only the 1,000 units held: 1,800,000 * 1,000 / 1,500 - 1,000,000.
  assert.equal(summary.realizedPnl, 200_000n);
  assert.deepEqual(summary.unvalued, [ALPHA]);
  assert.deepEqual(summary.unrealizedPnl, { status: "incomplete", valuedAmount: 0n, unvalued: 1 });
  assert.deepEqual(summary.positions.map((p) => p.valuation.status), ["unvalued", "closed", "valued"]);
  assert.deepEqual(summary.positions[0]!.fees, {
    transactionCount: 2, network: incomplete(5_000n, 1), priority: incomplete(0n, 1),
    venue: [{ quoteMint: SOL, quoteDecimals: 9, fillCount: 2, total: incomplete(2_750n, 1) }],
    totalLamports: incomplete(7_750n, 3), complete: false,
  });
  assert.deepEqual(summary.fees, {
    transactionCount: 6, network: incomplete(25_000n, 1), priority: incomplete(0n, 1),
    venue: [{ quoteMint: SOL, quoteDecimals: 9, fillCount: 6, total: incomplete(10_500n, 1) }],
    totalLamports: incomplete(35_500n, 3), complete: false,
  });
  // A price for the holding removes only its gap: 2,000 held at 1,200 against a 2,100,000 cost.
  const priced = audit(fills, { ...prices, [ALPHA]: { numerator: 1_200n, denominator: 1n } });
  assert.equal(priced.status, "incomplete");
  assert.deepEqual(priced.gaps.map((g) => g.code), ["fee-unknown", "oversold", "order-unknown"]);
  assert.deepEqual(priced.unrealizedPnl, { status: "complete", amount: 300_000n });
});

test("a fill that the wallet total leaves out is flagged as unbalanced attribution", () => {
  // periodFees takes [0, Number.MAX_VALUE), so a fill timed at Number.MAX_VALUE is counted in its position only.
  const summary = audit([fill("a-1"), fill("late", { mint: BETA, at: Number.MAX_VALUE, slot: 20 })]);
  assert.equal(summary.status, "anomaly");
  assert.deepEqual(summary.anomalies, [
    { code: "fee-attribution-unbalanced", subject: null, detail: "wallet fee total differs from its fills on fillCount" },
  ]);
  assert.deepEqual(summary.positions.map((p) => p.fillCount), [1, 1]);
  assert.equal(summary.fees.transactionCount, 1);
});

test("bad input is refused with a PnlError, never summed", () => {
  const sol = fill("a-1");
  refused(() => summarizePnlFeeAttribution(null as unknown as PnlFeeAttributionInput), /audit input must be an object/);
  refused(() => summarizePnlFeeAttribution({ fills: [sol], wallet: "" }), /audit wallet must be a non-empty string/);
  refused(() => summarizePnlFeeAttribution({ fills: "a-1" as unknown as PnlFeeAttributionFill[], wallet: WALLET }), /fills must be an array/);
  refused(() => audit([sol, null as unknown as PnlFeeAttributionFill]), /fill must be an object/);
  refused(() => audit([fill("m", { mint: "" })]), /mint must be a non-empty string/);
  refused(() => audit([sol, fill("u", { mint: BETA, quoteMint: USDC, quoteDecimals: 6 })]), /more than one quote denomination/);
  refused(() => audit([fill("v", { fees: { network: known(1n), priority: known(0n) } as PnlFeeAttributionFill["fees"] })]),
    /venue fee must be known/);
  refused(() => audit([sol, fill("a-1", { mint: BETA })]), /appears more than once/);
  refused(() => audit([sol, fill("b-1", { mint: BETA, signature: "sig-a-1", fees: fees(known(6_000n), known(0n), known(1n)) })]),
    /conflicting network fees/);
  refused(() => audit([fill("n", { signature: undefined })]), /without a signature/);
  for (const price of [{ numerator: 1n, denominator: 0n }, { numerator: -1n, denominator: 1n }, { numerator: 5, denominator: 1n }, null]) {
    refused(() => audit([sol], { [ALPHA]: price as unknown as { numerator: bigint; denominator: bigint } }),
      /needs a bigint numerator of 0n or more and a positive bigint denominator/);
  }
  refused(() => audit([sol], [] as unknown as PnlFeeAttributionInput["prices"]), /prices must be an object keyed by mint/);
});

test("the summary is deterministic, independent of input order and leaves its input untouched", () => {
  const fills = multiAsset();
  const before = structuredClone(fills);
  const prices = structuredClone(MULTI_PRICES);
  const first = audit(fills, MULTI_PRICES);
  assert.deepEqual(audit(fills, MULTI_PRICES), first);
  assert.deepEqual(audit([...fills].reverse(), MULTI_PRICES), first);
  assert.deepEqual(fills, before);
  assert.deepEqual(MULTI_PRICES, prices);
});

test("the summary repeats the package's own position, wallet and portfolio figures", () => {
  const fills = multiAsset();
  const summary = audit(fills, MULTI_PRICES);
  const pnl = portfolio(fills, WALLET, MULTI_PRICES);
  assert.equal(summary.realizedPnl, pnl.realizedPnl);
  assert.deepEqual(summary.unvalued, pnl.unvalued);
  for (const position of summary.positions) {
    const reported = positionFees(fills, WALLET, position.mint);
    const { transactionCount, network, priority, venue, totalLamports, complete: whole } = reported;
    assert.deepEqual(position.fees, { transactionCount, network, priority, venue, totalLamports, complete: whole });
    assert.equal(position.sharedTransactions, reported.sharedTransactions);
    const fifo = computePosition(fills, WALLET, position.mint);
    assert.deepEqual([position.baseHeld, position.costBasis, position.realizedPnl], [fifo.baseHeld, fifo.costBasis, fifo.realizedPnl]);
  }
  const wallet = periodFees(fills, WALLET, { start: 0, end: Number.MAX_VALUE });
  assert.deepEqual(summary.fees.venue, wallet.venue);
  assert.deepEqual(summary.fees.totalLamports, wallet.totalLamports);
});

test("mints named like Object.prototype members never pick up an inherited price", () => {
  const fills = [
    fill("c-1", { mint: "constructor" }),
    fill("p-1", { mint: "__proto__", slot: 20, at: 200 }),
  ];
  // An ordinary object, where "constructor" is inherited and the computed key makes "__proto__" an own key.
  const prices: Record<string, { numerator: bigint; denominator: bigint }> = {
    ["__proto__"]: { numerator: 1_100n, denominator: 1n },
  };
  assert.equal(Object.getPrototypeOf(prices), Object.prototype);
  const summary = audit(fills, prices);
  assert.equal(summary.status, "incomplete");
  assert.deepEqual(summary.positions.map((p) => [p.mint, p.valuation]), [
    ["__proto__", { status: "valued", marketValue: 1_100_000n, unrealizedPnl: 100_000n }],
    ["constructor", { status: "unvalued" }],
  ]);
  assert.deepEqual(summary.gaps, [{ code: "unvalued", subject: "constructor" }]);
});

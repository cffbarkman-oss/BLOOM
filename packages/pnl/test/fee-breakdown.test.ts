import assert from "node:assert/strict";
import { describe, test } from "node:test";
import fc from "fast-check";
import { PnlError } from "../src/pnl.js";
import {
  BARK_FEE_BPS, fillFeeBreakdown, periodFees, positionFees,
  type FeeAmount, type FeeFill, type FeeTotal,
} from "../src/fee-breakdown.js";

// Synthetic fixtures only: no recorded transaction, no network call.
const SOL = "So11111111111111111111111111111111111111112";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const WALLET = "paper-wallet";

const known = (amount: bigint): FeeAmount => ({ status: "known", amount });
const unknown = (reason: string): FeeAmount => ({ status: "unknown", reason });

function fill(id: string, patch: Partial<FeeFill> = {}): FeeFill {
  return {
    id, wallet: WALLET, mint: "synthetic-mint", side: "buy", baseSize: 1_000n, quoteSize: 1_000_000n,
    quoteMint: SOL, quoteDecimals: 9, at: 100, signature: "synthetic-tx-" + id,
    fees: { network: known(5_000n), priority: known(0n), venue: known(10_000n) },
    ...patch,
  };
}

function complete(amount: bigint): FeeTotal {
  return { status: "complete", amount };
}

function incomplete(knownAmount: bigint, unknownCount: number): FeeTotal {
  return { status: "incomplete", knownAmount, unknown: unknownCount };
}

describe("pnl fee breakdown", () => {
  test("a fill keeps its observed components and shows Bark at 0 bps and 0", () => {
    const line = fillFeeBreakdown(fill("a", {
      fees: { network: known(5_000n), priority: known(42_000n), venue: unknown("venue fee not in the event") },
    }));
    assert.deepEqual(line, {
      fillId: "a", signature: "synthetic-tx-a", at: 100, quoteMint: SOL, quoteDecimals: 9,
      network: known(5_000n), priority: known(42_000n), venue: unknown("venue fee not in the event"),
      bark: { bps: 0, amount: 0n },
    });
    assert.equal(BARK_FEE_BPS, 0);
  });

  test("the native SOL quote establishes 9 decimals when none are stated", () => {
    assert.equal(fillFeeBreakdown(fill("a", { quoteDecimals: undefined })).quoteDecimals, 9);
    assert.equal(fillFeeBreakdown(fill("b", { quoteDecimals: null })).quoteDecimals, 9);
    assert.equal(fillFeeBreakdown(fill("c", { quoteMint: USDC, quoteDecimals: undefined })).quoteDecimals, null);
  });

  test("a fully observed SOL position totals every component in lamports", () => {
    const fills = [
      fill("buy", { fees: { network: known(5_000n), priority: known(20_000n), venue: known(2_500_000n) } }),
      fill("sell", { side: "sell", at: 160, fees: { network: known(5_000n), priority: known(1_234n), venue: known(1_250_000n) } }),
    ];
    const position = positionFees(fills, WALLET, "synthetic-mint");
    assert.equal(position.fillCount, 2);
    assert.equal(position.transactionCount, 2);
    assert.deepEqual(position.network, complete(10_000n));
    assert.deepEqual(position.priority, complete(21_234n));
    assert.deepEqual(position.venue, [{ quoteMint: SOL, quoteDecimals: 9, fillCount: 2, total: complete(3_750_000n) }]);
    assert.deepEqual(position.bark, { bps: 0, amount: 0n });
    assert.deepEqual(position.totalLamports, complete(3_781_234n));
    assert.equal(position.complete, true);
    assert.equal(position.sharedTransactions, 0);
    assert.deepEqual(position.breakdown.map((line) => line.fillId), ["buy", "sell"]);
  });

  test("an unknown venue fee leaves the venue and lamport totals incomplete, not zero", () => {
    const fills = [
      fill("a", { fees: { network: known(5_000n), priority: known(7_000n), venue: known(30_000n) } }),
      fill("b", { at: 120, fees: { network: known(5_000n), priority: known(0n), venue: unknown("route fee not reported") } }),
      fill("c", { at: 140, fees: { network: known(5_000n), priority: known(3_000n), venue: known(10_000n) } }),
    ];
    const position = positionFees(fills, WALLET, "synthetic-mint");
    assert.deepEqual(position.network, complete(15_000n));
    assert.deepEqual(position.priority, complete(10_000n));
    assert.deepEqual(position.venue[0]!.total, incomplete(40_000n, 1));
    assert.deepEqual(position.totalLamports, incomplete(65_000n, 1));
    assert.equal(position.complete, false);
    // An incomplete total has no `amount`, so a reader cannot take the known part for the whole fee.
    assert.equal("amount" in position.venue[0]!.total, false);
    assert.equal("amount" in position.totalLamports!, false);
    assert.deepEqual(position.breakdown[1]!.venue, unknown("route fee not reported"));
  });

  test("unknown network and priority fees are counted per transaction", () => {
    const fills = [
      fill("a", { fees: { network: unknown("meta missing"), priority: unknown("meta missing"), venue: known(1n) } }),
      fill("b", { signature: "synthetic-tx-a", fees: { network: unknown("meta missing"), priority: unknown("meta missing"), venue: known(2n) } }),
      fill("c", { fees: { network: known(5_000n), priority: unknown("compute budget unread"), venue: known(3n) } }),
    ];
    const position = positionFees(fills, WALLET, "synthetic-mint");
    assert.equal(position.transactionCount, 2);
    assert.deepEqual(position.network, incomplete(5_000n, 1));
    assert.deepEqual(position.priority, incomplete(0n, 2));
    assert.deepEqual(position.venue[0]!.total, complete(6n));
    assert.deepEqual(position.totalLamports, incomplete(5_006n, 3));
    assert.equal(position.complete, false);
  });

  test("fills that share a signature pay the network and priority fee once", () => {
    const shared = { network: known(5_000n), priority: known(80_000n) };
    const fills = [
      fill("first", { signature: "synthetic-tx-bundle", fees: { ...shared, venue: known(11n) } }),
      fill("second", { signature: "synthetic-tx-bundle", fees: { ...shared, venue: known(13n) } }),
    ];
    const position = positionFees(fills, WALLET, "synthetic-mint");
    assert.equal(position.fillCount, 2);
    assert.equal(position.transactionCount, 1);
    assert.deepEqual(position.network, complete(5_000n));
    assert.deepEqual(position.priority, complete(80_000n));
    assert.deepEqual(position.venue[0]!.total, complete(24n));
    assert.deepEqual(position.totalLamports, complete(85_024n));
  });

  test("a known transaction fee wins over an unknown one for the same signature, in either order", () => {
    const withFee = fill("with", { signature: "synthetic-tx-x", fees: { network: known(5_000n), priority: known(9n), venue: known(0n) } });
    const without = fill("without", { signature: "synthetic-tx-x", fees: { network: unknown("other source"), priority: unknown("other source"), venue: known(0n) } });
    for (const fills of [[withFee, without], [without, withFee]]) {
      const position = positionFees(fills, WALLET, "synthetic-mint");
      assert.deepEqual(position.network, complete(5_000n));
      assert.deepEqual(position.priority, complete(9n));
      assert.equal(position.complete, true);
    }
  });

  test("two different known fees for one transaction are refused", () => {
    const a = fill("a", { signature: "synthetic-tx-x" });
    const b = fill("b", { signature: "synthetic-tx-x", fees: { network: known(5_000n), priority: known(1n), venue: known(0n) } });
    assert.throws(() => positionFees([a, b], WALLET, "synthetic-mint"),
      (error: unknown) => error instanceof PnlError && /conflicting priority fees: 0 and 1/.test(error.message));
    assert.throws(() => periodFees([b, a], WALLET, { start: 0, end: 1_000 }), /conflicting priority fees: 1 and 0/);
  });

  test("a known transaction fee needs a signature, and an unsigned unknown one counts alone", () => {
    assert.throws(() => fillFeeBreakdown(fill("a", { signature: undefined })), /without a signature/);
    assert.throws(() => fillFeeBreakdown(fill("a", {
      signature: "", fees: { network: unknown("meta missing"), priority: known(0n), venue: known(0n) },
    })), /without a signature/);
    const unsigned = { network: unknown("legacy fill"), priority: unknown("legacy fill"), venue: known(7n) };
    const position = positionFees([
      fill("a", { signature: undefined, fees: unsigned }),
      fill("b", { signature: undefined, fees: unsigned }),
    ], WALLET, "synthetic-mint");
    assert.equal(position.transactionCount, 2);
    assert.deepEqual(position.network, incomplete(0n, 2));
    assert.deepEqual(position.venue[0]!.total, complete(14n));
    assert.equal(position.breakdown[0]!.signature, null);
  });

  test("a transaction touching two positions counts in each and once per period", () => {
    const fees = { network: known(5_000n), priority: known(1_000n), venue: known(100n) };
    const fills = [
      fill("x", { mint: "mint-x", signature: "synthetic-tx-both", fees }),
      fill("y", { mint: "mint-y", signature: "synthetic-tx-both", fees }),
      fill("y-again", { mint: "mint-y", signature: "synthetic-tx-both", fees }),
      fill("y2", { mint: "mint-y", fees }),
      fill("elsewhere", { wallet: "someone-else", mint: "mint-x", signature: "synthetic-tx-y2", fees }),
    ];
    const x = positionFees(fills, WALLET, "mint-x");
    const y = positionFees(fills, WALLET, "mint-y");
    assert.deepEqual(x.network, complete(5_000n));
    assert.equal(x.sharedTransactions, 1);
    assert.deepEqual(y.network, complete(10_000n));
    assert.deepEqual(y.venue[0]!.total, complete(300n));
    assert.equal(y.sharedTransactions, 1);
    const period = periodFees(fills, WALLET, { start: 0, end: 1_000 });
    assert.equal(period.fillCount, 4);
    assert.equal(period.transactionCount, 2);
    assert.deepEqual(period.network, complete(10_000n));
    assert.deepEqual(period.priority, complete(2_000n));
    assert.deepEqual(period.totalLamports, complete(12_400n));
  });

  test("period totals use a half-open window and group venue fees by quote denomination", () => {
    const fills = [
      fill("before", { at: 99 }),
      fill("sol", { at: 100, fees: { network: known(5_000n), priority: known(2n), venue: known(300n) } }),
      fill("usdc", { at: 150, mint: "other-mint", quoteMint: USDC, quoteDecimals: 6, fees: { network: known(5_000n), priority: known(3n), venue: known(25n) } }),
      fill("usdc-unknown", { at: 199, mint: "other-mint", quoteMint: USDC, quoteDecimals: 6, fees: { network: known(5_000n), priority: known(0n), venue: unknown("not reported") } }),
      fill("at-end", { at: 200 }),
      fill("other-wallet", { wallet: "someone-else", at: 150, signature: undefined, fees: { network: unknown("x"), priority: unknown("x"), venue: unknown("x") } }),
    ];
    const period = periodFees(fills, WALLET, { start: 100, end: 200 });
    assert.equal(period.wallet, WALLET);
    assert.equal(period.start, 100);
    assert.equal(period.end, 200);
    assert.equal(period.fillCount, 3);
    assert.equal(period.transactionCount, 3);
    assert.deepEqual(period.network, complete(15_000n));
    assert.deepEqual(period.priority, complete(5n));
    assert.deepEqual(period.venue, [
      { quoteMint: USDC, quoteDecimals: 6, fillCount: 2, total: incomplete(25n, 1) },
      { quoteMint: SOL, quoteDecimals: 9, fillCount: 1, total: complete(300n) },
    ]);
    // Lamports and USDC units cannot be added: there is no single total.
    assert.equal(period.totalLamports, null);
    assert.equal(period.complete, false);
    assert.deepEqual(period.bark, { bps: 0, amount: 0n });
  });

  test("an unlabelled quote gets its own venue group and is never promoted to SOL", () => {
    const fills = [
      fill("labelled"),
      fill("legacy", { quoteMint: undefined, quoteDecimals: undefined }),
      fill("legacy-9", { quoteMint: undefined, quoteDecimals: 9 }),
    ];
    const position = positionFees(fills, WALLET, "synthetic-mint");
    assert.deepEqual(position.venue.map((group) => [group.quoteMint, group.quoteDecimals, group.fillCount]), [
      [null, null, 1], [null, 9, 1], [SOL, 9, 1],
    ]);
    assert.equal(position.totalLamports, null);
    assert.deepEqual(position.network, complete(15_000n));
  });

  test("an empty scope is complete at zero", () => {
    const position = positionFees([fill("a")], WALLET, "no-such-mint");
    assert.equal(position.fillCount, 0);
    assert.deepEqual(position.venue, []);
    assert.deepEqual(position.totalLamports, complete(0n));
    assert.equal(position.complete, true);
    assert.equal(periodFees([fill("a")], WALLET, { start: 500, end: 600 }).fillCount, 0);
  });

  test("amounts past 2^53 add exactly as integers", () => {
    const big = 2n ** 64n + 1n;
    const fills = [
      fill("a", { fees: { network: known(big), priority: known(big), venue: known(big) } }),
      fill("b", { fees: { network: known(1n), priority: known(2n), venue: known(big - 1n) } }),
    ];
    const position = positionFees(fills, WALLET, "synthetic-mint");
    assert.deepEqual(position.network, complete(big + 1n));
    assert.deepEqual(position.priority, complete(big + 2n));
    assert.deepEqual(position.venue[0]!.total, complete(2n * big - 1n));
    assert.deepEqual(position.totalLamports, complete(4n * big + 2n));
  });

  test("malformed fills and fee records are refused, never read as zero", () => {
    const fees = fill("x").fees;
    const cases: [string, FeeFill, RegExp][] = [
      ["negative venue", fill("a", { fees: { ...fees, venue: known(-1n) } }), /negative venue fee/],
      ["number amount", fill("a", { fees: { ...fees, network: { status: "known", amount: 5000 } as unknown as FeeAmount } }), /network fee must be known/],
      ["blank reason", fill("a", { fees: { ...fees, priority: unknown("  ") } }), /priority fee must be known/],
      ["other status", fill("a", { fees: { ...fees, venue: { status: "zero" } as unknown as FeeAmount } }), /venue fee must be known/],
      ["missing venue", fill("a", { fees: { network: fees.network, priority: fees.priority } as unknown as FeeFill["fees"] }), /venue fee must be known/],
      ["no fee record", fill("a", { fees: undefined as unknown as FeeFill["fees"] }), /no fee record/],
      ["unknown quote", fill("a", { quoteMint: "unknown" }), /unknown quote denomination/],
      ["untrimmed quote", fill("a", { quoteMint: " " + USDC }), /quote mint/],
      ["bad decimals", fill("a", { quoteMint: USDC, quoteDecimals: 6.5 }), /quote decimals/],
      ["SOL decimals", fill("a", { quoteDecimals: 6 }), /native SOL, which has 9 decimals/],
      ["negative time", fill("a", { at: -1 }), /timestamp/],
      ["NaN time", fill("a", { at: Number.NaN }), /timestamp/],
      ["empty id", fill(""), /fill id/],
      ["signature type", fill("a", { signature: 7 as unknown as string }), /signature must be a string/],
    ];
    for (const [name, bad, message] of cases) {
      assert.throws(() => fillFeeBreakdown(bad), (error: unknown) => error instanceof PnlError && message.test(error.message), name);
      assert.throws(() => positionFees([bad], WALLET, "synthetic-mint"), PnlError, name);
      assert.throws(() => periodFees([bad], WALLET, { start: 0, end: 1_000 }), PnlError, name);
    }
  });

  test("a fill id seen twice is refused rather than counted twice", () => {
    assert.throws(() => positionFees([fill("a"), fill("a", { at: 101 })], WALLET, "synthetic-mint"), /appears more than once/);
    assert.throws(() => periodFees([fill("a"), fill("a", { at: 101 })], WALLET, { start: 0, end: 1_000 }), /appears more than once/);
  });

  test("a period checks every fill of the wallet and refuses a bad window", () => {
    // A fill with a broken timestamp is refused, not dropped as if it fell outside the window.
    assert.throws(() => periodFees([fill("a"), fill("b", { at: Number.NaN })], WALLET, { start: 0, end: 50 }), /timestamp/);
    for (const window of [{ start: 10, end: 10 }, { start: 10, end: 5 }, { start: Number.NaN, end: 5 },
      { start: 0, end: Number.POSITIVE_INFINITY }, null]) {
      assert.throws(() => periodFees([fill("a")], WALLET, window as never), /fee window/);
    }
    assert.throws(() => periodFees("fills" as never, WALLET, { start: 0, end: 1 }), /fills must be an array/);
    assert.throws(() => positionFees([null as never], WALLET, "synthetic-mint"), /fill must be an object/);
  });

  test("totals match an independent sum and ignore input order", () => {
    const signatures = ["s1", "s2", "s3", "s4", undefined];
    // Transaction fees are a function of the signature, as on chain, so fills never conflict.
    // s3 has no observed priority fee and s4 no observed network fee.
    const networkFees: Record<string, bigint | undefined> = { s1: 5_000n, s2: 10_000n, s3: 15_000n };
    const priorityFees: Record<string, bigint | undefined> = { s1: 7n, s2: 0n, s4: 2n ** 66n };
    const transactionFee = (table: Record<string, bigint | undefined>, signature: string | undefined): FeeAmount => {
      const amount = signature === undefined ? undefined : table[signature];
      return amount === undefined ? unknown("not observed") : known(amount);
    };
    const arbitraryFill = fc.record({
      signature: fc.constantFrom(...signatures),
      mint: fc.constantFrom("mint-x", "mint-y"),
      usdc: fc.boolean(),
      venue: fc.option(fc.bigInt({ min: 0n, max: 2n ** 70n }), { nil: undefined }),
      at: fc.integer({ min: 0, max: 99 }),
    });
    fc.assert(fc.property(fc.array(arbitraryFill, { maxLength: 12 }), fc.integer({ min: 0, max: 99 }), (specs, cut) => {
      const fills = specs.map((spec, index) => fill("f" + index, {
        mint: spec.mint, at: spec.at, signature: spec.signature,
        quoteMint: spec.usdc ? USDC : SOL, quoteDecimals: spec.usdc ? 6 : 9,
        fees: {
          network: transactionFee(networkFees, spec.signature),
          priority: transactionFee(priorityFees, spec.signature),
          venue: spec.venue === undefined ? unknown("not observed") : known(spec.venue),
        },
      }));
      const window = { start: cut, end: 100 };
      const inWindow = fills.filter((f) => f.at >= cut);

      // Reference model: one network and priority fee per distinct signature, one per unsigned fill.
      let network = 0n, priority = 0n, networkUnknown = 0, priorityUnknown = 0;
      const counted: string[] = [];
      for (const f of inWindow) {
        if (f.signature !== undefined && counted.includes(f.signature)) continue;
        if (f.signature !== undefined) counted.push(f.signature);
        if (f.fees.network.status === "known") network += f.fees.network.amount; else networkUnknown += 1;
        if (f.fees.priority.status === "known") priority += f.fees.priority.amount; else priorityUnknown += 1;
      }
      const total = (amount: bigint, unknownCount: number): FeeTotal =>
        unknownCount === 0 ? complete(amount) : incomplete(amount, unknownCount);

      const period = periodFees(fills, WALLET, window);
      assert.equal(period.fillCount, inWindow.length);
      assert.equal(period.transactionCount, counted.length + inWindow.filter((f) => f.signature === undefined).length);
      assert.deepEqual(period.network, total(network, networkUnknown));
      assert.deepEqual(period.priority, total(priority, priorityUnknown));
      for (const group of period.venue) {
        const members = inWindow.filter((f) => f.quoteMint === group.quoteMint);
        const venueKnown = members.reduce((sum, f) => sum + (f.fees.venue.status === "known" ? f.fees.venue.amount : 0n), 0n);
        assert.equal(group.fillCount, members.length);
        assert.deepEqual(group.total, total(venueKnown, members.filter((f) => f.fees.venue.status === "unknown").length));
      }
      assert.equal(period.venue.reduce((sum, group) => sum + group.fillCount, 0), inWindow.length);
      assert.equal(period.totalLamports === null, inWindow.some((f) => f.quoteMint === USDC));
      assert.equal(period.complete, networkUnknown === 0 && priorityUnknown === 0
        && inWindow.every((f) => f.fees.venue.status === "known"));

      const reversed = [...fills].reverse();
      assert.deepEqual(periodFees(reversed, WALLET, window), period);
      for (const mint of ["mint-x", "mint-y"]) {
        const position = positionFees(fills, WALLET, mint);
        const again = positionFees(reversed, WALLET, mint);
        assert.deepEqual({ ...again, breakdown: [...again.breakdown].reverse() }, position);
      }
    }), { numRuns: 300 });
  });
});

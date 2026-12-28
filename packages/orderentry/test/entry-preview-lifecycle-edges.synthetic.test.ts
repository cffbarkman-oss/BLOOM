import assert from "node:assert/strict";
import { test } from "node:test";
import {
  FeePreviewError, OrderEntry, OrderEntryError, feePreview, preview,
  type FeePreviewInput, type FeePreviewRefusal, type Quote, type VenueFeeInput,
} from "../src/index.js";

const U64_MAX = (1n << 64n) - 1n;
const U128_MAX = (1n << 128n) - 1n;
const quote: Quote = {
  requestId: "synthetic-order",
  expectedOut: 10_000n,
  minOut: 9_975n,
  totalLamports: 5_000n,
  lastValidBlockHeight: U64_MAX - 1n,
  quotedAt: 0,
};

function snapshot(entry: OrderEntry) {
  return { status: entry.getStatus(), quote: entry.getQuote() };
}

function refused(entry: OrderEntry, attempt: () => void) {
  const before = snapshot(entry);
  assert.throws(attempt, OrderEntryError);
  assert.deepEqual(snapshot(entry), before);
}

test("the last valid block and its predecessor both permit signing", () => {
  // The first possible expiry includes height zero. Near u64 max, adjacent heights lose precision as numbers.
  for (const lastValidBlockHeight of [1n, quote.lastValidBlockHeight]) {
    const terms = { ...quote, lastValidBlockHeight };
    for (const height of [lastValidBlockHeight - 1n, lastValidBlockHeight]) {
      const entry = new OrderEntry();
      entry.receiveQuote(terms, entry.requestQuote());
      entry.beginSigning(height, entry.previewQuote());
      assert.deepEqual(snapshot(entry), { status: "signing", quote: terms });
      entry.markSigned();
      assert.deepEqual(snapshot(entry), { status: "signed", quote: terms });
    }
  }
});

test("one block past expiry clears the quote and blocks callbacks", () => {
  for (const lastValidBlockHeight of [1n, quote.lastValidBlockHeight]) {
    const entry = new OrderEntry();
    const expired = entry.requestQuote();
    entry.receiveQuote({ ...quote, lastValidBlockHeight }, expired);
    const now = lastValidBlockHeight + 1n;
    const shown = entry.previewQuote();
    assert.throws(() => entry.beginSigning(now, shown), (error: unknown) => {
      assert.ok(error instanceof OrderEntryError);
      assert.match(error.message, new RegExp(`expired at block ${lastValidBlockHeight}\\b`));
      return true;
    });
    assert.deepEqual(snapshot(entry), { status: "cancelled", quote: null });
    refused(entry, () => entry.beginSigning(lastValidBlockHeight - 1n, shown));
    refused(entry, () => entry.markSigned());
    refused(entry, () => entry.markSubmitted());

    // Even a response with extended validity needs the new generation.
    const renewed = { ...quote, lastValidBlockHeight: now };
    const current = entry.requestQuote();
    refused(entry, () => entry.receiveQuote(renewed, expired));
    entry.receiveQuote(renewed, current);
    entry.beginSigning(now, entry.previewQuote());
    assert.deepEqual(snapshot(entry), { status: "signing", quote: renewed });
  }
});

test("out-of-order calls preserve the pending request and submitted terms", () => {
  const entry = new OrderEntry();
  const last = quote.lastValidBlockHeight;
  assert.deepEqual(snapshot(entry), { status: "idle", quote: null });
  const standalone = preview(quote, quote.expectedOut);
  refused(entry, () => entry.beginSigning(last, standalone));
  refused(entry, () => entry.markSubmitted());

  const generation = entry.requestQuote();
  assert.deepEqual(snapshot(entry), { status: "quoting", quote: null });
  refused(entry, () => entry.requestQuote());
  refused(entry, () => entry.markSubmitted());
  entry.receiveQuote(quote, generation);
  assert.deepEqual(snapshot(entry), { status: "quoted", quote });
  refused(entry, () => entry.markSigned());
  refused(entry, () => entry.markSubmitted());
  const shown = entry.previewQuote();
  refused(entry, () => entry.beginSigning(-1n, shown));

  entry.beginSigning(last, shown);
  refused(entry, () => entry.markSubmitted());
  refused(entry, () => entry.cancel());
  refused(entry, () => entry.beginSigning(last + 1n, shown));
  entry.markSigned();
  refused(entry, () => entry.markSigningDeclined());
  refused(entry, () => entry.cancel());

  entry.markSubmitted();
  assert.deepEqual(snapshot(entry), { status: "submitted", quote });
  refused(entry, () => entry.requestQuote());
  refused(entry, () => entry.receiveQuote({ ...quote, minOut: 1n }, generation));
  refused(entry, () => entry.beginSigning(last + 1n, shown));
  refused(entry, () => entry.markSigned());
  refused(entry, () => entry.markSigningDeclined());
  refused(entry, () => entry.markSubmitted());
  refused(entry, () => entry.cancel());
});

test("cancellation and wallet decline both discard the signable quote", () => {
  for (const decline of [false, true]) {
    const entry = new OrderEntry();
    const generation = entry.requestQuote();
    entry.receiveQuote(quote, generation);
    const shown = entry.previewQuote();
    if (decline) {
      entry.beginSigning(quote.lastValidBlockHeight, shown);
      entry.markSigningDeclined();
    } else {
      entry.cancel();
    }
    assert.deepEqual(snapshot(entry), { status: "cancelled", quote: null });
    refused(entry, () => entry.receiveQuote(quote, generation));
    refused(entry, () => entry.beginSigning(quote.lastValidBlockHeight, shown));
    refused(entry, () => entry.markSigningDeclined());
    refused(entry, () => entry.markSigned());
    refused(entry, () => entry.markSubmitted());
  }
});

test("u64 previews distinguish adjacent units around half loss", () => {
  // Both amounts are odd. Their two middle units straddle exactly 5,000 bps.
  for (const expectedOut of [(1n << 53n) + 1n, U64_MAX]) {
    const half = expectedOut / 2n;
    for (const [minOut, slippageBps] of [
      [expectedOut, 0], [expectedOut - 1n, 1], [half + 1n, 5_000], [half, 5_001], [1n, 10_000],
    ] as const) {
      const terms = { ...quote, expectedOut, minOut, totalLamports: U64_MAX };
      assert.deepEqual(preview(terms, expectedOut), {
        expectedOut, minOut, slippageBps, totalLamports: U64_MAX,
        sentence: `receive about ${expectedOut}, at least ${minOut} (up to ${slippageBps} bps of slippage)` +
          `; wallet needs ${U64_MAX} lamports`,
      });
    }
  }
});

test("drift uses the original baseline across an exact basis point", () => {
  const basisPoint = U64_MAX / 10_000n;
  const baseline = basisPoint * 10_000n;
  for (const [minOut, bps] of [
    [baseline + 1n, 0], [baseline, 0], [baseline - 1n, 1],
    [baseline - basisPoint, 1], [baseline - basisPoint - 1n, 2],
  ] as const) {
    const result = preview({ ...quote, expectedOut: U64_MAX, minOut }, baseline);
    assert.equal(result.expectedOut, U64_MAX);
    assert.equal(result.slippageBps, bps, `minimum ${minOut}`);
  }
});

test("standalone previews refuse every amount above u64", () => {
  for (const overflow of [U64_MAX + 1n, U128_MAX]) {
    for (const field of ["expectedOut", "minOut", "totalLamports"] as const) {
      assert.throws(() => preview({ ...quote, [field]: overflow }, quote.expectedOut), OrderEntryError, field);
    }
    assert.throws(() => preview(quote, overflow), OrderEntryError);
  }
});

test("a zero minimum fails both preview and quote delivery", () => {
  const zero = { ...quote, minOut: 0n, totalLamports: 0n };
  assert.throws(() => preview(zero, quote.expectedOut), OrderEntryError);
  for (const baseline of [0n, -1n, -U128_MAX]) {
    assert.throws(() => preview(quote, baseline), OrderEntryError);
  }
  assert.throws(() => preview({ ...quote, minOut: -1n }, quote.expectedOut), OrderEntryError);
  const entry = new OrderEntry();
  const generation = entry.requestQuote();
  refused(entry, () => entry.receiveQuote(zero, generation));
  entry.receiveQuote({ ...quote, totalLamports: 0n }, generation);
  assert.equal(entry.getQuote()?.totalLamports, 0n);
});

const observed = (units: bigint) => ({ status: "observed", units } as const);
const venue: VenueFeeInput = {
  label: "Pool fee", recipient: "pool", asset: "synthetic-mint", cost: observed(7n), source: "synthetic route",
};
const fees: FeePreviewInput = {
  cluster: "devnet",
  barkFee: { bps: 0n, asset: "lamports", source: "synthetic profile" },
  venueFees: [venue],
  networkFee: observed(U64_MAX - 1n),
  priorityFee: observed(U64_MAX - 1n),
  rentDeposit: observed(1n),
  transactionSource: "synthetic message",
};

function feeRefused(input: unknown, reason: FeePreviewRefusal) {
  assert.throws(() => feePreview(input as FeePreviewInput), (error: unknown) => {
    assert.ok(error instanceof FeePreviewError);
    assert.equal(error.reason, reason);
    return true;
  });
}

test("zero Bark bps and inclusive network fees hold on both clusters", () => {
  for (const cluster of ["devnet", "localnet"] as const) {
    const result = feePreview({ ...fees, cluster });
    assert.equal(result.cluster, cluster);
    assert.equal(result.barkFeeBps, 0n);
    assert.deepEqual(result.rows[0], {
      label: "Bark fee", recipient: "Bark", asset: "lamports", source: "synthetic profile",
      cost: { status: "configured", units: 0n }, counted: "in-total",
    });
    assert.deepEqual(result.total, { complete: true, byAsset: [
      { asset: "lamports", units: U64_MAX }, { asset: venue.asset, units: 7n },
    ] });
    feeRefused({ ...fees, cluster, priorityFee: observed(U64_MAX) }, "inconsistent-network-fee");
    for (const bps of [-1n, 1n, U128_MAX]) {
      feeRefused({ ...fees, cluster, barkFee: { ...fees.barkFee, bps } }, "bark-fee-not-zero");
    }
  }
});

test("a later venue row cannot disguise a Bark share", () => {
  for (const alias of [{ recipient: "Ｂa\u200BrK treasury" }, { label: "Partner BＡＲＫ share" }]) {
    for (const cost of [observed(1n), { status: "unknown", reason: "unreported" },
      { status: "unavailable", reason: "offline" }]) {
      feeRefused({ ...fees, venueFees: [venue, { ...venue, ...alias, cost }] }, "bark-fee-not-zero");
    }
  }
});

test("disallowed clusters and malformed costs have distinct refusals", () => {
  for (const cluster of ["mainnet-beta", "testnet", "devnet ", undefined]) {
    feeRefused({ ...fees, cluster }, "cluster-not-allowed");
  }
  for (const input of [
    null,
    { ...fees, barkFee: { ...fees.barkFee, bps: 0 } },
    { ...fees, venueFees: [] },
    { ...fees, venueFees: [venue, { ...venue, cost: observed(-1n) }] },
    { ...fees, networkFee: { status: "observed" } },
    { ...fees, priorityFee: { status: "unknown", reason: " " } },
    { ...fees, rentDeposit: { status: "configured", units: "0" } },
  ]) feeRefused(input, "invalid-input");
});

test("only explicit zeroes resolve missing pool and priority costs", () => {
  const byAsset = [{ asset: "lamports", units: U64_MAX }, { asset: venue.asset, units: 7n }];
  const unknown = { status: "unknown", reason: "amount unresolved" } as const;
  const unavailable = { status: "unavailable", reason: "source offline" } as const;
  for (const [pool, priority] of [[unknown, unavailable], [unavailable, unknown]] as const) {
    const second = { ...venue, recipient: "second pool", cost: pool };
    const input = { ...fees, venueFees: [venue, second], priorityFee: priority };
    const result = feePreview(input);
    assert.deepEqual(result.rows[2].cost, pool);
    assert.deepEqual(result.rows.find(row => row.label === "Priority fee")?.cost, priority);
    assert.deepEqual(result.total, {
      complete: false,
      missing: [{ label: venue.label, ...pool }, { label: "Priority fee", ...priority }],
      atLeast: byAsset,
    });
    assert.ok(result.sentence.includes(`Pool fee ${pool.status} (${pool.reason})`));
    assert.ok(result.sentence.includes(`Priority fee ${priority.status} (${priority.reason})`));
    assert.deepEqual(feePreview({ ...input, priorityFee: observed(0n) }).total, {
      complete: false, missing: [{ label: venue.label, ...pool }], atLeast: byAsset,
    });
    const partial = { ...input, venueFees: [venue, { ...second, cost: observed(0n) }] };
    assert.deepEqual(feePreview(partial).total, {
      complete: false, missing: [{ label: "Priority fee", ...priority }], atLeast: byAsset,
    });
    assert.deepEqual(feePreview({ ...partial, priorityFee: observed(0n) }).total, { complete: true, byAsset });
  }
});

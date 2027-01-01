// synthetic: true
import assert from "node:assert/strict";
import { test } from "node:test";
import { recordDevnetTradeReceipt, type DevnetTradeReceipt } from "../src/devnet-trade-receipt.js";
import {
  marketplaceReceiptView, type MarketplaceReceiptRecord, type MarketplaceReceiptRequest,
} from "../src/marketplace-receipt-view.js";

const signature = "3".repeat(87);
const tokenMint = "2".repeat(44);
const quoteMint = "4".repeat(44);
const request = { cluster: "devnet", requestId: "synthetic-01", signature, side: "sell", tokenMint, quoteMint } as const;
const confirmation = { outcome: "confirmed", slot: 421, retry: false } as const;
const tokenUnits = (1n << 64n) - 1n;
const quoteUnits = 9_007_199_254_740_993n;

function recorded(side: "buy" | "sell", commitment: DevnetTradeReceipt["commitment"] = "finalized"): DevnetTradeReceipt {
  const result = recordDevnetTradeReceipt({
    cluster: "devnet", signature, confirmation, commitment: "finalized",
    fill: {
      status: "confirmed", cluster: "devnet", signature, slot: 421, side, commitment,
      tokenMint, quoteMint, tokenUnits, quoteUnits, barkFeeBps: 0, barkFeeUnits: 0n,
    },
  });
  assert.ok(result.status === "recorded");
  return result.receipt;
}

const receipt = recorded("sell");
const record = {
  cluster: "devnet", requestId: "synthetic-01", signature, confirmation, commitment: "finalized", receipt,
} as const;
const amounts = { tokenMint, quoteMint, tokenUnits, quoteUnits, barkFeeBps: 0, barkFeeUnits: 0n };
const filled = { status: "filled", receiptState: "settled", finality: "finalized", cluster: "devnet", slot: 421 };
const hidden = { side: "unknown", tokenUnits: "unknown", quoteUnits: "unknown", venueFeeBps: "unknown" };

function refused(input: unknown, expected: unknown = request): void {
  const view = marketplaceReceiptView(expected as MarketplaceReceiptRequest, input as MarketplaceReceiptRecord);
  assert.deepEqual(view, { ...hidden, status: "refused", finality: "unknown" });
}

test("finalized sell preserves every base unit and the reported venue fee", () => {
  const view = marketplaceReceiptView(request, { ...record, venueFeeBps: 25 });
  assert.deepEqual(view, { ...filled, ...amounts, side: "sell", venueFeeBps: 25 });
  assert.ok(Object.isFrozen(view));
});

test("a buy keeps token and quote units in their original mints", () => {
  const buy = recorded("buy");
  const view = marketplaceReceiptView({ ...request, side: "buy" }, {
    ...record, receipt: { ...buy, tokenUnits: 1n, quoteUnits: tokenUnits }, venueFeeBps: 10_000,
  });
  assert.deepEqual(view, { ...filled, ...amounts, side: "buy", tokenUnits: 1n, quoteUnits: tokenUnits, venueFeeBps: 10_000 });
});

test("a finalized transaction without a receipt has unknown amounts", () => {
  for (const commitment of ["finalized", "confirmed"] as const) {
    const view = marketplaceReceiptView(request, { ...record, commitment, receipt: null, venueFeeBps: 25 });
    assert.deepEqual(view, { ...hidden, status: "missing-receipt", finality: commitment });
  }
});

test("an unreported venue fee differs from an explicit zero", () => {
  const expected = { ...filled, ...amounts, side: "sell", venueFeeBps: "unknown" };
  assert.deepEqual(marketplaceReceiptView(request, record), expected);
  assert.deepEqual(marketplaceReceiptView(request, { ...record, venueFeeBps: null }), expected);
  assert.deepEqual(marketplaceReceiptView(request, { ...record, venueFeeBps: 0 }), { ...expected, venueFeeBps: 0 });
});

test("every weaker commitment keeps the trade awaiting finality", () => {
  const pending = recorded("sell", "confirmed");
  for (const [commitment, receipt] of [
    ["confirmed", record.receipt], ["confirmed", pending], ["finalized", pending],
  ] as const) {
    const view = marketplaceReceiptView(request, { ...record, commitment, receipt, venueFeeBps: 12 });
    assert.deepEqual(view, {
      ...amounts, side: "sell", slot: 421, cluster: "devnet", venueFeeBps: 12,
      status: "awaiting-finality", receiptState: "awaiting-finality", finality: "confirmed",
    });
  }
});

test("another request cannot lend its receipt or transaction finality", () => {
  for (const receipt of [record.receipt, null]) {
    refused({ ...record, receipt, requestId: "synthetic-02", venueFeeBps: 5 });
  }
  for (const requestId of ["", " ", " padded", "a\n", "a".repeat(129), 1, null, undefined]) {
    refused({ ...record, requestId }, { ...request, requestId });
  }
});

test("signature, slot, side and both mints must match independently", () => {
  const otherSignature = signature.slice(0, 40) + "4" + signature.slice(41);
  const otherMint = "5".repeat(44);
  refused({ ...record, signature: otherSignature });
  refused(record, { ...request, signature: otherSignature });
  for (const change of [
    { signature: otherSignature }, { side: "buy" }, { tokenMint: otherMint }, { quoteMint: otherMint },
    { tokenMint: quoteMint, quoteMint: tokenMint }, { slot: 420 }, { slot: 422 },
  ]) refused({ ...record, receipt: { ...receipt, ...change } });
  refused({ ...record, confirmation: { ...confirmation, slot: 422 } });
});

test("only devnet is accepted on all three records", () => {
  for (const cluster of ["mainnet-beta", "localnet", "testnet", "Devnet", "devnet ", null, undefined]) {
    refused(record, { ...request, cluster });
    refused({ ...record, cluster });
    refused({ ...record, receipt: { ...receipt, cluster } });
    refused({ ...record, cluster, receipt: { ...receipt, cluster } }, { ...request, cluster });
  }
});

test("unknown outcomes hide receipt amounts", () => {
  const unknown = { ...hidden, status: "unknown", finality: "unknown" };
  assert.deepEqual(marketplaceReceiptView(request, null), unknown);
  for (const receipt of [record.receipt, null]) {
    const trade = { ...record, receipt, venueFeeBps: 0 };
    for (const confirmation of [null, { outcome: "unknown", retry: false }] as const) {
      assert.deepEqual(marketplaceReceiptView(request, { ...trade, confirmation }), unknown);
    }
  }
});

test("failed confirmations contradict settled receipts at either commitment", () => {
  for (const slot of [receipt.slot, receipt.slot + 1]) {
    const failed = { ...record, confirmation: { ...confirmation, slot, outcome: "failed" } } as const;
    refused(failed);
    refused({ ...failed, commitment: "confirmed" });
  }
  for (const receipt of [recorded("sell", "confirmed"), null]) {
    const failed = { ...record, receipt, venueFeeBps: 0, confirmation: { ...confirmation, outcome: "failed" } } as const;
    assert.deepEqual(marketplaceReceiptView(request, failed), { ...hidden, status: "failed", finality: "finalized" });
    assert.deepEqual(marketplaceReceiptView(request, { ...failed, commitment: "confirmed" }),
      { ...hidden, status: "failed-awaiting-finality", finality: "confirmed" });
  }
});

test("malformed evidence cannot establish even transaction finality", () => {
  for (const receipt of [record.receipt, null]) {
    const trade = { ...record, receipt };
    for (const commitment of ["processed", "Finalized", null, undefined]) refused({ ...trade, commitment });
    for (const change of [
      { slot: -1 }, { slot: 0.5 }, { slot: Number.MAX_SAFE_INTEGER + 1 }, { slot: "421" },
      { outcome: "submitted" }, { outcome: "finalized" }, { retry: true }, { stale: true },
    ]) refused({ ...trade, confirmation: { ...confirmation, ...change } });
    for (const signature of ["", "1".repeat(64), "z".repeat(88), null]) {
      refused({ ...trade, signature }, { ...request, signature });
    }
    for (const tokenMint of ["", quoteMint, "1".repeat(32), "2".repeat(32), "z".repeat(44), "0".repeat(44), null]) {
      refused(trade, { ...request, tokenMint });
    }
  }
});

test("a serialized receipt needs consistent state and positive u64 legs", () => {
  for (const change of [
    { state: "awaiting-finality" }, { commitment: "confirmed" }, { state: "filled" }, { commitment: "processed" },
    { state: undefined }, { commitment: null }, { status: "failed" }, { stale: true },
  ]) refused({ ...record, receipt: { ...receipt, ...change } });
  for (const value of [0n, -1n, tokenUnits + 1n, 1, 0.5, "1", null, undefined]) {
    refused({ ...record, receipt: { ...receipt, tokenUnits: value } });
    refused({ ...record, receipt: { ...receipt, quoteUnits: value } });
  }
});

test("Bark fees require zero and venue rates need whole basis points", () => {
  for (const barkFeeBps of [1, -0, 0n, "0", null, undefined]) {
    refused({ ...record, receipt: { ...receipt, barkFeeBps } });
  }
  for (const barkFeeUnits of [1n, -1n, 0, "0", null, undefined]) {
    refused({ ...record, receipt: { ...receipt, barkFeeUnits } });
  }
  for (const venueFeeBps of [-1, -0, 0.25, 10_001, Number.NaN, Infinity, "0", 0n, false, {}]) {
    refused({ ...record, venueFeeBps });
  }
});

test("Base58 carries and leading zero bytes preserve exact mint widths", () => {
  const tokenMint = "1".repeat(30) + "5R"; // Two more bytes for 256.
  const quoteMint = "1".repeat(31) + "5Q"; // One more byte for 255.
  const expected = { ...request, tokenMint, quoteMint };
  const view = marketplaceReceiptView(expected, { ...record, receipt: { ...receipt, tokenMint, quoteMint } });
  assert.deepEqual(view, { ...filled, ...amounts, side: "sell", tokenMint, quoteMint, venueFeeBps: "unknown" });
  for (const tokenMint of ["1".repeat(30) + "5Q", "1".repeat(31) + "5R"]) {
    refused({ ...record, receipt: null }, { ...request, tokenMint });
  }
});

test("partial and contradictory records cannot supply a trade", () => {
  function partial(input: object, check: (value: object) => void): void {
    for (const key of Object.keys(input)) {
      const copy = { ...input };
      Reflect.deleteProperty(copy, key);
      check(copy);
    }
  }
  partial(request, value => refused(record, value));
  partial(record, value => refused(value));
  partial(receipt, value => refused({ ...record, receipt: value }));
  partial(confirmation, value => refused({ ...record, confirmation: value }));
  for (const extra of [{ stale: true }, { evicted: true }, { partial: true }, { [Symbol("extra")]: 1 }]) {
    refused({ ...record, ...extra });
    refused(record, { ...request, ...extra });
  }
  refused({ ...record, receipt: { ...receipt, requestId: "synthetic-02" } });
  refused({ ...record, receipt: Object.defineProperty({ ...receipt }, "state", { enumerable: false }) });
});

test("getters, prototypes and proxies cannot supply evidence", () => {
  let reads = 0;
  const trap = (): never => { reads++; throw new Error("unexpected read"); };
  const hostile = (value: object, key: string) => [
    Object.create(value),
    Object.defineProperty({ ...value }, key, { enumerable: true, get: trap }),
    new Proxy(value, { get: trap, getPrototypeOf: trap, ownKeys: trap, getOwnPropertyDescriptor: trap }),
    { ...value, get length() { return trap(); }, [Symbol.iterator]: trap },
  ];
  for (const value of hostile(request, "requestId")) refused(record, value);
  for (const value of hostile(record, "venueFeeBps")) refused(value);
  for (const value of hostile(receipt, "tokenUnits")) refused({ ...record, receipt: value });
  for (const value of hostile(confirmation, "outcome")) refused({ ...record, confirmation: value });
  assert.equal(reads, 0);
});

test("an inherited venue rate cannot convert an unknown fee into zero", t => {
  t.after(() => Reflect.deleteProperty(Object.prototype, "venueFeeBps"));
  Object.defineProperty(Object.prototype, "venueFeeBps", { value: 0, configurable: true });
  const view = marketplaceReceiptView(request, record);
  assert.equal(view.status, "filled");
  assert.equal(view.venueFeeBps, "unknown");
});

test("restart and late reads leave a settled snapshot intact", () => {
  const restored = structuredClone(record);
  const first = marketplaceReceiptView(request, restored);
  const expected = { ...filled, ...amounts, side: "sell", venueFeeBps: "unknown" };
  assert.deepEqual(first, expected);
  assert.ok(Reflect.set(restored.receipt, "tokenUnits", 1n));
  assert.ok(Reflect.set(restored.confirmation, "slot", 420));
  refused(restored);
  assert.equal(marketplaceReceiptView(request, null).status, "unknown");
  assert.deepEqual(first, expected);
  assert.deepEqual(marketplaceReceiptView(request, structuredClone(record)), expected);
});

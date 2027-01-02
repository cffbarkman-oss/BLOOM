// synthetic: true
import assert from "node:assert/strict";
import { test } from "node:test";
import { isDeepStrictEqual } from "node:util";
import * as ledger from "../src/index.js";
import {
  recordDevnetTradeReceipt, type DevnetTradeEvidence, type DevnetTradeReceiptResult,
} from "../src/devnet-trade-receipt.js";

// Synthetic base58 identifiers. Never put transaction identifiers in assertion diagnostics.
const signature = "3".repeat(87);
const tokenMint = "2".repeat(44);
const quoteMint = "4".repeat(44);
const maxUnits = (1n << 64n) - 1n;
const confirmation = { outcome: "confirmed", slot: 421, retry: false } as const;
const fill = {
  status: "confirmed", commitment: "finalized", cluster: "devnet", signature, slot: 421, side: "buy",
  tokenMint, quoteMint, tokenUnits: 9_007_199_254_740_993n, quoteUnits: 1n,
  barkFeeBps: 0, barkFeeUnits: 0n,
} as const;
const buy = {
  cluster: "devnet", signature, commitment: "finalized", confirmation, fill,
} as const satisfies DevnetTradeEvidence;

function noReceipt(input: unknown, status: Exclude<DevnetTradeReceiptResult["status"], "recorded"> = "refused"): void {
  const result = recordDevnetTradeReceipt(input as DevnetTradeEvidence);
  assert.equal(result.status, status);
  assert.equal("receipt" in result, false);
}

function refusal(input: unknown): string {
  const result = recordDevnetTradeReceipt(input as DevnetTradeEvidence);
  assert.ok(result.status === "refused", result.status);
  return result.reason;
}

function without(record: object, key: string): object {
  const partial = { ...record };
  assert.ok(Object.hasOwn(partial, key));
  Reflect.deleteProperty(partial, key);
  return partial;
}

const settled = { commitment: "finalized", state: "settled" } as const;
const awaitingFinality = { commitment: "confirmed", state: "awaiting-finality" } as const;

test("only finalized evidence settles a trade", () => {
  // The weaker of the two reads decides. An indexer can report a fill before its block is final.
  for (const [commitment, fillCommitment, expected] of [
    ["finalized", "finalized", settled],
    ["confirmed", "confirmed", awaitingFinality],
    ["finalized", "confirmed", awaitingFinality],
    ["confirmed", "finalized", awaitingFinality],
  ] as const) {
    const result = recordDevnetTradeReceipt({ ...buy, commitment, fill: { ...fill, commitment: fillCommitment } });
    assert.ok(result.status === "recorded", `${commitment} and ${fillCommitment}`);
    const { commitment: recorded, state, tokenUnits, quoteUnits } = result.receipt;
    assert.deepEqual({ commitment: recorded, state }, expected, `${commitment} and ${fillCommitment}`);
    // The amounts are exact at either commitment.
    assert.deepEqual([tokenUnits, quoteUnits], [fill.tokenUnits, fill.quoteUnits]);
  }
});

test("the same trade read again after finalization becomes settled with the same facts", () => {
  const first = recordDevnetTradeReceipt({ ...buy, commitment: "confirmed", fill: { ...fill, commitment: "confirmed" } });
  const second = recordDevnetTradeReceipt(buy);
  assert.ok(first.status === "recorded" && second.status === "recorded");
  assert.ok(Object.isFrozen(first.receipt) && Object.isFrozen(second.receipt));
  assert.equal(first.receipt.state, "awaiting-finality");
  assert.ok(isDeepStrictEqual({ ...first.receipt, ...settled }, { ...second.receipt }));
});

test("a missing or unusable commitment is refused", () => {
  // Both records still say "confirmed" here. That is an outcome, not a commitment.
  assert.equal(refusal(without(buy, "commitment")), "invalid-commitment");
  assert.equal(refusal({ ...buy, fill: without(fill, "commitment") }), "invalid-fill");
  const failed = { ...confirmation, outcome: "failed" };
  for (const commitment of [undefined, null, "", "processed", "Finalized", "finalized ", "max", true, 1, ["finalized"]]) {
    assert.equal(refusal({ ...buy, commitment }), "invalid-commitment");
    assert.equal(refusal({ ...buy, commitment, confirmation: failed }), "invalid-commitment");
    assert.equal(refusal({ ...buy, fill: { ...fill, commitment } }), "invalid-fill");
  }
});

test("a commitment from a getter or a prototype is not evidence", t => {
  let reads = 0;
  const get = () => { reads++; return "finalized"; };
  noReceipt(Object.defineProperty({ ...buy }, "commitment", { enumerable: true, get }));
  noReceipt({ ...buy, fill: Object.defineProperty({ ...fill }, "commitment", { enumerable: true, get }) });
  assert.equal(reads, 0);

  t.after(() => Reflect.deleteProperty(Object.prototype, "commitment"));
  Object.defineProperty(Object.prototype, "commitment", { configurable: true, value: "finalized" });
  assert.equal(refusal(without(buy, "commitment")), "invalid-commitment");
  assert.equal(refusal({ ...buy, fill: without(fill, "commitment") }), "invalid-fill");
});

test("unknown stays unknown whatever commitment is claimed", () => {
  const unknown = { outcome: "unknown", retry: false, message: "Outcome unknown. Don't retry." } as const;
  for (const answer of [unknown, { ...confirmation, outcome: "unknown" }, null]) {
    for (const commitment of ["finalized", "confirmed", "processed", null, undefined]) {
      noReceipt({ ...buy, commitment, confirmation: answer }, "unknown");
      noReceipt({ ...buy, commitment, confirmation: answer, fill: null }, "unknown");
    }
    noReceipt({ ...without(buy, "commitment"), confirmation: answer }, "unknown");
  }
});

test("a failure is final only when it is finalized", () => {
  const failed = { ...confirmation, outcome: "failed" } as const;
  for (const other of [fill, { ...fill, commitment: "confirmed" }, null]) {
    noReceipt({ ...buy, confirmation: failed, fill: other }, "failed");
    noReceipt({ ...buy, commitment: "confirmed", confirmation: failed, fill: other }, "failed-awaiting-finality");
  }
});

test("the package entry exports the receipt recorder", () => {
  assert.equal(Reflect.get(ledger, "recordDevnetTradeReceipt"), recordDevnetTradeReceipt);
});

test("confirmed devnet buy preserves every unit beyond safe integer precision", () => {
  const mutable = { ...fill };
  const result = recordDevnetTradeReceipt({ ...buy, fill: mutable });
  assert.equal(result.status, "recorded");
  const { signature: id, ...facts } = result.receipt;
  assert.ok(id === signature);
  assert.deepEqual(facts, {
    cluster: "devnet", slot: 421, side: "buy", tokenMint, quoteMint,
    tokenUnits: 9_007_199_254_740_993n, quoteUnits: 1n, barkFeeBps: 0, barkFeeUnits: 0n, ...settled,
  });
  assert.ok(Object.isFrozen(result.receipt));
  assert.ok(Reflect.set(mutable, "tokenUnits", 2n));
  assert.equal(result.receipt.tokenUnits, 9_007_199_254_740_993n);
});

test("confirmed devnet sell preserves u64 limits and leading zero bytes", () => {
  const id = "1".repeat(63) + "2";
  const mint = "1".repeat(31) + "3";
  const result = recordDevnetTradeReceipt({
    ...buy, signature: id,
    fill: { ...fill, signature: id, side: "sell", tokenMint: mint, tokenUnits: 1n, quoteUnits: maxUnits, barkFeeBps: 0n },
  });
  assert.equal(result.status, "recorded");
  const { signature: recorded, ...facts } = result.receipt;
  assert.ok(recorded === id);
  assert.deepEqual(facts, {
    cluster: "devnet", slot: 421, side: "sell", tokenMint: mint, quoteMint,
    tokenUnits: 1n, quoteUnits: maxUnits, barkFeeBps: 0, barkFeeUnits: 0n, ...settled,
  });
});

test("Base58 byte carries preserve identifier widths without BigInt conversions", t => {
  const conversions = t.mock.method(globalThis, "BigInt");
  // Base58 5Q encodes 255 and 5R encodes 256.
  const mint = "1".repeat(30) + "5R";
  const id = "1".repeat(63) + "5Q";
  const evidence = { ...buy, signature: id, fill: { ...fill, signature: id, tokenMint: mint } };
  assert.equal(recordDevnetTradeReceipt(evidence).status, "recorded");
  noReceipt({ ...buy, fill: { ...fill, tokenMint: "1".repeat(30) + "5Q" } });
  const tooWide = "1".repeat(63) + "5R";
  noReceipt({ ...buy, signature: tooWide, fill: { ...fill, signature: tooWide } });
  assert.equal(conversions.mock.callCount(), 0);
});

test("unknown stays unknown even with a complete fill", () => {
  const unknown = { outcome: "unknown", retry: false, message: "Outcome unknown. Don't retry." } as const;
  noReceipt({ ...buy, confirmation: unknown }, "unknown");
  noReceipt({ ...buy, confirmation: unknown, fill: null }, "unknown");
  noReceipt({ ...buy, confirmation: { ...confirmation, outcome: "unknown" } }, "unknown");
  noReceipt({ ...buy, confirmation: null }, "unknown");
});

test("failed execution overrides fill data", () => {
  noReceipt({ ...buy, confirmation: { ...confirmation, outcome: "failed" } }, "failed");
  noReceipt({ ...buy, confirmation: { ...confirmation, outcome: "failed" }, fill: null }, "failed");
});

test("transaction success alone cannot establish a confirmed fill", () => {
  noReceipt({ ...buy, fill: null });
  for (const status of ["failed", "quoted", "pending", "unknown", "outcome-unknown", undefined]) {
    noReceipt({ ...buy, fill: { ...fill, status } });
  }
  for (const outcome of ["processed", "submitted", "CONFIRMED", true, undefined]) {
    noReceipt({ ...buy, confirmation: { ...confirmation, outcome } });
  }
  noReceipt({ ...buy, confirmation: { ...confirmation, retry: true } });
  noReceipt({ ...buy, confirmation: { ...confirmation, err: "failed" } });
});

test("mainnet and every other cluster are refused on either record", () => {
  for (const cluster of ["mainnet", "mainnet-beta", "localnet", "testnet", "Devnet", "devnet ", null, undefined]) {
    noReceipt({ ...buy, cluster });
    noReceipt({ ...buy, fill: { ...fill, cluster } });
    noReceipt({ ...buy, cluster, fill: { ...fill, cluster } });
  }
});

test("a different signature or slot cannot borrow confirmation", () => {
  const other = signature.slice(0, 40) + "4" + signature.slice(41);
  const mismatch = recordDevnetTradeReceipt({ ...buy, fill: { ...fill, signature: other } });
  assert.equal(mismatch.status, "refused");
  assert.equal(mismatch.reason, "fill-mismatch");
  assert.equal("receipt" in mismatch, false);
  noReceipt({ ...buy, fill: { ...fill, slot: 422 } });
  for (const slot of [-1, 0.1, Number.MAX_SAFE_INTEGER + 1, NaN, "421", undefined]) {
    noReceipt({ ...buy, confirmation: { ...confirmation, slot }, fill: { ...fill, slot } });
  }
});

test("Bark fee rate and units each require explicit zero", () => {
  for (const barkFeeBps of [1, -1, 1n, -1n, -0, NaN, "0", false, null, undefined]) {
    noReceipt({ ...buy, fill: { ...fill, barkFeeBps } });
  }
  for (const barkFeeUnits of [1n, -1n, 0, "0", null, undefined]) {
    noReceipt({ ...buy, fill: { ...fill, barkFeeUnits } });
  }
});

test("only positive u64 bigint amounts count as a fill", () => {
  for (const amount of [0n, -1n, maxUnits + 1n, 1, 0.5, "1", false, null, undefined]) {
    noReceipt({ ...buy, fill: { ...fill, tokenUnits: amount } });
    noReceipt({ ...buy, fill: { ...fill, quoteUnits: amount } });
  }
});

test("invalid sides, mints and transaction identifiers are refused", () => {
  for (const side of ["BUY", "sell ", "swap", 0, null]) noReceipt({ ...buy, fill: { ...fill, side } });
  for (const mint of ["", "1".repeat(32), "2".repeat(32), "z".repeat(44), "0" + tokenMint.slice(1), null]) {
    noReceipt({ ...buy, fill: { ...fill, tokenMint: mint } });
    noReceipt({ ...buy, fill: { ...fill, quoteMint: mint } });
  }
  noReceipt({ ...buy, fill: { ...fill, quoteMint: tokenMint } });
  for (const id of ["", "1".repeat(64), "2".repeat(64), "z".repeat(88), "I" + signature.slice(1), null]) {
    noReceipt({ ...buy, signature: id, fill: { ...fill, signature: id } });
  }
});

test("incomplete or contradictory evidence never produces a receipt", () => {
  for (const key of Object.keys(fill)) {
    const partial = { ...fill };
    Reflect.deleteProperty(partial, key);
    noReceipt({ ...buy, fill: partial });
  }
  noReceipt({ ...buy, outcome: "unknown" });
  noReceipt({ ...buy, fill: { ...fill, barkFeeLamports: 1n } });
  noReceipt({ ...buy, fill: { ...fill, [Symbol("extra")]: 1 } });
  for (const input of [null, [], 0, "confirmed", Object.create(buy)]) noReceipt(input);
});

test("inherited fields, accessors and proxies cannot supply evidence", () => {
  let reads = 0;
  const getter = () => { reads++; return "confirmed"; };
  noReceipt({ ...buy, confirmation: Object.create(confirmation) });
  noReceipt({ ...buy, confirmation: new Proxy(confirmation, { get() { reads++; return "confirmed"; } }) });
  noReceipt({ ...buy, confirmation: { ...confirmation, get outcome() { return getter(); } } });
  noReceipt({ ...buy, fill: { ...fill, get status() { return getter(); } } });
  noReceipt({ ...buy, fill: Object.defineProperty({ ...fill }, "barkFeeBps", { enumerable: false }) });
  noReceipt(new Proxy(buy, { getPrototypeOf() { reads++; return Object.prototype; } }));
  noReceipt({ ...buy, fill: new Proxy(fill, { ownKeys() { reads++; return []; } }) });
  assert.equal(reads, 0);
});

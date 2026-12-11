import assert from "node:assert/strict";
import { test } from "node:test";
import { NATIVE_SOL_MINT, UNKNOWN_QUOTE_MINT, PublicKey } from "@bark/solana";
import { toIndexableTrade } from "../src/index-trades.js";
import type { TradeEventV1, TradeEventV2 } from "../src/events.js";

const mint = new PublicKey(new Uint8Array(32).fill(2));
const user = new PublicKey(new Uint8Array(32).fill(3));
const event = { synthetic: true, layout: "v2", mint, user, isBuy: true,
  tokenAmount: 100n, solAmount: 1000n, quoteMint: null, quoteAmount: 1000n } as const;

test("AUD-021: explicit native quote provenance survives legacy and zero-sentinel v2 indexing", () => {
  const legacy = { ...event, layout: "v1" } as unknown as TradeEventV1;
  for (const raw of [legacy, event as unknown as TradeEventV2]) {
    const indexed = toIndexableTrade(raw);
    assert.equal(indexed.quoteMint, NATIVE_SOL_MINT);
    assert.equal(indexed.quoteSize, 1000n);
    assert.equal(indexed.price, 10);
  }
});

test("AUD-021: an unknown v2 quote mint cannot fall back to a native SOL amount or price", () => {
  for (const quoteMint of [undefined, UNKNOWN_QUOTE_MINT]) {
    const raw = { ...event, quoteMint, quoteAmount: 200n } as unknown as TradeEventV2;
    const indexed = toIndexableTrade(raw);
    assert.equal(indexed.quoteMint, UNKNOWN_QUOTE_MINT);
    assert.equal(indexed.quoteSize, 200n);
    assert.equal(indexed.price, null);
    const missing = toIndexableTrade({ ...raw, quoteAmount: undefined } as unknown as TradeEventV2);
    assert.equal(missing.quoteMint, UNKNOWN_QUOTE_MINT);
    assert.equal(missing.price, null);
    assert.equal(missing.quoteSize, undefined);
  }
});

test("AUD-021: an explicit wrapped-native v2 quote also uses its own raw quote amount", () => {
  const indexed = toIndexableTrade({ ...event, quoteMint: new PublicKey(NATIVE_SOL_MINT), quoteAmount: 200n } as unknown as TradeEventV2);
  assert.equal(indexed.quoteMint, NATIVE_SOL_MINT);
  assert.equal(indexed.quoteSize, 200n);
  assert.equal(indexed.price, 2);
});

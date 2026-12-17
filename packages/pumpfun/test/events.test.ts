import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { concatBytes, fromHex, PublicKey } from "@bark/solana";
import {
  decodeCreateEvent, decodePostCompleteBuyEvent, decodePumpEvent, decodeTradeEvent, EventDecodeError,
  TRADE_EVENT_V1_BODY_LENGTH, type PostCompleteBuyEvent,
} from "../src/events.js";
import { BPS_DENOMINATOR } from "@bark/solana";
import { DISCRIMINATORS } from "../src/programs.js";
import { LAUNCH_CAPTURE, TRADE_CAPTURE } from "./fixtures.js";

const sellPayload = fromHex(TRADE_CAPTURE.tradeEventHex);
const buyPayload = fromHex(LAUNCH_CAPTURE.buyEventHex);
const createPayload = fromHex(LAUNCH_CAPTURE.createEventHex);

function u64(value: bigint): Buffer {
  const bytes = Buffer.alloc(8);
  bytes.writeBigUInt64LE(value);
  return bytes;
}

// Synthetic Borsh fixture from the May 8, 2025 TradeEvent IDL, not a truncated v2 capture:
// https://github.com/pump-fun/pump-public-docs/blob/e2b66e4fce2fc130955912315167dc41e56956ad/idl/pump.json#L2863
const legacyPayload = Buffer.concat([
  Buffer.from("bddb7fd34ee661ee", "hex"),
  Buffer.alloc(32, 1), // mint
  u64(1_000_000n), // sol_amount
  u64(200_000n), // token_amount
  Buffer.from([1]), // is_buy
  Buffer.alloc(32, 2), // user
  u64(1_700_000_000n), // timestamp (positive i64)
  u64(30_000_000_000n), // virtual_sol_reserves
  u64(1_073_000_000_000_000n), // virtual_token_reserves
  u64(2_000_000n), // real_sol_reserves
  u64(793_100_000_000_000n), // real_token_reserves
  Buffer.alloc(32, 3), // fee_recipient
  u64(95n), // fee_basis_points
  u64(9_500n), // fee
  Buffer.alloc(32, 4), // creator
  u64(30n), // creator_fee_basis_points
  u64(3_000n), // creator_fee
]);

test("historical TradeEvent decodes the actual fee amounts", () => {
  assert.equal(legacyPayload.length, 225);
  const event = decodeTradeEvent(legacyPayload);
  assert.equal(TRADE_EVENT_V1_BODY_LENGTH, 217);
  assert.deepEqual(event, {
    layout: "v1",
    mint: new PublicKey(Buffer.alloc(32, 1)),
    solAmount: 1_000_000n,
    tokenAmount: 200_000n,
    isBuy: true,
    user: new PublicKey(Buffer.alloc(32, 2)),
    timestamp: 1_700_000_000,
    virtualSolReserves: 30_000_000_000n,
    virtualTokenReserves: 1_073_000_000_000_000n,
    realSolReserves: 2_000_000n,
    realTokenReserves: 793_100_000_000_000n,
    feeRecipient: new PublicKey(Buffer.alloc(32, 3)),
    feeAmount: 9_500n,
    creatorFee: 3_000n,
  });
});

test("legacy TradeEvent requires exactly the historical body length", () => {
  for (const bodyLength of [161, 169, 216]) {
    assert.throws(() => decodeTradeEvent(legacyPayload.subarray(0, 8 + bodyLength)), /no known layout/);
  }
  assert.throws(() => decodeTradeEvent(Buffer.concat([legacyPayload, Buffer.alloc(1)])), /no known layout/);
});

function ceilBps(amount: bigint, bps: bigint): bigint {
  return (amount * bps + BPS_DENOMINATOR - 1n) / BPS_DENOMINATOR;
}

test("sell payload decodes to the last byte", () => {
  const event = decodeTradeEvent(sellPayload);
  assert.equal(event.layout, "v2");
  if (event.layout !== "v2") {
    assert.fail("expected v2");
  }
  assert.equal(event.trailing.length, 0);
  assert.equal(event.quoteTransferFee, 0n);
  assert.equal(event.block0Fee, null);
  assert.equal(event.block0FeeRaw, null);
  assert.equal(event.ixName, "sell");
  assert.equal(event.isBuy, false);
});

test("sell fields match the captured transaction", () => {
  const event = decodeTradeEvent(sellPayload);
  if (event.layout !== "v2") {
    assert.fail("expected v2");
  }
  assert.equal(event.solAmount, 1_559_679_685n);
  assert.equal(event.tokenAmount, 30_428_421_475_159n);
  assert.equal(event.timestamp, 1_794_147_029);
  assert.equal(event.virtualSolReserves, 39_847_511_445n);
  assert.equal(event.virtualTokenReserves, 807_829_630_484_498n);
  assert.equal(event.realSolReserves, 9_847_511_445n);
  assert.equal(event.realTokenReserves, 527_929_630_484_498n);
  assert.equal(event.feeBasisPoints, 95);
  assert.equal(event.fee, 14_816_958n);
  assert.equal(event.creatorFeeBasisPoints, 30);
  assert.equal(event.creatorFee, 4_679_040n);
  assert.equal(event.buybackFeeBasisPoints, 5000);
  assert.equal(event.buybackFee, 7_408_479n);
  assert.equal(event.creatorFeeUnclaimed, 81_217_357n);
  assert.equal(event.quoteMint, null);
  assert.equal(event.quoteAmount, event.solAmount);
  assert.equal(event.virtualQuoteReserves, event.virtualSolReserves);
  assert.equal(event.shareholders.length, 0);
});

test("fee fields equal ceil(amount x bps), for both sides", () => {
  for (const payload of [sellPayload, buyPayload]) {
    const event = decodeTradeEvent(payload);
    if (event.layout !== "v2") {
      assert.fail("expected v2");
    }
    assert.equal(event.fee, ceilBps(event.solAmount, BigInt(event.feeBasisPoints)));
    assert.equal(event.creatorFee, ceilBps(event.solAmount, BigInt(event.creatorFeeBasisPoints)));
  }
});

test("buy payload is one byte shorter than sell because of ixName", () => {
  const buy = decodeTradeEvent(buyPayload);
  assert.equal(buy.layout, "v2");
  if (buy.layout !== "v2") {
    assert.fail("expected v2");
  }
  assert.equal(buy.ixName, "buy");
  assert.equal(buy.isBuy, true);
  assert.equal(buyPayload.length, sellPayload.length - 1);
});

test("create event decodes fully and matches the launch", () => {
  const event = decodeCreateEvent(createPayload);
  assert.equal(event.name, "79");
  assert.equal(event.symbol, "79");
  assert.ok(event.uri.startsWith("https://ipfs.io/ipfs/"));
  assert.equal(
    Buffer.from(event.mint.toBytes()).toString("hex"),
    "e58b6e47cc0652c2b3ad517ab06313d9b6a81895d953efc6faded4e7cbe1c84f",
  );
  assert.equal(event.virtualTokenReserves, 1_073_000_000_000_000n);
  assert.equal(event.virtualSolReserves, 30_000_000_000n);
  assert.equal(event.realTokenReserves, 793_100_000_000_000n);
  assert.equal(event.tokenTotalSupply, 1_000_000_000_000_000n);
  assert.equal(event.isMayhemMode, true);
  assert.equal(event.isCashbackEnabled, false);
  assert.equal(event.quoteMint, null);
  assert.equal(event.creatorFeeBps, 0n);
  assert.equal(event.depth, 0);
  assert.equal(event.trailing.length, 0);
});

test("event dispatcher routes by discriminator", () => {
  assert.equal(decodePumpEvent(sellPayload).kind, "trade");
  assert.equal(decodePumpEvent(createPayload).kind, "create");
  const unknown = Uint8Array.from(sellPayload);
  unknown[0] = 0;
  assert.equal(decodePumpEvent(unknown).kind, "unknown");
});

test("rejects truncated payloads instead of guessing", () => {
  assert.throws(() => decodeTradeEvent(sellPayload.slice(0, 200)), /no known layout/);
  assert.throws(() => decodeCreateEvent(createPayload.slice(0, 40)), /underflow/i);
});

// Synthetic PostCompleteBuyEvent payloads: an IDL-driven generator, written apart from the decoder,
// encoded them from the two pinned IDL layouts the fixture names. Never a captured event.
type PostCompleteFields = Record<string, string | number | null>;
interface PostCompleteCase {
  bodyLength: number;
  fields: PostCompleteFields;
  hex: string;
}
const postComplete = JSON.parse(readFileSync("packages/pumpfun/test/fixtures/postcomplete.synthetic.json", "utf8")) as {
  synthetic: boolean;
  accounts: Record<"user" | "mint" | "bondingCurve" | "quoteMint", string>;
  postComplete: Record<"solQuoted" | "tokenQuoted" | "beforeBlock0", PostCompleteCase>;
};
const solQuoted = fromHex(postComplete.postComplete.solQuoted.hex);

const U64_FIELDS = [
  "baseOut", "quoteIn", "feeBasisPoints", "fee", "creatorFeeBasisPoints", "creatorFee", "buybackFee",
  "poolBaseReservesBefore", "poolQuoteReservesBefore", "poolBaseReservesAfter", "poolQuoteReservesAfter",
] as const;

/** The test's own writer for the pinned field order (the events.ts table), apart from the decoder. */
function encodePostComplete(fields: PostCompleteFields): string {
  const account = (name: string): Uint8Array =>
    fields[name] === null ? new Uint8Array(32) : new PublicKey(String(fields[name])).toBytes();
  const word = (value: bigint, signed: boolean): Buffer => {
    const out = Buffer.alloc(8);
    if (signed) out.writeBigInt64LE(value);
    else out.writeBigUInt64LE(value);
    return out;
  };
  return Buffer.concat([
    Buffer.from("6fb06d8b316cd5fb", "hex"),
    account("user"), account("mint"), account("bondingCurve"), account("quoteMint"),
    word(BigInt(Number(fields.timestamp)), true),
    ...U64_FIELDS.map(name => word(BigInt(String(fields[name])), false)),
    fields.block0FeeRaw === null ? new Uint8Array(0) : Buffer.from(String(fields.block0FeeRaw), "hex"),
  ]).toString("hex");
}

/** A decoded event in the fixture's notation: accounts base58, u64 decimal, raw bytes hex. */
function inFixtureNotation(event: PostCompleteBuyEvent): PostCompleteFields {
  const out: PostCompleteFields = {};
  for (const [name, value] of Object.entries(event)) {
    if (name === "layout" || name === "prefixLayout" || name === "unknownTail" || name === "trailing") continue;
    out[name] = value instanceof PublicKey ? value.toBase58()
      : typeof value === "bigint" ? value.toString()
      : value instanceof Uint8Array ? Buffer.from(value).toString("hex")
      : value as number | null;
  }
  return out;
}

test("synthetic PostCompleteBuyEvent payloads round-trip field by field, in both directions", () => {
  assert.equal(postComplete.synthetic, true);
  // the IDL discriminator equals Anchor's event hash, derived here independently
  const anchorHash = createHash("sha256").update("event:PostCompleteBuyEvent").digest("hex").slice(0, 16);
  assert.equal(DISCRIMINATORS.postCompleteBuyEvent, anchorHash);
  for (const [name, fill] of [["user", 0x11], ["mint", 0x22], ["bondingCurve", 0x33], ["quoteMint", 0x44]] as const) {
    assert.equal(postComplete.accounts[name], new PublicKey(new Uint8Array(32).fill(fill)).toBase58());
  }
  for (const [name, { bodyLength, fields, hex }] of Object.entries(postComplete.postComplete)) {
    const bytes = fromHex(hex);
    assert.equal(bytes.length, 8 + bodyLength, name);
    const event = decodePostCompleteBuyEvent(bytes);
    assert.equal(event.layout, "known", name);
    assert.deepEqual(event.trailing, new Uint8Array(0), name);
    assert.deepEqual(inFixtureNotation(event), fields, name);
    assert.equal(encodePostComplete(fields), hex, name);
    // the decoder reads the event, not the view's offset into a larger buffer
    const view = concatBytes(new Uint8Array(3), bytes, new Uint8Array(5)).subarray(3, 3 + bytes.length);
    assert.deepEqual(decodePostCompleteBuyEvent(view), event, name);
  }
});

test("PostCompleteBuyEvent u64 fields stay exact bigints and the timestamp is signed", () => {
  const edge = decodePostCompleteBuyEvent(fromHex(postComplete.postComplete.tokenQuoted.hex));
  assert.equal(edge.baseOut, 2n ** 64n - 1n);
  assert.equal(edge.quoteIn, 2n ** 53n + 1n);
  // a rate past 2^53 (and past i64) stays exact; a number would round it
  assert.equal(edge.feeBasisPoints, 2n ** 63n);
  assert.equal(edge.poolBaseReservesBefore, 2n ** 63n - 1n);
  assert.equal(edge.timestamp, -1);
  assert.equal(edge.quoteMint?.toBase58(), postComplete.accounts.quoteMint);

  // only an all-zero quote mint means SOL; one non-zero byte keeps the mint
  assert.equal(decodePostCompleteBuyEvent(solQuoted).quoteMint, null);
  const oneByte = Uint8Array.from(solQuoted);
  oneByte[8 + 96 + 31] = 1;
  const mint = new Uint8Array(32);
  mint[31] = 1;
  assert.deepEqual(decodePostCompleteBuyEvent(oneByte).quoteMint, new PublicKey(mint));
});

test("block0_fee stays raw bytes; a body older than the field leaves it null", () => {
  const current = decodePostCompleteBuyEvent(solQuoted);
  assert.ok(current.block0FeeRaw instanceof Uint8Array);
  assert.deepEqual(current.block0FeeRaw, Uint8Array.of(1, 2, 3, 4, 5, 6, 7, 8));
  const older = decodePostCompleteBuyEvent(fromHex(postComplete.postComplete.beforeBlock0.hex));
  assert.equal(older.block0FeeRaw, null);
  assert.equal(older.layout, "known");

  // returned bytes are copies: writing to the payload later changes no decoded value
  const payload = concatBytes(solQuoted, Uint8Array.of(9));
  const event = decodePostCompleteBuyEvent(payload);
  payload.fill(0xee, 8 + 224);
  assert.deepEqual(event.block0FeeRaw, Uint8Array.of(1, 2, 3, 4, 5, 6, 7, 8));
  assert.deepEqual(event.trailing, Uint8Array.of(9));
});

test("truncated PostCompleteBuyEvent payloads are refused at every cut, dispatcher included", () => {
  const full = postComplete.postComplete.solQuoted.fields;
  for (let length = 8; length < solQuoted.length; length += 1) {
    const cut = solQuoted.subarray(0, length);
    if (length === 8 + 224) {
      // exactly the older 224-byte layout: same fields, block0_fee absent (the ambiguity events.ts states)
      const event = decodePostCompleteBuyEvent(cut);
      assert.equal(event.block0FeeRaw, null);
      assert.deepEqual({ ...inFixtureNotation(event), block0FeeRaw: full.block0FeeRaw }, full);
      continue;
    }
    const refusal = length < 8 + 224 ? /^Buffer underflow/ : /^PostCompleteBuyEvent has a partial block0_fee field$/;
    for (const decode of [decodePostCompleteBuyEvent, decodePumpEvent]) {
      assert.throws(() => decode(cut), (error: unknown) => error instanceof EventDecodeError && refusal.test(error.message),
        "length " + length);
    }
  }
  for (let length = 0; length < 8; length += 1) {
    assert.throws(() => decodePostCompleteBuyEvent(solQuoted.subarray(0, length)),
      /^EventDecodeError: Not a pump\.fun PostCompleteBuyEvent$/);
  }
});

test("an extended PostCompleteBuyEvent keeps its known fields and flags its tail", () => {
  const known = inFixtureNotation(decodePostCompleteBuyEvent(solQuoted));
  for (const tail of [Uint8Array.of(0xab, 0x12, 0xef), new Uint8Array(8).fill(0x5a)]) {
    const event = decodePostCompleteBuyEvent(concatBytes(solQuoted, tail));
    assert.equal(event.layout, "extended-unknown");
    assert.equal(event.prefixLayout, "known");
    assert.deepEqual(event.unknownTail, { length: tail.length, sha256: createHash("sha256").update(tail).digest("hex") });
    assert.deepEqual(event.trailing, tail);
    assert.deepEqual(inFixtureNotation(event), known);
    const routed = decodePumpEvent(concatBytes(solQuoted, tail));
    assert.deepEqual(routed, { kind: "postComplete", event });
  }
});

test("the dispatcher routes PostCompleteBuyEvent bytes to the postComplete kind", () => {
  assert.deepEqual(decodePumpEvent(solQuoted), { kind: "postComplete", event: decodePostCompleteBuyEvent(solQuoted) });
  // each decoder refuses the other's discriminator
  assert.throws(() => decodePostCompleteBuyEvent(sellPayload), /^EventDecodeError: Not a pump\.fun PostCompleteBuyEvent$/);
  assert.throws(() => decodeTradeEvent(solQuoted), /^EventDecodeError: Not a pump\.fun TradeEvent$/);
});

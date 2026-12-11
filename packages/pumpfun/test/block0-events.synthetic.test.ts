import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, it } from "node:test";
import { PublicKey } from "@bark/solana";
import { decodeCompleteEvent, decodeCreateEvent, decodeTradeEvent, EventDecodeError } from "../src/events.js";
import { decodePumpfunTransactionDetailed } from "../src/decode-transaction.js";
import { parsePumpLogs } from "../src/parse.js";
import { DISCRIMINATORS } from "../src/programs.js";
import { DRIFT_FIXTURES } from "./fixtures/decoder-drift.synthetic.js";
import { syntheticPumpTrace } from "./program-frame.synthetic.js";

// Synthetic fixed fields from the documented CreateEvent and CompleteEvent
// layouts; these are not captured events or qualification evidence.
const fixtures = {
  synthetic: true,
  create: Buffer.concat([Buffer.from(DISCRIMINATORS.createEvent, "hex"), Buffer.alloc(264)]),
  complete: Buffer.concat([Buffer.from(DISCRIMINATORS.completeEvent, "hex"), Buffer.alloc(136)]),
  tail: Buffer.from([0xab, 0x12, 0xef]),
} as const;

const tailDescription = {
  length: fixtures.tail.length,
  sha256: createHash("sha256").update(fixtures.tail).digest("hex"),
};

function extended(bytes: Uint8Array): Buffer {
  return Buffer.concat([bytes, fixtures.tail]);
}

function assertExtended(event: object): void {
  assert.equal(Reflect.get(event, "layout"), "extended-unknown");
  assert.deepEqual(Reflect.get(event, "unknownTail"), tailDescription);
}

function logs(bytes: Uint8Array): string[] {
  return syntheticPumpTrace.frame("Program data: " + Buffer.from(bytes).toString("base64"));
}

describe("synthetic Block-0 event drift contracts", () => {
  it("synthetic TradeEvent extension exposes raw Block-0 bytes only and absence is explicit", () => {
    assert.equal(DRIFT_FIXTURES.synthetic, true);
    // A no-option sell prefix with one shareholder, then the historical and
    // reported new optional fields (eight bytes each).
    assert.equal(DRIFT_FIXTURES.eventPrefix.length, 417);
    assert.equal(DRIFT_FIXTURES.oldEvent.length, 425);
    assert.equal(DRIFT_FIXTURES.newEvent.length, 433);
    const old = decodeTradeEvent(DRIFT_FIXTURES.oldEvent);
    const next = decodeTradeEvent(DRIFT_FIXTURES.newEvent);
    assert.equal(old.layout, "v2");
    assert.equal(next.layout, "v2");
    assert.equal(old.block0Fee, null);
    assert.equal(Reflect.get(old, "block0FeeRaw"), null);
    assert.equal(next.block0Fee, null);
    assert.deepEqual(Reflect.get(next, "block0FeeRaw"), Uint8Array.from(DRIFT_FIXTURES.newEvent.subarray(-8)));
    const zero = Buffer.from(DRIFT_FIXTURES.newEvent);
    zero.fill(0, zero.length - 8);
    assert.deepEqual(Reflect.get(decodeTradeEvent(zero), "block0FeeRaw"), new Uint8Array(8));
  });

  it("synthetic TradeEvent distinguishes a complete prefix from an unknown appended tail", () => {
    const base = decodeTradeEvent(DRIFT_FIXTURES.newEvent);
    assert.equal(Reflect.get(base, "unknownTail"), undefined);
    const bytes = extended(DRIFT_FIXTURES.newEvent);
    const next = decodeTradeEvent(bytes);
    assertExtended(next);
    assert.equal(next.solAmount, base.solAmount);
    assert.deepEqual(Reflect.get(next, "block0FeeRaw"), Reflect.get(base, "block0FeeRaw"));
    bytes[bytes.length - 1] = 0x42;
    bytes[DRIFT_FIXTURES.newEvent.length - 1] = 0x43;
    assertExtended(next);
    assert.deepEqual(Reflect.get(next, "block0FeeRaw"), Uint8Array.from(DRIFT_FIXTURES.newEvent.subarray(-8)));
    for (const length of [DRIFT_FIXTURES.oldEvent.length - 1, DRIFT_FIXTURES.newEvent.length - 1]) {
      assert.throws(() => decodeTradeEvent(DRIFT_FIXTURES.newEvent.subarray(0, length)), EventDecodeError);
    }
  });

  it("synthetic CreateEvent and CompleteEvent preserve an unknown tail only after the entire known prefix", () => {
    assert.equal(fixtures.synthetic, true);
    assert.equal(fixtures.create.length, 272);
    assert.equal(fixtures.complete.length, 144);
    for (const [bytes, decode] of [[fixtures.create, decodeCreateEvent], [fixtures.complete, decodeCompleteEvent]] as const) {
      const base = decode(bytes);
      assert.equal(Reflect.get(base, "unknownTail"), undefined);
      const next = decode(extended(bytes));
      assertExtended(next);
      assert.deepEqual(next.mint, base.mint);
      assert.deepEqual(Array.from(next.trailing), Array.from(fixtures.tail));
      assert.throws(() => decode(bytes.subarray(0, -1)), EventDecodeError);
    }
  });

  it("synthetic transaction observations retain unknown-layout evidence and non-native quote identity", () => {
    const bytes = Buffer.from(DRIFT_FIXTURES.newEvent);
    bytes.writeBigUInt64LE(91n, 8 + 32); // sol_amount
    bytes.writeBigUInt64LE(7n, 8 + 40); // token_amount
    bytes.fill(0x31, 8 + 295 + 34, 8 + 327 + 34); // quote_mint after one shareholder
    bytes.writeBigUInt64LE(14n, 8 + 327 + 34); // quote_amount
    const expectedQuoteMint = new PublicKey(new Uint8Array(32).fill(0x31));
    const logMessages = logs(extended(bytes));
    const parsed = parsePumpLogs(logMessages, { signature: "synthetic-block0-event", slot: 1 });
    assert.equal(parsed.trades.length, 1);
    const trade = parsed.trades[0]!;
    assertExtended(trade);
    assert.deepEqual(trade.block0FeeRaw, Uint8Array.from(bytes.subarray(-8)));
    assert.equal(trade.quoteAmount, 14n);
    assert.deepEqual(trade.quoteMint, expectedQuoteMint);
    const detailed = decodePumpfunTransactionDetailed({ meta: { err: null, logMessages } });
    assert.equal(detailed.trades.length, 1);
    assertExtended(detailed.trades[0]!);
    assert.equal(detailed.trades[0]!.quoteMint, expectedQuoteMint.toBase58());
    assert.equal(detailed.trades[0]!.quoteSize, 14n);
  });

  it("synthetic launch/completion parsing retains extension evidence", () => {
    const result = parsePumpLogs(syntheticPumpTrace.frame(
      "Program data: " + extended(fixtures.create).toString("base64"),
      "Program data: " + extended(fixtures.complete).toString("base64"),
    ), { signature: "synthetic-block0-event", slot: 1 });
    assert.equal(result.creates.length, 1);
    assert.equal(result.completions.length, 1);
    assertExtended(result.creates[0]!);
    assertExtended(result.completions[0]!);
  });

  it.todo("TODO(frontier: F3): reviewed Block-0 tax meaning and fee consent before authoritative accounting");
});

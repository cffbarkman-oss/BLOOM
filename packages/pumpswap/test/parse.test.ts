import assert from "node:assert/strict";
import { test } from "node:test";
import { encodeBase58, fromHex } from "@bark/solana";
import { decodeSwapEvent } from "../src/events.js";
import { parseAmmTransaction } from "../src/parse.js";
import { DISCRIMINATORS, PUMPSWAP_PROGRAM_ID } from "../src/programs.js";
import { AMM_CAPTURE } from "./fixtures.js";
import { syntheticAmmTrace } from "./program-frame.synthetic.js";

function logsFrom(hex: string): string[] {
  return [
    "Program log: Instruction: Sell",
    "Program data: " + Buffer.from(hex, "hex").toString("base64"),
  ];
}

function distinctSellEvents(): string[] {
  const second = Buffer.from(AMM_CAPTURE.sellEventHex, "hex");
  const quoteAmountOffset = 64; // discriminator, timestamp, then six u64 fields
  second.writeBigUInt64LE(second.readBigUInt64LE(quoteAmountOffset) - 1n, quoteAmountOffset);
  return [AMM_CAPTURE.sellEventHex, second.toString("hex")];
}

function parseSellEvents(logEvents: string[], cpiEvents: string[], withContext = true) {
  return parseAmmTransaction({
    slot: AMM_CAPTURE.slot,
    blockTime: AMM_CAPTURE.blockTime,
    meta: {
      err: null, fee: 5_000, preBalances: [], postBalances: [],
      logMessages: logEvents.flatMap(hex => withContext ? syntheticAmmTrace.frame(...logsFrom(hex)) : logsFrom(hex)),
      innerInstructions: [{
        index: 0,
        instructions: cpiEvents.map((hex) => ({
          programId: PUMPSWAP_PROGRAM_ID.toBase58(),
          accounts: [],
          data: encodeBase58(fromHex(DISCRIMINATORS.eventCpi + hex)),
        })),
      }],
    },
    transaction: { message: { accountKeys: [], instructions: [] }, signatures: [AMM_CAPTURE.signature] },
  });
}

test("parses the captured sell into one swap", () => {
  const parsed = parseAmmTransaction({
    slot: AMM_CAPTURE.slot,
    blockTime: AMM_CAPTURE.blockTime,
    meta: { err: null, fee: 5_000, preBalances: [], postBalances: [], logMessages: syntheticAmmTrace.frame(...logsFrom(AMM_CAPTURE.sellEventHex)) },
    transaction: { message: { accountKeys: [], instructions: [] }, signatures: [AMM_CAPTURE.signature] },
  });

  assert.equal(parsed.swaps.length, 1);
  const swap = parsed.swaps[0];
  assert.ok(swap !== undefined);
  assert.equal(swap.side, "sell");
  assert.equal(swap.baseAmount, 1_140_772_847_528n);
  assert.equal(swap.quoteAmount, 8_415_430_628n);
  assert.equal(swap.userQuoteAmount, 8_331_276_320n);
  const decoded = decodeSwapEvent(fromHex(AMM_CAPTURE.sellEventHex));
  assert.ok(decoded !== null && decoded.layout === "sell");
  assert.equal(swap.poolVirtualQuoteReserves, decoded.virtualQuoteReserves);
});

test("parses a base58 inner-instruction event when logs are absent", () => {
  const parsed = parseAmmTransaction({
    slot: AMM_CAPTURE.slot,
    blockTime: AMM_CAPTURE.blockTime,
    meta: {
      err: null, fee: 5_000, preBalances: [], postBalances: [], logMessages: [],
      innerInstructions: [{
        index: 0,
        instructions: [{
          programId: PUMPSWAP_PROGRAM_ID.toBase58(),
          accounts: [],
          data: encodeBase58(fromHex(DISCRIMINATORS.eventCpi + AMM_CAPTURE.sellEventHex)),
        }],
      }],
    },
    transaction: { message: { accountKeys: [], instructions: [] }, signatures: [AMM_CAPTURE.signature] },
  });

  assert.equal(parsed.swaps.length, 1);
  const swap = parsed.swaps[0];
  assert.ok(swap !== undefined);
  assert.equal(swap.side, "sell");
  assert.equal(swap.baseAmount, 1_140_772_847_528n);
  assert.equal(swap.quoteAmount, 8_415_430_628n);
  assert.equal(swap.userQuoteAmount, 8_331_276_320n);
});

test("returns nothing for unrelated logs", () => {
  const parsed = parseAmmTransaction({
    slot: 1,
    blockTime: null,
    meta: { err: null, fee: 0, preBalances: [], postBalances: [], logMessages: ["Program log: hi"] },
    transaction: { message: { accountKeys: [], instructions: [] }, signatures: ["sig"] },
  });
  assert.deepEqual(parsed.swaps, []);
});

test("keeps equal-base sells with different quote outputs in logs", () => {
  const parsed = parseSellEvents(distinctSellEvents(), []);
  assert.deepEqual(parsed.swaps.map((swap) => [swap.baseAmount, swap.quoteAmount]), [
    [1_140_772_847_528n, 8_415_430_628n],
    [1_140_772_847_528n, 8_415_430_627n],
  ]);
});

test("keeps equal-base sells with different quote outputs in inner instructions", () => {
  const parsed = parseSellEvents([], distinctSellEvents());
  assert.deepEqual(parsed.swaps.map((swap) => [swap.baseAmount, swap.quoteAmount]), [
    [1_140_772_847_528n, 8_415_430_628n],
    [1_140_772_847_528n, 8_415_430_627n],
  ]);
});

test("counts each sell once when the complete trace appears in logs and inner instructions", () => {
  const events = distinctSellEvents();
  const parsed = parseSellEvents(events, events);
  assert.deepEqual(parsed.swaps.map((swap) => swap.quoteAmount), [8_415_430_628n, 8_415_430_627n]);
});

test("does not double count an attributed event followed by a repeated unframed log fragment", () => {
  const event = AMM_CAPTURE.sellEventHex;
  const parsed = parseAmmTransaction({
    slot: AMM_CAPTURE.slot,
    meta: { err: null, fee: 5_000, preBalances: [], postBalances: [],
      logMessages: [...syntheticAmmTrace.frame(...logsFrom(event)), ...logsFrom(event)] },
    transaction: { message: { accountKeys: [], instructions: [] }, signatures: [AMM_CAPTURE.signature] },
  });
  assert.equal(parsed.swaps.length, 1);
  assert.equal(parsed.unattributed, 1);
});

test("AUD-068: a repeated log fragment without invocation context is unattributed", () => {
  const event = AMM_CAPTURE.sellEventHex;
  const parsed = parseSellEvents([event, event], [], false);
  assert.equal(parsed.swaps.length, 0);
  assert.equal(parsed.unattributed, 2);
});

test("counts identical sell payloads at separate CPI positions", () => {
  const event = AMM_CAPTURE.sellEventHex;
  assert.equal(parseSellEvents([], [event, event]).swaps.length, 2);
});

test("counts identical sell payloads in separate logged invocations", () => {
  const program = PUMPSWAP_PROGRAM_ID.toBase58();
  const logs = [`Program ${program} invoke [1]`, ...logsFrom(AMM_CAPTURE.sellEventHex), `Program ${program} success`];
  const parsed = parseAmmTransaction({
    slot: AMM_CAPTURE.slot,
    blockTime: AMM_CAPTURE.blockTime,
    meta: { err: null, fee: 5_000, preBalances: [], postBalances: [], logMessages: [...logs, ...logs] },
    transaction: { message: { accountKeys: [], instructions: [] }, signatures: [AMM_CAPTURE.signature] },
  });
  assert.equal(parsed.swaps.length, 2);
});

test("AUD-067: a partial recorded log trace is supplemented once by CPI events", () => {
  const [first, second] = distinctSellEvents() as [string, string];
  const parsed = parseSellEvents([first], [first, second, second]);
  assert.deepEqual(parsed.swaps.map((swap) => swap.quoteAmount), [
    8_415_430_628n, 8_415_430_627n, 8_415_430_627n,
  ]);
});

test("AUD-067: log and CPI copies are matched by occurrence, not just payload equality", () => {
  const first = AMM_CAPTURE.sellEventHex;
  assert.equal(parseSellEvents([first], [first, first]).swaps.length, 2);
});

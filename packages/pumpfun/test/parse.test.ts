import assert from "node:assert/strict";
import { test } from "node:test";
import { encodeBase58 } from "@bark/solana";
import { parsePumpLogs, parsePumpTransaction } from "../src/parse.js";
import { DISCRIMINATORS, PUMP_PROGRAM_ID } from "../src/programs.js";
import { LAUNCH_CAPTURE, TRADE_CAPTURE } from "./fixtures.js";
import { syntheticPumpTrace } from "./program-frame.synthetic.js";

function dataLine(hex: string): string {
  return "Program data: " + Buffer.from(hex, "hex").toString("base64");
}

const SELL_LOGS = syntheticPumpTrace.frame(...TRADE_CAPTURE.logLines);

// Keep the SOL amount, mint, and user fixed while varying the token amount.
const SECOND_TRADE = Buffer.from(TRADE_CAPTURE.tradeEventHex, "hex");
const TOKEN_AMOUNT_OFFSET = 8 + 32 + 8; // discriminator, mint, SOL amount
const FIRST_TOKEN_AMOUNT = SECOND_TRADE.readBigUInt64LE(TOKEN_AMOUNT_OFFSET);
SECOND_TRADE.writeBigUInt64LE(FIRST_TOKEN_AMOUNT + 1n, TOKEN_AMOUNT_OFFSET);

const LAUNCH_LOGS = syntheticPumpTrace.frame(
  "Program log: Instruction: CreateV2",
  dataLine(LAUNCH_CAPTURE.createEventHex),
  "Program log: Instruction: BuyV2",
  dataLine(LAUNCH_CAPTURE.buyEventHex),
);

test("extracts one sell from captured payload bytes in a synthetic invocation trace", () => {
  const parsed = parsePumpLogs(SELL_LOGS, {
    signature: TRADE_CAPTURE.signature,
    slot: TRADE_CAPTURE.slot,
    blockTime: TRADE_CAPTURE.blockTime,
  });

  assert.equal(parsed.trades.length, 1);
  const trade = parsed.trades[0];
  assert.ok(trade !== undefined);
  assert.equal(trade.kind, "sell");
  assert.equal(trade.solAmount, 1_559_679_685n);
  assert.equal(trade.feeBasisPoints, 95);
  assert.equal(trade.fee, 14_816_958n);
  assert.equal(trade.creatorFeeBasisPoints, 30);
  assert.equal(trade.creatorFee, 4_679_040n);
  assert.equal(trade.ixName, "sell");
  assert.ok(trade.creator !== null);
  assert.equal(parsed.creates.length, 0);
});

test("extracts a launch and its follow-on buy", () => {
  const parsed = parsePumpLogs(LAUNCH_LOGS, {
    signature: LAUNCH_CAPTURE.signature,
    slot: LAUNCH_CAPTURE.slot,
  });

  assert.equal(parsed.creates.length, 1);
  const create = parsed.creates[0];
  assert.ok(create !== undefined);
  assert.equal(create.name, "79");
  assert.equal(create.symbol, "79");
  assert.equal(create.isMayhemMode, true);
  assert.equal(create.bondingCurve.toBase58().length > 0, true);

  assert.equal(parsed.trades.length, 1);
  const buy = parsed.trades[0];
  assert.ok(buy !== undefined);
  assert.equal(buy.kind, "buy");
  assert.equal(buy.mint.toBase58(), create.mint.toBase58());
});

test("extracts a sell from base58 jsonParsed inner instruction data when logs are missing", () => {
  const parsed = parsePumpTransaction({
    slot: TRADE_CAPTURE.slot,
    blockTime: TRADE_CAPTURE.blockTime,
    meta: {
      err: null,
      fee: 0,
      preBalances: [],
      postBalances: [],
      logMessages: [],
      innerInstructions: [{
        index: 0,
        instructions: [{
          programId: PUMP_PROGRAM_ID.toBase58(),
          accounts: [],
          data: encodeBase58(Buffer.from(DISCRIMINATORS.eventCpi + TRADE_CAPTURE.tradeEventHex, "hex")),
        }],
      }],
    },
    transaction: { message: { accountKeys: [], instructions: [] }, signatures: [TRADE_CAPTURE.signature] },
  });

  assert.equal(parsed.trades.length, 1);
  assert.deepEqual(parsed.trades, parsePumpLogs(SELL_LOGS, {
    signature: TRADE_CAPTURE.signature,
    slot: TRADE_CAPTURE.slot,
    blockTime: TRADE_CAPTURE.blockTime,
  }).trades);
});

test("ignores unrelated transactions", () => {
  const parsed = parsePumpLogs(["Program log: Instruction: Transfer"], {
    signature: "sig",
    slot: 1,
  });
  assert.deepEqual(parsed.trades, []);
  assert.deepEqual(parsed.creates, []);
});

test("does not double count when an event is logged twice", () => {
  // The attributed occurrence is usable; its unframed repeated fragment is not.
  const parsed = parsePumpLogs([...SELL_LOGS, ...TRADE_CAPTURE.logLines], {
    signature: TRADE_CAPTURE.signature,
    slot: TRADE_CAPTURE.slot,
  });
  assert.equal(parsed.trades.length, 1);
  assert.equal(parsed.unattributed, 1);
});

test("AUD-068: a repeated log fragment without invocation context is unattributed", () => {
  const parsed = parsePumpLogs([...TRADE_CAPTURE.logLines, ...TRADE_CAPTURE.logLines], {
    signature: TRADE_CAPTURE.signature,
    slot: TRADE_CAPTURE.slot,
  });
  assert.equal(parsed.trades.length, 0);
  assert.equal(parsed.unattributed, 2);
});

test("preserves trades with equal SOL amounts and different token amounts in log order", () => {
  const parsed = parsePumpLogs(syntheticPumpTrace.frame(
    dataLine(TRADE_CAPTURE.tradeEventHex),
    dataLine(SECOND_TRADE.toString("hex")),
  ), {
    signature: TRADE_CAPTURE.signature,
    slot: TRADE_CAPTURE.slot,
  });

  assert.deepEqual(parsed.trades.map((trade) => trade.tokenAmount), [
    FIRST_TOKEN_AMOUNT, FIRST_TOKEN_AMOUNT + 1n,
  ]);
  assert.deepEqual(parsed.trades.map((trade) => trade.solAmount), [1_559_679_685n, 1_559_679_685n]);
});

function parseTradeEvents(logMessages: string[], cpiEvents: string[]) {
  return parsePumpTransaction({
    slot: TRADE_CAPTURE.slot,
    meta: {
      err: null,
      fee: 0,
      preBalances: [],
      postBalances: [],
      logMessages,
      innerInstructions: [{
        index: 0,
        instructions: cpiEvents.map((hex) => ({
          programId: PUMP_PROGRAM_ID.toBase58(),
          accounts: [],
          data: encodeBase58(Buffer.from(DISCRIMINATORS.eventCpi + hex, "hex")),
        })),
      }],
    },
    transaction: { message: { accountKeys: [], instructions: [] }, signatures: [TRADE_CAPTURE.signature] },
  });
}

test("preserves trades with equal SOL amounts and different token amounts in CPI order", () => {
  const parsed = parseTradeEvents([], [TRADE_CAPTURE.tradeEventHex, SECOND_TRADE.toString("hex")]);

  assert.deepEqual(parsed.trades.map((trade) => trade.tokenAmount), [
    FIRST_TOKEN_AMOUNT, FIRST_TOKEN_AMOUNT + 1n,
  ]);
});

test("counts identical trade payloads at separate CPI positions", () => {
  const event = TRADE_CAPTURE.tradeEventHex;
  const parsed = parseTradeEvents([], [event, event]);
  assert.equal(parsed.trades.length, 2);
});

test("counts identical trade payloads in separate logged invocations without counting CPI copies", () => {
  const event = TRADE_CAPTURE.tradeEventHex;
  const program = PUMP_PROGRAM_ID.toBase58();
  const logs = [`Program ${program} invoke [1]`, dataLine(event), `Program ${program} success`];
  const parsed = parseTradeEvents([...logs, ...logs], [event, event]);
  assert.equal(parsed.trades.length, 2);
});

test("AUD-067: a partial recorded log trace is supplemented once by CPI events", () => {
  const first = TRADE_CAPTURE.tradeEventHex;
  const second = SECOND_TRADE.toString("hex");
  const parsed = parseTradeEvents(syntheticPumpTrace.frame(dataLine(first)), [first, second, second]);
  assert.deepEqual(parsed.trades.map((trade) => trade.tokenAmount), [
    FIRST_TOKEN_AMOUNT, FIRST_TOKEN_AMOUNT + 1n, FIRST_TOKEN_AMOUNT + 1n,
  ]);
});

test("AUD-067: log and CPI copies are matched by occurrence, not just payload equality", () => {
  const first = TRADE_CAPTURE.tradeEventHex;
  const parsed = parseTradeEvents(syntheticPumpTrace.frame(dataLine(first)), [first, first]);
  assert.equal(parsed.trades.length, 2);
});

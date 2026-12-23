import assert from "node:assert/strict";
import { test } from "node:test";
import { encodeBase58, PublicKey, type RpcTransaction } from "@bark/solana";
import { decodePumpfunTransactionDetailed } from "../src/decode-transaction.js";
import { parsePumpLogs, parsePumpTransaction, type ParseOptions } from "../src/parse.js";
import {
  DISCRIMINATORS,
  PUMP_FEE_PROGRAM_ID,
  PUMP_PROGRAM_ID,
  PUMP_ROUTER_PROGRAM_ID,
} from "../src/programs.js";
import { LAUNCH_CAPTURE, TRADE_CAPTURE } from "./fixtures.js";
import { syntheticPumpTrace } from "./program-frame.synthetic.js";

function dataLine(hex: string): string {
  return "Program data: " + Buffer.from(hex, "hex").toString("base64");
}

/** Synthetic transaction around the captured sell payload: caller-chosen err, logs and emit_cpi program. */
function syntheticSellTransaction(
  logMessages: string[],
  options: { err?: unknown; cpiProgramId?: string } = {},
): RpcTransaction {
  return {
    slot: TRADE_CAPTURE.slot,
    blockTime: TRADE_CAPTURE.blockTime,
    meta: {
      err: options.err ?? null,
      fee: 0,
      preBalances: [],
      postBalances: [],
      logMessages,
      innerInstructions: options.cpiProgramId === undefined ? [] : [{
        index: 0,
        instructions: [{
          programId: options.cpiProgramId,
          accounts: [],
          data: encodeBase58(Buffer.from(DISCRIMINATORS.eventCpi + TRADE_CAPTURE.tradeEventHex, "hex")),
        }],
      }],
    },
    transaction: { message: { accountKeys: [], instructions: [] }, signatures: [TRADE_CAPTURE.signature] },
  };
}

function u64le(value: bigint): Buffer {
  const out = Buffer.alloc(8);
  out.writeBigUInt64LE(value);
  return out;
}

/**
 * Synthetic historical (v1, 217-byte body) TradeEvent. The fee basis-point
 * fields are deliberately nonzero so a projection that drops them is visible.
 */
const SYNTHETIC_V1_TRADE = {
  synthetic: true,
  feeBasisPoints: 95n,
  fee: 9_500n,
  creatorFeeBasisPoints: 30n,
  creatorFee: 3_000n,
  hex: Buffer.concat([
    Buffer.from(DISCRIMINATORS.tradeEvent, "hex"),
    Buffer.alloc(32, 1), // mint
    u64le(1_000_000n), // sol_amount
    u64le(200_000n), // token_amount
    Buffer.of(1), // is_buy
    Buffer.alloc(32, 2), // user
    u64le(1_700_000_000n), // timestamp (i64)
    u64le(30_000_000_000n), // virtual_sol_reserves
    u64le(1_073_000_000_000_000n), // virtual_token_reserves
    u64le(2_000_000n), // real_sol_reserves
    u64le(793_100_000_000_000n), // real_token_reserves
    Buffer.alloc(32, 3), // fee_recipient
    u64le(95n), // fee_basis_points
    u64le(9_500n), // fee
    Buffer.alloc(32, 4), // creator
    u64le(30n), // creator_fee_basis_points
    u64le(3_000n), // creator_fee
  ]).toString("hex"),
} as const;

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

test("extracts one sell from captured payload bytes in a synthetic invocation trace", async (t) => {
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

  await t.test("F5: a failed transaction is flagged but its attributed events are still returned", () => {
    // characterization, not qualification: F5. The parse path (what `bark capture` renders)
    // keeps the events of a reverted transaction and only sets `failed`; the indexable
    // decoders discard reverts. Whether retaining them here is intended is undocumented.
    const program = PUMP_PROGRAM_ID.toBase58();
    const failedTrace = [
      `Program ${program} invoke [1]`,
      ...TRADE_CAPTURE.logLines,
      `Program ${program} failed: custom program error: 0x1772`,
    ];
    const revert = { InstructionError: [0, { Custom: 6002 }] };

    const landed = parsePumpTransaction(syntheticSellTransaction(SELL_LOGS));
    assert.equal(landed.failed, false);
    assert.deepEqual(landed.trades, parsed.trades);

    const reverted = parsePumpTransaction(syntheticSellTransaction(failedTrace, { err: revert }));
    assert.equal(reverted.failed, true);
    assert.equal(reverted.unattributed, 0);
    assert.deepEqual(reverted.trades, parsed.trades);

    const revertedCpiOnly = parsePumpTransaction(
      syntheticSellTransaction([], { err: revert, cpiProgramId: program }),
    );
    assert.equal(revertedCpiOnly.failed, true);
    assert.deepEqual(revertedCpiOnly.trades, parsed.trades);

    // A transaction without meta has an unknown outcome; today it reads as not failed
    // (and empty), so `failed === false` alone is not evidence that a transaction landed.
    const noMeta = parsePumpTransaction({ ...syntheticSellTransaction(SELL_LOGS), meta: null });
    assert.equal(noMeta.failed, false);
    assert.deepEqual(noMeta.trades, []);
    assert.equal(noMeta.computeUnits, null);
  });

  await t.test("F12: v1 trades project amounts but zero both fee basis-point fields", () => {
    const v1 = parsePumpLogs(syntheticPumpTrace.frame(dataLine(SYNTHETIC_V1_TRADE.hex)), {
      signature: "synthetic-v1",
      slot: 1,
    });
    assert.equal(SYNTHETIC_V1_TRADE.hex.length / 2, 8 + 217);
    assert.equal(v1.trades.length, 1);
    const legacy = v1.trades[0];
    assert.ok(legacy !== undefined);
    assert.equal(legacy.layout, "v1");
    assert.equal(legacy.kind, "buy");
    assert.equal(legacy.ixName, "buy");
    // Amounts are projected from the payload.
    assert.equal(legacy.fee, SYNTHETIC_V1_TRADE.fee);
    assert.equal(legacy.creatorFee, SYNTHETIC_V1_TRADE.creatorFee);
    assert.equal(legacy.solAmount, 1_000_000n);
    assert.equal(legacy.quoteAmount, legacy.solAmount);
    assert.equal(legacy.virtualQuoteReserves, legacy.virtualSolReserves);
    assert.equal(legacy.realQuoteReserves, legacy.realSolReserves);
    assert.equal(legacy.quoteMint, null);
    assert.equal(legacy.creator, null);
    assert.deepEqual(legacy.shareholders, []);
    assert.equal(legacy.cashback, 0n);
    assert.equal(legacy.buybackFee, 0n);
    assert.equal(legacy.mayhemMode, false);
    // characterization, not qualification: F12. The payload carries 95 / 30 bps, but the
    // v1 projection reports 0 for both, which reads as "no fee rate" rather than unknown
    // (compare owner pick 8 Dec F5: an unreported venue fee shows as unknown, never as
    // 0 bps). Changing this needs a source change, not a test change.
    assert.notEqual(SYNTHETIC_V1_TRADE.feeBasisPoints, 0n);
    assert.notEqual(SYNTHETIC_V1_TRADE.creatorFeeBasisPoints, 0n);
    assert.equal(legacy.feeBasisPoints, 0);
    assert.equal(legacy.creatorFeeBasisPoints, 0);
  });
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

test("AUD-068: a repeated log fragment without invocation context is unattributed", async (t) => {
  const parsed = parsePumpLogs([...TRADE_CAPTURE.logLines, ...TRADE_CAPTURE.logLines], {
    signature: TRADE_CAPTURE.signature,
    slot: TRADE_CAPTURE.slot,
  });
  assert.equal(parsed.trades.length, 0);
  assert.equal(parsed.unattributed, 2);

  // Synthetic router traces (F9): the capture keeps the payload and log text, not the
  // original invoke/exit lines, so these frames are test inputs, not historical evidence.
  const router = PUMP_ROUTER_PROGRAM_ID.toBase58();
  const pump = PUMP_PROGRAM_ID.toBase58();
  const feeProgram = PUMP_FEE_PROGRAM_ID.toBase58();
  const sellData = dataLine(TRADE_CAPTURE.tradeEventHex);
  const routerThenPump = [
    `Program ${router} invoke [1]`,
    "Program log: Instruction: PumpBondingCurveSell",
    `Program ${pump} invoke [2]`,
    "Program log: Instruction: Sell",
    sellData,
    `Program ${pump} success`,
    `Program ${router} success`,
  ];
  const inRouterFrame = [
    `Program ${router} invoke [1]`,
    `Program ${pump} invoke [2]`,
    `Program ${pump} success`,
    sellData,
    `Program ${router} success`,
  ];
  const inFeeFrameUnderRouter = [
    `Program ${router} invoke [1]`,
    `Program ${feeProgram} invoke [2]`,
    sellData,
    `Program ${feeProgram} success`,
    `Program ${router} success`,
  ];
  const expected = parsePumpLogs(SELL_LOGS, {
    signature: TRADE_CAPTURE.signature,
    slot: TRADE_CAPTURE.slot,
    blockTime: TRADE_CAPTURE.blockTime,
  }).trades;
  const run = (logs: string[], options?: ParseOptions, cpiProgramId?: string) => parsePumpTransaction(
    syntheticSellTransaction(logs, cpiProgramId === undefined ? {} : { cpiProgramId }),
    options,
  );

  await t.test("F9: router invoke [1] -> pump invoke [2] attributes the event to the pump frame", () => {
    const routed = run(routerThenPump);
    assert.equal(routed.unattributed, 0);
    assert.deepEqual(routed.trades, expected);
  });

  await t.test("F9: by default a data line in the router's own frame is accepted", () => {
    const routed = run(inRouterFrame);
    assert.equal(routed.unattributed, 0);
    assert.deepEqual(routed.trades, expected);
  });

  await t.test("F9: attribution follows the active program, not an accepted ancestor", () => {
    const routed = run(inFeeFrameUnderRouter);
    assert.equal(routed.unattributed, 1);
    assert.deepEqual(routed.trades, []);
  });

  await t.test("F9: the programIds override replaces the defaults for log attribution", () => {
    const pumpOnly = { programIds: [PUMP_PROGRAM_ID] };
    assert.deepEqual(run(routerThenPump, pumpOnly).trades, expected);
    const routerFrame = run(inRouterFrame, pumpOnly);
    assert.equal(routerFrame.unattributed, 1);
    assert.deepEqual(routerFrame.trades, []);

    const routerOnly = run(routerThenPump, { programIds: [PUMP_ROUTER_PROGRAM_ID] });
    assert.equal(routerOnly.unattributed, 1);
    assert.deepEqual(routerOnly.trades, []);

    const none = run(SELL_LOGS, { programIds: [] });
    assert.equal(none.unattributed, 1);
    assert.deepEqual(none.trades, []);

    // An override is used as given, not merged with the defaults.
    const other = run(SELL_LOGS, { programIds: [new PublicKey(Buffer.alloc(32, 7))] });
    assert.equal(other.unattributed, 1);
    assert.deepEqual(other.trades, []);
  });

  await t.test("F9: the programIds override also selects which emit_cpi programs are read", () => {
    assert.deepEqual(run([], undefined, pump).trades, expected);
    assert.deepEqual(run([], undefined, router).trades, expected);
    assert.deepEqual(run([], undefined, feeProgram).trades, []);
    assert.deepEqual(run([], { programIds: [PUMP_PROGRAM_ID] }, router).trades, []);
    assert.deepEqual(run([], { programIds: [PUMP_ROUTER_PROGRAM_ID] }, pump).trades, []);
    assert.deepEqual(run([], { programIds: [] }, pump).trades, []);
  });

  await t.test("F9: the indexable decoder accepts the same router frames as the parse path", () => {
    // decode-transaction.ts keeps its own accepted-program set (no programIds override),
    // so its router acceptance is pinned separately from the parse path above.
    const decode = (logs: string[]) => decodePumpfunTransactionDetailed(syntheticSellTransaction(logs));
    const pumpFramed = decode(SELL_LOGS).trades;
    assert.equal(pumpFramed.length, 1);
    assert.equal(pumpFramed[0]?.side, "sell");

    const routed = decode(routerThenPump);
    assert.equal(routed.unattributed, 0);
    assert.deepEqual(routed.trades, pumpFramed);

    const routerFrame = decode(inRouterFrame);
    assert.equal(routerFrame.unattributed, 0);
    assert.deepEqual(routerFrame.trades, pumpFramed);

    const feeFrame = decode(inFeeFrameUnderRouter);
    assert.equal(feeFrame.unattributed, 1);
    assert.equal(feeFrame.reason, "unattributed");
    assert.deepEqual(feeFrame.trades, []);
  });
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

// Undecodable events: captured mainnet payloads cut or altered here, plus all-zero synthetic bodies.
const PUMP = PUMP_PROGRAM_ID.toBase58();
const CONTEXT = { signature: "synthetic-undecodable", slot: 7 };
const CPI_PREFIX = Buffer.from(DISCRIMINATORS.eventCpi, "hex");
const SELL_EVENT = Buffer.from(TRADE_CAPTURE.tradeEventHex, "hex");
const CREATE_EVENT = Buffer.from(LAUNCH_CAPTURE.createEventHex, "hex");
const CUT_SELL = SELL_EVENT.subarray(0, 72); // as in the cut log line decode-transaction.test.ts holds

function logLine(payload: Uint8Array): string {
  return "Program data: " + Buffer.from(payload).toString("base64");
}

function eventCpi(payload: Uint8Array): string {
  return encodeBase58(Buffer.concat([CPI_PREFIX, payload]));
}

/** A synthetic transaction with the given lines in one pump frame and the given inner instructions. */
function undecodableTrace(
  lines: string[],
  innerData: Array<string | { programId?: string; data?: string }> = [],
): RpcTransaction {
  return {
    slot: CONTEXT.slot,
    meta: {
      err: null, fee: 0, preBalances: [], postBalances: [],
      logMessages: lines.length === 0 ? [] : syntheticPumpTrace.frame(...lines),
      innerInstructions: [{
        index: 0,
        instructions: innerData.map((entry) => ({
          programId: PUMP, accounts: [], ...(typeof entry === "string" ? { data: entry } : entry),
        })),
      }],
    },
    transaction: { message: { accountKeys: [], instructions: [] }, signatures: [CONTEXT.signature] },
  };
}

test("every cut of a captured event either decodes or is counted", () => {
  // A cut that ends exactly on a known layout still decodes, because length alone cannot tell it
  // from a historical event (events.ts). Every other cut must be counted, from whichever source.
  const captured = [
    { name: "sell", payload: SELL_EVENT, decodable: [225, 383, 391] },
    { name: "buy", payload: Buffer.from(LAUNCH_CAPTURE.buyEventHex, "hex"), decodable: [225, 382, 390] },
    { name: "create", payload: CREATE_EVENT, decodable: [343] },
  ];
  const wrong: string[] = [];
  for (const { name, payload, decodable } of captured) {
    assert.equal(decodable.at(-1), payload.length, name + " decodes at its full length");
    for (let length = 0; length <= payload.length; length += 1) {
      const cut = payload.subarray(0, length);
      const expected = decodable.includes(length) ? "1/0" : "0/1";
      const logs = undecodableTrace([logLine(cut)]);
      const sources = {
        log: parsePumpTransaction(logs),
        cpi: parsePumpTransaction(undecodableTrace([], [eventCpi(cut)])),
        both: parsePumpTransaction(undecodableTrace([logLine(cut)], [eventCpi(cut)])),
      };
      for (const [source, parsed] of Object.entries(sources)) {
        const events = parsed.trades.length + parsed.creates.length + parsed.completions.length;
        const got = events + "/" + parsed.unreadable;
        if (got !== expected) wrong.push(`${name} cut to ${length} via ${source}: ${got}, not ${expected}`);
      }
      // The indexable decoder must count the same log lines as unreadable.
      const indexed = decodePumpfunTransactionDetailed(logs).unreadable;
      if (indexed !== sources.log.unreadable) wrong.push(`${name} cut to ${length}: the indexer counts ${indexed}`);
    }
  }
  assert.deepEqual(wrong.slice(0, 5), []);
});

test("full-length events with corrupt length fields are counted, not dropped", () => {
  const corrupt = (source: Buffer, offset: number): Buffer => {
    const out = Buffer.from(source);
    out.writeUInt32LE(0xffff_ffff, offset);
    return out;
  };
  // ix_name length: 8 (discriminator) + 217 (v1 prefix) + 1 + 4 * 8.
  const ixName = 8 + 217 + 33;
  assert.equal(SELL_EVENT.readUInt32LE(ixName), "sell".length);
  // shareholders count: ix_name (4 + 4), mayhem_mode (1), then four u64 fields.
  const shareholders = ixName + 8 + 1 + 32;
  assert.equal(SELL_EVENT.readUInt32LE(shareholders), 0);
  for (const [name, payload] of [
    ["ix_name", corrupt(SELL_EVENT, ixName)],
    ["shareholders", corrupt(SELL_EVENT, shareholders)],
    ["create name", corrupt(CREATE_EVENT, 8)],
    ["complete", Buffer.from(DISCRIMINATORS.completeEvent + "00".repeat(135), "hex")],
    ["postComplete", Buffer.from(DISCRIMINATORS.postCompleteBuyEvent + "00".repeat(223), "hex")],
  ] as const) {
    for (const trace of [undecodableTrace([logLine(payload)]), undecodableTrace([], [eventCpi(payload)])]) {
      const parsed = parsePumpTransaction(trace);
      assert.equal(parsed.unreadable, 1, name);
      assert.deepEqual([parsed.trades, parsed.creates, parsed.completions], [[], [], []], name);
    }
  }
});

test("valid events beside undecodable ones decode identically, in order", () => {
  const valid = [logLine(SELL_EVENT), logLine(CREATE_EVENT), logLine(SECOND_TRADE)] as const;
  const clean = parsePumpTransaction(undecodableTrace([...valid]));
  assert.equal(clean.unreadable, 0, "a readable trace reports zero, not an absent count");
  assert.deepEqual(clean.trades.map((trade) => trade.tokenAmount), [FIRST_TOKEN_AMOUNT, FIRST_TOKEN_AMOUNT + 1n]);
  assert.equal(clean.creates.length, 1);

  const cut = logLine(CUT_SELL);
  const mixed = parsePumpTransaction(undecodableTrace([cut, valid[0], cut, valid[1], valid[2], cut]));
  assert.deepEqual(mixed, { ...clean, unreadable: 3 });

  const viaCpi = parsePumpTransaction(undecodableTrace([], [
    eventCpi(SELL_EVENT), eventCpi(CUT_SELL), eventCpi(CREATE_EVENT), eventCpi(SECOND_TRADE),
  ]));
  assert.deepEqual(viaCpi, { ...clean, unreadable: 1 });
});

test("undecodable log and CPI copies are matched by occurrence", () => {
  const line = logLine(CUT_SELL);
  const copy = eventCpi(CUT_SELL);
  const count = (lines: string[], inner: string[]) => parsePumpTransaction(undecodableTrace(lines, inner)).unreadable;
  assert.equal(count([line], [copy]), 1);
  assert.equal(count([line, line], [copy, copy]), 2);
  assert.equal(count([line], [copy, copy]), 2);
  assert.equal(count([line, line], [copy]), 2);
  assert.equal(count([], [copy, copy]), 2);
  assert.equal(count([line], [eventCpi(SELL_EVENT.subarray(0, 73))]), 2, "different bytes are different frames");
});

test("a cut log line stays counted when its intact CPI copy supplies the trade", () => {
  const parsed = parsePumpTransaction(undecodableTrace([logLine(CUT_SELL)], [eventCpi(SELL_EVENT)]));
  assert.deepEqual(parsed.trades, parsePumpTransaction(undecodableTrace([logLine(SELL_EVENT)])).trades);
  assert.equal(parsed.trades.length, 1);
  assert.equal(parsed.unreadable, 1);
});

test("counts only undecodable frames of an accepted program that may hold an event", async (t) => {
  const foreign = PUMP_FEE_PROGRAM_ID.toBase58();
  const inner = (entry: { programId?: string; data?: string }) =>
    parsePumpTransaction(undecodableTrace([], [entry])).unreadable;

  await t.test("instruction data that is not base58 cannot be ruled out as an event", () => {
    const damaged = "0" + eventCpi(SELL_EVENT).slice(1); // zero is outside the base58 alphabet
    assert.equal(inner({ data: damaged }), 1);
    assert.equal(inner({ programId: foreign, data: damaged }), 0);
  });

  await t.test("ordinary instructions of the program are not events", () => {
    assert.equal(inner({ data: encodeBase58(Buffer.from(DISCRIMINATORS.sell + "00".repeat(16), "hex")) }), 0);
    assert.equal(inner({ data: encodeBase58(Buffer.from(DISCRIMINATORS.collectCreatorFee, "hex")) }), 0);
    assert.equal(inner({ data: encodeBase58(CPI_PREFIX.subarray(0, 7)) }), 0);
    assert.equal(inner({ data: "" }), 0);
    assert.equal(inner({}), 0, "no data field");
    // The last prefix byte decides: seven matching bytes are not an emit_cpi frame.
    const nearMiss = Buffer.concat([CPI_PREFIX, CUT_SELL]);
    nearMiss.writeUInt8(CPI_PREFIX.readUInt8(7) ^ 1, 7);
    assert.equal(inner({ data: encodeBase58(nearMiss) }), 0);
  });

  await t.test("an unknown event type is skipped, not unreadable", () => {
    const other = Buffer.from(DISCRIMINATORS.collectCreatorFeeEvent + "00".repeat(40), "hex");
    const count = (payload: Uint8Array) =>
      parsePumpTransaction(undecodableTrace([logLine(payload)], [eventCpi(payload)])).unreadable;
    assert.equal(count(other), 0);
    // Eight bytes name the event type in full; with seven the type itself is unreadable.
    assert.equal(count(other.subarray(0, 8)), 0);
    assert.equal(count(other.subarray(0, 7)), 1);
  });

  await t.test("undecodable bytes from a foreign or unknown frame stay out of the count", () => {
    const cut = logLine(CUT_SELL);
    const parsed = parsePumpLogs([cut, `Program ${foreign} invoke [1]`, cut, `Program ${foreign} success`], CONTEXT);
    assert.deepEqual([parsed.unattributed, parsed.unreadable], [2, 0]);
    assert.equal(inner({ programId: foreign, data: eventCpi(CUT_SELL) }), 0);
  });

  await t.test("the count follows the programIds override", () => {
    const trace = undecodableTrace([logLine(CUT_SELL)], [eventCpi(SELL_EVENT.subarray(0, 90))]);
    assert.equal(parsePumpTransaction(trace).unreadable, 2);
    const routerOnly = parsePumpTransaction(trace, { programIds: [PUMP_ROUTER_PROGRAM_ID] });
    assert.deepEqual([routerOnly.unattributed, routerOnly.unreadable], [1, 0]);
  });
});

test("the unreadable count is reported for failed and empty transactions too", () => {
  const trace = undecodableTrace([logLine(CUT_SELL)]);
  const failed = parsePumpTransaction({ ...trace, meta: { ...trace.meta!, err: { InstructionError: [0, "Custom"] } } });
  assert.deepEqual([failed.failed, failed.unreadable], [true, 1]);
  assert.equal(parsePumpTransaction({ ...trace, meta: null }).unreadable, 0);
  // The parser's own result types the count as a number, so callers need no fallback for absence.
  const typed: number = parsePumpLogs([], CONTEXT).unreadable;
  assert.equal(typed, 0);
});

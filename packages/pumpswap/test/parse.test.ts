import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeBase58, encodeBase58, fromHex, PublicKey, type RpcTransaction } from "@bark/solana";
import { decodePumpswapTransaction } from "../src/decode-transaction.js";
import { decodeSwapEvent } from "../src/events.js";
import { parseAmmTransaction } from "../src/parse.js";
import { DISCRIMINATORS, matchesDiscriminator, PUMPSWAP_PROGRAM_ID } from "../src/programs.js";
import { AMM_BUY_CAPTURE, AMM_CAPTURE, AMM_CREATE_POOL_CAPTURE } from "./fixtures.js";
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

/** Synthetic transaction around the captured sell payload: caller-chosen err, logs and emit_cpi program. */
function syntheticSellTransaction(
  logMessages: string[],
  options: { err?: unknown; cpiProgramId?: string } = {},
): RpcTransaction {
  return {
    slot: AMM_CAPTURE.slot,
    blockTime: AMM_CAPTURE.blockTime,
    meta: {
      err: options.err ?? null, fee: 5_000, preBalances: [], postBalances: [], logMessages,
      innerInstructions: options.cpiProgramId === undefined ? [] : [{
        index: 0,
        instructions: [{
          programId: options.cpiProgramId,
          accounts: [],
          data: encodeBase58(fromHex(DISCRIMINATORS.eventCpi + AMM_CAPTURE.sellEventHex)),
        }],
      }],
    },
    transaction: { message: { accountKeys: [], instructions: [] }, signatures: [AMM_CAPTURE.signature] },
  };
}

test("parses the captured sell into one swap", async (t) => {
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

  await t.test("F5: a failed transaction is flagged but its attributed swaps are still returned", () => {
    // characterization, not qualification: F5. The parse path keeps the swaps of a reverted
    // transaction and only sets `failed`; the indexable decoder discards reverts. Whether
    // retaining them here is intended is undocumented.
    assert.equal(parsed.failed, false);
    const program = PUMPSWAP_PROGRAM_ID.toBase58();
    const failedTrace = [
      `Program ${program} invoke [1]`,
      ...logsFrom(AMM_CAPTURE.sellEventHex),
      `Program ${program} failed: custom program error: 0x1774`,
    ];
    const revert = { InstructionError: [0, { Custom: 6004 }] };

    const reverted = parseAmmTransaction(syntheticSellTransaction(failedTrace, { err: revert }));
    assert.equal(reverted.failed, true);
    assert.equal(reverted.unattributed, 0);
    assert.deepEqual(reverted.swaps, parsed.swaps);

    const revertedCpiOnly = parseAmmTransaction(syntheticSellTransaction([], { err: revert, cpiProgramId: program }));
    assert.equal(revertedCpiOnly.failed, true);
    assert.deepEqual(revertedCpiOnly.swaps, parsed.swaps);

    // A transaction without meta has an unknown outcome; today it reads as not failed
    // (and empty), so `failed === false` alone is not evidence that a transaction landed.
    const noMeta = parseAmmTransaction({ ...syntheticSellTransaction(failedTrace), meta: null });
    assert.equal(noMeta.failed, false);
    assert.deepEqual(noMeta.swaps, []);
  });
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

test("AUD-068: a repeated log fragment without invocation context is unattributed", async (t) => {
  const event = AMM_CAPTURE.sellEventHex;
  const parsed = parseSellEvents([event, event], [], false);
  assert.equal(parsed.swaps.length, 0);
  assert.equal(parsed.unattributed, 2);

  // Synthetic outer caller (F9): a stand-in for a router or aggregator that CPIs into
  // PumpSwap; the key is synthetic, not a claim about any deployed router.
  const syntheticRouter = { synthetic: true, id: new PublicKey(Buffer.alloc(32, 7)).toBase58() } as const;
  const router = syntheticRouter.id;
  const amm = PUMPSWAP_PROGRAM_ID.toBase58();
  const [sellLog, sellData] = logsFrom(event) as [string, string];
  const expected = parseSellEvents([event], []).swaps;
  const run = (logs: string[], cpiProgramId?: string) => parseAmmTransaction(
    syntheticSellTransaction(logs, cpiProgramId === undefined ? {} : { cpiProgramId }),
  );

  await t.test("F9: router invoke [1] -> PumpSwap invoke [2] attributes the swap to the PumpSwap frame", () => {
    const routed = run([
      `Program ${router} invoke [1]`,
      `Program ${amm} invoke [2]`,
      sellLog,
      sellData,
      `Program ${amm} success`,
      `Program ${router} success`,
    ]);
    assert.equal(routed.unattributed, 0);
    assert.deepEqual(routed.swaps, expected);
  });

  await t.test("F9: a data line in the caller's own frame is never a PumpSwap swap", () => {
    const routed = run([
      `Program ${router} invoke [1]`,
      `Program ${amm} invoke [2]`,
      `Program ${amm} success`,
      sellData,
      `Program ${router} success`,
    ]);
    assert.equal(routed.unattributed, 1);
    assert.deepEqual(routed.swaps, []);
  });

  await t.test("F9: attribution follows the active program, not the PumpSwap ancestor", () => {
    const nested = run([
      `Program ${amm} invoke [1]`,
      `Program ${router} invoke [2]`,
      sellData,
      `Program ${router} success`,
      sellData,
      `Program ${amm} success`,
    ]);
    assert.equal(nested.unattributed, 1);
    assert.deepEqual(nested.swaps, expected);
  });

  await t.test("F9: emit_cpi copies are read only from the PumpSwap program", () => {
    assert.deepEqual(run([], amm).swaps, expected);
    assert.deepEqual(run([], router).swaps, []);
  });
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

// Undecodable frames. The payloads are the recorded sell and buy events, cut or damaged here; the
// transactions around them are synthetic.
const SELL_EVENT = fromHex(AMM_CAPTURE.sellEventHex);
const BUY_EVENT = fromHex(AMM_BUY_CAPTURE.buyEventHex);
const CUT_SELL = SELL_EVENT.subarray(0, 200);
const CPI_PREFIX = fromHex(DISCRIMINATORS.eventCpi);
const AMM = PUMPSWAP_PROGRAM_ID.toBase58();
const FOREIGN = new PublicKey(Buffer.alloc(32, 7)).toBase58();

function dataLine(payload: Uint8Array): string {
  return "Program data: " + Buffer.from(payload).toString("base64");
}

function eventCpi(payload: Uint8Array): string {
  return encodeBase58(Buffer.concat([CPI_PREFIX, payload]));
}

/** Synthetic landed transaction: `lines` in one PumpSwap frame, `inner` as its instruction data. */
function syntheticTrace(lines: string[], inner: (string | { programId?: string; data?: string })[] = []): RpcTransaction {
  return {
    slot: AMM_CAPTURE.slot,
    blockTime: AMM_CAPTURE.blockTime,
    meta: {
      err: null, fee: 5_000, preBalances: [], postBalances: [],
      logMessages: lines.length === 0 ? [] : syntheticAmmTrace.frame(...lines),
      innerInstructions: [{
        index: 0,
        instructions: inner.map((entry) => ({
          programId: AMM, accounts: [], ...(typeof entry === "string" ? { data: entry } : entry),
        })),
      }],
    },
    transaction: { message: { accountKeys: [], instructions: [] }, signatures: ["synthetic-signature"] },
  };
}

test("an undecodable swap is counted and its neighbours are kept", async (t) => {
  const clean = parseAmmTransaction(syntheticTrace([dataLine(SELL_EVENT), dataLine(BUY_EVENT)]));
  assert.equal(clean.unreadable, 0);
  assert.deepEqual(clean.swaps.map((swap) => swap.side), ["sell", "buy"]);

  await t.test("in the logs", () => {
    const parsed = parseAmmTransaction(syntheticTrace([dataLine(SELL_EVENT), dataLine(CUT_SELL), dataLine(BUY_EVENT)]));
    assert.deepEqual(parsed, { ...clean, unreadable: 1 });
  });

  await t.test("in emit_cpi instructions", () => {
    const parsed = parseAmmTransaction(syntheticTrace([], [eventCpi(SELL_EVENT), eventCpi(CUT_SELL), eventCpi(BUY_EVENT)]));
    assert.deepEqual(parsed, { ...clean, unreadable: 1 });
  });

  await t.test("when a length inside the event runs past its end", () => {
    // ix_name is the buy event's only variable field: its u32 byte count sits at 401.
    const damaged = Buffer.from(BUY_EVENT);
    assert.equal(damaged.toString("utf8", 405, 405 + damaged.readUInt32LE(401)), "buy_exact_quote_in_v2");
    damaged.writeUInt32LE(0xffff_ffff, 401);
    const parsed = parseAmmTransaction(syntheticTrace([dataLine(damaged)]));
    assert.deepEqual([parsed.unreadable, parsed.swaps], [1, []]);
  });
});

test("every cut of a recorded swap event is counted once, in either source", () => {
  for (const event of [SELL_EVENT, BUY_EVENT]) {
    for (let length = 0; length < event.length; length += 1) {
      const cut = event.subarray(0, length);
      const logged = parseAmmTransaction(syntheticTrace([dataLine(cut)]));
      assert.deepEqual([logged.unreadable, logged.unattributed, logged.swaps], [1, 0, []], `log cut at ${length}`);
      const viaCpi = parseAmmTransaction(syntheticTrace([], [eventCpi(cut)]));
      assert.deepEqual([viaCpi.unreadable, viaCpi.swaps], [1, []], `emit_cpi cut at ${length}`);
    }
    // The complete event is the first length that reads.
    const whole = parseAmmTransaction(syntheticTrace([dataLine(event)], [eventCpi(event)]));
    assert.deepEqual([whole.unreadable, whole.swaps.length], [0, 1]);
  }
});

test("undecodable log and CPI copies are matched by occurrence", () => {
  const line = dataLine(CUT_SELL);
  const copy = eventCpi(CUT_SELL);
  const count = (lines: string[], inner: string[]) => parseAmmTransaction(syntheticTrace(lines, inner)).unreadable;
  assert.equal(count([line], [copy]), 1);
  assert.equal(count([line, line], [copy, copy]), 2);
  assert.equal(count([line], [copy, copy]), 2);
  assert.equal(count([line, line], [copy]), 2);
  assert.equal(count([], [copy, copy]), 2);
  assert.equal(count([line], [eventCpi(SELL_EVENT.subarray(0, 199))]), 2, "different bytes are different frames");
});

test("a cut log line stays counted when its intact CPI copy supplies the swap", () => {
  const parsed = parseAmmTransaction(syntheticTrace([dataLine(CUT_SELL)], [eventCpi(SELL_EVENT)]));
  assert.deepEqual(parsed.swaps, parseAmmTransaction(syntheticTrace([dataLine(SELL_EVENT)])).swaps);
  assert.equal(parsed.swaps.length, 1);
  assert.equal(parsed.unreadable, 1);
});

test("counts only PumpSwap frames that may hold an unread swap", async (t) => {
  const inner = (entry: { programId?: string; data?: string }) => {
    const parsed = parseAmmTransaction(syntheticTrace([], [entry]));
    assert.deepEqual(parsed.swaps, []);
    return parsed.unreadable;
  };

  await t.test("instruction data that is not base58 cannot be ruled out as a swap", () => {
    const damaged = "0" + eventCpi(SELL_EVENT).slice(1); // zero is outside the base58 alphabet
    assert.equal(inner({ data: damaged }), 1);
    assert.equal(inner({ programId: FOREIGN, data: damaged }), 0);
  });

  await t.test("ordinary instructions are not events", () => {
    assert.equal(inner({ data: encodeBase58(fromHex(DISCRIMINATORS.sell + "00".repeat(16))) }), 0);
    assert.equal(inner({ data: encodeBase58(CPI_PREFIX.subarray(0, 7)) }), 0);
    assert.equal(inner({ data: "" }), 0);
    assert.equal(inner({}), 0, "no data field");
    // Every prefix byte decides: seven matching bytes are not an emit_cpi frame.
    for (let index = 0; index < CPI_PREFIX.length; index += 1) {
      const nearMiss = Buffer.concat([CPI_PREFIX, SELL_EVENT]);
      nearMiss.writeUInt8(nearMiss.readUInt8(index) ^ 1, index);
      assert.equal(inner({ data: encodeBase58(nearMiss) }), 0, `prefix byte ${index}`);
    }
  });

  await t.test("a complete event of another type is skipped", () => {
    const count = (payload: Uint8Array) =>
      parseAmmTransaction(syntheticTrace([dataLine(payload)], [eventCpi(payload)])).unreadable;
    assert.equal(count(fromHex(AMM_CREATE_POOL_CAPTURE.createPoolEventHex)), 0);
    const other = fromHex(DISCRIMINATORS.depositEvent + "00".repeat(40));
    assert.equal(count(other), 0);
    // Eight bytes name the event type in full; with seven the type itself is unreadable.
    assert.equal(count(other.subarray(0, 8)), 0);
    assert.equal(count(other.subarray(0, 7)), 1);
  });

  await t.test("undecodable bytes outside a PumpSwap frame stay unattributed", () => {
    const cut = dataLine(CUT_SELL);
    const parsed = parseAmmTransaction(syntheticSellTransaction([
      cut, `Program ${FOREIGN} invoke [1]`, cut, `Program ${FOREIGN} success`,
    ]));
    assert.deepEqual([parsed.unattributed, parsed.unreadable], [2, 0]);
    assert.equal(inner({ programId: FOREIGN, data: eventCpi(CUT_SELL) }), 0);
  });
});

test("the unreadable count is reported for failed and empty transactions too", () => {
  const trace = syntheticTrace([dataLine(CUT_SELL)]);
  const failed = parseAmmTransaction({ ...trace, meta: { ...trace.meta!, err: { InstructionError: [0, "Custom"] } } });
  assert.deepEqual([failed.failed, failed.unreadable], [true, 1]);
  assert.equal(parseAmmTransaction({ ...trace, meta: null }).unreadable, 0);
  assert.equal(parseAmmTransaction(syntheticTrace([])).unreadable, 0);
});

test("counts unreadable log lines exactly as decodePumpswapTransaction does", () => {
  const mintsForPool = () => ({ baseMint: "synthetic-mint", quoteMint: "synthetic-quote" });
  const lines = [
    "Program data: ", "Program data:  ", "Program data: AAAA", "Program data: !!!!", " Program data: AAAA",
    dataLine(SELL_EVENT), dataLine(CUT_SELL), dataLine(BUY_EVENT), dataLine(BUY_EVENT.subarray(0, 8)),
    dataLine(fromHex(AMM_CREATE_POOL_CAPTURE.createPoolEventHex)), dataLine(fromHex(DISCRIMINATORS.withdrawEvent)),
  ];
  const counts = (logs: string[]) => {
    const trace = syntheticTrace(logs);
    const parsed = parseAmmTransaction(trace);
    const decoded = decodePumpswapTransaction({ meta: { err: null, logMessages: trace.meta!.logMessages! } }, { mintsForPool });
    assert.deepEqual([parsed.unreadable, parsed.swaps.length], [decoded.unreadable, decoded.trades.length], logs.join(" | "));
    return parsed.unreadable;
  };
  assert.deepEqual(lines.map((line) => counts([line])), [1, 1, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
  assert.equal(counts(lines), 6);
});

test("pre-parsed discriminators match exactly the bytes their hex names", async (t) => {
  const listed = Object.values(DISCRIMINATORS);
  /** The rule, stated without the module's parser: the first eight bytes print as the same hex. */
  const reference = (data: Uint8Array, hex: string) =>
    data.length >= 8 && Buffer.from(data.subarray(0, 8)).toString("hex") === hex.toLowerCase();

  await t.test("for every listed value, every byte length and every single-bit change", () => {
    let matches = 0;
    for (const source of listed) {
      const whole = Buffer.concat([fromHex(source), Buffer.of(0xff)]);
      const inputs: Uint8Array[] = Array.from({ length: 10 }, (_, length) => whole.subarray(0, length));
      for (let bit = 0; bit < 64; bit += 1) {
        const changed = Buffer.from(whole);
        changed.writeUInt8(changed.readUInt8(bit >> 3) ^ (1 << (bit & 7)), bit >> 3);
        inputs.push(changed);
      }
      for (const data of inputs) {
        for (const hex of listed) {
          const expected = reference(data, hex);
          assert.equal(matchesDiscriminator(data, hex), expected);
          assert.equal(matchesDiscriminator(data, hex.toUpperCase()), expected);
          if (expected) matches += 1;
        }
      }
    }
    assert.equal(matches, listed.length * 2, "each value matches only itself, at eight and at nine bytes");
  });

  await t.test("for a well-formed value that is not listed", () => {
    const unlisted = "00112233445566aa";
    assert.ok(!(listed as string[]).includes(unlisted));
    assert.equal(matchesDiscriminator(fromHex(unlisted), unlisted), true);
    assert.equal(matchesDiscriminator(fromHex(DISCRIMINATORS.pool), unlisted), false);
  });

  await t.test("an inherited property name is malformed hex, not a table entry", () => {
    for (const name of ["constructor", "__proto__", "toString", "hasOwnProperty", "__defineGetter__"]) {
      assert.throws(() => matchesDiscriminator(CPI_PREFIX, name), RangeError, name);
    }
  });

  await t.test("reading a transaction parses no discriminator hex", (t) => {
    const inner = [eventCpi(SELL_EVENT), eventCpi(BUY_EVENT)];
    const logsOnly = syntheticTrace([dataLine(SELL_EVENT), dataLine(CUT_SELL)]);
    const both = syntheticTrace([dataLine(SELL_EVENT), dataLine(CUT_SELL)], inner);
    const parseHex = t.mock.method(Number, "parseInt");
    const calls = (run: () => void): number => {
      parseHex.mock.resetCalls();
      run();
      return parseHex.mock.callCount();
    };

    assert.equal(calls(() => assert.equal(parseAmmTransaction(logsOnly).unreadable, 1)), 0);
    // The base58 decoder reads its own digits with parseInt; the parser must add nothing to that.
    const base58Alone = calls(() => inner.forEach((data) => decodeBase58(data)));
    assert.ok(base58Alone > 0);
    assert.equal(calls(() => assert.equal(parseAmmTransaction(both).swaps.length, 2)), base58Alone);
    // Control: the spy sees this module's parser, still used for an unlisted value here.
    assert.equal(calls(() => matchesDiscriminator(SELL_EVENT, "00112233445566aa")), 8);
  });
});

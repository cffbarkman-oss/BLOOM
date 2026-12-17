import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fromHex, PublicKey } from "@bark/solana";
import { decodePumpfunTransaction, decodePumpfunTransactionDetailed } from "../src/decode-transaction.js";
import type { PostCompleteBuyEvent } from "../src/events.js";
import { TRADE_CAPTURE } from "./fixtures.js";
import { syntheticPumpTrace } from "./program-frame.synthetic.js";
import { PUMP_PROGRAM_ID } from "../src/programs.js";

/** The real mainnet sell captured on 2026-11-08, as RPC returned it. */
const CAPTURED_LOGS = [
  "Program log: Instruction: PumpBondingCurveSell",
  "Program log: Pump Bonding Curve Sell: amount=30428421475159, min_sol_output=1120055587, fee_bps=100",
  "Program data: vdt/007mYe6kxWaOK9KCXiiAE+rXzByi7LsWPGH1xYCOq2XRkj9QL8XS9lwAAAAAV8tAq6wbAAAA8wp+CxjzShKAKoHZtiVr",
  "Program log: SOL fee: 15401836 lamports, SOL to user: 1524781851 lamports",
];

test("the captured mainnet log line is truncated, and that is reported, not thrown", () => {
  // the evidence file's Program data line is 108 base64 chars - 81 bytes - where a trade
  // event needs more than 150. The RPC truncated it, so the decoder must count and move on
  const result = decodePumpfunTransactionDetailed({ meta: { logMessages: syntheticPumpTrace.frame(...CAPTURED_LOGS), err: null } });
  assert.deepEqual(result.trades, []);
  assert.equal(result.unreadable, 1);
  assert.equal(result.reverted, false);

  assert.deepEqual(decodePumpfunTransaction({ meta: { logMessages: syntheticPumpTrace.frame(...CAPTURED_LOGS), err: null } }), []);
});

test("a fixture event encoded into a log line decodes the same way", () => {
  const payload = fromHex(TRADE_CAPTURE.tradeEventHex);
  const encoded = Buffer.from(payload).toString("base64");
  const trades = decodePumpfunTransaction({
    meta: { logMessages: syntheticPumpTrace.frame("Program data: " + encoded), err: null },
  });
  assert.equal(trades.length, 1);
  assert.ok(["buy", "sell"].includes(trades[0]!.side));
});

test("a reverted transaction yields nothing, even though it has logs", () => {
  const result = decodePumpfunTransactionDetailed({
    meta: { logMessages: syntheticPumpTrace.frame(...CAPTURED_LOGS), err: { InstructionError: [2, "slippage"] } },
  });
  assert.deepEqual(result.trades, []);
  assert.equal(result.reverted, true, "the caller can tell a revert from an empty batch");
});

test("missing meta or logs is empty, not an error", () => {
  assert.deepEqual(decodePumpfunTransaction({}), []);
  assert.deepEqual(decodePumpfunTransaction({ meta: null }), []);
  assert.deepEqual(decodePumpfunTransaction({ meta: { err: null } }), []);
  assert.deepEqual(decodePumpfunTransaction({ meta: { logMessages: null, err: null } }), []);
});

test("malformed, short and unrecognised payloads are skipped", () => {
  const trades = decodePumpfunTransaction({
    meta: {
      logMessages: syntheticPumpTrace.frame(
        "Program data: ",
        "Program data: !!!not-base64!!!",
        "Program data: " + Buffer.from([1, 2, 3]).toString("base64"),
        "Program log: unrelated",
      ),
      err: null,
    },
  });
  assert.deepEqual(trades, []);
});

test("a truncated line does not discard a complete one in the same transaction", () => {
  const encoded = Buffer.from(fromHex(TRADE_CAPTURE.tradeEventHex)).toString("base64");
  const result = decodePumpfunTransactionDetailed({
    meta: { logMessages: syntheticPumpTrace.frame("Program data: " + encoded, CAPTURED_LOGS[2]!, "Program data: " + encoded), err: null },
  });
  assert.equal(result.trades.length, 2);
  assert.equal(result.unreadable, 1);
});

test("the wire format is reported when bytes are supplied, and null when they are not", () => {
  const encoded = Buffer.from(fromHex(TRADE_CAPTURE.tradeEventHex)).toString("base64");
  const logs = syntheticPumpTrace.frame("Program data: " + encoded);

  // a v1 transaction: one signature, then a message beginning 0x81
  const v1 = new Uint8Array(1 + 64 + 4);
  v1[0] = 1;
  v1[65] = 0x81;
  const withBytes = decodePumpfunTransactionDetailed({
    meta: { logMessages: logs, err: null },
    transactionBase64: Buffer.from(v1).toString("base64"),
  });
  assert.equal(withBytes.versionChecked, true);
  assert.equal(withBytes.version, 1);
  // log parsing is version-agnostic, so the trade still decodes - only account parsing would differ
  assert.equal(withBytes.trades.length, 1);

  const withoutBytes = decodePumpfunTransactionDetailed({ meta: { logMessages: logs, err: null } });
  assert.equal(withoutBytes.versionChecked, false);
  assert.equal(withoutBytes.version, null, "no bytes means unknown, not legacy");
  assert.equal(withoutBytes.trades.length, 1);
});

test("several trade events in one transaction all decode, in log order", () => {
  const encoded = Buffer.from(fromHex(TRADE_CAPTURE.tradeEventHex)).toString("base64");
  const trades = decodePumpfunTransaction({
    meta: { logMessages: syntheticPumpTrace.frame("Program data: " + encoded, "Program data: " + encoded), err: null },
  });
  assert.equal(trades.length, 2);
});

test("AUD-068: ordinary CPI data does not prevent decoding the surrounding program events", () => {
  const program = PUMP_PROGRAM_ID.toBase58();
  const child = "11111111111111111111111111111111";
  const line = "Program data: " + Buffer.from(fromHex(TRADE_CAPTURE.tradeEventHex)).toString("base64");
  const logs = [
    `Program ${program} invoke [1]`, line,
    `Program ${child} invoke [2]`, "Program data: AAAA", `Program ${child} success`,
    line, `Program ${program} success`,
  ];
  const result = decodePumpfunTransactionDetailed({ meta: { err: null, logMessages: logs } });
  assert.equal(result.trades.length, 2);
  assert.equal(result.unattributed, 1);
  assert.equal(result.unreadable, 0);
});

// Synthetic events of one buy that completes its curve: the curve trade, the completion and the
// pool part, sharing user, mint and curve. The fixture says how they were built; none is a capture.
type FixtureFields = Record<string, string | number | null>;
const completing = JSON.parse(readFileSync("packages/pumpfun/test/fixtures/postcomplete.synthetic.json", "utf8")) as {
  synthetic: boolean;
  accounts: Record<"user" | "mint", string>;
  postComplete: Record<"solQuoted" | "beforeBlock0", { fields: FixtureFields; hex: string }>;
  completingBuy: { tradeHex: string; completeHex: string; tradeBaseSize: string; tradeQuoteSize: string };
};
const dataLine = (hex: string) => "Program data: " + Buffer.from(hex, "hex").toString("base64");
const curveTrade = dataLine(completing.completingBuy.tradeHex);
const completion = dataLine(completing.completingBuy.completeHex);
const poolPart = dataLine(completing.postComplete.solQuoted.hex);
const decodeFramed = (...lines: string[]) =>
  decodePumpfunTransactionDetailed({ meta: { err: null, logMessages: syntheticPumpTrace.frame(...lines) } });

/** A listed pool part in fixture notation: accounts base58, u64 decimal, raw bytes hex. */
function inFixtureNotation(event: PostCompleteBuyEvent): FixtureFields {
  const out: FixtureFields = {};
  for (const [name, value] of Object.entries(event)) {
    if (name === "layout" || name === "prefixLayout" || name === "unknownTail" || name === "trailing") continue;
    out[name] = value instanceof PublicKey ? value.toBase58()
      : typeof value === "bigint" ? value.toString()
      : value instanceof Uint8Array ? Buffer.from(value).toString("hex")
      : value as number | null;
  }
  return out;
}

test("a completing buy lists its pool part apart and leaves the curve trade unchanged", () => {
  assert.equal(completing.synthetic, true);
  const result = decodeFramed(curveTrade, completion, poolPart);
  const tradeAlone = decodeFramed(curveTrade);
  assert.equal(result.trades.length, 1);
  assert.deepEqual(result.trades, tradeAlone.trades);
  const trade = result.trades[0]!;
  assert.equal(trade.side, "buy");
  assert.equal(trade.mint, completing.accounts.mint);
  assert.equal(trade.trader, completing.accounts.user);
  assert.equal(trade.baseSize, BigInt(completing.completingBuy.tradeBaseSize));
  assert.equal(trade.quoteSize, BigInt(completing.completingBuy.tradeQuoteSize));

  assert.equal(result.postCompleteBuys.length, 1);
  assert.equal(result.postCompleteBuys[0]!.layout, "known");
  assert.deepEqual(inFixtureNotation(result.postCompleteBuys[0]!), completing.postComplete.solQuoted.fields);
  assert.deepEqual(
    [result.unreadable, result.unattributed, result.unpriceable, result.extendedUnknown, result.reverted, result.reason],
    [0, 0, 0, { events: 0 }, false, "none"],
  );
  assert.deepEqual(tradeAlone.postCompleteBuys, []);
});

test("a truncated pool-part line is counted as unreadable while the trade still decodes", () => {
  const cut = dataLine(completing.postComplete.solQuoted.hex.slice(0, 2 * (8 + 100)));
  const withTrade = decodeFramed(curveTrade, completion, cut);
  assert.equal(withTrade.unreadable, 1);
  assert.deepEqual(withTrade.postCompleteBuys, []);
  assert.equal(withTrade.trades.length, 1);
  assert.equal(withTrade.reason, "none");

  const alone = decodeFramed(cut);
  assert.equal(alone.unreadable, 1);
  assert.equal(alone.reason, "unreadable");
});

test("an extended pool part is listed and counted as extended-unknown", () => {
  const result = decodeFramed(curveTrade, dataLine(completing.postComplete.solQuoted.hex + "ab12ef"));
  assert.deepEqual(result.extendedUnknown, { events: 1 });
  assert.equal(result.postCompleteBuys.length, 1);
  const pool = result.postCompleteBuys[0]!;
  assert.equal(pool.layout, "extended-unknown");
  assert.equal(pool.unknownTail?.length, 3);
  assert.deepEqual(inFixtureNotation(pool), completing.postComplete.solQuoted.fields);
  assert.equal(result.trades[0]!.layout, undefined, "the known curve trade is not flagged");
});

test("pool-part bytes from a foreign program or a reverted transaction are not listed", () => {
  const foreign = "11111111111111111111111111111111";
  const unattributed = decodePumpfunTransactionDetailed({
    meta: { err: null, logMessages: [`Program ${foreign} invoke [1]`, poolPart, `Program ${foreign} success`] },
  });
  assert.deepEqual(unattributed.postCompleteBuys, []);
  assert.equal(unattributed.unattributed, 1);
  assert.equal(unattributed.reason, "unattributed");

  const reverted = decodePumpfunTransactionDetailed({
    meta: { err: { InstructionError: [0, "Custom"] }, logMessages: syntheticPumpTrace.frame(curveTrade, completion, poolPart) },
  });
  assert.deepEqual(reverted.postCompleteBuys, []);
  assert.equal(reverted.reverted, true);
});

test("pool parts alone are listed in log order, and the reason stays no-trade-event", () => {
  const result = decodeFramed(dataLine(completing.postComplete.beforeBlock0.hex), poolPart);
  assert.deepEqual(result.trades, []);
  assert.deepEqual(result.postCompleteBuys.map(inFixtureNotation),
    [completing.postComplete.beforeBlock0.fields, completing.postComplete.solQuoted.fields]);
  assert.equal(result.unreadable, 0);
  assert.equal(result.reason, "no-trade-event");
});

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { test, type TestContext } from "node:test";
import { fromHex, PublicKey } from "@bark/solana";
import { decodePumpfunTransaction, decodePumpfunTransactionDetailed } from "../src/decode-transaction.js";
import { deriveBondingCurveAddress } from "../src/derive.js";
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

// The remembered bonding-curve addresses. The cache is private, so these tests watch the work it saves:
// a known-layout trade is hashed only to derive its curve, with one SHA-256 per bump tried from 255 down.
const CURVE_CACHE_CAP = 4_096;

/** A repeatable synthetic mint. Each test uses its own labels, so none finds a mint another one left. */
const syntheticMint = (label: string): PublicKey =>
  new PublicKey(crypto.createHash("sha256").update("synthetic mint " + label).digest());

const curveOf = (mint: PublicKey): { address: string; hashes: number } => {
  const { address, bump } = deriveBondingCurveAddress(mint);
  return { address: address.toBase58(), hashes: 256 - bump };
};

/** The captured trade event, moved to other mints, as one transaction that loads `accountKeys`. */
function decodeTrades(mints: readonly PublicKey[], accountKeys: readonly string[]) {
  const lines = mints.map((mint) => {
    const payload = Buffer.from(TRADE_CAPTURE.tradeEventHex, "hex");
    payload.set(mint.toBytes(), 8); // the mint follows the 8-byte discriminator
    return "Program data: " + payload.toString("base64");
  });
  return decodePumpfunTransactionDetailed({
    meta: { err: null, logMessages: syntheticPumpTrace.frame(...lines) },
    transaction: { message: { accountKeys } },
  });
}

/** Counts every SHA-256 started until the test ends, and can make each one fail. */
function watchHashes(t: TestContext) {
  const original = crypto.createHash;
  const watch = {
    fail: false,
    count: 0,
    /** The hashes that `run` starts. */
    during(run: () => void): number {
      const before = watch.count;
      run();
      return watch.count - before;
    },
  };
  const install = (createHash: typeof original) => {
    crypto.createHash = createHash;
    syncBuiltinESMExports();
  };
  t.after(() => install(original));
  install((...args) => {
    watch.count += 1;
    if (watch.fail) throw new Error("synthetic hash failure");
    return original(...args);
  });
  return watch;
}

test("repeated trades of one mint name the same curve and derive it once", (t) => {
  const mint = syntheticMint("repeated");
  const curve = curveOf(mint);
  const hashes = watchHashes(t);
  const listed = [mint.toBase58(), curve.address];

  assert.equal(hashes.during(() => assert.equal(decodeTrades([mint], []).trades[0]!.pool, undefined)), 0,
    "without an account list nothing is derived");

  let first: ReturnType<typeof decodeTrades> | undefined;
  assert.equal(hashes.during(() => { first = decodeTrades([mint, mint], listed); }), curve.hashes,
    "two trades in one transaction share one derivation");
  assert.deepEqual(first!.trades.map((trade) => [trade.mint, trade.pool]),
    [[mint.toBase58(), curve.address], [mint.toBase58(), curve.address]]);

  assert.equal(hashes.during(() => {
    for (let i = 0; i < 5; i += 1) assert.deepEqual(decodeTrades([mint, mint], listed), first);
  }), 0, "later transactions reuse it and decode to the same result");
});

test("a remembered curve is still confirmed against the accounts of each transaction", (t) => {
  const mint = syntheticMint("confirmed");
  const neighbour = syntheticMint("confirmed neighbour");
  const curve = curveOf(mint);
  const other = curveOf(neighbour);
  const hashes = watchHashes(t);
  const poolWith = (accountKeys: string[]) => decodeTrades([mint], accountKeys).trades.map((trade) => trade.pool);

  // derived on a transaction that does not list the curve, so the first use names no pool
  assert.equal(hashes.during(() => assert.deepEqual(poolWith([mint.toBase58(), other.address]), [undefined])), curve.hashes);
  assert.equal(hashes.during(() => {
    assert.deepEqual(poolWith([mint.toBase58(), curve.address]), [curve.address]);
    assert.deepEqual(poolWith([mint.toBase58(), other.address]), [undefined], "a hit never names an unlisted curve");
    assert.deepEqual(poolWith([]), [undefined]);
  }), 0);
});

test("interleaved mints each keep their own curve", (t) => {
  const mints = Array.from({ length: 24 }, (_, i) => syntheticMint("interleaved " + i));
  const curves = mints.map(curveOf);
  const everyCurve = curves.map((curve) => curve.address);
  assert.equal(new Set(everyCurve).size, mints.length);
  const hashes = watchHashes(t);
  // every transaction lists all the curves, so a swapped entry would name a wrong pool rather than none
  const steps = [1, 5, 7, 11]; // coprime with 24: each pass visits every mint once, in another order
  assert.equal(hashes.during(() => {
    for (const step of steps) {
      const order = mints.map((_, i) => (i * step) % mints.length);
      const { trades } = decodeTrades(order.map((i) => mints[i]!), everyCurve);
      assert.deepEqual(trades.map((trade) => trade.pool), order.map((i) => everyCurve[i]));
    }
  }), curves.reduce((sum, curve) => sum + curve.hashes, 0), "four passes derive each curve once");
});

test("a mint whose curve cannot be derived fails the same way each time and is not remembered", (t) => {
  const mint = syntheticMint("failing");
  const curve = curveOf(mint);
  const hashes = watchHashes(t);

  // a payload cut inside the mint never reaches the derivation
  const cut = "Program data: " + Buffer.from(TRADE_CAPTURE.tradeEventHex, "hex").subarray(0, 8 + 31).toString("base64");
  assert.equal(hashes.during(() => {
    const result = decodePumpfunTransactionDetailed({
      meta: { err: null, logMessages: syntheticPumpTrace.frame(cut) },
      transaction: { message: { accountKeys: [curve.address] } },
    });
    assert.deepEqual([result.trades, result.unreadable, result.reason], [[], 1, "unreadable"]);
  }), 0);

  // every bump fails, so derive.ts throws and the line counts as unreadable
  hashes.fail = true;
  for (const attempt of ["first", "second"]) {
    assert.equal(hashes.during(() => {
      const result = decodeTrades([mint], [curve.address]);
      assert.deepEqual([result.trades, result.unreadable, result.unpriceable, result.reason], [[], 1, 0, "unreadable"], attempt);
    }), 256, attempt + " attempt tries every bump again");
  }

  hashes.fail = false;
  assert.equal(hashes.during(() => {
    assert.equal(decodeTrades([mint], [curve.address]).trades[0]!.pool, curve.address);
  }), curve.hashes, "the earlier failures left nothing behind");
});

test("the curve cache keeps the 4,096 most recently traded mints and no more", (t) => {
  const mints = Array.from({ length: CURVE_CACHE_CAP + 1 }, (_, i) => syntheticMint("bound " + i));
  const failing = syntheticMint("bound failing");
  const newest = mints[CURVE_CACHE_CAP]!;
  const oldest = curveOf(mints[2]!);
  const hashes = watchHashes(t);
  const elsewhere = [newest.toBase58()]; // a list without any curve still needs the derivation
  const derives = (mint: PublicKey) => hashes.during(() => { decodeTrades([mint], elsewhere); }) > 0;

  assert.equal(mints.slice(0, CURVE_CACHE_CAP).filter(derives).length, CURVE_CACHE_CAP, "each new mint is derived");

  // Full. The mint from the first trade is still here, and trading again makes it the most recent.
  assert.equal(derives(mints[0]!), false);
  hashes.fail = true;
  assert.equal(decodeTrades([failing], elsewhere).unreadable, 1);
  hashes.fail = false;
  assert.equal(derives(mints[1]!), false, "a failed derivation pushes no mint out");

  // One mint past the cap drops exactly one entry: the mint that has gone longest without a trade.
  assert.equal(derives(newest), true);
  for (const kept of [0, 1, 3, CURVE_CACHE_CAP - 1, CURVE_CACHE_CAP]) {
    assert.equal(derives(mints[kept]!), false, "mint " + kept + " is kept");
  }
  assert.equal(hashes.during(() => {
    assert.equal(decodeTrades([mints[2]!], [oldest.address]).trades[0]!.pool, oldest.address);
  }), oldest.hashes, "the dropped mint is derived again, to the same curve");
  assert.equal(derives(mints[4]!), true, "which in turn drops the next oldest");
});

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { encodeBase58, PublicKey } from "@bark/solana";
import { quoteLaunchLabBuyExactIn, quoteLaunchLabSellExactIn } from "../src/launchlab-quote.js";
import type { LaunchLabCurvePool, LaunchLabFeeRates, LaunchLabQuote } from "../src/launchlab-quote.js";
import {
  compareWithQuote,
  decodeLaunchLabTradeEvent,
  LAUNCHLAB_TRADE_EVENT_DISCRIMINATOR,
  LAUNCHLAB_TRADE_EVENT_SIZE,
} from "../src/launchlab-trade-event.js";
import type {
  LaunchLabQuoteTerms,
  LaunchLabTradeEvent,
  LaunchLabTradeEventCheck,
  LaunchLabTradeEventErrorCode,
  LaunchLabTradeEventReasonCode,
  LaunchLabTradeEventResult,
} from "../src/launchlab-trade-event.js";

// Two kinds of input:
// - RECORDED: three finalized devnet LaunchLab trades in packages/frontier-solana (read, never fetched).
// - SYNTHETIC: events written at the IDL offsets, or edited copies.

const U64_MAX = 0xffff_ffff_ffff_ffffn;

interface RecordedTrade {
  transactionSha256: string;
  action: "buy_exact_in" | "sell_exact_in";
  amountIn: string;
  minimumAmountOut: string;
  eventAmountOut: string;
  shareFeeRate: string;
  tradeEventHex: string;
  instructionAccounts: { position: number; address: string }[];
  accounts: { kind: string; dataHex: string }[];
}

const recordedPath = join(
  process.cwd(),
  "packages/frontier-solana/test/fixtures/recorded/devnet/launchlab-account-bytes.recorded.json",
);
const capture = JSON.parse(readFileSync(recordedPath, "utf8")) as {
  recorded: boolean;
  synthetic: boolean;
  cluster: string;
  commitment: string;
  transactions: RecordedTrade[];
};
const trades = capture.transactions;

type Fields = Omit<LaunchLabTradeEvent, "pool">;

// Every field of the three recorded events, in capture order.
// Python's struct module read them, not the decoder.
const RECORDED_SHA_PREFIXES = ["sha256:a7947ada", "sha256:f676208b", "sha256:40cad4d4"];
const RECORDED_FIELDS: readonly Fields[] = [
  // buy_exact_in at slot 529704124.
  {
    totalBaseSell: 700_000_000_000_000n,
    virtualBase: 1_225_000_000_000_000n,
    virtualQuote: 90_000_000_000n,
    realBaseBefore: 668_281_063_245n,
    realQuoteBefore: 49_125_001n,
    realBaseAfter: 735_069_068_937n,
    realQuoteAfter: 54_037_501n,
    amountIn: 5_000_000n,
    amountOut: 66_788_005_692n,
    protocolFee: 12_500n,
    platformFee: 50_000n,
    creatorFee: 25_000n,
    shareFee: 0n,
    direction: "buy", poolStatus: 0, exactIn: true,
  },
  // sell_exact_in at slot 529703924.
  {
    totalBaseSell: 700_000_000_000_000n,
    virtualBase: 1_225_000_000_000_000n,
    virtualQuote: 90_000_000_000n,
    realBaseBefore: 133_699_975_505n,
    realQuoteBefore: 9_823_928n,
    realBaseAfter: 0n,
    realQuoteAfter: 1n,
    amountIn: 133_699_975_505n,
    amountOut: 9_652_008n,
    protocolFee: 24_561n,
    platformFee: 98_239n,
    creatorFee: 49_119n,
    shareFee: 0n,
    direction: "sell", poolStatus: 0, exactIn: true,
  },
  // buy_exact_in inside the launch transaction, slot 530307172.
  {
    totalBaseSell: 793_100_000_000_000n,
    virtualBase: 1_073_025_605_596_382n,
    virtualQuote: 30_000_852_951n,
    realBaseBefore: 0n,
    realQuoteBefore: 0n,
    realBaseAfter: 3_538_120_501_740n,
    realQuoteAfter: 99_250_000n,
    amountIn: 100_000_000n,
    amountOut: 3_538_120_501_740n,
    protocolFee: 250_000n,
    platformFee: 250_000n,
    creatorFee: 250_000n,
    shareFee: 0n,
    direction: "buy", poolStatus: 0, exactIn: true,
  },
];

// Offsets written out from the IDL field order, not taken from the decoder.
const U64_OFFSET = {
  totalBaseSell: 40,
  virtualBase: 48,
  virtualQuote: 56,
  realBaseBefore: 64,
  realQuoteBefore: 72,
  realBaseAfter: 80,
  realQuoteAfter: 88,
  amountIn: 96,
  amountOut: 104,
  protocolFee: 112,
  platformFee: 120,
  creatorFee: 128,
  shareFee: 136,
} as const;
type U64Field = keyof typeof U64_OFFSET;
const U64_FIELDS = Object.keys(U64_OFFSET) as U64Field[];
// The fields the balance check reads. The curve constants are not among them.
const BALANCE_FIELDS: readonly U64Field[] = [
  "realBaseBefore", "realQuoteBefore", "realBaseAfter", "realQuoteAfter", "amountIn", "amountOut",
  "protocolFee", "platformFee", "creatorFee", "shareFee",
];
const DIRECTION_AT = 144;
const POOL_STATUS_AT = 145;
const EXACT_IN_AT = 146;
const DISCRIMINATOR = createHash("sha256").update("event:TradeEvent").digest().subarray(0, 8);

function eventBytes(trade: RecordedTrade): Buffer {
  return Buffer.from(trade.tradeEventHex, "hex");
}

/** The trade instruction's pool_state account sits at position 4. */
function poolOf(trade: RecordedTrade): string {
  const row = trade.instructionAccounts.find((entry) => entry.position === 4);
  assert.ok(row !== undefined, "no pool_state account was recorded");
  return row.address;
}

function accountBytes(trade: RecordedTrade, kind: string): Buffer {
  const account = trade.accounts.find((entry) => entry.kind === kind);
  assert.ok(account !== undefined, "no " + kind + " account was recorded");
  return Buffer.from(account.dataHex, "hex");
}

function withFields(bytes: Uint8Array, changes: Partial<Record<U64Field, bigint>>): Buffer {
  const copy = Buffer.from(bytes);
  for (const field of Object.keys(changes) as U64Field[]) copy.writeBigUInt64LE(changes[field] as bigint, U64_OFFSET[field]);
  return copy;
}

function withByte(bytes: Uint8Array, offset: number, value: number): Buffer {
  const copy = Buffer.from(bytes);
  copy[offset] = value;
  return copy;
}

/** A synthetic event, written field by field at the IDL offsets. */
function writeEvent(pool: Uint8Array, fields: Fields): Buffer {
  const bytes = Buffer.alloc(147);
  bytes.set(DISCRIMINATOR, 0);
  bytes.set(pool, 8);
  for (const field of U64_FIELDS) bytes.writeBigUInt64LE(fields[field], U64_OFFSET[field]);
  bytes[DIRECTION_AT] = fields.direction === "buy" ? 0 : 1;
  bytes[POOL_STATUS_AT] = fields.poolStatus;
  bytes[EXACT_IN_AT] = fields.exactIn ? 1 : 0;
  return bytes;
}

function decoded(result: LaunchLabTradeEventResult): LaunchLabTradeEvent {
  assert.ok(result.ok, result.ok ? "" : result.error.code + ": " + result.error.message);
  return result.event;
}

function refusedAs(result: LaunchLabTradeEventResult, code: LaunchLabTradeEventErrorCode, label: string): void {
  assert.equal(result.ok, false, label);
  if (!result.ok) {
    assert.equal(result.error.code, code, label);
    assert.ok(result.error.message.length > 0, label);
  }
}

function codesOf(check: LaunchLabTradeEventCheck): LaunchLabTradeEventReasonCode[] {
  return check.reasons.map((reason) => reason.code);
}

function unknownAs(check: LaunchLabTradeEventCheck, codes: LaunchLabTradeEventReasonCode[], label: string): void {
  assert.equal(check.disposition, "unknown", label);
  assert.deepEqual(codesOf(check), codes, label);
  for (const reason of check.reasons) {
    assert.equal(reason.disposition, "unknown", label);
    assert.ok(reason.message.length > 0, label);
  }
}

function unmatchedAs(check: LaunchLabTradeEventCheck, codes: LaunchLabTradeEventReasonCode[], label: string): void {
  assert.equal(check.disposition, "unmatched", label);
  assert.deepEqual(codesOf(check), codes, label);
  for (const reason of check.reasons) {
    assert.equal(reason.disposition, "unmatched", label);
    assert.ok(reason.message.length > 0, label);
  }
  assert.ok(check.event !== null, label);
}

/**
 * The quote the trader saw: launchlab-quote.ts on the pre-trade pool.
 * The rates come from the recorded config bytes, as in launchlab-quote.test.ts.
 */
function replayedQuote(index: number): LaunchLabQuote {
  const trade = trades[index] as RecordedTrade;
  const before = RECORDED_FIELDS[index] as Fields;
  const global = accountBytes(trade, "global_config");
  const platform = accountBytes(trade, "platform_config");
  const feeRates: LaunchLabFeeRates = {
    protocolFeeRate: global.readBigUInt64LE(27),
    platformFeeRate: platform.readBigUInt64LE(104),
    creatorFeeRate: platform.readBigUInt64LE(720),
  };
  const pool: LaunchLabCurvePool = {
    status: 0,
    virtualBase: before.virtualBase,
    virtualQuote: before.virtualQuote,
    realBase: before.realBaseBefore,
    realQuote: before.realQuoteBefore,
    totalBaseSell: before.totalBaseSell,
    totalQuoteFundRaising: accountBytes(trade, "pool_state").readBigUInt64LE(69),
  };
  const request = { pool, curveType: global[16] as number, feeRates, amountIn: BigInt(trade.amountIn) };
  const result = trade.action === "buy_exact_in" ? quoteLaunchLabBuyExactIn(request) : quoteLaunchLabSellExactIn(request);
  assert.ok(result.ok, result.ok ? "" : result.error.code);
  return result.quote;
}

/** Bound-quote terms: the replayed quote plus recorded pool and minimum. */
function recordedTerms(index: number): LaunchLabQuoteTerms {
  const trade = trades[index] as RecordedTrade;
  return { ...replayedQuote(index), pool: poolOf(trade), minimumAmountOut: BigInt(trade.minimumAmountOut) };
}

describe("Raydium LaunchLab TradeEvent", () => {
  test("the three recorded devnet trades decode to their recorded values", () => {
    assert.deepEqual([capture.recorded, capture.synthetic, capture.cluster, capture.commitment],
      [true, false, "devnet", "finalized"]);
    assert.deepEqual(trades.map((trade) => trade.transactionSha256.slice(0, 15)), RECORDED_SHA_PREFIXES);
    assert.deepEqual(trades.map((trade) => trade.action), ["buy_exact_in", "sell_exact_in", "buy_exact_in"]);
    for (const [index, trade] of trades.entries()) {
      const event = decoded(decodeLaunchLabTradeEvent(eventBytes(trade)));
      assert.deepEqual(event, { pool: poolOf(trade), ...RECORDED_FIELDS[index] });
      // The capture's own records of the same trade.
      assert.equal(event.direction, trade.action === "buy_exact_in" ? "buy" : "sell");
      assert.equal(event.amountIn, BigInt(trade.amountIn));
      assert.equal(event.amountOut, BigInt(trade.eventAmountOut));
      assert.equal(event.shareFee, BigInt(trade.shareFeeRate));
      assert.ok(event.amountOut >= BigInt(trade.minimumAmountOut));
      // The curve constants equal the pool account read after the trade.
      const poolState = accountBytes(trade, "pool_state");
      assert.deepEqual([event.totalBaseSell, event.virtualBase, event.virtualQuote],
        [poolState.readBigUInt64LE(29), poolState.readBigUInt64LE(37), poolState.readBigUInt64LE(45)]);
    }
  });

  test("the discriminator and the size follow the IDL", () => {
    assert.equal(LAUNCHLAB_TRADE_EVENT_DISCRIMINATOR, DISCRIMINATOR.toString("hex"));
    assert.equal(LAUNCHLAB_TRADE_EVENT_SIZE, 8 + 32 + 13 * 8 + 3);
    for (const trade of trades) {
      assert.equal(trade.tradeEventHex.length, 2 * LAUNCHLAB_TRADE_EVENT_SIZE);
      assert.ok(trade.tradeEventHex.startsWith(LAUNCHLAB_TRADE_EVENT_DISCRIMINATOR));
    }
  });

  test("every field is read from its own IDL offset", () => {
    // Distinct values with no zero byte, so a swapped or shifted read fails.
    const pool = Uint8Array.from({ length: 32 }, (_, index) => 0xa0 + index);
    const fees = 0x0101_0203_0405_0607n + 0x0102_0304_0506_0708n + 0x0103_0405_0607_0809n + 0x0104_0506_0708_090an;
    const buy: Fields = {
      totalBaseSell: 0x8877_6655_4433_2211n,
      virtualBase: 0x7766_5544_3322_1188n,
      virtualQuote: 0x6655_4433_2211_8877n,
      realBaseBefore: 0x1112_1314_1516_1718n,
      realQuoteBefore: 0x2122_2324_2526_2728n,
      realBaseAfter: 0x1112_1314_1516_1718n + 0x3132_3334_3536_3738n,
      realQuoteAfter: 0x2122_2324_2526_2728n + 0x5152_5354_5556_5758n - fees,
      amountIn: 0x5152_5354_5556_5758n,
      amountOut: 0x3132_3334_3536_3738n,
      protocolFee: 0x0101_0203_0405_0607n,
      platformFee: 0x0102_0304_0506_0708n,
      creatorFee: 0x0103_0405_0607_0809n,
      shareFee: 0x0104_0506_0708_090an,
      direction: "buy", poolStatus: 1, exactIn: false,
    };
    const values = U64_FIELDS.map((field) => buy[field]);
    assert.equal(new Set(values).size, values.length);
    for (const value of values) {
      for (let shift = 0n; shift < 64n; shift += 8n) assert.notEqual((value >> shift) & 0xffn, 0n);
    }
    const expectedPool = new PublicKey(pool).toBase58();
    assert.deepEqual(decoded(decodeLaunchLabTradeEvent(writeEvent(pool, buy))), { pool: expectedPool, ...buy });

    const sell: Fields = {
      ...buy,
      realBaseBefore: buy.realBaseBefore + buy.amountIn,
      realBaseAfter: buy.realBaseBefore,
      realQuoteBefore: buy.realQuoteBefore + buy.amountOut + fees,
      realQuoteAfter: buy.realQuoteBefore,
      direction: "sell",
      poolStatus: 2,
      exactIn: true,
    };
    assert.deepEqual(decoded(decodeLaunchLabTradeEvent(writeEvent(pool, sell))), { pool: expectedPool, ...sell });

    // A plain Uint8Array view at an unaligned offset reads the same.
    const backing = new Uint8Array(160).fill(0xee);
    backing.set(writeEvent(pool, sell), 5);
    const view = backing.subarray(5, 5 + 147);
    assert.equal(view.byteOffset, 5);
    assert.deepEqual(decoded(decodeLaunchLabTradeEvent(view)), { pool: expectedPool, ...sell });
    // The output keeps no link to the input bytes.
    const event = decoded(decodeLaunchLabTradeEvent(view));
    view.fill(0);
    assert.deepEqual(event, { pool: expectedPool, ...sell });
  });

  test("a missing or short event is unknown, never matched", () => {
    for (const [index, trade] of trades.entries()) {
      const terms = recordedTerms(index);
      for (const missing of [null, undefined]) {
        refusedAs(decodeLaunchLabTradeEvent(missing), "missing-event", String(missing));
        const check = compareWithQuote(missing, terms);
        unknownAs(check, ["missing-event"], String(missing));
        assert.equal(check.event, null);
      }
      // Not bytes at all: the hex text, and a plain array of numbers.
      for (const notBytes of [trade.tradeEventHex, [...eventBytes(trade)]]) {
        const check = compareWithQuote(notBytes as unknown as Uint8Array, terms);
        unknownAs(check, ["missing-event"], typeof notBytes);
      }
      const whole = eventBytes(trade);
      for (const length of [0, 1, 7, 8, 40, 144, 146]) {
        const short = whole.subarray(0, length);
        refusedAs(decodeLaunchLabTradeEvent(short), "short-event", "length " + length);
        const check = compareWithQuote(short, terms);
        unknownAs(check, ["short-event"], "length " + length);
        assert.equal(check.event, null);
      }
    }
  });

  test("bytes that are not a TradeEvent are refused by name", () => {
    const whole = eventBytes(trades[0] as RecordedTrade);
    refusedAs(decodeLaunchLabTradeEvent(Buffer.concat([whole, Buffer.alloc(1)])), "long-event", "one extra byte");
    for (let index = 0; index < 8; index += 1) {
      const flipped = withByte(whole, index, (whole[index] as number) ^ 0x01);
      refusedAs(decodeLaunchLabTradeEvent(flipped), "not-trade-event", "discriminator byte " + index);
    }
    // The pool creation event that launchlab-observed.mjs also reads: another discriminator.
    const creation = Buffer.from(whole);
    creation.write("97d7e20976a173ae", 0, "hex");
    refusedAs(decodeLaunchLabTradeEvent(creation), "not-trade-event", "pool creation event");
    // A wrong discriminator is named before a wrong length.
    refusedAs(decodeLaunchLabTradeEvent(creation.subarray(0, 100)), "not-trade-event", "short creation event");

    for (const value of [2, 255]) {
      refusedAs(decodeLaunchLabTradeEvent(withByte(whole, DIRECTION_AT, value)), "unknown-direction", "direction " + value);
      refusedAs(decodeLaunchLabTradeEvent(withByte(whole, EXACT_IN_AT, value)), "invalid-exact-in", "exact_in " + value);
    }
    for (const value of [3, 255]) {
      refusedAs(decodeLaunchLabTradeEvent(withByte(whole, POOL_STATUS_AT, value)), "unknown-pool-status", "status " + value);
    }
    // Every listed value decodes.
    for (const status of [1, 2] as const) {
      assert.equal(decoded(decodeLaunchLabTradeEvent(withByte(whole, POOL_STATUS_AT, status))).poolStatus, status);
    }
    assert.equal(decoded(decodeLaunchLabTradeEvent(withByte(whole, EXACT_IN_AT, 0))).exactIn, false);
  });

  test("an event whose reserves do not add up is not trusted", () => {
    for (const [index, trade] of trades.entries()) {
      const whole = eventBytes(trade);
      const fields = RECORDED_FIELDS[index] as Fields;
      const terms = recordedTerms(index);
      for (const field of BALANCE_FIELDS) {
        const label = trade.action + " " + field + " plus 1";
        const off = withFields(whole, { [field]: fields[field] + 1n });
        refusedAs(decodeLaunchLabTradeEvent(off), "unbalanced-event", label);
        const check = compareWithQuote(off, terms);
        unknownAs(check, ["unbalanced-event"], label);
        assert.equal(check.event, null, label);
      }
      // The curve constants are outside the balance, so a change there still decodes.
      for (const field of ["totalBaseSell", "virtualBase", "virtualQuote"] as const) {
        const changed = decoded(decodeLaunchLabTradeEvent(withFields(whole, { [field]: fields[field] + 1n })));
        assert.equal(changed[field], fields[field] + 1n);
      }
      // Read as the other direction, the numbers do not add up.
      const flipped = withByte(whole, DIRECTION_AT, fields.direction === "buy" ? 1 : 0);
      refusedAs(decodeLaunchLabTradeEvent(flipped), "unbalanced-event", trade.action + " flipped");
    }

    // Sums are exact bigint. A value wrapped at 2^64 fails.
    const pool = new Uint8Array(32).fill(7);
    const edge: Fields = {
      ...(RECORDED_FIELDS[0] as Fields),
      realBaseBefore: U64_MAX - 5n,
      amountOut: 5n,
      realBaseAfter: U64_MAX,
      realQuoteBefore: U64_MAX - 1n,
      amountIn: 2n,
      protocolFee: 1n,
      platformFee: 0n,
      creatorFee: 0n,
      shareFee: 0n,
      realQuoteAfter: U64_MAX,
    };
    assert.deepEqual(decoded(decodeLaunchLabTradeEvent(writeEvent(pool, edge))), { pool: encodeBase58(pool), ...edge });
    const wrapped = writeEvent(pool, { ...edge, realQuoteBefore: U64_MAX, realQuoteAfter: 0n });
    refusedAs(decodeLaunchLabTradeEvent(wrapped), "unbalanced-event", "wrapped at 2^64");
  });

  test("each recorded trade matches its replayed bound quote", () => {
    for (const [index, trade] of trades.entries()) {
      const terms = recordedTerms(index);
      // The quote module prices the trade exactly as it landed.
      const fields = RECORDED_FIELDS[index] as Fields;
      assert.deepEqual([terms.amountIn, terms.fees.protocol, terms.fees.platform, terms.fees.creator],
        [fields.amountIn, fields.protocolFee, fields.platformFee, fields.creatorFee]);
      const bytes = eventBytes(trade);
      const before = Buffer.from(bytes);
      const frozen = Object.freeze({ ...terms, fees: Object.freeze({ ...terms.fees }) });
      const check = compareWithQuote(bytes, frozen);
      assert.deepEqual(check, { disposition: "matched", reasons: [], event: decoded(decodeLaunchLabTradeEvent(before)) });
      assert.ok(bytes.equals(before), "the input bytes are left as they were");

      // The minimum is inclusive: exactly the landed amount out still matches.
      const tight = compareWithQuote(bytes, { ...terms, minimumAmountOut: fields.amountOut });
      assert.equal(tight.disposition, "matched");
    }
  });

  test("a non-zero share fee is unmatched with a named reason", () => {
    for (const [index, trade] of trades.entries()) {
      const fields = RECORDED_FIELDS[index] as Fields;
      for (const share of [1n, 1_234n]) {
        // The share leaves the curve like other fees, so this balances.
        const paid = withFields(eventBytes(trade), fields.direction === "buy"
          ? { shareFee: share, realQuoteAfter: fields.realQuoteAfter - share }
          : { shareFee: share, realQuoteBefore: fields.realQuoteBefore + share });
        const check = compareWithQuote(paid, recordedTerms(index));
        unmatchedAs(check, ["share-fee-nonzero"], trade.action + " share " + share);
        assert.equal(check.event?.shareFee, share);
      }
    }
  });

  test("a different pool is unmatched with a named reason", () => {
    const bytes = eventBytes(trades[0] as RecordedTrade);
    const terms = recordedTerms(0);
    const otherPool = poolOf(trades[2] as RecordedTrade);
    assert.notEqual(otherPool, terms.pool);
    unmatchedAs(compareWithQuote(bytes, { ...terms, pool: otherPool }), ["pool-mismatch"], "the launch pool");
    const zeroAddress = encodeBase58(new Uint8Array(32));
    unmatchedAs(compareWithQuote(bytes, { ...terms, pool: zeroAddress }), ["pool-mismatch"], "the zero address");
  });

  test("every other contradiction gets its own named reason", () => {
    for (const [index, trade] of trades.entries()) {
      const bytes = eventBytes(trade);
      const fields = RECORDED_FIELDS[index] as Fields;
      const terms = recordedTerms(index);
      const label = (what: string): string => trade.action + ": " + what;
      const otherKind = terms.kind === "buy-exact-in" ? "sell-exact-in" : "buy-exact-in";
      unmatchedAs(compareWithQuote(bytes, { ...terms, kind: otherKind }), ["direction-mismatch"], label("kind"));
      unmatchedAs(compareWithQuote(withByte(bytes, EXACT_IN_AT, 0), terms), ["not-exact-in"], label("exact out"));
      for (const amountIn of [terms.amountIn - 1n, terms.amountIn + 1n]) {
        unmatchedAs(compareWithQuote(bytes, { ...terms, amountIn }), ["amount-in-mismatch"], label("amount in"));
      }
      const above = { ...terms, minimumAmountOut: fields.amountOut + 1n };
      unmatchedAs(compareWithQuote(bytes, above), ["below-minimum-out"], label("minimum"));
      for (const [leg, code] of [
        ["protocol", "protocol-fee-mismatch"],
        ["platform", "platform-fee-mismatch"],
        ["creator", "creator-fee-mismatch"],
      ] as const) {
        for (const delta of [1n, -1n]) {
          const fees = { ...terms.fees, [leg]: terms.fees[leg] + delta, total: terms.fees.total + delta };
          unmatchedAs(compareWithQuote(bytes, { ...terms, fees }), [code], label(leg + " leg"));
        }
      }
      // Several contradictions at once: each is listed, in a fixed order.
      // Trades 0 and 1 share a pool; the launch trade 2 has its own.
      const otherPool = poolOf(trades[index === 2 ? 0 : 2] as RecordedTrade);
      assert.notEqual(otherPool, terms.pool);
      const several = {
        ...terms,
        pool: otherPool,
        amountIn: terms.amountIn + 1n,
        fees: { ...terms.fees, platform: terms.fees.platform + 1n, total: terms.fees.total + 1n },
      };
      unmatchedAs(compareWithQuote(bytes, several), ["pool-mismatch", "amount-in-mismatch", "platform-fee-mismatch"],
        label("several"));
    }
  });

  test("a zero-fee platform matches only zero platform and creator legs", () => {
    // Zero-fee profile: platform and creator legs are 0, protocol is not.
    const trade = trades[0] as RecordedTrade;
    const fields = RECORDED_FIELDS[0] as Fields;
    const freed = fields.platformFee + fields.creatorFee;
    const zeroLegs = withFields(eventBytes(trade), {
      platformFee: 0n,
      creatorFee: 0n,
      realQuoteAfter: fields.realQuoteAfter + freed,
    });
    const terms = recordedTerms(0);
    const zeroTerms: LaunchLabQuoteTerms = {
      ...terms,
      fees: { total: fields.protocolFee, protocol: fields.protocolFee, platform: 0n, creator: 0n },
    };
    assert.equal(compareWithQuote(zeroLegs, zeroTerms).disposition, "matched");
    // A landed platform or creator fee under zero-fee terms is named.
    unmatchedAs(compareWithQuote(eventBytes(trade), zeroTerms), ["platform-fee-mismatch", "creator-fee-mismatch"],
      "fees under zero-fee terms");
    const oneUnit = withFields(eventBytes(trade), {
      platformFee: 1n,
      creatorFee: 0n,
      realQuoteAfter: fields.realQuoteAfter + freed - 1n,
    });
    unmatchedAs(compareWithQuote(oneUnit, zeroTerms), ["platform-fee-mismatch"], "one platform unit");
  });

  test("terms that are no valid consent are unknown, never compared", () => {
    const trade = trades[0] as RecordedTrade;
    const bytes = eventBytes(trade);
    const event = decoded(decodeLaunchLabTradeEvent(bytes));
    const good = recordedTerms(0);
    const invalid: [string, unknown][] = [
      ["null terms", null],
      ["undefined terms", undefined],
      ["text terms", "terms"],
      ["a Bark fee of 25 bps", { ...good, barkFeeBps: 25 }],
      ["a bigint Bark fee", { ...good, barkFeeBps: 0n }],
      ["no Bark fee field", { ...good, barkFeeBps: undefined }],
      ["an exact-out kind", { ...good, kind: "buy-exact-out" }],
      ["no kind", { ...good, kind: undefined }],
      ["an empty pool", { ...good, pool: "" }],
      ["a pool with a zero digit", { ...good, pool: "0" + good.pool.slice(1) }],
      ["a 31-byte pool", { ...good, pool: encodeBase58(new Uint8Array(31).fill(9)) }],
      ["a 33-byte pool", { ...good, pool: "1" + good.pool }],
      ["a PublicKey pool", { ...good, pool: new PublicKey(good.pool) }],
      ["amount in 0", { ...good, amountIn: 0n }],
      ["a negative amount in", { ...good, amountIn: -1n }],
      ["amount in above u64", { ...good, amountIn: U64_MAX + 1n }],
      ["a number amount in", { ...good, amountIn: 5_000_000 }],
      ["minimum out 0", { ...good, minimumAmountOut: 0n }],
      ["minimum out above u64", { ...good, minimumAmountOut: U64_MAX + 1n }],
      ["a number minimum out", { ...good, minimumAmountOut: 1 }],
      ["no fees", { ...good, fees: null }],
      ["fees without a total", { ...good, fees: { protocol: 1n, platform: 2n, creator: 3n } }],
      ["a total one over its legs", { ...good, fees: { ...good.fees, total: good.fees.total + 1n } }],
      ["a negative fee leg", { ...good, fees: { ...good.fees, creator: -1n, total: good.fees.total - good.fees.creator - 1n } }],
      ["a number fee leg", { ...good, fees: { ...good.fees, platform: 50_000 } }],
    ];
    for (const [label, terms] of invalid) {
      const check = compareWithQuote(bytes, terms as LaunchLabQuoteTerms);
      unknownAs(check, ["invalid-quote-terms"], label);
      assert.deepEqual(check.event, event, label);
    }
    // Bad bytes and bad terms: both are named, and there is no event.
    const both = compareWithQuote(bytes.subarray(0, 100), { ...good, minimumAmountOut: 0n });
    unknownAs(both, ["short-event", "invalid-quote-terms"], "both");
    assert.equal(both.event, null);
  });

  test("each term is read once, so a changing getter cannot pass", () => {
    const good = recordedTerms(0);
    const fields = RECORDED_FIELDS[0] as Fields;
    const reads: Record<string, number> = Object.create(null);
    // Each getter gives the consented value first, then a contradicting one.
    const once = (target: object, name: string, first: unknown, later: unknown): void => {
      Object.defineProperty(target, name, {
        enumerable: true,
        get: () => {
          reads[name] = (reads[name] ?? 0) + 1;
          return reads[name] === 1 ? first : later;
        },
      });
    };
    const fees = {};
    once(fees, "total", good.fees.total, good.fees.total + 1n);
    once(fees, "protocol", good.fees.protocol, good.fees.protocol + 1n);
    once(fees, "platform", good.fees.platform, good.fees.platform + 1n);
    once(fees, "creator", good.fees.creator, good.fees.creator + 1n);
    const terms = {};
    once(terms, "pool", good.pool, poolOf(trades[2] as RecordedTrade));
    once(terms, "kind", good.kind, "sell-exact-in");
    once(terms, "amountIn", good.amountIn, good.amountIn + 1n);
    once(terms, "minimumAmountOut", good.minimumAmountOut, fields.amountOut + 1n);
    once(terms, "fees", fees, null);
    once(terms, "barkFeeBps", 0, 25);
    const check = compareWithQuote(eventBytes(trades[0] as RecordedTrade), terms as LaunchLabQuoteTerms);
    assert.equal(check.disposition, "matched");
    assert.deepEqual({ ...reads }, {
      total: 1, protocol: 1, platform: 1, creator: 1,
      pool: 1, kind: 1, amountIn: 1, minimumAmountOut: 1, fees: 1, barkFeeBps: 1,
    });
  });
});

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { findProgramAddress, PublicKey } from "@bark/solana";
import { launchLabQuoteInputs } from "../src/launchlab-quote-inputs.js";
import type {
  LaunchLabAccountRead,
  LaunchLabQuoteInputs,
  LaunchLabQuoteInputsAccount,
  LaunchLabQuoteInputsErrorCode,
  LaunchLabQuoteInputsRequest,
  LaunchLabQuoteInputsResult,
} from "../src/launchlab-quote-inputs.js";
import {
  LAUNCHLAB_CURVE_CONSTANT_PRODUCT,
  launchLabGraduationDistance,
  quoteLaunchLabBuyExactIn,
  quoteLaunchLabSellExactIn,
} from "../src/launchlab-quote.js";
import type { LaunchLabQuote, LaunchLabQuoteErrorCode, LaunchLabQuoteResult } from "../src/launchlab-quote.js";
import { LAUNCHLAB_DEVNET_PROGRAM_ID } from "../src/launchlab-trade-ix.js";
import { RAYDIUM_LAUNCHLAB_PROGRAM_ID } from "../src/raydium-launchlab.js";

// Two kinds of input.
// - RECORDED: three finalized devnet LaunchLab trades and their account bytes.
//   Also the devnet fee-config reads in test/fixtures/venue-fee-configs.devnet.json. Read here, never fetched.
// - SYNTHETIC: recorded accounts with named bytes changed.
//
// Owners. The trade capture keeps no owner field. Its script kept an account only if
// inspectLaunchAccount(owner, bytes) passed (scripts/frontier/launchlab-observed.mjs:64-66).
// That needs the devnet program as owner (packages/frontier-solana/src/launchlab-layout.ts:46).
// So the recorded reads below carry that owner. The fee-config fixture records its owner as programId.
//
// Read slots. Each account was read after its trade landed. The pool bytes show a later state.
// To quote a trade, a pool copy gets the reserves from before it.
// Those reserves come from the TradeEvent.
// Every other input comes from the recorded bytes unchanged.

const CAPTURE = JSON.parse(readFileSync(new URL(
  "../../../frontier-solana/test/fixtures/recorded/devnet/launchlab-account-bytes.recorded.json", import.meta.url), "utf8")) as {
  recorded: boolean;
  synthetic: boolean;
  cluster: string;
  commitment: string;
  programId: string;
  transactions: RecordedTrade[];
};

const FEE_READS = JSON.parse(readFileSync(new URL("../../test/fixtures/venue-fee-configs.devnet.json", import.meta.url), "utf8")) as {
  recorded: boolean;
  cluster: string;
  accounts: { id: string; kind: string; address: string; programId: string; dataHex: string; redacted?: { from: number; to: number } }[];
};

// RECORDED: a devnet global config of index 1. Read for this test on 18 Dec 2026.
// One getMultipleAccounts read at finalized commitment. Its context slot is readSlot.
// The endpoint answered the devnet genesis hash. The owner was the devnet program.
// At slot 534543841, 234 devnet pools named it at offset 141.
// Every recorded trade uses index 0. Both byte orders agree there.
const INDEX_ONE_CONFIG = {
  address: "DQe2B8w3RYKsUkWBRipt1iNCuy6YwmN6krgdQspQBfrd",
  readSlot: 534_543_831,
  sha256: "89f6ee31cccb1d991af6a9e8d0040b4536dee13501372fdb547fcdf0150058a2",
  dataHex: "95089ccaa0fcb0d914040000000000000001000000000000000000c40900000000000010270000000000008096980000000000e093040000000000400d030000000000400d03000000000000ac23fc06000000069b8857feab8184fb687f634618c035dac439dc1aeb3b5598a0f00000000001b898989910294fc017305d8c5ca7c2dbe6416aeed679c6857f538519f3ed6765b8989ab1c96f8a260e01f8a4266d879782dde3fc74d7a1b4259c8a167ad85ce3b898971e72d318d290871fdbb4757295ff34e395d17e47b12a8eb0dce3f2f808b89898490b8e81eb1f8f02dac8fcdc7736efdc4b3f18eadac807669945d2d5ae0100000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000",
} as const;

interface RecordedTrade {
  action: "buy_exact_in" | "sell_exact_in";
  amountIn: string;
  eventAmountOut: string;
  shareFeeRate: string;
  tradeEventHex: string;
  matchedFields: { pool_state: string[] };
  instructionAccounts: { position: number; address: string }[];
  accounts: { kind: string; position: number; dataHex: string }[];
}

/** The TradeEvent fields after its 8-byte discriminator and pool key, in IDL order. */
interface TradeEvent {
  totalBaseSell: bigint;
  virtualBase: bigint;
  virtualQuote: bigint;
  realBaseBefore: bigint;
  realQuoteBefore: bigint;
  realBaseAfter: bigint;
  realQuoteAfter: bigint;
  amountIn: bigint;
  amountOut: bigint;
  protocolFee: bigint;
  platformFee: bigint;
  creatorFee: bigint;
  shareFee: bigint;
  direction: number;
}

const DEVNET = LAUNCHLAB_DEVNET_PROGRAM_ID;
const SYSTEM = "11111111111111111111111111111111";
const SPL_TOKEN = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
/** PoolState field offsets, written out from the IDL rather than imported from the module. */
const POOL_REAL_BASE = 53;
const POOL_REAL_QUOTE = 61;
const POOL_GLOBAL_CONFIG = 141;
const POOL_PLATFORM_CONFIG = 173;
const POOL_BASE_MINT = 205;

const bytesOf = (hex: string): Uint8Array => Uint8Array.from(Buffer.from(hex, "hex"));
const u64At = (bytes: Uint8Array, at: number): bigint => Buffer.from(bytes).readBigUInt64LE(at);

function eventOf(trade: RecordedTrade): TradeEvent {
  const event = Buffer.from(trade.tradeEventHex, "hex");
  assert.equal(event.length, 147);
  assert.equal(event[146], 1, "exact_in");
  const [totalBaseSell, virtualBase, virtualQuote, realBaseBefore, realQuoteBefore, realBaseAfter, realQuoteAfter,
    amountIn, amountOut, protocolFee, platformFee, creatorFee, shareFee] =
    Array.from({ length: 13 }, (_, i) => event.readBigUInt64LE(40 + 8 * i)) as [bigint, bigint, bigint, bigint, bigint,
      bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint];
  return { totalBaseSell, virtualBase, virtualQuote, realBaseBefore, realQuoteBefore, realBaseAfter, realQuoteAfter,
    amountIn, amountOut, protocolFee, platformFee, creatorFee, shareFee, direction: event[144] };
}

/** The recorded account of one kind, at the instruction position the trade passed it. */
function recordedRead(trade: RecordedTrade, kind: string, position: number): LaunchLabAccountRead {
  const account = trade.accounts.find((entry) => entry.kind === kind);
  const at = trade.instructionAccounts.find((entry) => entry.position === position);
  assert.ok(account !== undefined && at !== undefined, kind);
  assert.equal(account.position, position, kind);
  return { address: at.address, owner: DEVNET, data: bytesOf(account.dataHex) };
}

function recordedRequest(trade: RecordedTrade): LaunchLabQuoteInputsRequest {
  return {
    programId: DEVNET,
    pool: recordedRead(trade, "pool_state", 4),
    globalConfig: recordedRead(trade, "global_config", 2),
    platformConfig: recordedRead(trade, "platform_config", 3),
  };
}

/** A copy of the read whose data `change` edits. The input is never touched. */
function edited(read: LaunchLabAccountRead | null, change: (data: Uint8Array) => void): LaunchLabAccountRead {
  assert.ok(read !== null);
  const data = Uint8Array.from(read.data);
  change(data);
  return { ...read, data };
}

/** The pool just before the trade. Its real reserves come from the TradeEvent. */
function poolBefore(request: LaunchLabQuoteInputsRequest, event: TradeEvent): LaunchLabAccountRead {
  return edited(request.pool, (data) => {
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    view.setBigUint64(POOL_REAL_BASE, event.realBaseBefore, true);
    view.setBigUint64(POOL_REAL_QUOTE, event.realQuoteBefore, true);
  });
}

function inputsOf(result: LaunchLabQuoteInputsResult): LaunchLabQuoteInputs {
  assert.ok(result.ok, result.ok ? "" : result.error.code + " (" + result.error.account + "): " + result.error.message);
  return result.inputs;
}

function refused(result: LaunchLabQuoteInputsResult, code: LaunchLabQuoteInputsErrorCode, account: LaunchLabQuoteInputsAccount): void {
  assert.equal(result.ok, false, "expected " + code);
  if (!result.ok) {
    assert.deepEqual([result.error.code, result.error.account], [code, account]);
    assert.ok(result.error.message.length > 0);
    assert.ok(Object.isFrozen(result.error));
  }
}

function quoted(result: LaunchLabQuoteResult): LaunchLabQuote {
  assert.ok(result.ok, result.ok ? "" : result.error.code + ": " + result.error.message);
  return result.quote;
}

function quoteRefused(result: { ok: boolean; error?: { code: LaunchLabQuoteErrorCode } }, code: LaunchLabQuoteErrorCode): void {
  assert.equal(result.ok, false, "expected " + code);
  assert.equal(result.error?.code, code);
}

/**
 * The PDA of a global config's own seeds. The account stores index little-endian.
 * The program seeds it big-endian, as INDEX_ONE_CONFIG shows.
 */
function globalConfigPda(data: Uint8Array, indexOrder: "big-endian" | "little-endian"): PublicKey {
  const stored = data.subarray(17, 19);
  const index = indexOrder === "big-endian" ? Uint8Array.of(stored[1] as number, stored[0] as number) : stored;
  return findProgramAddress(["global_config", data.subarray(83, 115), data.subarray(16, 17), index], new PublicKey(DEVNET)).address;
}

/** A global config for `curveType` at its own PDA. The pool names it. */
function withCurveType(request: LaunchLabQuoteInputsRequest, curveType: number): LaunchLabQuoteInputsRequest {
  const global = edited(request.globalConfig, (data) => {
    data[16] = curveType;
  });
  const derived = globalConfigPda(global.data, "big-endian");
  const pool = edited(request.pool, (data) => {
    data.set(derived.toBytes(), POOL_GLOBAL_CONFIG);
  });
  return { ...request, pool, globalConfig: { ...global, address: derived.toBase58() } };
}

const [BUY, SELL, LAUNCH_BUY] = CAPTURE.transactions as [RecordedTrade, RecordedTrade, RecordedTrade];

describe("LaunchLab quote inputs from chain accounts", () => {
  test("replays every recorded devnet trade from its own three accounts", () => {
    assert.deepEqual([CAPTURE.recorded, CAPTURE.synthetic, CAPTURE.cluster, CAPTURE.commitment], [true, false, "devnet", "finalized"]);
    assert.equal(CAPTURE.programId, DEVNET);
    assert.deepEqual(CAPTURE.transactions.map((trade) => trade.action), ["buy_exact_in", "sell_exact_in", "buy_exact_in"]);
    // Rates in millionths: protocol, platform, creator. The third trade used Raydium's default platform.
    const expectedRates = [[2_500n, 10_000n, 5_000n], [2_500n, 10_000n, 5_000n], [2_500n, 2_500n, 2_500n]];

    for (const [i, trade] of CAPTURE.transactions.entries()) {
      const event = eventOf(trade);
      assert.equal(event.amountIn, BigInt(trade.amountIn));
      assert.equal(event.amountOut, BigInt(trade.eventAmountOut));
      assert.equal(event.shareFee, 0n);
      assert.equal(trade.shareFeeRate, "0");

      // The accounts as recorded, nothing changed.
      const request = recordedRequest(trade);
      const asRead = inputsOf(launchLabQuoteInputs(request));
      assert.ok(request.globalConfig !== null && request.platformConfig !== null);
      const global = request.globalConfig.data;
      const platform = request.platformConfig.data;
      // Fee rates straight from the bytes (offsets 27, 104 and 720).
      assert.deepEqual(asRead.feeRates, {
        protocolFeeRate: u64At(global, 27), platformFeeRate: u64At(platform, 104), creatorFeeRate: u64At(platform, 720),
      });
      const [protocolRate, platformRate, creatorRate] = expectedRates[i] as [bigint, bigint, bigint];
      assert.deepEqual(asRead.feeRates, { protocolFeeRate: protocolRate, platformFeeRate: platformRate, creatorFeeRate: creatorRate });
      assert.equal(asRead.curveType, LAUNCHLAB_CURVE_CONSTANT_PRODUCT);
      assert.equal(asRead.totalBaseSell, event.totalBaseSell);
      assert.equal(asRead.pool.totalBaseSell, asRead.totalBaseSell);
      assert.equal(asRead.pool.virtualBase, event.virtualBase);
      assert.equal(asRead.pool.virtualQuote, event.virtualQuote);
      assert.equal(asRead.pool.baseMint, trade.instructionAccounts.find((entry) => entry.position === 9)?.address);
      assert.equal(asRead.pool.quoteMint, trade.instructionAccounts.find((entry) => entry.position === 10)?.address);
      // Where the capture found the read equal to the trade's after state, the reserves show it.
      const afterState = trade.matchedFields.pool_state.includes("real_base") && trade.matchedFields.pool_state.includes("real_quote");
      assert.equal(afterState, asRead.pool.realBase === event.realBaseAfter && asRead.pool.realQuote === event.realQuoteAfter);
      assert.equal(afterState, i !== 1);
      assert.ok(Object.isFrozen(asRead) && Object.isFrozen(asRead.pool) && Object.isFrozen(asRead.feeRates));

      // The same accounts with the pool set back to just before the trade.
      const inputs = inputsOf(launchLabQuoteInputs({ ...request, pool: poolBefore(request, event) }));
      assert.deepEqual(inputs.feeRates, asRead.feeRates);
      assert.equal(inputs.pool.realBase, event.realBaseBefore);
      const quote = quoted(event.direction === 0
        ? quoteLaunchLabBuyExactIn({ ...inputs, amountIn: event.amountIn })
        : quoteLaunchLabSellExactIn({ ...inputs, amountIn: event.amountIn }));
      assert.equal(quote.kind, trade.action === "buy_exact_in" ? "buy-exact-in" : "sell-exact-in");
      assert.equal(quote.amountIn, event.amountIn);
      assert.equal(quote.capped, false);
      assert.equal(quote.amountOut, event.amountOut);
      assert.deepEqual(quote.fees, {
        total: event.protocolFee + event.platformFee + event.creatorFee,
        protocol: event.protocolFee,
        platform: event.platformFee,
        creator: event.creatorFee,
      });
      assert.equal(quote.realBaseAfter, event.realBaseAfter);
      assert.equal(quote.realQuoteAfter, event.realQuoteAfter);
      assert.equal(quote.barkFeeBps, 0);
      // The inputs are a LaunchLabCurveRequest as they stand.
      const distance = launchLabGraduationDistance(inputs);
      assert.ok(distance.ok && distance.distance.targetQuote === inputs.pool.totalQuoteFundRaising);
    }
  });

  test("refuses a swapped platform config and a swapped global config", () => {
    const buy = recordedRequest(BUY);
    const launch = recordedRequest(LAUNCH_BUY);
    assert.notEqual(buy.platformConfig?.address, launch.platformConfig?.address);
    // Another pool's platform config. It is real, owned and sized right, but another pool's.
    refused(launchLabQuoteInputs({ ...buy, platformConfig: launch.platformConfig }), "platform-config-mismatch", "platformConfig");
    refused(launchLabQuoteInputs({ ...launch, platformConfig: buy.platformConfig }), "platform-config-mismatch", "platformConfig");
    // The two configs passed in each other's place.
    refused(launchLabQuoteInputs({ ...buy, globalConfig: buy.platformConfig, platformConfig: buy.globalConfig }),
      "global-config-mismatch", "globalConfig");
    refused(launchLabQuoteInputs({ ...buy, platformConfig: buy.globalConfig }), "platform-config-mismatch", "platformConfig");
    // At the global config's address, platform bytes fail on size. It never reads as zero.
    assert.ok(buy.globalConfig !== null && buy.platformConfig !== null);
    refused(launchLabQuoteInputs({ ...buy, globalConfig: { ...buy.globalConfig, data: buy.platformConfig.data } }),
      "wrong-size", "globalConfig");
  });

  test("refuses truncated or padded accounts by size, never reading 0", () => {
    const request = recordedRequest(SELL);
    assert.ok(request.pool !== null && request.globalConfig !== null && request.platformConfig !== null);
    const { pool, globalConfig, platformConfig } = request;
    for (const length of [0, 8, 370]) {
      refused(launchLabQuoteInputs({ ...request, globalConfig: { ...globalConfig, data: globalConfig.data.subarray(0, length) } }),
        "wrong-size", "globalConfig");
    }
    const padded = (data: Uint8Array): Uint8Array => Uint8Array.from([...data, 0]);
    refused(launchLabQuoteInputs({ ...request, globalConfig: { ...globalConfig, data: padded(globalConfig.data) } }),
      "wrong-size", "globalConfig");
    refused(launchLabQuoteInputs({ ...request, pool: { ...pool, data: pool.data.subarray(0, 428) } }), "wrong-size", "pool");
    refused(launchLabQuoteInputs({ ...request, pool: { ...pool, data: padded(pool.data) } }), "wrong-size", "pool");
    refused(launchLabQuoteInputs({ ...request, platformConfig: { ...platformConfig, data: platformConfig.data.subarray(0, 943) } }),
      "wrong-size", "platformConfig");
    refused(launchLabQuoteInputs({ ...request, platformConfig: { ...platformConfig, data: padded(platformConfig.data) } }),
      "wrong-size", "platformConfig");
    const truncated = launchLabQuoteInputs({ ...request, globalConfig: { ...globalConfig, data: globalConfig.data.subarray(0, 370) } });
    assert.ok(!truncated.ok && /371 bytes, got 370/.test(truncated.error.message));
  });

  test("refuses accounts that another program owns", () => {
    const request = recordedRequest(BUY);
    for (const owner of [RAYDIUM_LAUNCHLAB_PROGRAM_ID, SYSTEM, SPL_TOKEN]) {
      for (const account of ["pool", "globalConfig", "platformConfig"] as const) {
        const read = request[account];
        assert.ok(read !== null);
        refused(launchLabQuoteInputs({ ...request, [account]: { ...read, owner } }), "wrong-owner", account);
      }
    }
  });

  test("refuses a wrong discriminator on each account type", () => {
    const request = recordedRequest(BUY);
    for (const account of ["pool", "globalConfig", "platformConfig"] as const) {
      for (const at of [0, 7]) {
        const flipped = edited(request[account], (data) => {
          data[at] = (data[at] as number) ^ 0x01;
        });
        refused(launchLabQuoteInputs({ ...request, [account]: flipped }), "wrong-discriminator", account);
      }
      // An all-zero account of the right size: allocated, never initialized.
      const blank = edited(request[account], (data) => data.fill(0));
      refused(launchLabQuoteInputs({ ...request, [account]: blank }), "wrong-discriminator", account);
    }
  });

  test("passes other curve types through so the quote refuses them", () => {
    const request = recordedRequest(BUY);
    const event = eventOf(BUY);
    const before = { ...request, pool: poolBefore(request, event) };
    const cases: [number, LaunchLabQuoteErrorCode][] = [
      [1, "unsupported-curve-type"], [2, "unsupported-curve-type"], [3, "unknown-curve-type"], [255, "unknown-curve-type"],
    ];
    for (const [curveType, code] of cases) {
      const inputs = inputsOf(launchLabQuoteInputs(withCurveType(before, curveType)));
      assert.equal(inputs.curveType, curveType);
      assert.deepEqual(inputs.feeRates, { protocolFeeRate: 2_500n, platformFeeRate: 10_000n, creatorFeeRate: 5_000n });
      quoteRefused(quoteLaunchLabBuyExactIn({ ...inputs, amountIn: event.amountIn }), code);
      quoteRefused(quoteLaunchLabSellExactIn({ ...inputs, amountIn: 1_000_000n }), code);
      quoteRefused(launchLabGraduationDistance(inputs), code);
    }
    // Curve 0 derives the recorded address, and it quotes.
    const same = withCurveType(before, 0);
    assert.equal(same.globalConfig?.address, request.globalConfig?.address);
    assert.equal(quoted(quoteLaunchLabBuyExactIn({ ...inputsOf(launchLabQuoteInputs(same)), amountIn: event.amountIn })).amountOut,
      event.amountOut);
  });

  test("refuses a global config edited in place", () => {
    const request = recordedRequest(BUY);
    // A changed curve type or index derives another address.
    for (const [at, value] of [[16, 1], [16, 2], [17, 1], [18, 1]] as const) {
      const global = edited(request.globalConfig, (data) => {
        data[at] = value;
      });
      refused(launchLabQuoteInputs({ ...request, globalConfig: global }), "global-config-seeds-mismatch", "globalConfig");
    }
    // A global config for another quote mint: here the pool's own base mint.
    const pool = request.pool;
    assert.ok(pool !== null);
    const otherMint = edited(request.globalConfig, (data) => {
      data.set(pool.data.subarray(POOL_BASE_MINT, POOL_BASE_MINT + 32), 83);
    });
    refused(launchLabQuoteInputs({ ...request, globalConfig: otherMint }), "quote-mint-mismatch", "globalConfig");
  });

  test("accepts a recorded devnet config of index 1, seeded big-endian", () => {
    const data = bytesOf(INDEX_ONE_CONFIG.dataHex);
    assert.equal(createHash("sha256").update(data).digest("hex"), INDEX_ONE_CONFIG.sha256);
    // As stored: index bytes 01 00, so index 1. Curve 0, WSOL quote, trade fee 2,500.
    assert.deepEqual([data.length, data[16], data[17], data[18], u64At(data, 27)], [371, 0, 1, 0, 2_500n]);
    assert.equal(new PublicKey(data.subarray(83, 115)).toBase58(), "So11111111111111111111111111111111111111112");
    // Only the big-endian index seed derives the recorded address.
    const bigEndian = globalConfigPda(data, "big-endian");
    const littleEndian = globalConfigPda(data, "little-endian");
    assert.equal(bigEndian.toBase58(), INDEX_ONE_CONFIG.address);
    assert.notEqual(littleEndian.toBase58(), INDEX_ONE_CONFIG.address);

    // Synthetic: the recorded buy's pool before the trade. It now names this config.
    const request = recordedRequest(BUY);
    const event = eventOf(BUY);
    const onConfig = (address: PublicKey): LaunchLabQuoteInputsRequest => ({
      ...request,
      pool: edited(poolBefore(request, event), (bytes) => bytes.set(address.toBytes(), POOL_GLOBAL_CONFIG)),
      globalConfig: { address: address.toBase58(), owner: DEVNET, data },
    });
    const inputs = inputsOf(launchLabQuoteInputs(onConfig(bigEndian)));
    assert.equal(inputs.curveType, LAUNCHLAB_CURVE_CONSTANT_PRODUCT);
    assert.deepEqual(inputs.feeRates, { protocolFeeRate: 2_500n, platformFeeRate: 10_000n, creatorFeeRate: 5_000n });
    // Its rates equal the recorded config's. So the recorded buy quotes the same.
    assert.equal(quoted(quoteLaunchLabBuyExactIn({ ...inputs, amountIn: event.amountIn })).amountOut, event.amountOut);
    // The same bytes at the little-endian address: refused.
    refused(launchLabQuoteInputs(onConfig(littleEndian)), "global-config-seeds-mismatch", "globalConfig");
  });

  test("refuses pool bytes read under another pool's address", () => {
    const buy = recordedRequest(BUY);
    const launch = recordedRequest(LAUNCH_BUY);
    assert.ok(buy.pool !== null && launch.pool !== null);
    assert.notEqual(buy.pool.address, launch.pool.address);
    refused(launchLabQuoteInputs({ ...buy, pool: { ...buy.pool, address: launch.pool.address } }), "pool-seeds-mismatch", "pool");
    refused(launchLabQuoteInputs({ ...launch, pool: { ...launch.pool, address: buy.pool.address } }), "pool-seeds-mismatch", "pool");
  });

  test("reads a recorded zero-fee platform as observed zeros", () => {
    assert.deepEqual([FEE_READS.recorded, FEE_READS.cluster], [true, "devnet"]);
    const read = (id: string): LaunchLabAccountRead => {
      const entry = FEE_READS.accounts.find((account) => account.id === id);
      assert.ok(entry !== undefined, id);
      return { address: entry.address, owner: entry.programId, data: bytesOf(entry.dataHex) };
    };
    const zeroPlatform = read("launchlab-platform-config-zero");
    const global = read("launchlab-global-config-wsol");
    // The fixture zeroed only platform text bytes. Both fee fields (104 and 720) lie outside, as read.
    const redacted = FEE_READS.accounts.find((account) => account.id === "launchlab-platform-config-zero")?.redacted;
    assert.deepEqual(redacted && [redacted.from, redacted.to], [112, 688]);
    const request = recordedRequest(BUY);
    // Two separate reads of the global config, days apart, hold the same bytes.
    assert.deepEqual(global, request.globalConfig);
    const event = eventOf(BUY);
    // Synthetic: the recorded buy's pool before the trade. It now names the zero-fee platform.
    const pool = edited(poolBefore(request, event), (data) => {
      data.set(new PublicKey(zeroPlatform.address).toBytes(), POOL_PLATFORM_CONFIG);
    });
    const inputs = inputsOf(launchLabQuoteInputs({ ...request, pool, platformConfig: zeroPlatform }));
    assert.deepEqual(inputs.feeRates, { protocolFeeRate: 2_500n, platformFeeRate: 0n, creatorFeeRate: 0n });

    const quote = quoted(quoteLaunchLabBuyExactIn({ ...inputs, amountIn: event.amountIn }));
    // Only Raydium's protocol fee: ceil(5,000,000 x 2,500 / 1e6) = 12,500. Bark adds nothing.
    assert.deepEqual(quote.fees, { total: 12_500n, protocol: 12_500n, platform: 0n, creator: 0n });
    assert.equal(quote.barkFeeBps, 0);
    const net = event.amountIn - 12_500n;
    const baseReserve = event.virtualBase - event.realBaseBefore;
    const quoteReserve = event.virtualQuote + event.realQuoteBefore;
    assert.equal(quote.amountOut, (net * baseReserve) / (quoteReserve + net));
    assert.ok(quote.amountOut > event.amountOut);
  });

  test("refuses missing and malformed requests and account reads", () => {
    const request = recordedRequest(BUY);
    for (const bad of [null, undefined, "request", 7]) {
      refused(launchLabQuoteInputs(bad as unknown as LaunchLabQuoteInputsRequest), "invalid-request", "request");
    }
    for (const programId of [RAYDIUM_LAUNCHLAB_PROGRAM_ID, SYSTEM, " " + DEVNET, "", undefined]) {
      refused(launchLabQuoteInputs({ ...request, programId } as LaunchLabQuoteInputsRequest), "wrong-program", "request");
    }
    for (const account of ["pool", "globalConfig", "platformConfig"] as const) {
      const read = request[account];
      assert.ok(read !== null);
      refused(launchLabQuoteInputs({ ...request, [account]: null }), "missing-account", account);
      refused(launchLabQuoteInputs({ ...request, [account]: undefined }), "missing-account", account);
      const malformed: unknown[] = [
        "account",
        { ...read, address: 42 },
        { ...read, address: "0OIl" },
        { ...read, address: new PublicKey(read.address).toBase58().slice(0, -2) },
        { ...read, owner: undefined },
        { ...read, data: Array.from(read.data) },
        { ...read, data: Buffer.from(read.data).toString("hex") },
      ];
      for (const bad of malformed) {
        refused(launchLabQuoteInputs({ ...request, [account]: bad as LaunchLabAccountRead }), "invalid-account", account);
      }
    }
  });

  test("reads Buffer data and views at an offset like plain arrays", () => {
    const request = recordedRequest(LAUNCH_BUY);
    const base = inputsOf(launchLabQuoteInputs(request));
    const { pool, globalConfig, platformConfig } = request;
    assert.ok(pool !== null && globalConfig !== null && platformConfig !== null);
    // A view three bytes into a larger buffer, its other bytes filled with 0xa5.
    const offsetView = (read: LaunchLabAccountRead): LaunchLabAccountRead => {
      const backing = new Uint8Array(read.data.length + 7).fill(0xa5);
      backing.set(read.data, 3);
      return { ...read, data: backing.subarray(3, 3 + read.data.length) };
    };
    const views = { ...request, pool: offsetView(pool), globalConfig: offsetView(globalConfig), platformConfig: offsetView(platformConfig) };
    assert.equal(views.pool.data.byteOffset, 3);
    assert.deepEqual(inputsOf(launchLabQuoteInputs(views)), base);
    // Node's Buffer is a Uint8Array.
    const asBuffer = (read: LaunchLabAccountRead): LaunchLabAccountRead => ({ ...read, data: Buffer.from(read.data) });
    const buffers = { ...request, pool: asBuffer(pool), globalConfig: asBuffer(globalConfig), platformConfig: asBuffer(platformConfig) };
    assert.deepEqual(inputsOf(launchLabQuoteInputs(buffers)), base);
  });

  test("changes no output for a flipped byte outside the read fields", () => {
    const request = recordedRequest(BUY);
    const base = inputsOf(launchLabQuoteInputs(request));
    const outcome = (result: LaunchLabQuoteInputsResult): string => {
      if (!result.ok) return "refused " + result.error.code;
      const moved: string[] = [];
      for (const [name, value] of Object.entries(result.inputs.pool)) {
        if (value !== base.pool[name as keyof typeof base.pool]) moved.push("pool." + name);
      }
      if (result.inputs.totalBaseSell !== base.totalBaseSell) moved.push("totalBaseSell");
      if (result.inputs.curveType !== base.curveType) moved.push("curveType");
      for (const [name, value] of Object.entries(result.inputs.feeRates)) {
        if (value !== base.feeRates[name as keyof typeof base.feeRates]) moved.push("feeRates." + name);
      }
      return moved.length === 0 ? "unchanged" : "changed " + moved.join(" ");
    };
    // Byte ranges [from, to) and what flipping one byte in them must do. Every other byte: "unchanged".
    const expected: Record<"pool" | "globalConfig" | "platformConfig", [number, number, string][]> = {
      pool: [
        [0, 8, "refused wrong-discriminator"],
        [17, 18, "changed pool.status"],
        [18, 19, "changed pool.baseDecimals"],
        [19, 20, "changed pool.quoteDecimals"],
        [21, 29, "changed pool.supply"],
        [29, 37, "changed pool.totalBaseSell totalBaseSell"],
        [37, 45, "changed pool.virtualBase"],
        [45, 53, "changed pool.virtualQuote"],
        [53, 61, "changed pool.realBase"],
        [61, 69, "changed pool.realQuote"],
        [69, 77, "changed pool.totalQuoteFundRaising"],
        [141, 173, "refused global-config-mismatch"],
        [173, 205, "refused platform-config-mismatch"],
        [205, 269, "refused pool-seeds-mismatch"],
        [269, 301, "changed pool.baseVault"],
        [301, 333, "changed pool.quoteVault"],
        [333, 365, "changed pool.creator"],
      ],
      globalConfig: [
        [0, 8, "refused wrong-discriminator"],
        [16, 19, "refused global-config-seeds-mismatch"],
        [27, 35, "changed feeRates.protocolFeeRate"],
        [83, 115, "refused quote-mint-mismatch"],
      ],
      platformConfig: [
        [0, 8, "refused wrong-discriminator"],
        [104, 112, "changed feeRates.platformFeeRate"],
        [720, 728, "changed feeRates.creatorFeeRate"],
      ],
    };
    const wrong: string[] = [];
    for (const account of ["pool", "globalConfig", "platformConfig"] as const) {
      const read = request[account];
      assert.ok(read !== null);
      for (let at = 0; at < read.data.length; at += 1) {
        const flipped = edited(read, (data) => {
          data[at] = (data[at] as number) ^ 0xff;
        });
        const got = outcome(launchLabQuoteInputs({ ...request, [account]: flipped }));
        const want = expected[account].find(([from, to]) => at >= from && at < to)?.[2] ?? "unchanged";
        if (got !== want) wrong.push(account + " byte " + String(at) + ": " + got + ", expected " + want);
      }
    }
    assert.deepEqual(wrong, []);
  });
});

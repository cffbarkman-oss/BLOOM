import assert from "node:assert/strict";
import { test } from "node:test";
import {
  encodeBase58, findProgramAddress, NATIVE_SOL_MINT, PublicKey, SolanaRpc, SPL_TOKEN_PROGRAM, TOKEN_2022_PROGRAM,
  type RpcAccountInfo,
} from "@bark/solana";
import {
  ACCOUNT_DISCRIMINATORS, ACCOUNT_SIZES, BAGS_MARKET_MAX_TRADE_SIZES, createBagsMarketFeed, DBC_POOL_CONFIG_OFFSETS,
  DBC_VIRTUAL_POOL_OFFSETS, decodeDbcPoolConfig, MeteoraDecodeError, METEORA_DBC_PROGRAM_ID, quoteDbcExactIn,
  type BagsMarketDetail, type BagsMarketFeed, type BagsMarketFeedOptions, type BagsMarketReads, type BagsMarketSide,
  type BagsMarketView, type DbcQuoteRequest,
} from "../src/index.js";

// Synthetic accounts, written byte by byte, behind an in-memory port. Nothing here reads a chain.

const Q = 1n << 64n;
const U64 = Q - 1n;
const key = (byte: number): string => encodeBase58(new Uint8Array(32).fill(byte));
const CONFIG = key(3);
const ASSET = key(200);
const DEVNET = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const MAINNET = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
const TESTNET = "4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY";
const AUTHORITY = "FhVo3mqL8PW5pH5U2CN4XE33DokiyZnUwuGpH2hmHLuM";
const CLOCK = "SysvarC1ock11111111111111111111111111111111";
const SYSVAR = "Sysvar1111111111111111111111111111111111111";
const SPL = SPL_TOKEN_PROGRAM.toBase58();
const TOKEN_2022 = TOKEN_2022_PROGRAM.toBase58();
/** 2027-01-15T08:00:00Z: the bank's time. The local clock starts at the same moment. */
const AT = 1_800_000_000;
const SLOT = 500;

/** PoolConfig in the full DBC IDL (SDK 2.0.1, hash in ../idl/README.md): every field in order, with its size. */
const POOL_CONFIG_FIELDS: ReadonlyArray<readonly [name: string, size: number]> = [
  ["quote_mint", 32], ["fee_claimer", 32], ["leftover_receiver", 32],
  ["pool_fees.base_fee.cliff_fee_numerator", 8], ["pool_fees.base_fee.second_factor", 8],
  ["pool_fees.base_fee.third_factor", 8], ["pool_fees.base_fee.first_factor", 2],
  ["pool_fees.base_fee.base_fee_mode", 1], ["pool_fees.base_fee.padding_0", 5],
  ["pool_fees.dynamic_fee.initialized", 1], ["pool_fees.dynamic_fee.padding", 7],
  ["pool_fees.dynamic_fee.max_volatility_accumulator", 4], ["pool_fees.dynamic_fee.variable_fee_control", 4],
  ["pool_fees.dynamic_fee.bin_step", 2], ["pool_fees.dynamic_fee.filter_period", 2],
  ["pool_fees.dynamic_fee.decay_period", 2], ["pool_fees.dynamic_fee.reduction_factor", 2],
  ["pool_fees.dynamic_fee.padding2", 8], ["pool_fees.dynamic_fee.bin_step_u128", 16],
  ["partner_liquidity_vesting_info", 16], ["creator_liquidity_vesting_info", 16],
  ["transfer_fee_basis_points", 2], ["transfer_fee_withheld_authority", 1],
  ["migrated_transfer_fee_authority_option", 1], ["transfer_fee_flag", 1], ["padding_0", 9], ["padding_1", 2],
  ["collect_fee_mode", 1], ["migration_option", 1], ["activation_type", 1], ["token_decimal", 1], ["version", 1],
  ["token_type", 1], ["quote_token_flag", 1], ["liquidity_percentages", 4], ["migration_fee_option", 1],
  ["fixed_token_supply_flag", 1], ["creator_trading_fee_percentage", 1], ["token_update_authority", 1],
  ["migration_fee_percentage", 1], ["creator_migration_fee_percentage", 1], ["padding_2", 7],
  ["swap_base_amount", 8], ["migration_quote_threshold", 8], ["migration_base_threshold", 8],
  ["migration_sqrt_price", 16], ["locked_vesting_config", 48], ["pre_migration_token_supply", 8],
  ["post_migration_token_supply", 8], ["migrated_collect_fee_mode", 1], ["migrated_dynamic_fee", 1],
  ["migrated_pool_fee_bps", 2], ["migrated_pool_base_fee_mode", 1], ["enable_first_swap_with_min_fee", 1],
  ["migrated_compounding_fee_bps", 2], ["pool_creation_fee", 8], ["migrated_pool_base_fee_bytes", 16],
  ["sqrt_start_price", 16], ["curve", 20 * 32],
];

function configOffsets(): { offsets: Record<string, number>; size: number } {
  const offsets: Record<string, number> = {};
  let size = 8;
  for (const [name, width] of POOL_CONFIG_FIELDS) {
    offsets[name] = size;
    size += width;
  }
  return { offsets, size };
}

/** One market. The default is halfway up a single curve segment from price 1 to price 4, before decimals. */
interface Shape {
  asset: string;
  quoteMint: string;
  baseDecimals: number;
  quoteDecimals: number;
  sqrtPrice: bigint;
  baseReserve: bigint;
  quoteReserve: bigint;
  activationPoint: bigint;
  poolType: number;
  migrated: number;
  start: bigint;
  curve: ReadonlyArray<readonly [sqrtPrice: bigint, liquidity: bigint]>;
  migrationSqrtPrice: bigint;
  threshold: bigint;
  collectFeeMode: number;
  activationType: number;
  quoteTokenFlag: number;
  baseFeeMode: number;
  cliffFee: bigint;
}

const LIQUIDITY = 12_000_000_000_000n;

function shaped(change: Partial<Shape> = {}): Shape {
  return {
    asset: ASSET, quoteMint: NATIVE_SOL_MINT, baseDecimals: 6, quoteDecimals: 9,
    sqrtPrice: 3n * Q / 2n, baseReserve: 5_000_000_000_000n, quoteReserve: 6_000_000_000_000n,
    activationPoint: 400n, poolType: 0, migrated: 0,
    start: Q, curve: [[2n * Q, LIQUIDITY * Q]], migrationSqrtPrice: 2n * Q, threshold: LIQUIDITY,
    collectFeeMode: 0, activationType: 0, quoteTokenFlag: 0, baseFeeMode: 0, cliffFee: 10_000_000n,
    ...change,
  };
}

const address = (value: string): Uint8Array => new PublicKey(value).toBytes();
const pda = (...parts: Array<string | Uint8Array>): string =>
  findProgramAddress(parts, new PublicKey(METEORA_DBC_PROGRAM_ID)).address.toBase58();

function addressesOf({ asset, quoteMint }: Shape): Record<"pool" | "config" | "baseMint" | "quoteMint" | "baseVault" | "quoteVault", string> {
  const mints = [address(asset), address(quoteMint)].sort((a, b) => Buffer.compare(b, a));
  const pool = pda("pool", address(CONFIG), ...mints);
  return {
    pool, config: CONFIG, baseMint: asset, quoteMint,
    baseVault: pda("token_vault", address(asset), address(pool)),
    quoteVault: pda("token_vault", address(quoteMint), address(pool)),
  };
}

function put(bytes: Uint8Array, offset: number, value: bigint | number, width: number): void {
  let rest = BigInt(value);
  for (let i = 0; i < width; i += 1) {
    bytes[offset + i] = Number(rest & 255n);
    rest >>= 8n;
  }
  assert.equal(rest, 0n, "a test value is wider than its field");
}

const account = (owner: string, bytes: Uint8Array): RpcAccountInfo =>
  ({ data: [Buffer.from(bytes).toString("base64"), "base64"], executable: false, lamports: 1, owner, rentEpoch: 0 });

function poolBytes(shape: Shape): Uint8Array {
  const at = DBC_VIRTUAL_POOL_OFFSETS;
  const { config, baseMint, baseVault, quoteVault } = addressesOf(shape);
  const bytes = new Uint8Array(ACCOUNT_SIZES.virtualPool);
  bytes.set(Buffer.from("d5e005d16245775c", "hex"));
  for (const [offset, value] of [
    [at.config, config], [at.creator, key(4)], [at.base_mint, baseMint], [at.base_vault, baseVault], [at.quote_vault, quoteVault],
  ] as const) bytes.set(address(value), offset);
  put(bytes, at.base_reserve, shape.baseReserve, 8);
  put(bytes, at.quote_reserve, shape.quoteReserve, 8);
  put(bytes, at.sqrt_price, shape.sqrtPrice, 16);
  put(bytes, at.activation_point, shape.activationPoint, 8);
  put(bytes, at.pool_type, shape.poolType, 1);
  put(bytes, at.is_migrated, shape.migrated, 1);
  return bytes;
}

/** The config is written at the offsets of the IDL walk above, not at the decoder's own table. */
function configBytes(shape: Shape): Uint8Array {
  const { offsets, size } = configOffsets();
  const at = (name: string): number => {
    const offset = offsets[name];
    if (offset === undefined) throw new Error("no config field " + name);
    return offset;
  };
  const bytes = new Uint8Array(size);
  bytes.set(Buffer.from("1a6c0e7b74e6812b", "hex"));
  bytes.set(address(shape.quoteMint), at("quote_mint"));
  put(bytes, at("pool_fees.base_fee.cliff_fee_numerator"), shape.cliffFee, 8);
  put(bytes, at("pool_fees.base_fee.base_fee_mode"), shape.baseFeeMode, 1);
  put(bytes, at("collect_fee_mode"), shape.collectFeeMode, 1);
  put(bytes, at("activation_type"), shape.activationType, 1);
  put(bytes, at("token_decimal"), shape.baseDecimals, 1);
  put(bytes, at("quote_token_flag"), shape.quoteTokenFlag, 1);
  put(bytes, at("migration_quote_threshold"), shape.threshold, 8);
  put(bytes, at("migration_sqrt_price"), shape.migrationSqrtPrice, 16);
  put(bytes, at("sqrt_start_price"), shape.start, 16);
  shape.curve.forEach(([sqrtPrice, liquidity], index) => {
    put(bytes, at("curve") + 32 * index, sqrtPrice, 16);
    put(bytes, at("curve") + 32 * index + 16, liquidity, 16);
  });
  return bytes;
}

/** A mint with no authorities. `extensions` are Token-2022 entries: type number and value. */
function mintBytes(decimals: number, extensions: ReadonlyArray<readonly [type: number, value: Uint8Array]> = []): Uint8Array {
  const base = new Uint8Array(extensions.length === 0 ? 82 : 166);
  put(base, 36, 1_000_000_000_000_000n, 8);
  put(base, 44, decimals, 1);
  put(base, 45, 1, 1);
  if (extensions.length > 0) put(base, 165, 1, 1);
  const entries = extensions.map(([type, value]) => {
    const head = new Uint8Array(4);
    put(head, 0, type, 2);
    put(head, 2, value.length, 2);
    return Buffer.concat([head, value]);
  });
  return Buffer.concat([base, ...entries]);
}

/** TransferFeeConfig with no authorities: the older fee until `epoch`, the newer one from then on. */
function transferFees(older: number, newer: number, epoch: bigint, maximum = 1_000n): readonly [number, Uint8Array] {
  const value = new Uint8Array(108);
  put(value, 80, maximum, 8);
  put(value, 88, older, 2);
  put(value, 90, epoch, 8);
  put(value, 98, maximum, 8);
  put(value, 106, newer, 2);
  return [1, value];
}

function vaultBytes(mint: string, amount: bigint): Uint8Array {
  const bytes = new Uint8Array(165);
  bytes.set(address(mint), 0);
  bytes.set(address(AUTHORITY), 32);
  put(bytes, 64, amount, 8);
  put(bytes, 108, 1, 1);
  return bytes;
}

function clockBytes(slot: number, seconds: number, epoch = 40): Uint8Array {
  const bytes = new Uint8Array(40);
  put(bytes, 0, slot, 8);
  put(bytes, 16, epoch, 8);
  put(bytes, 32, seconds, 8);
  return bytes;
}

type Name = "pool" | "config" | "base-mint" | "quote-mint" | "base-vault" | "quote-vault" | "clock";

/** A fake cluster with one market. It records each call and answers from the accounts it holds at that moment. */
function cluster(shape: Shape = shaped()) {
  const calls: Array<string | string[]> = [];
  const commitments: string[] = [];
  const at = addressesOf(shape);
  const names: Record<Name, string> = {
    pool: at.pool, config: at.config, "base-mint": at.baseMint, "quote-mint": at.quoteMint,
    "base-vault": at.baseVault, "quote-vault": at.quoteVault, clock: CLOCK,
  };
  const held: Record<string, RpcAccountInfo | null> = {};
  const chain = {
    at, calls, commitments, slot: SLOT, seconds: AT, genesis: DEVNET as unknown,
    /** Replace the market's accounts. */
    show(next: Shape): void {
      const programs = [SPL, TOKEN_2022];
      const base = programs[next.poolType] ?? SPL;
      const quote = programs[next.quoteTokenFlag] ?? SPL;
      chain.set("pool", account(METEORA_DBC_PROGRAM_ID, poolBytes(next)));
      chain.set("config", account(METEORA_DBC_PROGRAM_ID, configBytes(next)));
      chain.set("base-mint", account(base, mintBytes(next.baseDecimals)));
      chain.set("quote-mint", account(quote, mintBytes(next.quoteDecimals)));
      // Real vaults hold a little more than the reserve: fees that nobody has claimed yet.
      chain.set("base-vault", account(base, vaultBytes(at.baseMint, next.baseReserve + 7n)));
      chain.set("quote-vault", account(quote, vaultBytes(at.quoteMint, next.quoteReserve + 11n)));
    },
    set(name: Name, value: RpcAccountInfo | null): void { held[names[name]] = value; },
    /** Overwrite bytes of one account. */
    edit(name: Name, offset: number, bytes: ArrayLike<number>): void {
      const current = held[names[name]] ?? assert.fail("no account " + name);
      const data = Uint8Array.from(Buffer.from(current.data[0], "base64"));
      data.set(bytes, offset);
      held[names[name]] = { ...current, data: [Buffer.from(data).toString("base64"), "base64"] };
    },
    get(name: Name): RpcAccountInfo { return held[names[name]] ?? assert.fail("no account " + name); },
    answer(addresses: readonly string[]): { slot: number; value: Array<RpcAccountInfo | null> } {
      const clock = account(SYSVAR, clockBytes(chain.slot, chain.seconds));
      return { slot: chain.slot, value: addresses.map(one => one in held ? held[one] ?? null : one === CLOCK ? clock : null) };
    },
    reads: {
      host: "api.devnet.solana.com" as string | null,
      async getGenesisHash(): Promise<string> {
        calls.push("genesis");
        return chain.genesis as string;
      },
      async getMultipleAccountsAt(addresses: readonly string[], commitment: "confirmed" | "finalized") {
        calls.push([...addresses]);
        commitments.push(commitment);
        return chain.answer(addresses);
      },
    },
  };
  chain.show(shape);
  return chain;
}

type Cluster = ReturnType<typeof cluster>;

/** A feed on `chain` with a local clock that the test moves. */
function feedOn(chain: Cluster, options: Partial<BagsMarketFeedOptions> = {}): { feed: BagsMarketFeed; time: { ms: number } } {
  const time = { ms: AT * 1_000 };
  const asset = { baseMint: chain.at.baseMint, pool: chain.at.pool };
  return { feed: createBagsMarketFeed({ reads: chain.reads, asset, now: () => time.ms, ...options }), time };
}

function live(view: BagsMarketView): BagsMarketDetail {
  if (view.status !== "live") assert.fail("unavailable: " + view.reason + " " + view.account);
  return view;
}

function open(side: BagsMarketSide): Extract<BagsMarketSide, { state: "open" }> {
  if (side.state !== "open") assert.fail(side.state + ": " + side.reason);
  return side;
}

async function detailOf(chain: Cluster, options: Partial<BagsMarketFeedOptions> = {}): Promise<BagsMarketDetail> {
  return live(await feedOn(chain, options).feed.refresh());
}

/** A refused asset shows no price, amount or side: only what was asked, the reason and the last observation. */
function refused(view: BagsMarketView, reason: string, on: string | null, label = reason): void {
  if (view.status !== "unavailable") assert.fail(label + ": the asset is shown as live");
  assert.deepEqual([view.reason, view.account], [reason, on], label);
  assert.deepEqual(Object.keys(view).sort(), ["account", "baseMint", "lastObserved", "pool", "reason", "status"], label);
}

/** The same pool as a direct quote request, without the feed's decoders. */
function request(shape: Shape, side: "buy" | "sell", amountIn: bigint): DbcQuoteRequest {
  const at = addressesOf(shape);
  return {
    side, amountIn, clock: { slot: BigInt(SLOT), unixTimestamp: BigInt(AT) }, baseTransferFee: null,
    pool: {
      config: CONFIG, creator: key(4), baseMint: at.baseMint, baseVault: at.baseVault, quoteVault: at.quoteVault,
      baseReserve: shape.baseReserve, quoteReserve: shape.quoteReserve, sqrtPrice: shape.sqrtPrice,
      activationPoint: shape.activationPoint, poolType: shape.poolType, volatilityAccumulator: 0n,
      isMigrated: false, migrationProgress: 0, creatorBaseFee: 0n, creatorQuoteFee: 0n,
    },
    config: {
      address: CONFIG, collectFeeMode: shape.collectFeeMode, activationType: shape.activationType,
      quoteTokenFlag: shape.quoteTokenFlag, migrationQuoteThreshold: shape.threshold,
      migrationSqrtPrice: shape.migrationSqrtPrice, sqrtStartPrice: shape.start,
      curve: shape.curve.map(([sqrtPrice, liquidity]) => ({ sqrtPrice, liquidity })),
      baseFee: { cliffFeeNumerator: shape.cliffFee, firstFactor: 0n, secondFactor: 0n, thirdFactor: 0n, baseFeeMode: shape.baseFeeMode },
      dynamicFee: { initialized: 0, binStep: 0n, variableFeeControl: 0n },
    },
  };
}

type Row = readonly [amountIn: bigint, amountOut: bigint, impact: bigint, cost: bigint, fee: bigint, protocol: bigint];

const quoted = (token: "base" | "quote") => ([amountIn, amountOut, priceImpactBps, totalCostBps, total, protocol]: Row) => ({
  status: "quoted", amountIn, amountOut, priceImpactBps, totalCostBps,
  venueFee: { token, total, protocol, trading: total - protocol }, barkFee: 0n,
});

test("PoolConfig offsets, size and discriminator match the pinned IDL", () => {
  const { offsets, size } = configOffsets();
  assert.equal(size, 1_048);
  assert.equal(ACCOUNT_SIZES.poolConfig, size);
  assert.equal(ACCOUNT_DISCRIMINATORS.poolConfig, "1a6c0e7b74e6812b");
  for (const [name, offset] of Object.entries(DBC_POOL_CONFIG_OFFSETS)) assert.equal(offset, offsets[name], name);
});

test("the PoolConfig decoder reads each field from its own bytes", () => {
  // Byte n holds a value that depends on n, so a field read from the wrong place or width cannot match.
  const { offsets, size } = configOffsets();
  const bytes = Uint8Array.from({ length: size }, (_, index) => (index * 37 + 11) % 251);
  bytes.set(Buffer.from("1a6c0e7b74e6812b", "hex"));
  const number = (name: string, width: number, shift = 0): bigint => {
    const start = (offsets[name] ?? assert.fail(name)) + shift;
    return BigInt("0x" + Buffer.from(bytes.slice(start, start + width).reverse()).toString("hex"));
  };
  const flag = (name: string): number => Number(number(name, 1));
  assert.deepEqual(decodeDbcPoolConfig(CONFIG, bytes), {
    address: CONFIG, quoteMint: encodeBase58(bytes.slice(8, 40)), tokenDecimal: flag("token_decimal"),
    collectFeeMode: flag("collect_fee_mode"), activationType: flag("activation_type"), quoteTokenFlag: flag("quote_token_flag"),
    migrationQuoteThreshold: number("migration_quote_threshold", 8), migrationSqrtPrice: number("migration_sqrt_price", 16),
    sqrtStartPrice: number("sqrt_start_price", 16),
    curve: Array.from({ length: 20 }, (_, index) => ({
      sqrtPrice: number("curve", 16, 32 * index), liquidity: number("curve", 16, 32 * index + 16),
    })),
    baseFee: {
      cliffFeeNumerator: number("pool_fees.base_fee.cliff_fee_numerator", 8), firstFactor: number("pool_fees.base_fee.first_factor", 2),
      secondFactor: number("pool_fees.base_fee.second_factor", 8), thirdFactor: number("pool_fees.base_fee.third_factor", 8),
      baseFeeMode: flag("pool_fees.base_fee.base_fee_mode"),
    },
    dynamicFee: {
      initialized: flag("pool_fees.dynamic_fee.initialized"), binStep: number("pool_fees.dynamic_fee.bin_step", 2),
      variableFeeControl: number("pool_fees.dynamic_fee.variable_fee_control", 4),
    },
  });
  assert.throws(() => decodeDbcPoolConfig(CONFIG, bytes.slice(0, size - 1)), MeteoraDecodeError);
  bytes[0] = 0;
  assert.throws(() => decodeDbcPoolConfig(CONFIG, bytes), MeteoraDecodeError);
});

test("a trading devnet pool shows its price, liquidity and trade costs", async () => {
  // The amounts come from exact fractions worked out outside this code: price 1.5 squared, 12e12 liquidity, 1% fee.
  const buys: readonly Row[] = [
    [6_060_606_060n, 2_665_778_073n, 4n, 104n, 60_606_061n, 12_121_212n],
    [60_606_060_606n, 26_578_073_089n, 34n, 133n, 606_060_607n, 121_212_121n],
    [303_030_303_030n, 131_147_540_983n, 164n, 263n, 3_030_303_031n, 606_060_606n],
    [606_060_606_060n, 258_064_516_128n, 323n, 420n, 6_060_606_061n, 1_212_121_212n],
    [1_515_151_515_151n, 615_384_615_384n, 770n, 862n, 15_151_515_152n, 3_030_303_030n],
    [6_060_606_060_607n, 2_000_000_000_000n, 2_500n, 2_576n, 60_606_060_607n, 12_121_212_121n],
  ];
  const sells: readonly Row[] = [
    [4_000_000_000n, 8_905_547_225n, 5n, 105n, 89_955_023n, 17_991_004n],
    [40_000_000_000n, 88_656_716_416n, 50n, 150n, 895_522_389n, 179_104_477n],
    [200_000_000_000n, 434_634_146_340n, 244n, 342n, 4_390_243_903n, 878_048_780n],
    [400_000_000_000n, 848_571_428_570n, 477n, 572n, 8_571_428_572n, 1_714_285_714n],
    [1_000_000_000_000n, 1_979_999_999_999n, 1_112n, 1_201n, 20_000_000_000n, 4_000_000_000n],
    [4_000_000_000_000n, 5_940_000_000_000n, 3_334n, 3_400n, 60_000_000_000n, 12_000_000_000n],
  ];
  const chain = cluster();
  const { feed } = feedOn(chain);
  const view = await feed.refresh();
  const venueFee = { token: "quote", numerator: 10_000_000n, denominator: 1_000_000_000n };
  assert.deepEqual(view, {
    status: "live", venue: "meteora-dbc", network: "devnet", genesisHash: DEVNET,
    baseMint: ASSET, pool: "8cnUAJej4L7VQ4YULZ2YbzGMaW24GUzReWe5EgN3n9TY", config: CONFIG, quoteMint: NATIVE_SOL_MINT,
    decimals: { base: 6, quote: 9 }, slot: SLOT, commitment: "confirmed",
    observedAt: "2027-01-15T08:00:00.000Z", bankTime: "2027-01-15T08:00:00.000Z", phase: "trading",
    price: { numerator: 9n * Q * Q / 4n, denominator: Q * Q, text: "0.00225" },
    reserves: { base: 5_000_000_000_000n, quote: 6_000_000_000_000n, migrationQuoteThreshold: 12_000_000_000_000n },
    buy: {
      state: "open", minimumAmountIn: 4n, maximumAmountIn: 6_060_606_060_607n, maximumAmountOut: 2_000_000_000_000n,
      venueFee, trades: buys.map(quoted("quote")),
    },
    sell: {
      state: "open", minimumAmountIn: 1n, maximumAmountIn: 4_000_000_000_000n, maximumAmountOut: 5_940_000_000_000n,
      venueFee, trades: sells.map(quoted("quote")),
    },
    barkFeeBps: 0,
  });
  assert.equal(feed.read(), view);
});

test("a buy fee taken in the asset is not price impact", async () => {
  const buy = open((await detailOf(cluster(shaped({ collectFeeMode: 1 })))).buy);
  assert.deepEqual(buy.venueFee, { token: "base", numerator: 10_000_000n, denominator: 1_000_000_000n });
  assert.equal(buy.minimumAmountIn, 5n);
  assert.deepEqual(buy.trades.at(-1),
    quoted("base")([6_000_000_000_000n, 1_980_000_000_000n, 2_500n, 2_575n, 20_000_000_000n, 4_000_000_000n]));
});

test("a pool without a venue fee costs exactly its price impact", async () => {
  const detail = await detailOf(cluster(shaped({ cliffFee: 0n })), { tradeSizes: { buy: [3_000_000_000_000n], sell: [1_000_000_000_000n] } });
  assert.deepEqual(open(detail.buy).trades, [quoted("quote")([3_000_000_000_000n, 1_142_857_142_857n, 1_429n, 1_429n, 0n, 0n])]);
  assert.deepEqual(open(detail.sell).trades, [quoted("quote")([1_000_000_000_000n, 1_999_999_999_999n, 1_112n, 1_112n, 0n, 0n])]);
  assert.equal(open(detail.buy).venueFee.numerator, 0n);
  assert.equal(detail.barkFeeBps, 0);
});

test("limits and estimates agree with the direct quote on seeded pools", async () => {
  // A fixed linear congruential generator: the same 40 pools on every run.
  let state = 20_261_230n;
  const next = (below: bigint): bigint => {
    state = (state * 6_364_136_223_846_793_005n + 1_442_695_040_888_963_407n) & U64;
    return (state >> 16n) % below;
  };
  const seen = { segments: 0, baseFees: 0, closed: 0, open: 0 };
  for (let round = 0; round < 40; round += 1) {
    const start = Q / 1_000n + next(Q);
    const curve: Array<[bigint, bigint]> = [];
    let top = start;
    for (let point = 0n; point <= next(4n); point += 1n) {
      top += 1n + next(Q);
      curve.push([top, (1n + next(1_000_000_000n)) * Q]);
    }
    const shape = shaped({
      start, curve, migrationSqrtPrice: top, sqrtPrice: round % 8 === 0 ? start : start + next(top - start + 1n),
      collectFeeMode: Number(next(2n)), cliffFee: next(500_000_000n), baseReserve: U64 - 7n, quoteReserve: U64 - 12n, threshold: U64,
    });
    if (curve.length > 1) seen.segments += 1;
    if (shape.collectFeeMode === 1) seen.baseFees += 1;
    const detail = await detailOf(cluster(shape));
    for (const name of ["buy", "sell"] as const) {
      const side = detail[name];
      const direct = (amountIn: bigint) => quoteDbcExactIn(request(shape, name, amountIn));
      const code = (amountIn: bigint): string => {
        const result = direct(amountIn);
        return result.ok ? "quoted" : result.error.code;
      };
      if (side.state !== "open") {
        assert.deepEqual(side, { state: "closed", reason: "no-liquidity" });
        for (const amount of [1n, 1_000n, 1_000_000_000n, U64]) assert.notEqual(code(amount), "quoted");
        seen.closed += 1;
        continue;
      }
      seen.open += 1;
      assert.equal(code(side.minimumAmountIn), "quoted");
      if (side.minimumAmountIn > 1n) assert.equal(code(side.minimumAmountIn - 1n), "zero-output");
      assert.equal(code(side.maximumAmountIn), "quoted");
      assert.equal(code(side.maximumAmountIn + 1n), "exceeds-curve");
      const spot = shape.sqrtPrice * shape.sqrtPrice;
      for (const trade of side.trades) {
        const result = direct(trade.amountIn);
        if (trade.status !== "quoted" || !result.ok) assert.fail("a default size is refused");
        const { quote } = result;
        assert.equal(trade.amountOut, quote.amountOut);
        assert.deepEqual({ ...trade.venueFee, numerator: side.venueFee.numerator },
          { token: quote.fee.token, total: quote.fee.total, protocol: quote.fee.protocol, trading: quote.fee.trading, numerator: quote.fee.numerator });
        // Rounded up means the smallest whole number that covers the loss. Check it from both sides.
        const covers = (amountIn: bigint, amountOut: bigint, bps: bigint): boolean => name === "buy"
          ? amountOut * spot * 10_000n >= (10_000n - bps) * amountIn * Q * Q
          : amountOut * Q * Q * 10_000n >= (10_000n - bps) * amountIn * spot;
        assert.ok(covers(quote.curveAmountIn, quote.curveAmountOut, trade.priceImpactBps));
        assert.ok(trade.priceImpactBps === 0n || !covers(quote.curveAmountIn, quote.curveAmountOut, trade.priceImpactBps - 1n));
        assert.ok(covers(trade.amountIn, trade.amountOut, trade.totalCostBps));
        assert.ok(trade.totalCostBps === 0n || !covers(trade.amountIn, trade.amountOut, trade.totalCostBps - 1n));
        assert.ok(trade.totalCostBps >= trade.priceImpactBps);
      }
      assert.equal(side.trades.at(-1)?.amountIn, side.maximumAmountIn);
    }
  }
  assert.ok(seen.segments >= 10 && seen.baseFees >= 10 && seen.closed >= 3 && seen.open >= 60, JSON.stringify(seen));
});

test("price text keeps twelve digits and rounds down", async () => {
  const text = async (change: Partial<Shape>) => (await detailOf(cluster(shaped(change)))).price?.text;
  // sqrt 451851103559658999: 5.99999998928e-7 of the quote token.
  assert.equal(await text({ sqrtPrice: 451_851_103_559_658_999n, start: 1n }), "0.000000599999998928");
  assert.equal(await text({ baseDecimals: 9, quoteDecimals: 0 }), "2250000000");
  const curve = [[Q << 32n, Q]] as const;
  assert.equal(await text({ sqrtPrice: (Q << 24n) + 1n, curve, migrationSqrtPrice: Q << 32n, quoteDecimals: 6 }), "281474976710656");
  assert.equal(await text({ sqrtPrice: Q + Q / 3n, quoteDecimals: 6 }), "1.77777777777");
});

test("a refresh makes two read-only calls once the market is proven", async () => {
  const chain = cluster();
  const { feed } = feedOn(chain, { commitment: "finalized" });
  const { pool, config, baseMint, quoteMint, baseVault, quoteVault } = chain.at;
  const all = [pool, config, baseMint, quoteMint, baseVault, quoteVault, CLOCK];
  refused(feed.read(), "not-read", null);
  assert.deepEqual(chain.calls, []);
  assert.equal(live(await feed.refresh()).commitment, "finalized");
  assert.deepEqual(chain.calls, ["genesis", [pool], [config], all]);
  chain.calls.length = 0;
  await feed.refresh();
  feed.read();
  assert.deepEqual(chain.calls, ["genesis", all]);
  assert.deepEqual(new Set(chain.commitments), new Set(["finalized"]));
});

test("the public SolanaRpc client serves the feed over JSON-RPC", async () => {
  const chain = cluster();
  const methods: string[] = [];
  const reads = new SolanaRpc({
    endpoint: "https://api.devnet.solana.com", maxRetries: 0,
    fetch: async (_input, init) => {
      const { id, method, params } = JSON.parse(String(init?.body)) as { id: number; method: string; params: [string[]] };
      methods.push(method);
      const reply = method === "getGenesisHash" ? null : chain.answer(params[0]);
      const result = reply === null ? DEVNET : { context: { slot: reply.slot }, value: reply.value };
      return new Response(JSON.stringify({ jsonrpc: "2.0", id, result }));
    },
  });
  assert.deepEqual(await detailOf(chain, { reads }), await detailOf(chain));
  assert.deepEqual(methods, ["getGenesisHash", "getMultipleAccounts", "getMultipleAccounts", "getMultipleAccounts"]);
});

test("overlapping refreshes share one round, and the next one reads again", async () => {
  const chain = cluster();
  const { feed } = feedOn(chain);
  const [first, second] = await Promise.all([feed.refresh(), feed.refresh()]);
  assert.equal(first, second);
  assert.equal(chain.calls.filter(call => call === "genesis").length, 1);
  chain.slot += 1;
  assert.equal(live(await feed.refresh()).slot, SLOT + 1);
});

test("a view is frozen and detached from the caller's options", async () => {
  const chain = cluster();
  const buy = [1_000n, 2_000n];
  const asset = { baseMint: ASSET, pool: chain.at.pool };
  const { feed } = feedOn(chain, { tradeSizes: { buy }, asset });
  buy[0] = 1_500n;
  buy.push(1n);
  asset.pool = key(9);
  const view = live(await feed.refresh());
  assert.deepEqual(open(view.buy).trades.map(trade => trade.amountIn), [1_000n, 2_000n]);
  const walk = (value: unknown): void => {
    if (typeof value !== "object" || value === null) return;
    assert.ok(Object.isFrozen(value));
    Object.values(value).forEach(walk);
  };
  walk(view);
  walk(feed);
  chain.genesis = MAINNET;
  walk(await feed.refresh());
});

test("only devnet or a local validator is read, never another cluster", async () => {
  const local = key(9);
  const cases: ReadonlyArray<readonly [host: string | null, genesis: unknown, network: "devnet" | "localnet" | null]> = [
    ["api.devnet.solana.com", DEVNET, "devnet"],
    ["127.0.0.1:8899", DEVNET, "devnet"],
    ["127.0.0.1:8899", local, "localnet"],
    ["localhost:8899", local, "localnet"],
    ["[::1]:8899", local, "localnet"],
    ["localhost", local, "localnet"],
    ["api.devnet.solana.com", MAINNET, null],
    ["api.devnet.solana.com", TESTNET, null],
    ["localhost:8899", MAINNET, null],
    ["localhost:8899", TESTNET, null],
    ["api.devnet.solana.com", local, null],
    ["localhost.example.com", local, null],
    ["127.0.0.1.example.com:8899", local, null],
    [null, local, null],
    ["localhost:8899", "", null],
    ["localhost:8899", DEVNET + " ", null],
    ["localhost:8899", undefined, null],
    ["localhost:8899", { toString: () => DEVNET }, null],
  ];
  for (const [host, genesis, network] of cases) {
    const chain = cluster();
    chain.reads.host = host;
    chain.genesis = genesis;
    const view = await feedOn(chain).feed.refresh();
    const label = String(host) + " " + JSON.stringify(genesis);
    if (network === null) {
      refused(view, "wrong-cluster", null, label);
      assert.deepEqual(chain.calls, ["genesis"], label);
    } else {
      assert.deepEqual([live(view).network, live(view).genesisHash], [network, genesis], label);
    }
  }
});

test("each missing account makes the asset unavailable and is named", async () => {
  for (const name of ["pool", "config", "base-mint", "quote-mint", "base-vault", "quote-vault", "clock"] as const) {
    const fresh = cluster();
    fresh.set(name, null);
    refused(await feedOn(fresh).feed.refresh(), "missing", name, "first read, " + name);

    const chain = cluster();
    const { feed } = feedOn(chain);
    live(await feed.refresh());
    chain.set(name, null);
    refused(await feed.refresh(), "missing", name, "later read, " + name);
  }
});

test("accounts that contradict the market are a mismatch", async () => {
  const at = DBC_VIRTUAL_POOL_OFFSETS;
  const cases: ReadonlyArray<readonly [label: string, on: Name, change: (chain: Cluster) => void]> = [
    ["another asset", "pool", chain => chain.edit("pool", at.base_mint, address(key(201)))],
    ["another base vault", "pool", chain => chain.edit("pool", at.base_vault, address(key(5)))],
    ["another quote vault", "pool", chain => chain.edit("pool", at.quote_vault, address(key(5)))],
    ["another program's pool", "pool", chain => chain.set("pool", { ...chain.get("pool"), owner: key(5) })],
    ["another program's config", "config", chain => chain.set("config", { ...chain.get("config"), owner: key(5) })],
    ["a price below the curve", "pool", chain => chain.edit("pool", at.sqrt_price, new Uint8Array(16).fill(0, 1).fill(1, 0, 1))],
    ["a price above the curve", "pool", chain => chain.edit("pool", at.sqrt_price, new Uint8Array(16).fill(255))],
    ["a curve that falls", "config", chain => chain.edit("config", 408, new Uint8Array(16).fill(1, 0, 1))],
    ["other decimals", "base-mint", chain => chain.edit("base-mint", 44, [9])],
    ["a Token-2022 asset in an SPL pool", "base-mint", chain => chain.set("base-mint", { ...chain.get("base-mint"), owner: TOKEN_2022 })],
    ["a Token-2022 quote in an SPL config", "quote-mint", chain => chain.set("quote-mint", { ...chain.get("quote-mint"), owner: TOKEN_2022 })],
    ["a base vault of another mint", "base-vault", chain => chain.edit("base-vault", 0, address(key(5)))],
    ["a quote vault of another owner", "quote-vault", chain => chain.edit("quote-vault", 32, address(key(5)))],
    ["a base vault below its reserve", "base-vault", chain =>
      chain.set("base-vault", account(SPL, vaultBytes(ASSET, 4_999_999_999_999n)))],
    ["a quote vault below its reserve", "quote-vault", chain =>
      chain.set("quote-vault", account(SPL, vaultBytes(NATIVE_SOL_MINT, 5_999_999_999_999n)))],
    ["a clock of another slot", "clock", chain =>
      chain.set("clock", account(SYSVAR, clockBytes(SLOT - 1, AT)))],
    ["a clock of another owner", "clock", chain => chain.set("clock", account(key(5), clockBytes(SLOT, AT)))],
  ];
  for (const [label, on, change] of cases) {
    const chain = cluster();
    change(chain);
    refused(await feedOn(chain).feed.refresh(), "mismatch", on, label);
  }
  const waiting = cluster(shaped({ activationPoint: BigInt(SLOT) + 1n }));
  waiting.set("base-vault", account(SPL, vaultBytes(ASSET, 4_999_999_999_999n)));
  refused(await feedOn(waiting).feed.refresh(), "mismatch", "base-vault", "before the activation");
  // The exact reserve in each vault is enough.
  const chain = cluster();
  chain.set("base-vault", account(SPL, vaultBytes(ASSET, 5_000_000_000_000n)));
  chain.set("quote-vault", account(SPL, vaultBytes(NATIVE_SOL_MINT, 6_000_000_000_000n)));
  assert.equal((await detailOf(chain)).buy.state, "open");
});

test("a pool of another asset is refused without reading its config", async () => {
  const chain = cluster();
  const { pool } = chain.at;
  refused(await feedOn(chain, { asset: { baseMint: key(201), pool } }).feed.refresh(), "mismatch", "pool");
  assert.deepEqual(chain.calls, ["genesis", [pool]]);
});

test("a look-alike pool at another address is refused", async () => {
  const chain = cluster();
  const copy = key(77);
  const reads: BagsMarketReads = {
    ...chain.reads,
    getMultipleAccountsAt: async addresses => chain.answer(addresses.map(one => one === copy ? chain.at.pool : one)),
  };
  refused(await feedOn(chain, { reads, asset: { baseMint: ASSET, pool: copy } }).feed.refresh(), "mismatch", "pool");
});

test("a market that changes its identity is refused, then proven again", async () => {
  const at = DBC_VIRTUAL_POOL_OFFSETS;
  for (const [name, offset, on] of [
    ["pool", at.config, "pool"], ["pool", at.base_mint, "pool"], ["pool", at.base_vault, "pool"], ["pool", at.quote_vault, "pool"],
    ["config", 8, "config"],
  ] as const) {
    const chain = cluster();
    const { feed } = feedOn(chain);
    live(await feed.refresh());
    const before = chain.get(name);
    chain.edit(name, offset, address(key(5)));
    refused(await feed.refresh(), "mismatch", on, name + " " + offset);
    chain.set(name, before);
    chain.calls.length = 0;
    live(await feed.refresh());
    assert.equal(chain.calls.length, 4, "the addresses are read and proven again");
  }
});

test("accounts in an unknown or unusable form are unreadable", async () => {
  const at = DBC_VIRTUAL_POOL_OFFSETS;
  const cut = (name: Name, length: number) => (chain: Cluster) => {
    const { owner, data } = chain.get(name);
    chain.set(name, account(owner, Buffer.from(data[0], "base64").subarray(0, length)));
  };
  const cases: ReadonlyArray<readonly [label: string, on: Name, change: (chain: Cluster) => void]> = [
    ["a short pool", "pool", cut("pool", 423)],
    ["a short config", "config", cut("config", 1_047)],
    ["a short mint", "base-mint", cut("base-mint", 81)],
    ["a short vault", "quote-vault", cut("quote-vault", 164)],
    ["a short clock", "clock", chain =>
      chain.set("clock", account(SYSVAR, clockBytes(SLOT, AT).slice(0, 39)))],
    ["a clock at zero", "clock", chain => chain.set("clock", account(SYSVAR, clockBytes(SLOT, 0)))],
    ["a clock past any date", "clock", chain => chain.set("clock", account(SYSVAR, clockBytes(SLOT, 8_640_000_000_001)))],
    ["an SPL mint with extensions", "base-mint", chain => chain.set("base-mint", account(SPL, mintBytes(6, [[18, new Uint8Array(64)]])))],
    ["an SPL vault with extra bytes", "base-vault", chain =>
      chain.set("base-vault", account(SPL, Buffer.concat([vaultBytes(ASSET, U64), new Uint8Array(1)])))],
    ["another pool discriminator", "pool", chain => chain.edit("pool", 0, [0])],
    ["another config discriminator", "config", chain => chain.edit("config", 0, [0])],
    ["a migrated flag of 2", "pool", chain => chain.edit("pool", at.is_migrated, [2])],
    ["a price of zero", "pool", chain => chain.edit("pool", at.sqrt_price, new Uint8Array(16))],
    ["an unknown pool type", "pool", chain => chain.edit("pool", at.pool_type, [2])],
    ["an unknown quote token flag", "config", chain => chain.edit("config", 238, [2])],
    ["a mint that is not initialized", "base-mint", chain => chain.edit("base-mint", 45, [0])],
    ["a frozen base vault", "base-vault", chain => chain.edit("base-vault", 108, [2])],
    ["a quote vault that is not initialized", "quote-vault", chain => chain.edit("quote-vault", 108, [0])],
    ["text that is not base64", "pool", chain => chain.set("pool", { ...chain.get("pool"), data: ["%%%%", "base64"] })],
    ["another encoding", "pool", chain => chain.set("pool", { ...chain.get("pool"), data: [chain.get("pool").data[0], "base58"] })],
    ["no data", "pool", chain => chain.set("pool", { ...chain.get("pool"), data: undefined as unknown as [string, string] })],
  ];
  for (const [label, on, change] of cases) {
    const chain = cluster();
    change(chain);
    refused(await feedOn(chain).feed.refresh(), "unreadable", on, label);
  }
});

test("an oversized account is refused before it is decoded", async () => {
  const token2022 = shaped({ poolType: 1 });
  const metadata = (length: number) => account(TOKEN_2022, mintBytes(6, [[19, new Uint8Array(length)]]));
  const chain = cluster(token2022);
  // 49152 bytes are 65536 base64 characters: the most that is read.
  chain.set("base-mint", metadata(49_152 - 170));
  assert.equal((await detailOf(chain)).buy.state, "open");
  chain.set("base-mint", metadata(49_152 - 169));
  refused(await feedOn(chain).feed.refresh(), "unreadable", "base-mint");
});

test("a detail turns stale with age or a local clock that is wrong", async () => {
  const chain = cluster();
  const { feed, time } = feedOn(chain, { maxAgeMs: 5_000 });
  const view = await feed.refresh();
  const start = time.ms;
  time.ms = start + 5_000;
  assert.equal(feed.read(), view);
  for (const wrong of [start + 5_001, start - 1, Number.NaN]) {
    time.ms = wrong;
    refused(feed.read(), "stale", null);
    assert.deepEqual((feed.read() as { lastObserved: unknown }).lastObserved, { slot: SLOT, observedAt: "2027-01-15T08:00:00.000Z" });
  }
  time.ms = start + 5_000;
  assert.equal(feed.read(), view);
});

test("a read slower than the maximum age is already stale", async () => {
  const chain = cluster();
  const time = { ms: AT * 1_000 };
  const reads: BagsMarketReads = {
    ...chain.reads,
    getMultipleAccountsAt: async addresses => {
      time.ms += 400;
      return chain.answer(addresses);
    },
  };
  refused(await feedOn(chain, { reads, now: () => time.ms, maxAgeMs: 1_000 }).feed.refresh(), "stale", null);
});

test("a bank that trails the local clock too far is stale", async () => {
  const chain = cluster();
  const { feed } = feedOn(chain, { maxBankLagMs: 60_000 });
  chain.seconds = AT - 60;
  assert.equal(live(await feed.refresh()).bankTime, "2027-01-15T07:59:00.000Z");
  chain.seconds = AT - 61;
  refused(await feed.refresh(), "stale", "clock");
  // Bank time may run a little ahead of the local clock.
  chain.seconds = AT + 30;
  live(await feed.refresh());
});

test("a node that trails never replaces a newer detail", async () => {
  const chain = cluster();
  const { feed, time } = feedOn(chain);
  const newest = await feed.refresh();
  chain.show(shaped({ quoteReserve: 1n }));
  chain.slot = SLOT - 1;
  assert.equal(await feed.refresh(), newest);
  time.ms += 30_001;
  chain.seconds += 30;
  refused(await feed.refresh(), "node-behind", null);
  // The same slot is not older.
  chain.slot = SLOT;
  assert.equal(live(await feed.refresh()).reserves.quote, 1n);
});

test("a local validator that restarts is a new chain, so its lower slots count", async () => {
  const chain = cluster();
  chain.reads.host = "localhost:8899";
  chain.genesis = key(9);
  const { feed } = feedOn(chain);
  live(await feed.refresh());
  chain.genesis = key(10);
  chain.slot = 3;
  chain.show(shaped({ activationPoint: 1n }));
  chain.calls.length = 0;
  const view = live(await feed.refresh());
  assert.deepEqual([view.slot, view.genesisHash, view.phase], [3, key(10), "trading"]);
  assert.equal(chain.calls.length, 4);
});

test("a failed read hides the old values at once, and the next good read restores them", async () => {
  const chain = cluster();
  const failing = { on: "" };
  const fail = (name: string): void => { if (failing.on === name) throw new Error("https://user:password@node.example refused"); };
  const reads: BagsMarketReads = {
    host: chain.reads.host,
    getGenesisHash: async () => { fail("genesis"); return DEVNET; },
    getMultipleAccountsAt: async (addresses, commitment) => {
      fail("accounts");
      return chain.reads.getMultipleAccountsAt(addresses, commitment);
    },
  };
  const { feed } = feedOn(chain, { reads });
  for (const on of ["genesis", "accounts"]) {
    failing.on = "";
    live(await feed.refresh());
    failing.on = on;
    const view = await feed.refresh();
    refused(view, "read-failed", null, on);
    assert.doesNotMatch(JSON.stringify(view), /password|node\.example/);
    assert.equal(feed.read(), view);
  }
  failing.on = "";
  chain.calls.length = 0;
  live(await feed.refresh());
  assert.equal(chain.calls.length, 1, "a failed read does not forget the proven addresses");
});

test("a malformed reply from the port is a failed read", async () => {
  const chain = cluster();
  const good = (addresses: readonly string[]) => chain.answer(addresses);
  const replies: ReadonlyArray<(addresses: readonly string[]) => unknown> = [
    () => null, () => undefined, () => [], () => "reply",
    addresses => ({ value: good(addresses).value }),
    addresses => ({ ...good(addresses), slot: -1 }),
    addresses => ({ ...good(addresses), slot: 1.5 }),
    addresses => ({ ...good(addresses), slot: "500" }),
    addresses => ({ ...good(addresses), slot: 2 ** 53 }),
    () => ({ slot: SLOT }),
    () => ({ slot: SLOT, value: {} }),
    () => ({ slot: SLOT, value: [] }),
    addresses => ({ slot: SLOT, value: [...good(addresses).value, null] }),
  ];
  for (const [index, reply] of replies.entries()) {
    const reads = { ...chain.reads, getMultipleAccountsAt: async (addresses: readonly string[]) => reply(addresses) } as BagsMarketReads;
    refused(await feedOn(chain, { reads }).feed.refresh(), "read-failed", null, "reply " + index);
  }
});

test("a port that never answers ends at the deadline without a late effect", async () => {
  const chain = cluster();
  let late: (() => void) | undefined;
  const slow = { on: true };
  const reads: BagsMarketReads = {
    ...chain.reads,
    getMultipleAccountsAt: addresses => slow.on
      ? new Promise(resolve => { late = () => { resolve(chain.answer(addresses)); }; })
      : Promise.resolve(chain.answer(addresses)),
  };
  const { feed } = feedOn(chain, { reads, timeoutMs: 1 });
  const view = await feed.refresh();
  refused(view, "read-failed", null);
  slow.on = false;
  assert.ok(late);
  late();
  await new Promise(resolve => { setImmediate(resolve); });
  assert.equal(feed.read(), view);
  // The next round runs normally, under a deadline that a busy machine cannot reach.
  live(await feedOn(chain, { reads }).feed.refresh());
});

test("every deadline timer is cleared, so a finished refresh never holds the process open", async t => {
  const set = t.mock.method(globalThis, "setTimeout");
  const cleared = t.mock.method(globalThis, "clearTimeout");
  const chain = cluster();
  const { feed } = feedOn(chain, { timeoutMs: 600_000 });
  live(await feed.refresh());
  chain.set("pool", null);
  refused(await feed.refresh(), "missing", "pool");
  const deadlines = set.mock.calls.filter(call => call.arguments[1] === 600_000).map(call => call.result);
  assert.equal(deadlines.length, 2);
  for (const deadline of deadlines) assert.ok(cleared.mock.calls.some(call => call.arguments[0] === deadline));
});

test("a refresh rejects when the local clock gives no time, and the feed recovers", async () => {
  const chain = cluster();
  const { feed, time } = feedOn(chain);
  for (const wrong of [Number.NaN, -1, Number.POSITIVE_INFINITY, 8_640_000_000_000_001]) {
    time.ms = wrong;
    await assert.rejects(feed.refresh(), RangeError);
  }
  assert.deepEqual(chain.calls, []);
  time.ms = AT * 1_000;
  live(await feed.refresh());
});

test("a pool is closed before its activation slot or time", async () => {
  const closed = { state: "closed", reason: "not-activated" };
  for (const [activationType, point] of [[0, BigInt(SLOT)], [1, BigInt(AT)]] as const) {
    const before = await detailOf(cluster(shaped({ activationType, activationPoint: point + 1n })));
    assert.deepEqual([before.phase, before.buy, before.sell], ["not-activated", closed, closed]);
    assert.equal(before.price?.text, "0.00225");
    const after = await detailOf(cluster(shaped({ activationType, activationPoint: point })));
    assert.deepEqual([after.phase, after.buy.state, after.sell.state], ["trading", "open", "open"]);
  }
});

test("a completed curve is closed, also when its last buy passed the migration price", async () => {
  const closed = { state: "closed", reason: "curve-complete" };
  for (const change of [
    { sqrtPrice: 2n * Q, quoteReserve: LIQUIDITY },
    { sqrtPrice: 2n * Q + 5n, quoteReserve: LIQUIDITY + 9n },
  ]) {
    const chain = cluster(shaped(change));
    // Its surplus may already be withdrawn, so the vaults can hold less than the reserves say.
    chain.set("base-vault", account(SPL, vaultBytes(ASSET, 0n)));
    const detail = await detailOf(chain);
    assert.deepEqual([detail.phase, detail.buy, detail.sell], ["curve-complete", closed, closed]);
    assert.equal(detail.reserves.quote >= detail.reserves.migrationQuoteThreshold, true);
    assert.notEqual(detail.price, null);
  }
  const last = await detailOf(cluster(shaped({ quoteReserve: LIQUIDITY - 1n })));
  assert.deepEqual([last.phase, last.buy.state], ["trading", "open"]);
});

test("a migrated pool has no curve price and no open side", async () => {
  const chain = cluster(shaped({ migrated: 1, sqrtPrice: 2n * Q + 5n, quoteReserve: LIQUIDITY + 9n }));
  chain.set("quote-vault", account(SPL, vaultBytes(NATIVE_SOL_MINT, 0n)));
  const detail = await detailOf(chain);
  const closed = { state: "closed", reason: "migrated" };
  assert.deepEqual([detail.phase, detail.price, detail.buy, detail.sell], ["migrated", null, closed, closed]);
});

test("each side closes alone when nothing is left for it", async () => {
  const closed = { state: "closed", reason: "no-liquidity" };
  const fresh = await detailOf(cluster(shaped({ sqrtPrice: Q, quoteReserve: 0n })));
  assert.deepEqual([fresh.buy.state, fresh.sell], ["open", closed]);
  const top = await detailOf(cluster(shaped({ sqrtPrice: 2n * Q, quoteReserve: LIQUIDITY - 1n })));
  assert.deepEqual([top.buy, top.sell.state], [closed, "open"]);
});

test("a base reserve smaller than the curve limits a buy", async () => {
  const buy = open((await detailOf(cluster(shaped({ baseReserve: 1_000_000n })))).buy);
  assert.equal(buy.maximumAmountOut, 1_000_000n);
  const over = quoteDbcExactIn(request(shaped({ baseReserve: 1_000_000n }), "buy", buy.maximumAmountIn + 1n));
  assert.equal(over.ok ? "quoted" : over.error.code, "exceeds-reserve");
});

test("a fee mode that the quote does not price is unknown, not closed", async () => {
  for (const [change, reason] of [
    [{ baseFeeMode: 2 }, "unsupported-base-fee-mode"],
    [{ baseFeeMode: 3 }, "unknown-base-fee-mode"],
    [{ collectFeeMode: 2 }, "unknown-collect-fee-mode"],
    [{ activationType: 2 }, "unknown-activation-type"],
    [{ cliffFee: 1_000_000_000n }, "unknown-fee-config"],
    [{ quoteTokenFlag: 1 }, "unsupported-quote-token"],
  ] as const) {
    const detail = await detailOf(cluster(shaped(change)));
    assert.deepEqual([detail.buy, detail.sell], [{ state: "unknown", reason }, { state: "unknown", reason }], reason);
    assert.equal(detail.price?.text, "0.00225");
  }
});

test("mint controls that could stop a holder make both sides unknown", async () => {
  const unknown = { state: "unknown", reason: "token-controls" };
  const frozenBy = cluster();
  frozenBy.edit("base-mint", 46, [1, 0, 0, 0, ...address(key(5))]);
  const detail = await detailOf(frozenBy);
  assert.deepEqual([detail.buy, detail.sell], [unknown, unknown]);

  for (const [label, extension, expected] of [
    ["metadata pointer", [18, new Uint8Array(64)], "open"],
    ["token metadata", [19, new Uint8Array(80)], "open"],
    ["mint close authority", [3, new Uint8Array(32)], "unknown"],
    ["default account state", [6, Uint8Array.of(1)], "unknown"],
    ["non-transferable", [9, new Uint8Array(0)], "unknown"],
    ["permanent delegate", [12, new Uint8Array(32).fill(5)], "unknown"],
    ["transfer hook", [14, new Uint8Array(64)], "unknown"],
    ["a type nobody knows yet", [999, new Uint8Array(4)], "unknown"],
  ] as const) {
    const chain = cluster(shaped({ poolType: 1 }));
    chain.set("base-mint", account(TOKEN_2022, mintBytes(6, [extension])));
    const { buy, sell } = await detailOf(chain);
    assert.deepEqual([buy.state, sell.state], [expected, expected], label);
    if (expected === "unknown") assert.deepEqual(buy, unknown, label);
  }
});

test("a transfer fee on the asset counts from its own epoch", async () => {
  // The bank is in epoch 40.
  for (const [label, extension, charged] of [
    ["never", transferFees(0, 0, 0n), false],
    ["in force since this epoch", transferFees(0, 100, 40n), true],
    ["scheduled for the next epoch", transferFees(0, 100, 41n), false],
    ["ending with the next epoch", transferFees(100, 0, 41n), true],
    ["ended with this epoch", transferFees(100, 0, 40n), false],
    ["a rate with a maximum of zero", transferFees(100, 100, 0n, 0n), false],
  ] as const) {
    const chain = cluster(shaped({ poolType: 1 }));
    chain.set("base-mint", account(TOKEN_2022, mintBytes(6, [extension])));
    const { buy, sell } = await detailOf(chain);
    if (charged) {
      const unknown = { state: "unknown", reason: "unsupported-transfer-fee" };
      assert.deepEqual([buy, sell], [unknown, unknown], label);
    } else {
      assert.deepEqual([buy.state, sell.state], ["open", "open"], label);
    }
  }
});

test("chosen trade sizes are all answered, refusals included", async () => {
  const sizes = [1n, 3n, 4n, 6_060_606_060_607n, 6_060_606_060_608n, U64];
  const { buy, sell } = await detailOf(cluster(), { tradeSizes: { buy: sizes } });
  assert.deepEqual(open(buy).trades.map(trade => [trade.amountIn, trade.status === "quoted" ? trade.amountOut : trade.reason]), [
    [1n, "zero-output"], [3n, "zero-output"], [4n, 1n],
    [6_060_606_060_607n, 2_000_000_000_000n], [6_060_606_060_608n, "exceeds-curve"], [U64, "exceeds-curve"],
  ]);
  assert.equal(open(sell).trades.length, 6, "the side without a list keeps the default sizes");
  const most = Array.from({ length: BAGS_MARKET_MAX_TRADE_SIZES }, (_, index) => 1_000n * BigInt(index + 1));
  const full = await detailOf(cluster(), { tradeSizes: { buy: most, sell: most } });
  for (const side of [full.buy, full.sell]) assert.deepEqual(open(side).trades.map(trade => [trade.amountIn, trade.status]), most.map(size => [size, "quoted"]));
});

test("a nearly empty curve gets no default size below its minimum", async () => {
  const shape = shaped({ curve: [[2n * Q, 20n * Q]], baseReserve: 100n, quoteReserve: 10n, threshold: 20n });
  const buy = open((await detailOf(cluster(shape))).buy);
  const amounts = buy.trades.map(trade => trade.amountIn);
  assert.ok(amounts.length < 6 && buy.trades.every(trade => trade.status === "quoted"));
  assert.equal(amounts.at(-1), buy.maximumAmountIn);
});

test("a malformed option throws before any read", () => {
  const chain = cluster();
  const many = Array.from({ length: BAGS_MARKET_MAX_TRADE_SIZES + 1 }, (_, index) => BigInt(index + 1));
  const make = (options: object) => () => feedOn(chain, options as Partial<BagsMarketFeedOptions>);
  for (const asset of [
    { baseMint: ASSET, pool: "" }, { baseMint: "0OIl", pool: chain.at.pool }, { baseMint: ASSET, pool: chain.at.pool + "1" },
    { baseMint: null, pool: chain.at.pool }, { baseMint: "11111111111111111111111111111111", pool: chain.at.pool },
  ]) assert.throws(make({ asset }), TypeError, JSON.stringify(asset));
  for (const options of [
    { commitment: "processed" }, { maxAgeMs: 0 }, { maxAgeMs: 3_600_001 }, { maxAgeMs: 1.5 }, { maxAgeMs: "30000" },
    { maxBankLagMs: 0 }, { maxBankLagMs: 3_600_001 }, { timeoutMs: 0 }, { timeoutMs: 600_001 }, { timeoutMs: Number.NaN },
  ]) assert.throws(make(options), RangeError, JSON.stringify(options));
  for (const buy of [[], [0n], [-1n], [2n, 2n], [2n, 1n], [U64 + 1n], [1], ["1"], many, "12", null, { length: 1, 0: 1n }]) {
    assert.throws(make({ tradeSizes: { buy } }), RangeError, "buy " + String(buy));
    assert.throws(make({ tradeSizes: { sell: buy } }), RangeError, "sell " + String(buy));
  }
  assert.doesNotThrow(make({ tradeSizes: { buy: many.slice(1), sell: [U64] }, maxAgeMs: 3_600_000, timeoutMs: 600_000 }));
  assert.deepEqual(chain.calls, []);
});

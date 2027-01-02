import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  encodeBase58, findProgramAddress, NATIVE_SOL_MINT, PublicKey, SolanaRpc, SPL_TOKEN_PROGRAM, TOKEN_2022_PROGRAM,
  type RpcAccountInfo,
} from "@bark/solana";
import {
  createBagsMarketFeed, METEORA_DAMM_V2_PROGRAM_ID, METEORA_DBC_PROGRAM_ID,
  type BagsMarketDetail, type BagsMarketFeed, type BagsMarketFeedOptions, type BagsMarketSide, type BagsMarketView,
} from "../src/index.js";

// Synthetic accounts, written byte by byte, behind an in-memory port. Nothing here reads a chain. Two tables hold public
// devnet facts, recorded on 30 Dec 2026. Each says so.

const Q = 1n << 64n;
const U64 = Q - 1n;
const U128 = (1n << 128n) - 1n;
/** The ends of a DAMM v2 full-range position. */
const LOWEST = 4_295_048_016n;
const HIGHEST = 79_226_673_521_066_979_257_578_248_091n;
const key = (byte: number): string => encodeBase58(new Uint8Array(32).fill(byte));
const ASSET = key(200);
const DEVNET = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const DBC_AUTHORITY = "FhVo3mqL8PW5pH5U2CN4XE33DokiyZnUwuGpH2hmHLuM";
const DAMM_AUTHORITY = "HLnpSz9h2S4hiLQ43rnSD9XkcUThA7B8hQMKmDaiTLcC";
const CLOCK = "SysvarC1ock11111111111111111111111111111111";
const SYSVAR = "Sysvar1111111111111111111111111111111111111";
const PROGRAMS = [SPL_TOKEN_PROGRAM.toBase58(), TOKEN_2022_PROGRAM.toBase58()] as const;
/** The DAMM v2 config for each migration_fee_option, as Meteora publishes them. */
const DAMM_CONFIGS = [
  "7F6dnUcRuyM2TwR8myT1dYypFXpPSxqwKNSFNkxyNESd", "2nHK1kju6XjphBLbNxpM5XRGFj7p9U8vvNzyZiha1z6k",
  "Hv8Lmzmnju6m7kcokVKvwqz7QPmdX9XfKjJsXz8RXcjp", "2c4cYd4reUYVRAB9kUUkrq55VPyy2FNQ3FDL4o12JXmq",
  "AkmQWebAwFvWk55wBoCr5D62C6VVDTzi84NJuD9H7cFD", "DbCRBj8McvPYHJG1ukj8RE15h2dCNUdTAESG49XpQ44u",
  "A8gMrEPJkacWkcb3DGwtJwTe16HktSEfvwtuDh2MCtck",
] as const;
/** 2027-01-15T08:00:00Z: the bank's time. The local clock starts at the same moment. */
const AT = 1_800_000_000;
const SLOT = 500;

/** Offsets from the pinned IDLs, not from the decoder's own table. */
const layouts = JSON.parse(execFileSync(process.execPath, [
  fileURLToPath(new URL("../../../../scripts/meteora-offsets.mjs", import.meta.url)),
], { encoding: "utf8" })) as Record<"dammV2Pool" | "dbcVirtualPool", { discriminator: string; accountSize: number; offsets: Record<string, number> }>;
const dammAt = (field: string): number => layouts.dammV2Pool.offsets[field] ?? assert.fail("no DAMM v2 field " + field);
const dbcAt = (field: string): number => layouts.dbcVirtualPool.offsets["pool_state." + field] ?? assert.fail("no DBC field " + field);

/** The curve side of the market. The default trades at 2.25 and completes at 4, before decimals. */
interface Curve {
  asset: string;
  config: string;
  quoteMint: string;
  sqrtPrice: bigint;
  baseReserve: bigint;
  quoteReserve: bigint;
  poolType: number;
  quoteTokenFlag: number;
  migrated: number;
  progress: number;
  migrationOption: number;
  feeOption: number;
}

/** The DAMM v2 pool. The default holds 6e12 of the asset and 24e12 of quote. It has the full range and a 1% fee. */
interface Damm {
  a: bigint;
  b: bigint;
  sqrtPrice: bigint;
  liquidity: bigint;
  min: bigint;
  max: bigint;
  init: bigint;
  mode: number;
  feeVersion: number;
  protocolPercent: number;
  feeMode: number;
  cliff: bigint;
  periods: number;
  /** By time: period_frequency. By price: step bps, then the duration, four bytes each. */
  second: bigint;
  reduction: bigint;
  dynamic: readonly [initialized: number, binStep: number, control: number, volatility: bigint];
  activationType: number;
  activationPoint: bigint;
  status: number;
}

const TRADING: Curve = {
  asset: ASSET, config: key(3), quoteMint: NATIVE_SOL_MINT,
  sqrtPrice: 3n * Q / 2n, baseReserve: 5_000_000_000_000n, quoteReserve: 6_000_000_000_000n,
  poolType: 0, quoteTokenFlag: 0, migrated: 0, progress: 0, migrationOption: 1, feeOption: 2,
};
const FULL: Partial<Curve> = { sqrtPrice: 2n * Q, baseReserve: 3_000_000_000_000n, quoteReserve: 12_000_000_000_000n };
const MIGRATED: Partial<Curve> = { ...FULL, migrated: 1, progress: 3 };
const POOL: Damm = {
  a: 6_000_000_000_000n, b: 24_000_000_000_000n, sqrtPrice: 2n * Q, liquidity: 12_000_000_000_000n * Q,
  min: LOWEST, max: HIGHEST, init: 2n * Q, mode: 1, feeVersion: 1, protocolPercent: 20,
  feeMode: 0, cliff: 10_000_000n, periods: 0, second: 0n, reduction: 0n, dynamic: [0, 0, 0, 0n],
  activationType: 1, activationPoint: BigInt(AT) - 1_000n, status: 0,
};
/** The same reserves in a pool that trades against them directly. */
const COMPOUNDING: Partial<Damm> = { mode: 2, min: 0n, max: U128 };

const bytesOf = (value: string): Uint8Array => new PublicKey(value).toBytes();

/** A pool's address and its two vaults: one rule for both programs, written out again here. */
function placed(program: string, config: string, baseMint: string, quoteMint: string): { pool: string; base: string; quote: string } {
  const pda = (...parts: Array<string | Uint8Array>): string => findProgramAddress(parts, new PublicKey(program)).address.toBase58();
  const mints = [bytesOf(baseMint), bytesOf(quoteMint)].sort((left, right) => Buffer.compare(right, left));
  const pool = pda("pool", bytesOf(config), ...mints);
  const vault = (mint: string): string => pda("token_vault", bytesOf(mint), bytesOf(pool));
  return { pool, base: vault(baseMint), quote: vault(quoteMint) };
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

function curvePoolBytes(curve: Curve): Uint8Array {
  const bytes = new Uint8Array(layouts.dbcVirtualPool.accountSize);
  bytes.set(Buffer.from(layouts.dbcVirtualPool.discriminator, "hex"));
  const at = placed(METEORA_DBC_PROGRAM_ID, curve.config, curve.asset, curve.quoteMint);
  for (const [field, value] of [
    ["config", curve.config], ["creator", key(4)], ["base_mint", curve.asset], ["base_vault", at.base], ["quote_vault", at.quote],
  ] as const) bytes.set(bytesOf(value), dbcAt(field));
  put(bytes, dbcAt("base_reserve"), curve.baseReserve, 8);
  put(bytes, dbcAt("quote_reserve"), curve.quoteReserve, 8);
  put(bytes, dbcAt("sqrt_price"), curve.sqrtPrice, 16);
  put(bytes, dbcAt("activation_point"), 400, 8);
  put(bytes, dbcAt("pool_type"), curve.poolType, 1);
  put(bytes, dbcAt("is_migrated"), curve.migrated, 1);
  put(bytes, dbcAt("migration_progress"), curve.progress, 1);
  return bytes;
}

/** PoolConfig is not in the pinned excerpt. The older feed's test checks these offsets with the IDL's own field list. */
function curveConfigBytes(curve: Curve): Uint8Array {
  const bytes = new Uint8Array(1_048);
  bytes.set(Buffer.from("1a6c0e7b74e6812b", "hex"));
  bytes.set(bytesOf(curve.quoteMint), 8);
  put(bytes, 104, 10_000_000, 8);
  put(bytes, 233, curve.migrationOption, 1);
  put(bytes, 235, 6, 1);
  put(bytes, 238, curve.quoteTokenFlag, 1);
  put(bytes, 243, curve.feeOption, 1);
  put(bytes, 264, 12_000_000_000_000n, 8);
  put(bytes, 280, 2n * Q, 16);
  put(bytes, 392, Q, 16);
  put(bytes, 408, 2n * Q, 16);
  put(bytes, 424, 12_000_000_000_000n * Q, 16);
  return bytes;
}

function dammPoolBytes(curve: Curve, damm: Damm): Uint8Array {
  const bytes = new Uint8Array(layouts.dammV2Pool.accountSize);
  bytes.set(Buffer.from(layouts.dammV2Pool.discriminator, "hex"));
  const at = placed(METEORA_DAMM_V2_PROGRAM_ID, DAMM_CONFIGS[curve.feeOption] ?? key(1), curve.asset, curve.quoteMint);
  for (const [field, value] of [
    ["token_a_mint", curve.asset], ["token_b_mint", curve.quoteMint], ["token_a_vault", at.base], ["token_b_vault", at.quote],
    ["creator", key(4)],
  ] as const) bytes.set(bytesOf(value), dammAt(field));
  const [initialized, binStep, control, volatility] = damm.dynamic;
  const fee = dammAt("pool_fees.base_fee.base_fee_info.data");
  for (const [offset, value, width] of [
    [fee, damm.cliff, 8], [fee + 8, damm.feeMode, 1], [fee + 14, damm.periods, 2], [fee + 16, damm.second, 8], [fee + 24, damm.reduction, 8],
    [dammAt("pool_fees.protocol_fee_percent"), damm.protocolPercent, 1],
    [dammAt("pool_fees.dynamic_fee.initialized"), initialized, 1], [dammAt("pool_fees.dynamic_fee.bin_step"), binStep, 2],
    [dammAt("pool_fees.dynamic_fee.variable_fee_control"), control, 4],
    [dammAt("pool_fees.dynamic_fee.volatility_accumulator"), volatility, 16],
    [dammAt("pool_fees.init_sqrt_price"), damm.init, 16],
    [dammAt("liquidity"), damm.liquidity, 16], [dammAt("sqrt_price"), damm.sqrtPrice, 16],
    [dammAt("sqrt_min_price"), damm.min, 16], [dammAt("sqrt_max_price"), damm.max, 16],
    [dammAt("token_a_amount"), damm.a, 8], [dammAt("token_b_amount"), damm.b, 8],
    [dammAt("activation_point"), damm.activationPoint, 8], [dammAt("activation_type"), damm.activationType, 1],
    [dammAt("pool_status"), damm.status, 1], [dammAt("token_a_flag"), curve.poolType, 1], [dammAt("token_b_flag"), curve.quoteTokenFlag, 1],
    [dammAt("collect_fee_mode"), damm.mode, 1], [dammAt("fee_version"), damm.feeVersion, 1], [dammAt("layout_version"), 1, 1],
  ] as const) put(bytes, offset, value, width);
  return bytes;
}

/** Only the field that says who may create its pools. */
function dammConfigBytes(authority = DBC_AUTHORITY): Uint8Array {
  const bytes = new Uint8Array(328);
  bytes.set(Buffer.from("9b0caae01efacc82", "hex"));
  bytes.set(bytesOf(authority), 40);
  return bytes;
}

type Extension = readonly [type: number, value: Uint8Array];

function mintBytes(decimals: number, extensions: readonly Extension[] = []): Uint8Array {
  const base = new Uint8Array(extensions.length === 0 ? 82 : 166);
  put(base, 36, 1_000_000_000_000_000n, 8);
  put(base, 44, decimals, 1);
  put(base, 45, 1, 1);
  if (extensions.length > 0) put(base, 165, 1, 1);
  return Buffer.concat([base, ...extensions.map(([type, value]) => {
    const head = new Uint8Array(4);
    put(head, 0, type, 2);
    put(head, 2, value.length, 2);
    return Buffer.concat([head, value]);
  })]);
}

/** TransferFeeConfig with no authorities: the older fee until `epoch`, then the newer one. */
function transferFees(older: number, newer = older, epoch = 0n, maximum = U64): Extension {
  const value = new Uint8Array(108);
  put(value, 80, maximum, 8);
  put(value, 88, older, 2);
  put(value, 90, epoch, 8);
  put(value, 98, maximum, 8);
  put(value, 106, newer, 2);
  return [1, value];
}

function vaultBytes(mint: string, authority: string, amount: bigint): Uint8Array {
  const bytes = new Uint8Array(165);
  bytes.set(bytesOf(mint), 0);
  bytes.set(bytesOf(authority), 32);
  put(bytes, 64, amount, 8);
  put(bytes, 108, 1, 1);
  return bytes;
}

const SUCCESSOR_ACCOUNTS = ["successor-pool", "successor-config", "successor-base-vault", "successor-quote-vault"] as const;
type Name =
  | "pool" | "config" | "base-mint" | "quote-mint" | "base-vault" | "quote-vault" | "clock" | (typeof SUCCESSOR_ACCOUNTS)[number];

/** A fake cluster with one market. It records each call and answers from the accounts it holds at that moment. */
function cluster(curveChange: Partial<Curve> = {}, dammChange: Partial<Damm> | null = null) {
  const first: Curve = { ...TRADING, ...curveChange };
  const calls: Array<string | string[]> = [];
  const held: Record<string, RpcAccountInfo | null> = {};
  const curveAt = placed(METEORA_DBC_PROGRAM_ID, first.config, first.asset, first.quoteMint);
  const dammConfig = DAMM_CONFIGS[first.feeOption] ?? key(1);
  const dammPlace = placed(METEORA_DAMM_V2_PROGRAM_ID, dammConfig, first.asset, first.quoteMint);
  const names: Record<Name, string> = {
    pool: curveAt.pool, config: first.config, "base-mint": first.asset, "quote-mint": first.quoteMint,
    "base-vault": curveAt.base, "quote-vault": curveAt.quote, clock: CLOCK,
    "successor-pool": dammPlace.pool, "successor-config": dammConfig,
    "successor-base-vault": dammPlace.base, "successor-quote-vault": dammPlace.quote,
  };
  const chain = {
    names, calls, held, slot: SLOT, seconds: AT, epoch: 40, genesis: DEVNET, failing: false,
    set(name: Name, value: RpcAccountInfo | null): void { held[names[name]] = value; },
    /** Overwrite bytes of one account. */
    edit(name: Name, offset: number, bytes: ArrayLike<number>): void {
      const current = held[names[name]] ?? assert.fail("no account " + name);
      const data = Uint8Array.from(Buffer.from(current.data[0], "base64"));
      data.set(bytes, offset);
      held[names[name]] = { ...current, data: [Buffer.from(data).toString("base64"), "base64"] };
    },
    showCurve(change: Partial<Curve>): void {
      const curve: Curve = { ...first, ...change };
      const base = PROGRAMS[curve.poolType] ?? PROGRAMS[0];
      const quote = PROGRAMS[curve.quoteTokenFlag] ?? PROGRAMS[0];
      chain.set("pool", account(METEORA_DBC_PROGRAM_ID, curvePoolBytes(curve)));
      chain.set("config", account(METEORA_DBC_PROGRAM_ID, curveConfigBytes(curve)));
      chain.set("base-vault", account(base, vaultBytes(curve.asset, DBC_AUTHORITY, curve.migrated === 1 ? 0n : curve.baseReserve + 7n)));
      chain.set("quote-vault", account(quote, vaultBytes(curve.quoteMint, DBC_AUTHORITY, curve.migrated === 1 ? 0n : curve.quoteReserve + 11n)));
    },
    /** The mint of the asset, with its Token-2022 extensions. */
    showMint(...extensions: readonly Extension[]): void {
      chain.set("base-mint", account(PROGRAMS[first.poolType] ?? PROGRAMS[0], mintBytes(6, extensions)));
    },
    showDamm(change: Partial<Damm> = {}): void {
      const damm: Damm = { ...POOL, ...change };
      chain.set("successor-pool", account(METEORA_DAMM_V2_PROGRAM_ID, dammPoolBytes(first, damm)));
      // Real vaults hold a little more than the reserve, because some fees are unclaimed.
      const more = (amount: bigint): bigint => amount < U64 - 9n ? amount + 9n : amount;
      chain.set("successor-base-vault", account(PROGRAMS[first.poolType] ?? PROGRAMS[0], vaultBytes(first.asset, DAMM_AUTHORITY, more(damm.a))));
      chain.set("successor-quote-vault", account(PROGRAMS[first.quoteTokenFlag] ?? PROGRAMS[0], vaultBytes(first.quoteMint, DAMM_AUTHORITY, more(damm.b))));
    },
    /** The migration is one instruction: the curve is marked and its successor exists. */
    graduate(change: Partial<Damm> = {}): void {
      chain.showCurve(MIGRATED);
      chain.showDamm(change);
    },
    answer(addresses: readonly string[]): { slot: number; value: Array<RpcAccountInfo | null> } {
      const clock = new Uint8Array(40);
      put(clock, 0, chain.slot, 8);
      put(clock, 16, chain.epoch, 8);
      put(clock, 32, chain.seconds, 8);
      return { slot: chain.slot, value: addresses.map(one => one in held ? held[one] ?? null : one === CLOCK ? account(SYSVAR, clock) : null) };
    },
    reads: {
      host: "api.devnet.solana.com" as string | null,
      async getGenesisHash(): Promise<string> {
        calls.push("genesis");
        return chain.genesis;
      },
      async getMultipleAccountsAt(addresses: readonly string[]) {
        calls.push([...addresses]);
        if (chain.failing) throw new Error("the endpoint is down");
        return chain.answer(addresses);
      },
    },
  };
  chain.showCurve({});
  chain.showMint();
  chain.set("quote-mint", account(PROGRAMS[first.quoteTokenFlag] ?? PROGRAMS[0], mintBytes(9)));
  chain.set("successor-config", account(METEORA_DAMM_V2_PROGRAM_ID, dammConfigBytes()));
  if (dammChange !== null) chain.graduate(dammChange);
  return chain;
}

type Cluster = ReturnType<typeof cluster>;

/** A feed on `chain`, with a local clock that the tests can move. */
function feedOn(chain: Cluster, options: Partial<BagsMarketFeedOptions> = {}): { feed: BagsMarketFeed; time: { ms: number } } {
  const time = { ms: AT * 1_000 };
  const asset = { baseMint: chain.names["base-mint"], pool: chain.names.pool };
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

const refresh = (chain: Cluster, options: Partial<BagsMarketFeedOptions> = {}): Promise<BagsMarketView> => feedOn(chain, options).feed.refresh();
const detailOf = async (chain: Cluster, options: Partial<BagsMarketFeedOptions> = {}): Promise<BagsMarketDetail> => live(await refresh(chain, options));

/** A refused asset shows no price, amount or side: only what was asked, the reason and the last observation. */
function refused(view: BagsMarketView, reason: string, on: string | null, label = reason): void {
  if (view.status !== "unavailable") assert.fail(label + ": the asset is shown as live");
  assert.deepEqual([view.reason, view.account], [reason, on], label);
  assert.deepEqual(Object.keys(view).sort(), ["account", "baseMint", "lastObserved", "pool", "reason", "status"], label);
}

type Row = readonly [amountIn: bigint, amountOut: bigint, impact: bigint, cost: bigint, fee: bigint, protocol: bigint];
const quoted = (token: "base" | "quote", assetTransferFee = 0n) => ([amountIn, amountOut, priceImpactBps, totalCostBps, total, protocol]: Row) => ({
  status: "quoted", amountIn, amountOut, priceImpactBps, totalCostBps,
  venueFee: { token, total, protocol, trading: total - protocol }, barkFee: 0n, assetTransferFee,
});

// These rows are exact fractions, worked out outside this code. The product 6e12 x 24e12 stays constant. The fee is 1%.
const BUYS: readonly Row[] = [
  [24_000_000_000n, 5_934_125_216n, 10n, 110n, 240_000_000n, 48_000_000n],
  [240_000_000_000n, 58_817_704_723n, 99n, 198n, 2_400_000_000n, 480_000_000n],
  [1_200_000_000_000n, 282_991_900_905n, 472n, 567n, 12_000_000_000n, 2_400_000_000n],
  [2_400_000_000_000n, 540_491_355_777n, 901n, 992n, 24_000_000_000n, 4_800_000_000n],
  [6_000_000_000_000n, 1_190_380_761_523n, 1_984n, 2_065n, 60_000_000_000n, 12_000_000_000n],
  [24_000_000_000_000n, 2_984_924_623_115n, 4_975n, 5_026n, 240_000_000_000n, 48_000_000_000n],
];
/** The same buys, with the fee taken from the asset instead. */
const BUYS_FEE_IN_ASSET: readonly Row[] = [
  [24_000_000_000n, 5_934_065_934n, 10n, 110n, 59_940_060n, 11_988_012n],
  [240_000_000_000n, 58_811_881_188n, 100n, 199n, 594_059_406n, 118_811_881n],
  [1_200_000_000_000n, 282_857_142_856n, 477n, 572n, 2_857_142_858n, 571_428_571n],
  [2_400_000_000_000n, 539_999_999_999n, 910n, 1_001n, 5_454_545_455n, 1_090_909_091n],
  [6_000_000_000_000n, 1_188_000_000_000n, 2_000n, 2_080n, 12_000_000_000n, 2_400_000_000n],
  [24_000_000_000_000n, 2_970_000_000_000n, 5_000n, 5_050n, 30_000_000_000n, 6_000_000_000n],
];
const SELLS: readonly Row[] = [
  [6_000_000_000n, 23_736_263_736n, 10n, 110n, 239_760_240n, 47_952_048n],
  [60_000_000_000n, 235_247_524_752n, 100n, 199n, 2_376_237_624n, 475_247_524n],
  [300_000_000_000n, 1_131_428_571_428n, 477n, 572n, 11_428_571_429n, 2_285_714_285n],
  [600_000_000_000n, 2_159_999_999_999n, 910n, 1_001n, 21_818_181_819n, 4_363_636_363n],
  [1_500_000_000_000n, 4_752_000_000_000n, 2_000n, 2_080n, 48_000_000_000n, 9_600_000_000n],
  [6_000_000_000_000n, 11_880_000_000_000n, 5_000n, 5_050n, 120_000_000_000n, 24_000_000_000n],
];
/**
 * The same sells in a price range. The fifth one moves the root to 1.6, whose Q64 form is not whole. The program
 * rounds that root up, against the trader. So the payout loses one base unit.
 */
const SELLS_IN_RANGE: readonly Row[] = SELLS.map((row, index) =>
  index === 4 ? [1_500_000_000_000n, 4_751_999_999_999n, 2_001n, 2_081n, 48_000_000_000n, 9_600_000_000n] : row);

test("one asset keeps its market from the curve through the migration", async () => {
  const chain = cluster();
  const { feed, time } = feedOn(chain);
  const curve = live(await feed.refresh());
  assert.deepEqual([curve.venue, curve.phase, curve.price?.text, "successor" in curve], ["meteora-dbc", "trading", "0.00225", false]);
  open(curve.buy);
  open(curve.sell);

  // The last buy filled the curve. Neither pool takes a trade until the migration lands.
  chain.slot += 1;
  chain.seconds += 1;
  time.ms += 1_000;
  chain.showCurve(FULL);
  const waiting = await feed.refresh();
  refused(waiting, "migrating", "pool");
  assert.equal(waiting.status === "unavailable" && waiting.lastObserved?.slot, SLOT);
  assert.equal(feed.read(), waiting);

  chain.slot += 1;
  chain.seconds += 1;
  time.ms += 1_000;
  chain.graduate();
  chain.calls.length = 0;
  const view = await feed.refresh();
  const { names } = chain;
  const venueFee = { token: "quote", numerator: 10_000_000n, denominator: 1_000_000_000n };
  assert.deepEqual(view, {
    status: "live", venue: "meteora-damm-v2", network: "devnet", genesisHash: DEVNET,
    baseMint: ASSET, pool: names.pool, config: names.config, quoteMint: NATIVE_SOL_MINT,
    decimals: { base: 6, quote: 9 }, slot: SLOT + 2, commitment: "confirmed",
    observedAt: "2027-01-15T08:00:02.000Z", bankTime: "2027-01-15T08:00:02.000Z", phase: "graduated",
    successor: { pool: names["successor-pool"], config: DAMM_CONFIGS[2], circuitBreaker: "not-read" },
    price: { numerator: 4n * Q * Q, denominator: Q * Q, text: "0.004" },
    reserves: { base: 6_000_000_000_000n, quote: 24_000_000_000_000n, migrationQuoteThreshold: 12_000_000_000_000n },
    buy: {
      state: "open", minimumAmountIn: 6n, maximumAmountIn: U64 - 24_000_000_000_000n, maximumAmountOut: 5_999_992_114_893n,
      venueFee, trades: BUYS.map(quoted("quote")),
    },
    sell: {
      state: "open", minimumAmountIn: 1n, maximumAmountIn: U64 - 6_000_000_000_000n, maximumAmountOut: 23_759_992_271_806n,
      venueFee, trades: SELLS_IN_RANGE.map(quoted("quote")),
    },
    barkFeeBps: 0,
  });
  // One read shows both pools, so no value mixes two slots.
  assert.deepEqual(chain.calls, ["genesis", [
    names.pool, names.config, names["base-mint"], names["quote-mint"], names["base-vault"], names["quote-vault"], CLOCK,
    ...SUCCESSOR_ACCOUNTS.map(name => names[name]),
  ]]);

  // Trading goes on in the new pool. The feed follows it.
  chain.slot += 1;
  chain.showDamm({ sqrtPrice: 4n * Q, a: 3_000_000_000_000n, b: 48_000_000_000_000n });
  assert.equal(live(await feed.refresh()).price?.text, "0.016");
});

test("the graduated market works through the package's own RPC client", async () => {
  const chain = cluster({}, {});
  const reads = new SolanaRpc({
    endpoint: "https://api.devnet.solana.com", maxRetries: 0,
    fetch: async (_input, init) => {
      const { id, method, params } = JSON.parse(String(init?.body)) as { id: number; method: string; params: [string[]] };
      const reply = method === "getGenesisHash" ? null : chain.answer(params[0]);
      const result = reply === null ? DEVNET : { context: { slot: reply.slot }, value: reply.value };
      return new Response(JSON.stringify({ jsonrpc: "2.0", id, result }));
    },
  });
  const view = await detailOf(chain, { reads });
  assert.equal(view.venue, "meteora-damm-v2");
  assert.deepEqual(view, await detailOf(chain));
});

test("each fee mode of the successor charges the right token", async () => {
  const compounding = await detailOf(cluster({}, COMPOUNDING));
  assert.deepEqual(open(compounding.buy).trades, BUYS.map(quoted("quote")));
  assert.deepEqual(open(compounding.sell).trades, SELLS.map(quoted("quote")));
  // This pool trades against its reserves. Their ratio is the price.
  assert.deepEqual(compounding.price, { numerator: 24_000_000_000_000n, denominator: 6_000_000_000_000n, text: "0.004" });

  const inOutput = await detailOf(cluster({}, { mode: 0 }));
  assert.deepEqual(open(inOutput.buy).venueFee, { token: "base", numerator: 10_000_000n, denominator: 1_000_000_000n });
  assert.deepEqual(open(inOutput.buy).trades, BUYS_FEE_IN_ASSET.map(quoted("base")));
  assert.deepEqual(open(inOutput.sell).trades, SELLS_IN_RANGE.map(quoted("quote")));
});

/** The activation point of a pool that has been active for this many seconds. */
const since = (elapsed: bigint): bigint => BigInt(AT) - elapsed;

test("the amounts are what the deployed devnet program answered", async () => {
  // Pool states and answers of unsigned simulateTransaction calls on devnet, 30 Dec 2026. Nothing was signed or sent.
  // The names are the first characters of the pools. JA3Gpp's mint has a 3% transfer fee.
  const answers: ReadonlyArray<readonly [
    name: string, side: "buy" | "sell", damm: Partial<Damm>, transferFee: number,
    numerator: bigint, amountIn: bigint, amountOut: bigint, fee: bigint, protocol: bigint,
  ]> = [
    ["Hatwq5", "buy", {
      mode: 0, feeVersion: 0, cliff: 1_000_000n, init: 0n, activationPoint: since(38_095_260n),
      sqrtPrice: 10_104_699_061_605n, liquidity: 10_103_698_271_200_282_050_286_130_240n, a: 999_900_957_920_804n, b: 300n,
    }, 0, 1_000_000n, 1_000_000n, 998_601_446_829_352n, 999_601_047_878n, 199_920_209_575n],
    ["Hatwq5", "sell", {
      mode: 0, feeVersion: 0, cliff: 1_000_000n, init: 0n, activationPoint: since(38_095_260n),
      sqrtPrice: 33_689_096_073_030_473n, liquidity: 10_103_698_271_200_282_050_286_130_240n, a: 299_910_043_574n, b: 1_000_300n,
    }, 0, 1_000_000n, 898_741_302_146_417n, 998_966n, 1_000n, 200n],
    ["BwJ159", "sell", {
      mode: 1, cliff: 2_500_000n, feeMode: 3, periods: 15, second: 677_230_443_233_289_661n, reduction: 100_000n,
      init: 26_411_718_084_742_685n, activationPoint: since(4_935_530n),
      sqrtPrice: 8_962_465_712_855_994n, liquidity: 5_461_174_808_226_054_931_962_476_726_188n, a: 609_338_432_435_150n, b: 143_838_100n,
    }, 0, 2_500_000n, 291_089_367_420_950n, 46_383_603n, 116_250n, 23_250n],
    ["At1qNg", "buy", {
      mode: 1, cliff: 20_000_000n, feeMode: 3, periods: 100, second: 18_446_744_069_414_585_368n, reduction: 150_000n,
      dynamic: [1, 1, 478, 14_460_000n], init: 58_333_690_187_821n, activationPoint: since(27_201_102n),
      sqrtPrice: 1_173_517_639_030_096n, liquidity: 5_822_138_243_901_424_819_300_957_284_992n, a: 4_961_270_329_701_474n, b: 20_078_493n,
    }, 0, 5_999_458n, 12_345_678n, 1_881_992_073_057_719n, 74_068n, 14_813n],
    ["6fBpR9", "buy", {
      mode: 1, cliff: 100_000_000n, feeMode: 4, periods: 60, second: 515_396_075_589n, reduction: 376n,
      dynamic: [1, 1, 959, 240_000n], init: 82_496_347_424_711_898n, activationPoint: since(6_552_942n),
      sqrtPrice: 82_390_011_745_669_060n, liquidity: 19_780_362_039_574_635_958_478_227_046_605n, a: 240_082_039_320_671n, b: 4_789_270_131n,
    }, 0, 10_031_382n, 1_000_000n, 49_615_995_588n, 10_032n, 2_006n],
    ["HC9kqE", "buy", {
      ...COMPOUNDING, cliff: 10_000_000n, feeMode: 3, periods: 1_000, second: 18_446_744_069_414_584_451n, reduction: 7_000n,
      init: 31_950_697_999_639_728n, activationPoint: since(6_384_978n),
      sqrtPrice: 32_414_638_115_842_188n, liquidity: 7_660_900_868_405_521_972_380_655_495_217n, a: 236_354_327_005_245n, b: 729_804_383n,
    }, 0, 9_993_000n, 12_345_678n, 3_893_114_876_280n, 123_371n, 24_674n],
    ["JA3Gpp", "buy", {
      ...COMPOUNDING, cliff: 12_500_000n, init: 573_527_800_043_136n, activationPoint: since(1_810_501n),
      sqrtPrice: 176_433_103_176_030n, liquidity: 134_159_572_989_235_259_820_493_509_065_038n, a: 760_399_101_437_383_813n, b: 69_560_436n,
    }, 300, 12_500_000n, 12_345_678n, 109_993_771_033_979_504n, 154_321n, 30_864n],
    ["JA3Gpp", "sell", {
      ...COMPOUNDING, cliff: 12_500_000n, init: 573_527_800_043_136n, activationPoint: since(1_810_501n),
      sqrtPrice: 207_355_263_402_812n, liquidity: 134_159_572_989_235_259_820_493_509_065_038n, a: 647_003_461_196_167_829n, b: 81_751_793n,
    }, 300, 12_500_000n, 98_994_393_930_581_554n, 10_433_055n, 132_064n, 26_412n],
  ];
  for (const [name, side, damm, transferFee, numerator, amountIn, amountOut, total, protocol] of answers) {
    const chain = cluster({ poolType: transferFee === 0 ? 0 : 1 }, damm);
    if (transferFee > 0) chain.showMint(transferFees(transferFee));
    const shown = open((await detailOf(chain, { tradeSizes: { [side]: [amountIn] } }))[side]);
    const [trade] = shown.trades;
    if (trade?.status !== "quoted") assert.fail(name + ": " + trade?.reason);
    assert.deepEqual([shown.venueFee.numerator, trade.amountOut, trade.venueFee], [
      numerator, amountOut, { token: side === "buy" && damm.mode === 0 ? "base" : "quote", total, protocol, trading: total - protocol },
    ], name + " " + side);
  }
});

test("a successor address is where the real devnet pool was found", async () => {
  // Public devnet addresses, read on 30 Dec 2026: one graduate per migration_fee_option, in order.
  const graduates: ReadonlyArray<readonly [dbcConfig: string, mint: string, dbcPool: string, dammPool: string]> = [
    ["3YBRuME5pyvUzZjJ6shWAEvAHirVwevtfMDVxpnAmNjn", "ED4AZ7upxhjsj1WgBJpWTriC3RZ4D47eK8YE9mpm9qEC",
      "142TNQdees1W7XXTEotNbSDE7d6VkZSnp6Yp2Xmc9R6n", "DmeM8xLoCzjTcNaZcz3QwbMCwMeygLH96zQbzMcx5fgx"],
    ["CKJJ6kdCHBv8n1iUT1NGYFMPNxGsKJLkDNsLBwzZHPxW", "yp4E29yw8aXReErtvvsUmLGs8Zbi7xjCsvmMoQNMvF8",
      "9H7UW9m2ddpf1bKnXA4pmM4iVzCcpLihkLhA9MMUyRf", "7f6HHToKrzZWsVExPiCstBRCSUZjkP4CCbDVCqKVtrQ9"],
    ["DzzxW9bN7ss4nWDr1sLfKsw6LDgRqKwcR644yJBxZ6dx", "5mvMiQ5zHmT1mXZqLHFguYEfW2p7rrgBBq63CEEdQZDi",
      "1U6hc9wXXh72wCMsN1Fnces4ekGnw4U3qamp5K8XDd7", "G1SJWFSKcBuGGzyPfngEeMb1xhuRSYS1YwQNwXrVzTEg"],
    ["4y44gRa7dFujx9TLmUrGpwQCME6wuniSypyj4fgB474g", "HLmpPgRsBpeuiBnWa2sRKhMwcc4H3hU4kf5m8nuPtpRf",
      "1krjdw4xUTJgcZYcJokNanLNL3JfqbVR3dcSBSu4WXB", "8xTeMLbnZ4ZQ2kpC7Lz3LzcPRDo3AFdy9dnXtsjbjvzG"],
    ["FQnsub4f8brh42toC5EUaqSZmuWCdmdap2XYihCUcChb", "EpP7cwsGR7PPnR5oNjPZiSo4qBQwHQ6NvnYp7z1vnZip",
      "2Pz8MdcqVyumcMvy8RPEZSk3Ut2eebak7ph2PW7mY82f", "y8NtpkRmPa4pc27aD7Sec3s2bs2M7Ab4GwxtBqhkzr8"],
    ["F9YMEweyvJojUvAh1Dqgj97Qio1HZVjb4WmayVAKHvui", "CqQbxRUMgG7tkXvfhWPpM5n7MHYq2vmzGRiTq54ZFLB1",
      "12ZqVqWuh4j8SGFfkLfyruXiHzwhye6aFmk6yQk7Y6CQ", "DizFSCBsx1fW3QfE6q8QvQEv9RUb515GGaGVCQLfaP1C"],
    ["9s9CqU637HLqMyxSZ5X4uPP8fyJz3yJJNJTaXETwa1jX", "3JbRdK8jAx2akL5R4vMiGoexMdQvv5CwiPVAyyWDBBsZ",
      "1qaiB7MvTgRcALnm3gKM5KjEN1QajpWLDr9sRtWdZoc", "DGGYu5Ab5s4BZw6gS3aoTcbCV1CEax8r7ocWmeZ7WqJY"],
  ];
  for (const [feeOption, [config, asset, dbcPool, dammPool]] of graduates.entries()) {
    const chain = cluster({ config, asset, feeOption }, {});
    const view = await detailOf(chain);
    assert.deepEqual([view.pool, view.successor?.pool, view.successor?.config], [dbcPool, dammPool, DAMM_CONFIGS[feeOption]]);
  }
});

test("a successor pool for a different mint is refused", async () => {
  const other = bytesOf(key(77));
  const cases: ReadonlyArray<readonly [label: string, spoil: (chain: Cluster) => void, account: Name]> = [
    ["another asset", chain => { chain.edit("successor-pool", dammAt("token_a_mint"), other); }, "successor-pool"],
    ["another quote token", chain => { chain.edit("successor-pool", dammAt("token_b_mint"), other); }, "successor-pool"],
    ["the two mints swapped", chain => {
      chain.edit("successor-pool", dammAt("token_a_mint"), bytesOf(NATIVE_SOL_MINT));
      chain.edit("successor-pool", dammAt("token_b_mint"), bytesOf(ASSET));
    }, "successor-pool"],
    ["another base vault", chain => { chain.edit("successor-pool", dammAt("token_a_vault"), other); }, "successor-pool"],
    ["another quote vault", chain => { chain.edit("successor-pool", dammAt("token_b_vault"), other); }, "successor-pool"],
    ["another token program for the asset", chain => { chain.edit("successor-pool", dammAt("token_a_flag"), [1]); }, "successor-pool"],
    ["another token program for the quote", chain => { chain.edit("successor-pool", dammAt("token_b_flag"), [1]); }, "successor-pool"],
    ["a config that anyone can use", chain => { chain.set("successor-config", account(METEORA_DAMM_V2_PROGRAM_ID, dammConfigBytes(key(0)))); }, "successor-config"],
    ["a base vault for another mint", chain => { chain.edit("successor-base-vault", 0, other); }, "successor-base-vault"],
    ["a quote vault for another mint", chain => { chain.edit("successor-quote-vault", 0, other); }, "successor-quote-vault"],
    ["a base vault with another owner", chain => { chain.edit("successor-base-vault", 32, other); }, "successor-base-vault"],
    ["a base vault below its reserve", chain => { chain.edit("successor-base-vault", 64, new Uint8Array(8)); }, "successor-base-vault"],
    ["a quote vault below its reserve", chain => { chain.edit("successor-quote-vault", 64, new Uint8Array(8)); }, "successor-quote-vault"],
    ...SUCCESSOR_ACCOUNTS.map(name => ["another program owns " + name, (chain: Cluster) => {
      const current = chain.held[chain.names[name]] ?? assert.fail(name);
      chain.set(name, { ...current, owner: METEORA_DBC_PROGRAM_ID });
    }, name] as const),
  ];
  for (const [label, spoil, name] of cases) {
    const chain = cluster();
    const { feed } = feedOn(chain);
    live(await feed.refresh());
    chain.slot += 1;
    chain.graduate();
    spoil(chain);
    refused(await feed.refresh(), "mismatch", name, label);
    refused(feed.read(), "mismatch", name, label);
    // The same feed recovers by itself once the accounts fit.
    chain.graduate();
    chain.set("successor-config", account(METEORA_DAMM_V2_PROGRAM_ID, dammConfigBytes()));
    assert.equal(live(await feed.refresh()).phase, "graduated", label);
  }
});

test("a pool of the same mints from another config is never the successor", async () => {
  const chain = cluster(MIGRATED);
  // Anyone can open this one. It claims the right mints, but it is not at the migration's address.
  const elsewhere = placed(METEORA_DAMM_V2_PROGRAM_ID, DAMM_CONFIGS[1], ASSET, NATIVE_SOL_MINT);
  chain.held[elsewhere.pool] = account(METEORA_DAMM_V2_PROGRAM_ID, dammPoolBytes({ ...TRADING, feeOption: 1 }, POOL));
  refused(await refresh(chain), "missing", "successor-pool");
  assert.equal(chain.calls.flat().includes(elsewhere.pool), false);
});

test("a successor pool on a different network is refused", async () => {
  const chain = cluster();
  const { feed } = feedOn(chain);
  live(await feed.refresh());
  chain.graduate();
  chain.calls.length = 0;
  for (const genesis of ["5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d", "4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY", key(9)]) {
    chain.genesis = genesis;
    refused(await feed.refresh(), "wrong-cluster", null, genesis);
  }
  // No account of the other network was asked for.
  assert.deepEqual(chain.calls, ["genesis", "genesis", "genesis"]);

  // A local validator can hold the graduated curve without its successor. The devnet pool must not stand in for it.
  chain.genesis = DEVNET;
  assert.equal(live(await feed.refresh()).network, "devnet");
  chain.genesis = key(9);
  chain.reads.host = "127.0.0.1:8899";
  chain.set("successor-pool", null);
  refused(await feed.refresh(), "missing", "successor-pool");
  chain.graduate();
  const local = live(await feed.refresh());
  assert.deepEqual([local.network, local.genesisHash, local.phase], ["localnet", key(9), "graduated"]);
});

test("no price is served in any state between the two pools", async () => {
  const states: ReadonlyArray<readonly [label: string, curve: Partial<Curve>, reason: string]> = [
    ["full", FULL, "migrating"],
    ["full and past its threshold", { ...FULL, quoteReserve: 12_500_000_000_000n }, "migrating"],
    ["locked vesting next", { ...FULL, progress: 1 }, "migrating"],
    ["locked vesting done", { ...FULL, progress: 2 }, "migrating"],
    ["pool created but not marked", { ...FULL, progress: 3 }, "migrating"],
    ["marked but no pool created", { ...FULL, migrated: 1 }, "migrating"],
    ["marked with an earlier progress", { ...FULL, migrated: 1, progress: 2 }, "migrating"],
    ["a migration sign on a curve below its threshold", { progress: 1 }, "migrating"],
    ["marked on a curve below its threshold", { migrated: 1 }, "migrating"],
    ["an unknown progress", { ...FULL, migrated: 1, progress: 4 }, "unreadable"],
  ];
  for (const [label, curve, reason] of states) {
    const chain = cluster();
    const { feed } = feedOn(chain);
    live(await feed.refresh());
    chain.slot += 1;
    chain.showCurve(curve);
    // Even a perfect pool at the successor address does not count before the curve names it created.
    chain.showDamm();
    refused(await feed.refresh(), reason, "pool", label);
    refused(feed.read(), reason, "pool", label);
  }
});

test("while the curve trades, the successor's address says nothing", async () => {
  const plain = await detailOf(cluster());
  const chain = cluster();
  chain.set("successor-pool", account(key(5), new Uint8Array(3)));
  chain.set("successor-config", null);
  assert.deepEqual(await detailOf(chain), plain);
});

test("missing successor data makes the asset unavailable and names the account", async () => {
  for (const name of SUCCESSOR_ACCOUNTS) {
    const chain = cluster();
    const { feed } = feedOn(chain);
    live(await feed.refresh());
    chain.slot += 1;
    chain.graduate();
    chain.set(name, null);
    refused(await feed.refresh(), "missing", name);
    refused(feed.read(), "missing", name);
  }
});

test("a successor in an unknown layout or mode is unreadable", async () => {
  const cases: ReadonlyArray<readonly [label: string, spoil: (chain: Cluster) => void, account: Name]> = [
    ["another discriminator", chain => { chain.edit("successor-pool", 0, [1]); }, "successor-pool"],
    ["a shorter pool", chain => { chain.set("successor-pool", account(METEORA_DAMM_V2_PROGRAM_ID, new Uint8Array(1_111))); }, "successor-pool"],
    ["the layout without reserves", chain => { chain.edit("successor-pool", dammAt("layout_version"), [0]); }, "successor-pool"],
    ["a later layout", chain => { chain.edit("successor-pool", dammAt("layout_version"), [2]); }, "successor-pool"],
    ["an unknown status", chain => { chain.showDamm({ status: 2 }); }, "successor-pool"],
    ["an unknown fee mode", chain => { chain.showDamm({ mode: 3 }); }, "successor-pool"],
    ["no price", chain => { chain.showDamm({ sqrtPrice: 0n, min: 0n }); }, "successor-pool"],
    ["a price below the range", chain => { chain.showDamm({ min: 2n * Q + 1n }); }, "successor-pool"],
    ["a price above the range", chain => { chain.showDamm({ max: 2n * Q - 1n }); }, "successor-pool"],
    ["another kind of config", chain => { chain.edit("successor-config", 0, [1]); }, "successor-config"],
    ["a longer config", chain => { chain.set("successor-config", account(METEORA_DAMM_V2_PROGRAM_ID, new Uint8Array(329))); }, "successor-config"],
    ["a frozen base vault", chain => { chain.edit("successor-base-vault", 108, [2]); }, "successor-base-vault"],
    ["a closed quote vault", chain => { chain.edit("successor-quote-vault", 108, [0]); }, "successor-quote-vault"],
    ["bytes that are not base64", chain => {
      chain.set("successor-pool", { ...account(METEORA_DAMM_V2_PROGRAM_ID, new Uint8Array(8)), data: ["*".repeat(1_484), "base64"] });
    }, "successor-pool"],
    ["far too many bytes", chain => {
      chain.set("successor-pool", { ...account(METEORA_DAMM_V2_PROGRAM_ID, new Uint8Array(8)), data: ["A".repeat(65_540), "base64"] });
    }, "successor-pool"],
  ];
  for (const [label, spoil, name] of cases) {
    const chain = cluster({}, {});
    spoil(chain);
    refused(await refresh(chain), "unreadable", name, label);
  }
});

test("a stale or failed read never leaves an old price behind", async () => {
  const chain = cluster({}, {});
  const { feed, time } = feedOn(chain, { maxAgeMs: 10_000, maxBankLagMs: 5_000 });
  live(await feed.refresh());
  time.ms += 10_000;
  live(feed.read());
  time.ms += 1;
  refused(feed.read(), "stale", null);

  // The node answers again, but its bank stands still.
  refused(await feed.refresh(), "stale", "clock");
  chain.seconds += 10;
  live(await feed.refresh());
  chain.failing = true;
  refused(await feed.refresh(), "read-failed", null);
  refused(feed.read(), "read-failed", null);
  chain.failing = false;
  chain.set("successor-quote-vault", null);
  refused(await feed.refresh(), "missing", "successor-quote-vault");
});

test("a node that trails cannot bring the curve's price back", async () => {
  const chain = cluster();
  const { feed, time } = feedOn(chain, { maxAgeMs: 10_000 });
  live(await feed.refresh());
  chain.slot = SLOT + 10;
  chain.showCurve(FULL);
  refused(await feed.refresh(), "migrating", "pool");
  // Another node behind the same endpoint still shows the trading curve.
  chain.slot = SLOT + 9;
  chain.showCurve({});
  refused(await feed.refresh(), "node-behind", null);

  chain.slot = SLOT + 20;
  chain.graduate();
  const graduated = live(await feed.refresh());
  chain.slot = SLOT + 19;
  chain.showCurve({});
  assert.equal(await feed.refresh(), graduated);
  time.ms += 10_001;
  refused(await feed.refresh(), "node-behind", null);

  // A successor that could not be shown also binds the feed to its slot.
  chain.slot = SLOT + 30;
  chain.graduate();
  chain.set("successor-pool", null);
  refused(await feed.refresh(), "missing", "successor-pool");
  chain.slot = SLOT + 29;
  chain.showCurve({});
  refused(await feed.refresh(), "node-behind", null);
});

test("waiting for the migration does not repeat the discovery reads", async () => {
  const chain = cluster(FULL);
  const { feed } = feedOn(chain);
  refused(await feed.refresh(), "migrating", "pool");
  chain.calls.length = 0;
  refused(await feed.refresh(), "migrating", "pool");
  assert.deepEqual(chain.calls.map(call => typeof call === "string" ? call : call.length), ["genesis", 11]);
});

test("the asset's own transfer fee is part of every estimate", async () => {
  const sizes = { buy: [2_400_000_000_000n], sell: [600_000_000_000n] };
  const first = (side: BagsMarketSide) => open(side).trades[0];
  const chain = cluster({ poolType: 1 }, {});
  // 2% until epoch 41, then 5%. The rows are exact fractions again, with the token program's rounding.
  chain.showMint(transferFees(200, 500, 41n));
  const now = await detailOf(chain, { tradeSizes: sizes });
  assert.deepEqual(first(now.buy), quoted("quote", 10_809_827_116n)([2_400_000_000_000n, 529_681_528_661n, 901n, 1_172n, 24_000_000_000n, 4_800_000_000n]));
  assert.deepEqual(first(now.sell), quoted("quote", 12_000_000_000n)([600_000_000_000n, 2_120_655_737_704n, 893n, 1_164n, 21_420_765_028n, 4_284_153_005n]));
  chain.epoch = 41;
  const next = await detailOf(chain, { tradeSizes: sizes });
  assert.deepEqual(first(next.buy), quoted("quote", 27_024_567_789n)([2_400_000_000_000n, 513_466_787_988n, 901n, 1_443n, 24_000_000_000n, 4_800_000_000n]));
  assert.deepEqual(first(next.sell), quoted("quote", 30_000_000_000n)([600_000_000_000n, 2_061_369_863_012n, 868n, 1_411n, 20_821_917_809n, 4_164_383_561n]));

  // The maximum stops the fee. A fee of zero charges nothing.
  chain.showMint(transferFees(500, 500, 0n, 1_000n));
  const capped = await detailOf(chain, { tradeSizes: sizes });
  assert.deepEqual([first(capped.buy), first(capped.sell)].map(trade => trade?.status === "quoted" && trade.assetTransferFee), [1_000n, 1_000n]);
  for (const free of [transferFees(0), transferFees(500, 500, 0n, 0n)]) {
    chain.showMint(free);
    assert.deepEqual(open((await detailOf(chain)).sell).trades, SELLS_IN_RANGE.map(quoted("quote")));
  }

  // A fee that takes everything leaves nothing to trade. The price itself is still a fact.
  chain.showMint(transferFees(10_000));
  const taken = await detailOf(chain);
  assert.deepEqual([taken.buy, taken.sell], [{ state: "closed", reason: "transfer-fee" }, { state: "closed", reason: "transfer-fee" }]);
  assert.equal(taken.price?.text, "0.004");
});

test("a side is closed or unknown when the successor cannot be traded or priced", async () => {
  const both = (state: "closed" | "unknown", reason: string) => ({ state, reason });
  const future = BigInt(AT) + 1n;
  const cases: ReadonlyArray<readonly [label: string, damm: Partial<Damm>, side: { state: string; reason: string }]> = [
    ["disabled", { status: 1 }, both("closed", "pool-disabled")],
    ["not active yet, by time", { activationPoint: future }, both("closed", "not-activated")],
    ["not active yet, by slot", { activationType: 0, activationPoint: BigInt(SLOT) + 1n }, both("closed", "not-activated")],
    ["an unknown activation type", { activationType: 2 }, both("unknown", "unknown-activation-type")],
    ["the rate limiter", { feeMode: 2 }, both("unknown", "unsupported-base-fee-mode")],
    ["an unknown base fee mode", { feeMode: 5 }, both("unknown", "unknown-base-fee-mode")],
    ["an unknown fee version", { feeVersion: 2 }, both("unknown", "unknown-fee-config")],
    ["an unknown dynamic fee flag", { dynamic: [2, 1, 1, 0n] }, both("unknown", "unknown-fee-config")],
    ["a protocol share above the whole fee", { protocolPercent: 101 }, both("unknown", "unknown-fee-config")],
    ["a schedule that falls below zero", { periods: 2, second: 10n, reduction: 5_000_001n }, both("unknown", "fee-math-error")],
    ["a price schedule without a first price", { feeMode: 3, periods: 2, second: 1n | 5_000n << 32n, init: 0n }, both("unknown", "fee-math-error")],
    ["a price schedule without a step", { feeMode: 3, periods: 2, second: 5_000n << 32n, init: Q }, both("unknown", "fee-math-error")],
  ];
  for (const [label, damm, side] of cases) {
    const view = await detailOf(cluster({}, damm));
    assert.deepEqual([view.buy, view.sell], [side, side], label);
    assert.equal(view.price?.text, "0.004", label);
  }
  // The first moment that counts is the activation itself.
  open((await detailOf(cluster({}, { activationPoint: BigInt(AT) }))).buy);
  open((await detailOf(cluster({}, { activationType: 0, activationPoint: BigInt(SLOT) }))).buy);
});

test("an empty successor has no price", async () => {
  const closed = { state: "closed", reason: "no-liquidity" };
  for (const damm of [{ liquidity: 0n, a: 0n, b: 0n }, { ...COMPOUNDING, a: 0n }, { ...COMPOUNDING, b: 0n }]) {
    const view = await detailOf(cluster({}, damm));
    assert.deepEqual([view.phase, view.price, view.buy, view.sell], ["graduated", null, closed, closed]);
  }
});

test("token controls and a Token-2022 quote mint stay unknown on the successor pool", async () => {
  const controls: readonly Extension[] = [[9, new Uint8Array(0)], [14, new Uint8Array(64).fill(7)], [12, new Uint8Array(32).fill(7)]];
  for (const extension of controls) {
    const chain = cluster({ poolType: 1 }, {});
    chain.showMint(extension);
    const view = await detailOf(chain);
    assert.deepEqual([view.buy, view.sell], [{ state: "unknown", reason: "token-controls" }, { state: "unknown", reason: "token-controls" }]);
  }
  const frozen = cluster({}, {});
  frozen.edit("base-mint", 46, [1, 0, 0, 0, ...bytesOf(key(8))]);
  assert.deepEqual((await detailOf(frozen)).sell, { state: "unknown", reason: "token-controls" });
  const quote = await detailOf(cluster({ quoteTokenFlag: 1 }, {}));
  assert.deepEqual([quote.buy, quote.sell], [{ state: "unknown", reason: "unsupported-quote-token" }, { state: "unknown", reason: "unsupported-quote-token" }]);
});

test("the venue fee follows its schedule, the volatility and the cap", async () => {
  // Expected numerators over 1e9, by hand. 0.999 to the second power, times 20,000,000, is 19,960,020.
  const byPrice = (stepBps: bigint, duration: bigint): bigint => stepBps | duration << 32n;
  const cases: ReadonlyArray<readonly [label: string, damm: Partial<Damm>, numerator: bigint]> = [
    ["linear, before the first period ends", { cliff: 20_000_000n, periods: 10, second: 600n, reduction: 1_000_000n, activationPoint: since(599n) }, 20_000_000n],
    ["linear, three periods in", { cliff: 20_000_000n, periods: 10, second: 600n, reduction: 1_000_000n, activationPoint: since(1_800n) }, 17_000_000n],
    ["linear, after its last period", { cliff: 20_000_000n, periods: 10, second: 600n, reduction: 1_000_000n, activationPoint: since(60_000n) }, 10_000_000n],
    ["linear, counted in slots", { cliff: 20_000_000n, periods: 10, second: 50n, reduction: 1_000_000n, activationType: 0, activationPoint: 300n }, 16_000_000n],
    ["exponential by time", { feeMode: 1, cliff: 20_000_000n, periods: 5, second: 600n, reduction: 10n, activationPoint: since(1_200n) }, 19_960_020n],
    ["linear by price, unmoved", { feeMode: 3, cliff: 20_000_000n, periods: 10, second: byPrice(500n, 5_000n), reduction: 1_000_000n }, 20_000_000n],
    ["linear by price, below its start", { feeMode: 3, cliff: 20_000_000n, periods: 10, second: byPrice(500n, 5_000n), reduction: 1_000_000n, init: 3n * Q }, 20_000_000n],
    // The root rose from 1.6 to 2, which is 2,500 bps, so five steps.
    ["linear by price, five steps up", { feeMode: 3, cliff: 20_000_000n, periods: 10, second: byPrice(500n, 5_000n), reduction: 1_000_000n, init: 8n * Q / 5n }, 15_000_000n],
    ["linear by price, expired", { feeMode: 3, cliff: 20_000_000n, periods: 10, second: byPrice(500n, 999n), reduction: 1_000_000n }, 10_000_000n],
    ["linear by price, in its last second", { feeMode: 3, cliff: 20_000_000n, periods: 10, second: byPrice(500n, 1_000n), reduction: 1_000_000n }, 20_000_000n],
    ["exponential by price", { feeMode: 4, cliff: 20_000_000n, periods: 10, second: byPrice(1_250n, 5_000n), reduction: 10n, init: 8n * Q / 5n }, 19_960_020n],
    // (20,000 x 10) squared, times 5,000, over 1e11, rounded up.
    ["volatility on top", { dynamic: [1, 10, 5_000, 20_000n] }, 10_002_000n],
    ["volatility rounded up", { dynamic: [1, 1, 1, 1n] }, 10_000_001n],
    ["volatility while the dynamic fee is off", { dynamic: [0, 10, 5_000, 20_000n] }, 10_000_000n],
    ["the older cap of a half", { feeVersion: 0, cliff: 900_000_000n }, 500_000_000n],
    ["the newer cap", { cliff: 400_000_000n, dynamic: [1, 1_000, 4_000_000_000, 10_000_000n] }, 990_000_000n],
  ];
  for (const [label, damm, numerator] of cases) {
    const view = await detailOf(cluster({}, damm));
    assert.deepEqual([open(view.buy).venueFee.numerator, open(view.sell).venueFee.numerator], [numerator, numerator], label);
  }
});

test("chosen sizes are answered in order, and a size that cannot trade says why", async () => {
  const reasons = (side: BagsMarketSide) => open(side).trades.map(trade => trade.status === "quoted" ? "quoted" : trade.reason);
  const sizes = { buy: [1n, 5n, 6n, 1_000n, U64], sell: [1n, U64] };
  const view = await detailOf(cluster({}, {}), { tradeSizes: sizes });
  assert.deepEqual(reasons(view.buy), ["zero-output", "zero-output", "quoted", "quoted", "overflow"]);
  assert.deepEqual(reasons(view.sell), ["quoted", "overflow"]);

  // A narrow range ends at the roots 1.5 and 2.5. A net 6e12 of quote, or 2e12 of the asset, moves the price there.
  const narrow = { min: 3n * Q / 2n, max: 5n * Q / 2n, liquidity: 12_000_000_000_000n * Q, a: 1_200_000_000_000n, b: 6_000_000_000_000n };
  const ranged = await detailOf(cluster({}, narrow), { tradeSizes: { buy: [6_060_606_060_607n, 6_060_606_060_608n], sell: [2_000_000_000_000n, 2_000_000_000_001n] } });
  assert.deepEqual(reasons(ranged.buy), ["quoted", "exceeds-range"]);
  assert.deepEqual(reasons(ranged.sell), ["quoted", "exceeds-range"]);
  assert.deepEqual([open(ranged.buy).maximumAmountIn, open(ranged.sell).maximumAmountIn], [6_060_606_060_607n, 2_000_000_000_000n]);
  // A reserve that cannot pay what the price promises ends the side earlier.
  const thin = await detailOf(cluster({}, { a: 100n, b: 1_000n }), { tradeSizes: { buy: [1_000_000n], sell: [1_000_000n] } });
  assert.deepEqual([reasons(thin.buy), reasons(thin.sell)], [["exceeds-reserve"], ["exceeds-reserve"]]);
});

test("a migration target Bark does not know is unreadable, and DAMM v1 stays unread", async () => {
  for (const change of [{ migrationOption: 2 }, { migrationOption: 1, feeOption: 7 }, { migrationOption: 1, feeOption: 255 }]) {
    refused(await refresh(cluster(change)), "unreadable", "config", JSON.stringify(change));
  }
  const old = cluster({ ...MIGRATED, migrationOption: 0 });
  const view = await detailOf(old);
  assert.deepEqual([view.venue, view.phase, view.price, view.buy], ["meteora-dbc", "migrated", null, { state: "closed", reason: "migrated" }]);
  assert.equal(old.calls.at(-1)?.length, 7);
});

test("a config that now names another successor is refused", async () => {
  const chain = cluster();
  const { feed } = feedOn(chain);
  live(await feed.refresh());
  chain.showCurve({ ...MIGRATED, feeOption: 3 });
  chain.showDamm();
  refused(await feed.refresh(), "mismatch", "config");
});

test("a graduated view is frozen all the way down", async () => {
  const visit = (value: unknown): void => {
    if (typeof value !== "object" || value === null) return;
    assert.ok(Object.isFrozen(value));
    Object.values(value).forEach(visit);
  };
  visit(await detailOf(cluster({}, {})));
});

/** A small deterministic generator, so that a failure repeats. */
function randomFrom(seed: number): (low: bigint, high: bigint) => bigint {
  let state = seed >>> 0;
  return (low, high) => {
    let value = 0n;
    for (let i = 0; i < 5; i += 1) {
      state = Math.imul(state ^ state >>> 15, 0x2c1b3c6d) + 0x9e3779b9 >>> 0;
      value = value << 32n | BigInt(state);
    }
    return low + value % (high - low + 1n);
  };
}

test("limits, order and value hold on pools of many shapes", async () => {
  const random = randomFrom(20_261_230);
  const pick = (values: readonly number[]): number => values[Number(random(0n, BigInt(values.length - 1)))] ?? 0;
  const tooLarge = ["overflow", "exceeds-range", "exceeds-reserve"];
  let sides = 0;
  for (let round = 0; round < 60; round += 1) {
    const mode = pick([0, 1, 2]);
    // The root is between 2^-16 and 2^16. The reserves are those of a full-range position there.
    const sqrtPrice = random(1n << 48n, 1n << 80n);
    const liquidity = random(1n << 84n, 1n << 105n);
    const a = liquidity * (HIGHEST - sqrtPrice) / (HIGHEST * sqrtPrice) + 1n;
    const b = (liquidity * (sqrtPrice - LOWEST) >> 128n) + 1n;
    const fee = pick([0, 0, 1, 250, 9_999]);
    const damm: Partial<Damm> = {
      mode, sqrtPrice, liquidity, a, b, init: sqrtPrice, feeVersion: pick([0, 1]), cliff: random(0n, 990_000_000n), protocolPercent: pick([0, 20, 100]),
      ...(mode === 2 ? { min: 0n, max: U128 } : {}),
    };
    const chain = cluster({ poolType: fee === 0 ? 0 : 1 }, damm);
    if (fee > 0) chain.showMint(transferFees(fee, fee, 0n, pick([0, 1]) === 0 ? U64 : random(1n, 1n << 40n)));
    const label = JSON.stringify({ round, ...damm, fee }, (_name, value: unknown) => typeof value === "bigint" ? String(value) : value);
    const shown = await detailOf(chain);
    const { numerator, denominator } = shown.price ?? assert.fail(label);

    for (const side of ["buy", "sell"] as const) {
      const found = shown[side];
      if (found.state !== "open") {
        assert.deepEqual(found, { state: "closed", reason: "no-liquidity" }, label);
        continue;
      }
      sides += 1;
      const { minimumAmountIn: low, maximumAmountIn: high } = found;
      const inside = Array.from({ length: 6 }, () => random(low, high));
      const ladder = [low - 1n, low, ...inside, high, high + 1n].filter(size => size > 0n && size <= U64)
        .sort((left, right) => left < right ? -1 : 1).filter((size, index, all) => size !== all[index - 1]);
      const { trades } = open((await detailOf(chain, { tradeSizes: { [side]: ladder } }))[side]);
      let previous = 0n;
      for (const trade of trades) {
        if (trade.status === "refused") {
          assert.ok(trade.amountIn < low ? trade.reason === "zero-output" : trade.amountIn > high && tooLarge.includes(trade.reason), label);
          continue;
        }
        assert.ok(trade.amountIn >= low && trade.amountIn <= high, label);
        assert.ok(trade.amountOut >= previous && trade.amountOut > 0n, label);
        previous = trade.amountOut;
        assert.ok(trade.amountOut <= (side === "buy" ? a : b), label);
        // Never better than the price, and the fees only add to the cost.
        const [worth, paid] = side === "buy"
          ? [trade.amountOut * numerator, trade.amountIn * denominator] : [trade.amountOut * denominator, trade.amountIn * numerator];
        assert.ok(worth <= paid, label);
        assert.ok(trade.priceImpactBps >= 0n && trade.totalCostBps >= trade.priceImpactBps - 1n && trade.totalCostBps <= 10_000n, label);
        assert.equal(trade.venueFee.protocol + trade.venueFee.trading, trade.venueFee.total, label);
        assert.equal(fee === 0, trade.assetTransferFee === 0n, label);
      }
      assert.equal(previous, found.maximumAmountOut, label);
    }
  }
  assert.ok(sides >= 100, "only " + sides + " sides were open");
});

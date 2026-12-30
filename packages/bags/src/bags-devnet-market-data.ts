import {
  ByteReader, decodeTokenAccount, isReadRecord, readProgramAccountData, readToken2022Mint, SPL_TOKEN_PROGRAM,
  TOKEN_2022_MINT_BASE_LENGTH, TOKEN_2022_PROGRAM, token2022TransferFeeAt, TOKEN_ACCOUNT_MIN_LENGTH, formatAmount,
  type RpcAccountInfo, type SolanaRpc, type Token2022Mint,
} from "@bark/solana";
import { summarizeDbcQuoteMatrix } from "./dbc-quote-matrix.js";
import {
  DBC_FEE_DENOMINATOR, isAddress, matchesPool, METEORA_DBC_PROGRAM_ID, priceDbcSnapshot, snapshotDbcPricing,
  type DbcBoundMarket, type DbcFeeSplit, type DbcNetwork, type DbcQuote, type DbcQuoteErrorCode, type DbcQuoteRequest,
} from "./dbc-quote.js";
import {
  ACCOUNT_DISCRIMINATORS, ACCOUNT_SIZES, decodeDbcPoolConfig, decodeDbcQuotePool, type DbcPoolConfig, type DbcQuotePool,
} from "./index.js";

/**
 * Marketplace detail of one bags.fm asset on devnet or localnet. It gives the current price, what the curve can still
 * take, whether the asset can be bought or sold, and the cost of several trade sizes. Read-only: the injected port
 * has two reads. There is no key, signature, transaction, environment read or default endpoint.
 *
 * One refresh:
 *   1. The genesis hash, every time. No account is asked for until it is devnet's. A local validator's own
 *      hash is admitted too, on a loopback host only.
 *   2. The first time: the pool, then its config. The pool must hold the asked mint. The pool and both vaults must
 *      be the DBC program's own addresses for that config and those two mints, so a look-alike account is refused.
 *   3. The pool, config, both mints, both vaults and the Clock in one read. So every value holds at one slot, and
 *      the fee schedule, activation and transfer fee use that bank's own slot, time and epoch.
 *
 * What it says, and what it does not:
 *   - Data that is stale, missing, unreadable or contradictory makes the whole asset "unavailable", with the reason
 *     and the account. No price or amount is shown then, only when the asset was last observed.
 *   - A side is "open" when the curve quote takes some amount now, "closed" when the chain says it takes none, and
 *     "unknown" when Bark cannot tell. Unknown is never shown as closed or open.
 *   - Every amount is an exact bigint in base units, and every estimate is quoteDbcExactIn's own arithmetic on this
 *     snapshot. Another trade can move the price first, so an estimate is not an offer.
 *   - Bark charges nothing. The venue's fee is shown apart from the price impact, never inside it.
 *   - "Open" is about the venue. It is not a safety verdict, and it does not cover one wallet's own token account.
 *   - A migrated pool trades on Meteora DAMM v2. Its curve price is then history, so no price is shown for it.
 *
 * The feed keeps the last result of one public pool in memory, and nothing about a viewer. The host decides when to
 * refresh; there is no polling timer.
 */

/** The two reads the feed needs. `SolanaRpc` has them; `host` is only used to recognise a local validator. */
export type BagsMarketReads = Pick<SolanaRpc, "host" | "getGenesisHash" | "getMultipleAccountsAt">;

export interface BagsMarketAsset {
  readonly baseMint: string;
  /** The DBC virtual pool the asset launched on. */
  readonly pool: string;
}

export interface BagsMarketFeedOptions {
  readonly reads: BagsMarketReads;
  readonly asset: BagsMarketAsset;
  /** Default "confirmed". */
  readonly commitment?: "confirmed" | "finalized";
  /**
   * Exact amounts to estimate, strictly rising: quote base units for a buy, base units of the asset for a sell.
   * A side without a list gets fixed shares of what the curve can take now, up to all of it.
   */
  readonly tradeSizes?: { readonly buy?: readonly bigint[]; readonly sell?: readonly bigint[] };
  /** Age at which a detail turns stale, milliseconds. Default 30000. */
  readonly maxAgeMs?: number;
  /** How far the bank's clock may trail the local clock, milliseconds. Default 120000. */
  readonly maxBankLagMs?: number;
  /** Deadline for a whole refresh, milliseconds. Default 30000. */
  readonly timeoutMs?: number;
  /** Unix time in milliseconds. Default `Date.now`. */
  readonly now?: () => number;
}

export type BagsMarketAccount =
  | "pool" | "config" | "base-mint" | "quote-mint" | "base-vault" | "quote-vault" | "clock";

export type BagsMarketUnavailableReason =
  /** No refresh has finished yet. */
  | "not-read"
  /** The port failed, was too slow or gave a malformed reply. */
  | "read-failed"
  /** The endpoint is neither devnet nor a local validator. */
  | "wrong-cluster"
  /** The node's bank is older than one this feed already used. */
  | "node-behind"
  /** The last read is too old, or its bank already trailed the local clock. */
  | "stale"
  | "missing"
  /** An account belongs to another program, pool or mint, or contradicts the others. */
  | "mismatch"
  /** An account is not in a layout or a mode this module knows, or a vault is not usable. */
  | "unreadable";

export interface BagsMarketUnavailable extends BagsMarketAsset {
  readonly status: "unavailable";
  readonly reason: BagsMarketUnavailableReason;
  /** Which account the reason is about; null when it is about the read itself. */
  readonly account: BagsMarketAccount | null;
  /** When the asset was last observed. Its values are left out: they are not current. */
  readonly lastObserved: { readonly slot: number; readonly observedAt: string } | null;
}

/** "curve-complete": the curve is full and waits for its migration. "migrated": the asset left this curve. */
export type BagsMarketPhase = "not-activated" | "trading" | "curve-complete" | "migrated";

export interface BagsMarketPrice {
  /** Quote base units per base unit of the asset: exactly numerator / denominator, before any fee. */
  readonly numerator: bigint;
  readonly denominator: bigint;
  /** Whole quote tokens per whole token of the asset, rounded down: 12 significant digits, or all whole ones. */
  readonly text: string;
}

export type BagsTradeEstimate =
  | {
    readonly status: "quoted";
    readonly amountIn: bigint;
    /** What the trader receives, after the venue fee. */
    readonly amountOut: bigint;
    /** How much worse than the price the curve alone fills this size, in basis points rounded up. No fee in it. */
    readonly priceImpactBps: bigint;
    /** The same with the venue fee included. */
    readonly totalCostBps: bigint;
    readonly venueFee: Pick<DbcFeeSplit, "token" | "total" | "protocol" | "trading">;
    readonly barkFee: 0n;
  }
  /** `reason` is the quote's own refusal: for example "exceeds-curve", or "zero-output" for a size too small. */
  | { readonly status: "refused"; readonly amountIn: bigint; readonly reason: DbcQuoteErrorCode };

export type BagsMarketClosedReason =
  | Exclude<BagsMarketPhase, "trading">
  /** The curve takes no amount on this side: for example nothing has been bought yet, so nothing can be sold back. */
  | "no-liquidity";

export type BagsMarketUnknownReason =
  /** The mint has a freeze authority or an extension that DBC does not give its mints, so a holder may be stopped. */
  | "token-controls"
  /** The quote does not price this pool: the code says why. */
  | DbcQuoteErrorCode;

export type BagsMarketSide =
  | {
    readonly state: "open";
    /** The smallest and the largest exact amount in that the curve quotes now. */
    readonly minimumAmountIn: bigint;
    readonly maximumAmountIn: bigint;
    /** What the largest amount in pays out after the venue fee: the liquidity a trader can reach. */
    readonly maximumAmountOut: bigint;
    /** The venue's fee rate now: numerator / denominator of `token`. */
    readonly venueFee: { readonly token: DbcFeeSplit["token"]; readonly numerator: bigint; readonly denominator: bigint };
    readonly trades: readonly BagsTradeEstimate[];
  }
  | { readonly state: "closed"; readonly reason: BagsMarketClosedReason }
  | { readonly state: "unknown"; readonly reason: BagsMarketUnknownReason };

export interface BagsMarketDetail extends BagsMarketAsset {
  readonly status: "live";
  readonly venue: "meteora-dbc";
  readonly network: DbcNetwork;
  readonly genesisHash: string;
  readonly config: string;
  readonly quoteMint: string;
  readonly decimals: { readonly base: number; readonly quote: number };
  /** The one slot every value holds at. */
  readonly slot: number;
  readonly commitment: "confirmed" | "finalized";
  /** Local time just before the read. */
  readonly observedAt: string;
  /** The bank's own clock. */
  readonly bankTime: string;
  readonly phase: BagsMarketPhase;
  /** Null once the pool has migrated. */
  readonly price: BagsMarketPrice | null;
  /**
   * The pool's own reserves. The base reserve also holds the tokens kept for the migration, so what a trader can
   * reach is each side's `maximumAmountOut`. The curve completes when quoteReserve reaches the threshold.
   */
  readonly reserves: { readonly base: bigint; readonly quote: bigint; readonly migrationQuoteThreshold: bigint };
  readonly buy: BagsMarketSide;
  readonly sell: BagsMarketSide;
  readonly barkFeeBps: 0;
}

export type BagsMarketView = BagsMarketDetail | BagsMarketUnavailable;

export interface BagsMarketFeed {
  /** The asset as it stands now. It never calls the network, and it turns a detail stale by its age. */
  read(): BagsMarketView;
  /**
   * Read the chain once and return read(). Overlapping calls share one round. A failed read is a view, not an
   * exception; it rejects only when `now` gives no valid time.
   */
  refresh(): Promise<BagsMarketView>;
}

/** The most trade sizes one side estimates. */
export const BAGS_MARKET_MAX_TRADE_SIZES = 16;
/** Without a list: shares of the largest amount the curve takes, in basis points. */
const DEFAULT_SHARES_BPS = [10n, 100n, 500n, 1_000n, 2_500n, 10_000n] as const;

const DEVNET_GENESIS = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
/** Mainnet and testnet: never a local validator, whatever the host says. */
const REFUSED_GENESIS: readonly string[] = [
  "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d", "4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY",
];
const LOOPBACK_HOST = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/;

const CLOCK_SYSVAR = "SysvarC1ock11111111111111111111111111111111";
const SYSVAR_OWNER = "Sysvar1111111111111111111111111111111111111";
/** slot u64, epoch_start_timestamp i64, epoch u64, leader_schedule_epoch u64, unix_timestamp i64. */
const CLOCK_LENGTH = 40;
/** The program address that owns every DBC vault: seed "pool_authority". index.ts pins it for migrations too. */
const POOL_AUTHORITY = "FhVo3mqL8PW5pH5U2CN4XE33DokiyZnUwuGpH2hmHLuM";
/** Token programs by pool_type and quote_token_flag. */
const TOKEN_PROGRAMS: readonly string[] = [SPL_TOKEN_PROGRAM.toBase58(), TOKEN_2022_PROGRAM.toBase58()];
const VAULT_STATUS_OFFSET = 108;
const VAULT_USABLE = 1;
/** Base64 characters read per account. The accounts here are small; only free-form token metadata can grow. */
const MAX_PAYLOAD = 65_536;
/** What a mint that DBC creates can carry. Anything else could stop a transfer. */
const DBC_MINT_EXTENSIONS: readonly (string | null)[] = ["TransferFeeConfig", "MetadataPointer", "TokenMetadata"];

const U64_MAX = 0xffff_ffff_ffff_ffffn;
const Q128 = 1n << 128n;
const BPS = 10_000n;
const PRICE_DIGITS = 12;
/** Largest Unix millisecond a JavaScript date can hold. */
const MAX_MILLISECONDS = 8_640_000_000_000_000;

/** The amount is larger than the curve, a reserve or a u64 takes. Every larger amount is refused too. */
const TOO_LARGE: readonly string[] = ["exceeds-curve", "exceeds-reserve", "overflow"] satisfies DbcQuoteErrorCode[];
const TOO_SMALL: readonly string[] = ["zero-amount", "zero-output"] satisfies DbcQuoteErrorCode[];
/**
 * The pool and its config cannot both be right, so neither is shown. It is only asked while the curve can still trade.
 * Some completed and migrated devnet pools are priced past migration_sqrt_price, which is no contradiction.
 */
const CONTRADICTION: readonly string[] =
  ["invalid-pool", "config-mismatch", "unknown-config", "unknown-curve"] satisfies DbcQuoteErrorCode[];

/** Ends a round. The view shows the reason and the account. */
class Refusal extends Error {
  constructor(readonly reason: BagsMarketUnavailableReason, readonly account: BagsMarketAccount | null = null) {
    super(reason);
  }
}

type Account = RpcAccountInfo | null | undefined;
/** The addresses of one market. They never change, so they are proven once per cluster. */
type Addresses = Omit<DbcBoundMarket, "programId">;
type Pricing = Omit<DbcQuoteRequest, "side" | "amountIn">;

/** `data` is only read inside, so whatever a reader throws means that this account is unreadable. */
function readable<T>(name: BagsMarketAccount, read: () => T): T {
  try { return read(); } catch { throw new Refusal("unreadable", name); }
}

function bytesOf(
  account: Account, name: BagsMarketAccount, program: string, size: (length: number) => boolean, discriminator?: string,
): Uint8Array {
  if (account === null || account === undefined) throw new Refusal("missing", name);
  if (account.owner !== program) throw new Refusal("mismatch", name);
  return readable(name, () => {
    if (account.data[0].length > MAX_PAYLOAD) throw new RangeError("the account is too large");
    return readProgramAccountData(account, { program, name, size, ...(discriminator === undefined ? {} : { discriminator }) });
  });
}

function readPool(account: Account): DbcQuotePool {
  const data = bytesOf(account, "pool", METEORA_DBC_PROGRAM_ID,
    length => length === ACCOUNT_SIZES.virtualPool, ACCOUNT_DISCRIMINATORS.virtualPool);
  return readable("pool", () => decodeDbcQuotePool(data));
}

function readConfig(account: Account, address: string): DbcPoolConfig {
  const data = bytesOf(account, "config", METEORA_DBC_PROGRAM_ID,
    length => length === ACCOUNT_SIZES.poolConfig, ACCOUNT_DISCRIMINATORS.poolConfig);
  return readable("config", () => decodeDbcPoolConfig(address, data));
}

/** The token program a pool_type or quote_token_flag names. */
function tokenProgram(flag: number, name: "pool" | "config"): string {
  const program = TOKEN_PROGRAMS[flag];
  if (program === undefined) throw new Refusal("unreadable", name);
  return program;
}

/** The classic program's accounts have one length. Token-2022 accounts can carry extensions after it. */
const tokenSize = (program: string, base: number) => (length: number): boolean =>
  program === TOKEN_PROGRAMS[0] ? length === base : length >= base;

function readMint(account: Account, name: "base-mint" | "quote-mint", program: string): Token2022Mint {
  const data = bytesOf(account, name, program, tokenSize(program, TOKEN_2022_MINT_BASE_LENGTH));
  return readable(name, () => readToken2022Mint(data));
}

/** The vault's balance, once it is an initialized, unfrozen account of this mint under the program's authority. */
function readVault(account: Account, name: "base-vault" | "quote-vault", address: string, mint: string, program: string): bigint {
  const data = bytesOf(account, name, program, tokenSize(program, TOKEN_ACCOUNT_MIN_LENGTH));
  if (data[VAULT_STATUS_OFFSET] !== VAULT_USABLE) throw new Refusal("unreadable", name);
  const vault = readable(name, () => decodeTokenAccount(address, data));
  if (!vault.mint.equals(mint) || !vault.owner.equals(POOL_AUTHORITY)) throw new Refusal("mismatch", name);
  return vault.amount;
}

/** The bank's clock. A clock of another slot does not belong to this read. */
function readClock(account: Account, slot: number): { slot: bigint; epoch: bigint; unixTimestamp: bigint } {
  const reader = new ByteReader(bytesOf(account, "clock", SYSVAR_OWNER, length => length === CLOCK_LENGTH));
  const clockSlot = reader.u64();
  reader.i64();
  const epoch = reader.u64();
  reader.u64();
  const unixTimestamp = reader.i64();
  if (clockSlot !== BigInt(slot)) throw new Refusal("mismatch", "clock");
  if (unixTimestamp <= 0n || unixTimestamp > BigInt(MAX_MILLISECONDS / 1_000)) throw new Refusal("unreadable", "clock");
  return { slot: clockSlot, epoch, unixTimestamp };
}

/** The cluster behind the endpoint. The hash decides; a host name alone proves nothing. */
function admitted(genesis: unknown, host: string | null): { network: DbcNetwork; genesisHash: string } {
  if (genesis === DEVNET_GENESIS) return { network: "devnet", genesisHash: DEVNET_GENESIS };
  if (isAddress(genesis) && !REFUSED_GENESIS.includes(genesis) && typeof host === "string" && LOOPBACK_HOST.test(host)) {
    return { network: "localnet", genesisHash: genesis };
  }
  throw new Refusal("wrong-cluster");
}

/** The last value from `low` up to `high` that holds. `low` must hold, `high` must not, and it flips only once. */
function lastHolding(low: bigint, high: bigint, holds: (value: bigint) => boolean): bigint {
  while (high - low > 1n) {
    const middle = (low + high) / 2n;
    if (holds(middle)) low = middle;
    else high = middle;
  }
  return low;
}

const ceilDiv = (numerator: bigint, denominator: bigint): bigint => (numerator + denominator - 1n) / denominator;

/**
 * 10,000 x (1 - curveAmountOut / (curveAmountIn x spot)), rounded up: what the curve alone costs. Neither amount
 * has the fee in it, whichever token it is paid in. The curve never pays more than the spot rate, so this is never negative.
 */
function curveImpactBps(quote: DbcQuote, sqrtPrice: bigint): bigint {
  const spot = sqrtPrice * sqrtPrice;
  const [perIn, perOut] = quote.side === "buy" ? [Q128, spot] : [spot, Q128];
  const ideal = quote.curveAmountIn * perIn;
  return ceilDiv(BPS * (ideal - quote.curveAmountOut * perOut), ideal);
}

function estimates(pricing: Pricing, side: "buy" | "sell", ladder: readonly bigint[]): BagsTradeEstimate[] {
  const result = summarizeDbcQuoteMatrix({ quote: { ...pricing, side }, ladder });
  if (!result.ok) throw new Error("trade sizes were not checked: " + result.error.code);
  return result.matrix.steps.map((step): BagsTradeEstimate => {
    if (!step.ok) return { status: "refused", amountIn: step.amountIn, reason: step.error.code };
    const { amountIn, amountOut, fee } = step.quote;
    return {
      status: "quoted", amountIn, amountOut,
      priceImpactBps: curveImpactBps(step.quote, pricing.pool.sqrtPrice),
      totalCostBps: step.priceImpactBps,
      venueFee: { token: fee.token, total: fee.total, protocol: fee.protocol, trading: fee.trading },
      barkFee: 0n,
    };
  });
}

/**
 * One side of the market. Its limits come from the quote itself: the output never falls as the amount in grows, so the
 * refused amounts are one range below the smallest quoted amount and one above the largest.
 */
function sideOf(
  pricing: Pricing, side: "buy" | "sell", phase: BagsMarketPhase, controlled: boolean, sizes: readonly bigint[] | undefined,
): BagsMarketSide {
  if (phase === "curve-complete" || phase === "migrated") return { state: "closed", reason: phase };
  const detached = snapshotDbcPricing(pricing);
  const quote = (amountIn: bigint) => priceDbcSnapshot({ ...detached, side, amountIn });
  const probe = quote(1n);
  if (!probe.ok && CONTRADICTION.includes(probe.error.code)) {
    throw new Refusal("mismatch", probe.error.code === "invalid-pool" ? "pool" : "config");
  }
  if (phase === "not-activated") return { state: "closed", reason: phase };
  if (controlled) return { state: "unknown", reason: "token-controls" };
  if (!probe.ok && !TOO_LARGE.includes(probe.error.code) && !TOO_SMALL.includes(probe.error.code)) {
    return { state: "unknown", reason: probe.error.code };
  }
  const maximumAmountIn = lastHolding(0n, U64_MAX + 1n, amount => {
    const result = quote(amount);
    return result.ok || !TOO_LARGE.includes(result.error.code);
  });
  const best = quote(maximumAmountIn);
  if (!best.ok) return { state: "closed", reason: "no-liquidity" };
  const minimumAmountIn = lastHolding(0n, maximumAmountIn, amount => !quote(amount).ok) + 1n;
  const shares = DEFAULT_SHARES_BPS.map(share => maximumAmountIn * share / BPS).filter(amount => amount >= minimumAmountIn);
  const { token, numerator } = best.quote.fee;
  return {
    state: "open", minimumAmountIn, maximumAmountIn, maximumAmountOut: best.quote.amountOut,
    venueFee: { token, numerator, denominator: DBC_FEE_DENOMINATOR },
    trades: estimates(pricing, side, sizes ?? shares),
  };
}

function phaseOf(pool: DbcQuotePool, config: DbcPoolConfig, clock: Pricing["clock"]): BagsMarketPhase {
  if (pool.isMigrated) return "migrated";
  if (pool.quoteReserve >= config.migrationQuoteThreshold) return "curve-complete";
  // An unknown activation_type is left to the quote, which refuses it by name.
  const point = config.activationType === 0 ? clock.slot : config.activationType === 1 ? clock.unixTimestamp : null;
  return point !== null && point < pool.activationPoint ? "not-activated" : "trading";
}

/** sqrt_price is a Q64.64 root, so the price is its square over 2^128. */
function priceOf(sqrtPrice: bigint, decimals: { base: number; quote: number }): BagsMarketPrice {
  const numerator = sqrtPrice * sqrtPrice;
  const top = numerator * 10n ** BigInt(decimals.base);
  const bottom = Q128 * 10n ** BigInt(decimals.quote);
  const enough = 10n ** BigInt(PRICE_DIGITS - 1);
  let places = 0;
  let scaled = top / bottom;
  while (scaled < enough) {
    places += 1;
    scaled = top * 10n ** BigInt(places) / bottom;
  }
  return { numerator, denominator: Q128, text: formatAmount(scaled, places) };
}

/** Whether something outside the curve could stop a holder's transfer. */
function hasControls(mint: Token2022Mint): boolean {
  return mint.freezeAuthority !== null || mint.extensions.some(extension => !DBC_MINT_EXTENSIONS.includes(extension.name));
}

function transferFee(mint: Token2022Mint, poolType: number, epoch: bigint): Pricing["baseTransferFee"] {
  if (poolType !== 1) return null;
  if (mint.transferFeeConfig === null) return "none";
  const { basisPoints, maximumFee } = token2022TransferFeeAt(mint.transferFeeConfig, epoch).current;
  return basisPoints > 0 && maximumFee > 0n ? "charged" : "none";
}

interface Observation {
  readonly network: DbcNetwork;
  readonly genesisHash: string;
  readonly slot: number;
  readonly commitment: "confirmed" | "finalized";
  readonly observedAt: string;
  readonly sizes: { readonly buy: readonly bigint[] | undefined; readonly sell: readonly bigint[] | undefined };
}

/** Check seven accounts of one slot against each other and describe the market they show. */
function detailOf(addresses: Addresses, accounts: readonly Account[], seen: Observation): BagsMarketDetail {
  const [poolAccount, configAccount, baseMintAccount, quoteMintAccount, baseVaultAccount, quoteVaultAccount, clockAccount] = accounts;
  const clock = readClock(clockAccount, seen.slot);
  const pool = readPool(poolAccount);
  if (pool.config !== addresses.config || pool.baseMint !== addresses.baseMint ||
      pool.baseVault !== addresses.baseVault || pool.quoteVault !== addresses.quoteVault) throw new Refusal("mismatch", "pool");
  if (pool.sqrtPrice === 0n) throw new Refusal("unreadable", "pool");
  const config = readConfig(configAccount, addresses.config);
  if (config.quoteMint !== addresses.quoteMint) throw new Refusal("mismatch", "config");

  const baseProgram = tokenProgram(pool.poolType, "pool");
  const quoteProgram = tokenProgram(config.quoteTokenFlag, "config");
  const baseMint = readMint(baseMintAccount, "base-mint", baseProgram);
  const quoteMint = readMint(quoteMintAccount, "quote-mint", quoteProgram);
  if (baseMint.decimals !== config.tokenDecimal) throw new Refusal("mismatch", "base-mint");
  const baseHeld = readVault(baseVaultAccount, "base-vault", addresses.baseVault, addresses.baseMint, baseProgram);
  const quoteHeld = readVault(quoteVaultAccount, "quote-vault", addresses.quoteVault, addresses.quoteMint, quoteProgram);

  const phase = phaseOf(pool, config, clock);
  // Until the curve completes, each vault holds at least its reserve: unclaimed fees come on top. Afterwards the surplus is withdrawn.
  if (phase === "trading" || phase === "not-activated") {
    if (baseHeld < pool.baseReserve) throw new Refusal("mismatch", "base-vault");
    if (quoteHeld < pool.quoteReserve) throw new Refusal("mismatch", "quote-vault");
  }

  const pricing: Pricing = {
    pool, config, clock: { slot: clock.slot, unixTimestamp: clock.unixTimestamp },
    baseTransferFee: transferFee(baseMint, pool.poolType, clock.epoch),
  };
  const controlled = hasControls(baseMint);
  const decimals = { base: baseMint.decimals, quote: quoteMint.decimals };
  return {
    status: "live", venue: "meteora-dbc", network: seen.network, genesisHash: seen.genesisHash,
    baseMint: addresses.baseMint, pool: addresses.pool, config: addresses.config, quoteMint: addresses.quoteMint, decimals,
    slot: seen.slot, commitment: seen.commitment, observedAt: seen.observedAt,
    bankTime: new Date(Number(clock.unixTimestamp) * 1_000).toISOString(),
    phase,
    buy: sideOf(pricing, "buy", phase, controlled, seen.sizes.buy),
    sell: sideOf(pricing, "sell", phase, controlled, seen.sizes.sell),
    price: phase === "migrated" ? null : priceOf(pool.sqrtPrice, decimals),
    reserves: { base: pool.baseReserve, quote: pool.quoteReserve, migrationQuoteThreshold: config.migrationQuoteThreshold },
    barkFeeBps: 0,
  };
}

/** Freeze a value built here, so that readers can share it. */
function frozen<T>(value: T): T {
  if (typeof value === "object" && value !== null) {
    Object.freeze(value);
    for (const part of Object.values(value)) frozen(part);
  }
  return value;
}

function whole(name: string, value: number, low: number, high: number): number {
  if (!Number.isSafeInteger(value) || value < low || value > high) {
    throw new RangeError(name + " must be a whole number from " + low + " to " + high);
  }
  return value;
}

/** A private copy, so that a later change to the caller's array cannot reach a quote. */
function checkedSizes(side: "buy" | "sell", sizes: readonly bigint[] | undefined): readonly bigint[] | undefined {
  if (sizes === undefined) return undefined;
  const wrong = () => new RangeError(
    "tradeSizes." + side + " must be 1 to " + BAGS_MARKET_MAX_TRADE_SIZES + " rising u64 bigints above 0");
  if (!Array.isArray(sizes) || sizes.length === 0 || sizes.length > BAGS_MARKET_MAX_TRADE_SIZES) throw wrong();
  let previous = 0n;
  return [...sizes as readonly unknown[]].map(amount => {
    if (typeof amount !== "bigint" || amount <= previous || amount > U64_MAX) throw wrong();
    previous = amount;
    return amount;
  });
}

/** A feed for one asset. It throws on a malformed option; everything the chain says comes back as a view. */
export function createBagsMarketFeed(options: BagsMarketFeedOptions): BagsMarketFeed {
  const { reads, commitment = "confirmed", now = Date.now, tradeSizes } = options;
  const { baseMint, pool } = options.asset;
  if (!isAddress(baseMint) || !isAddress(pool)) throw new TypeError("the asset needs a base58 mint and pool address");
  if (commitment !== "confirmed" && commitment !== "finalized") throw new RangeError("commitment must be confirmed or finalized");
  const maxAgeMs = whole("maxAgeMs", options.maxAgeMs ?? 30_000, 1, 3_600_000);
  const maxBankLagMs = whole("maxBankLagMs", options.maxBankLagMs ?? 120_000, 1, 3_600_000);
  const timeoutMs = whole("timeoutMs", options.timeoutMs ?? 30_000, 1, 600_000);
  const sizes = { buy: checkedSizes("buy", tradeSizes?.buy), sell: checkedSizes("sell", tradeSizes?.sell) };

  let known: { readonly genesisHash: string; readonly addresses: Addresses } | null = null;
  let newest: { readonly genesisHash: string; readonly slot: number; readonly observedAt: string } | null = null;
  let latest: BagsMarketView = unavailable("not-read");
  let running: Promise<BagsMarketView> | null = null;

  function unavailable(reason: BagsMarketUnavailableReason, account: BagsMarketAccount | null = null): BagsMarketUnavailable {
    const lastObserved = newest === null ? null : { slot: newest.slot, observedAt: newest.observedAt };
    return frozen({ status: "unavailable", baseMint, pool, reason, account, lastObserved });
  }

  function read(): BagsMarketView {
    if (latest.status !== "live") return latest;
    const age = now() - Date.parse(latest.observedAt);
    // Written so that a local clock that went back, or is not a number, is not fresh.
    return age >= 0 && age <= maxAgeMs ? latest : unavailable("stale");
  }

  async function accountsAt(addresses: readonly string[]): Promise<{ slot: number; value: readonly Account[] }> {
    let reply: unknown;
    try { reply = await reads.getMultipleAccountsAt(addresses, commitment); } catch { throw new Refusal("read-failed"); }
    if (!isReadRecord(reply) || typeof reply.slot !== "number" || !Number.isSafeInteger(reply.slot) || reply.slot < 0 ||
        !Array.isArray(reply.value) || reply.value.length !== addresses.length) throw new Refusal("read-failed");
    return { slot: reply.slot, value: reply.value };
  }

  /** The market's addresses, proven from the pool and its config. */
  async function discover(): Promise<Addresses> {
    const found = readPool((await accountsAt([pool])).value[0]);
    if (found.baseMint !== baseMint) throw new Refusal("mismatch", "pool");
    const { quoteMint } = readConfig((await accountsAt([found.config])).value[0], found.config);
    const { config, baseVault, quoteVault } = found;
    const addresses = { pool, config, baseMint, quoteMint, baseVault, quoteVault };
    if (!matchesPool(addresses)) throw new Refusal("mismatch", "pool");
    return addresses;
  }

  async function observe(startedAt: number): Promise<{ detail: BagsMarketDetail; addresses: Addresses }> {
    let genesis: unknown;
    try { genesis = await reads.getGenesisHash(); } catch { throw new Refusal("read-failed"); }
    const { network, genesisHash } = admitted(genesis, reads.host);
    const addresses = known?.genesisHash === genesisHash ? known.addresses : await discover();
    const { slot, value } = await accountsAt([
      addresses.pool, addresses.config, addresses.baseMint, addresses.quoteMint, addresses.baseVault, addresses.quoteVault, CLOCK_SYSVAR,
    ]);
    const observedAt = new Date(startedAt).toISOString();
    const detail = frozen(detailOf(addresses, value, { network, genesisHash, slot, commitment, observedAt, sizes }));
    if (startedAt - Date.parse(detail.bankTime) > maxBankLagMs) throw new Refusal("stale", "clock");
    return { detail, addresses };
  }

  async function round(): Promise<BagsMarketView> {
    const startedAt = now();
    if (!(startedAt >= 0 && startedAt <= MAX_MILLISECONDS)) throw new RangeError("now() must return Unix time in milliseconds");
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => { reject(new Refusal("read-failed")); }, timeoutMs);
    });
    try {
      // Only this race's winner is kept, so a reply after the deadline changes nothing.
      const { detail, addresses } = await Promise.race([observe(startedAt), deadline]);
      const { genesisHash, slot, observedAt } = detail;
      known = { genesisHash, addresses };
      if (newest?.genesisHash === genesisHash && slot < newest.slot) {
        // A node that trails must not replace what a newer bank showed. That detail still turns stale by its age.
        if (read().status !== "live") latest = unavailable("node-behind");
      } else {
        newest = { genesisHash, slot, observedAt };
        latest = detail;
      }
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      // Prove the addresses again unless only the read failed: a reset local validator has other accounts.
      if (error.reason !== "read-failed") known = null;
      latest = unavailable(error.reason, error.account);
    } finally {
      clearTimeout(timer);
    }
    return read();
  }

  return Object.freeze({
    read,
    refresh(): Promise<BagsMarketView> {
      running ??= round().finally(() => { running = null; });
      return running;
    },
  });
}

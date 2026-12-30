import {
  ByteReader, decodeTokenAccount, isReadRecord, PublicKey, readProgramAccountData, readToken2022Mint, SPL_TOKEN_PROGRAM,
  TOKEN_2022_MINT_BASE_LENGTH, TOKEN_2022_PROGRAM, token2022TransferFeeAt, TOKEN_ACCOUNT_MIN_LENGTH, formatAmount,
  type RpcAccountInfo, type SolanaRpc, type Token2022Mint,
} from "@bark/solana";
import { summarizeDbcQuoteMatrix } from "./dbc-quote-matrix.js";
import {
  quoteSuccessor, successorAddresses, successorConfigOf, successorFeeNumerator, successorSpot,
  type DammV2QuoteErrorCode, type SpotPrice, type SuccessorAddresses, type TransferFee,
} from "./bags-graduated-market-data.js";
import {
  ceilDiv, DBC_FEE_DENOMINATOR, isAddress, matchesPool, METEORA_DBC_PROGRAM_ID, priceDbcSnapshot, snapshotDbcPricing,
  type DbcBoundMarket, type DbcFeeSplit, type DbcNetwork, type DbcQuoteErrorCode, type DbcQuoteRequest,
} from "./dbc-quote.js";
import {
  ACCOUNT_DISCRIMINATORS, ACCOUNT_SIZES, decodeDammV2QuotePool, decodeDbcPoolConfig, decodeDbcQuotePool,
  METEORA_DAMM_V2_PROGRAM_ID, type DammV2QuotePool, type DbcPoolConfig, type DbcQuotePool,
} from "./index.js";

/**
 * Marketplace detail of one bags.fm asset, on devnet or localnet, both before and after its graduation. It gives the
 * current price, what the venue can still take, whether the asset can be bought or sold, and the cost of several trade
 * sizes. Read-only: the injected port has two reads. There is no key, signature, transaction, environment read or
 * default endpoint.
 *
 * One refresh:
 *   1. The genesis hash, every time. No account is asked for until it is devnet's. A local validator's own
 *      hash is admitted too, on a loopback host only.
 *   2. The first time: the pool, then its config. The pool must hold the asked mint. The pool and both vaults must
 *      be the DBC program's own addresses for that config and those two mints, so a look-alike account is refused.
 *   3. The pool, config, both mints, both vaults and the Clock in one read. So every value holds at one slot, and
 *      the fee schedule, activation and transfer fee use that bank's own slot, time and epoch. For a curve
 *      that goes to DAMM v2, the read also has its successor's pool, config and two vaults.
 *
 * The graduation. A full curve migrates to one DAMM v2 pool. Its address follows from the curve's own config and the
 * two mints (bags-graduated-market-data.ts).
 *   - While the curve trades, only the curve counts.
 *   - From the moment it is full until the chain says the new pool was created, the asset is "unavailable" with the
 *     reason "migrating". Neither pool takes a trade then.
 *   - After that, only the successor counts. It must hold the same two mints, sit at its one address with its own
 *     vaults, and come from a config that only the DBC program can use. If it is missing or does not fit, the asset
 *     becomes "unavailable" too. The curve's last price is never shown in its place.
 *   - One reply shows both pools at one slot, so no value mixes them. A reply from an older bank than the last one used
 *     is ignored. So a node that trails cannot bring the curve back.
 *   - A curve that migrates to the deprecated DAMM v1 is "migrated": Bark does not follow it, and shows no price.
 *
 * What it says, and what it does not:
 *   - Data that is stale, missing, unreadable or contradictory makes the whole asset "unavailable", with the reason
 *     and the account. No price or amount is shown then, only when the asset was last observed.
 *   - A side is "open" when the venue's quote takes some amount now, "closed" when the chain says it takes none, and
 *     "unknown" when Bark cannot tell. Unknown is never shown as closed or open.
 *   - Every amount is an exact bigint in base units. An estimate is quoteDbcExactIn's own arithmetic on this snapshot.
 *     After the graduation it is DAMM v2's. Another trade can move the price first, so an estimate is not an offer.
 *   - Bark charges nothing. The venue's fee is shown apart from the price impact, never inside it.
 *   - "Open" is about the venue. It is not a safety verdict, and it does not cover one wallet's own token account.
 *   - The asset's own transfer fee is part of an estimate after the graduation. On the curve such an asset is
 *     "unknown".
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
   * A side without a list gets fixed shares of what the curve can take now, up to all of it. A successor pool takes
   * almost any amount, so there they are shares of its reserve of the token paid in.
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
  | "pool" | "config" | "base-mint" | "quote-mint" | "base-vault" | "quote-vault" | "clock"
  /** The DAMM v2 pool that the asset graduated to, its config and its vaults. */
  | "successor-pool" | "successor-config" | "successor-base-vault" | "successor-quote-vault";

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
  /** The curve is full and its DAMM v2 pool was not created yet. Neither takes a trade. */
  | "migrating"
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

/**
 * "graduated": the asset trades on its DAMM v2 successor, and every value is from that pool now. The last two are for a
 * curve that goes to the deprecated DAMM v1. "curve-complete": it is full and waits for its migration. "migrated": the
 * asset left this curve for a pool that Bark does not read.
 */
export type BagsMarketPhase = "not-activated" | "trading" | "graduated" | "curve-complete" | "migrated";

/** The Meteora DAMM v2 pool that a graduated asset trades on. */
export interface BagsMarketSuccessor {
  readonly pool: string;
  /** The DAMM v2 config the pool was created from. Only the DBC program can use it. */
  readonly config: string;
  /**
   * Meteora may also pause single actions of a pool. Bark cannot read that switch (frontier item F15). So an "open"
   * side is a quote on an enabled pool, and not proof that no action is paused.
   */
  readonly circuitBreaker: "not-read";
}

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
    /** What the trader receives, after every fee. */
    readonly amountOut: bigint;
    /** How much worse than the price the pool alone fills this size, in basis points rounded up. No fee in it. */
    readonly priceImpactBps: bigint;
    /** The same with the venue fee and the asset's own transfer fee included. */
    readonly totalCostBps: bigint;
    readonly venueFee: Pick<DbcFeeSplit, "token" | "total" | "protocol" | "trading">;
    readonly barkFee: 0n;
    /**
     * Only after the graduation: the asset's own Token-2022 transfer fee on this trade, in its base units. It
     * comes off what a sell sends in, or what a buy pays out.
     */
    readonly assetTransferFee?: bigint;
  }
  /** `reason` is the quote's own refusal: for example "exceeds-curve", or "zero-output" for a size too small. */
  | { readonly status: "refused"; readonly amountIn: bigint; readonly reason: DbcQuoteErrorCode | DammV2QuoteErrorCode };

export type BagsMarketClosedReason =
  | Exclude<BagsMarketPhase, "trading" | "graduated">
  /** The venue takes no amount on this side. For example, nothing has been bought yet, so nothing can be sold back. */
  | "no-liquidity"
  /** Meteora disabled the successor pool. */
  | "pool-disabled"
  /** The asset's own transfer fee takes the whole amount, so no trade pays out. */
  | "transfer-fee";

export type BagsMarketUnknownReason =
  /** The mint has a freeze authority or an extension that DBC does not give its mints, so a holder may be stopped. */
  | "token-controls"
  /** The quote does not price this pool: the code says why. */
  | DbcQuoteErrorCode | DammV2QuoteErrorCode;

export type BagsMarketSide =
  | {
    readonly state: "open";
    /** The smallest and the largest exact amount in that the venue quotes now. */
    readonly minimumAmountIn: bigint;
    readonly maximumAmountIn: bigint;
    /** What the largest amount in pays out after every fee: the liquidity a trader can reach. */
    readonly maximumAmountOut: bigint;
    /** The venue's fee rate now: numerator / denominator of `token`. */
    readonly venueFee: { readonly token: DbcFeeSplit["token"]; readonly numerator: bigint; readonly denominator: bigint };
    readonly trades: readonly BagsTradeEstimate[];
  }
  | { readonly state: "closed"; readonly reason: BagsMarketClosedReason }
  | { readonly state: "unknown"; readonly reason: BagsMarketUnknownReason };

export interface BagsMarketDetail extends BagsMarketAsset {
  readonly status: "live";
  /** Where the asset trades now: its curve, or the DAMM v2 pool in `successor`. */
  readonly venue: "meteora-dbc" | "meteora-damm-v2";
  readonly network: DbcNetwork;
  readonly genesisHash: string;
  /** The DBC config the asset launched with. */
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
  /** Only in the phase "graduated". */
  readonly successor?: BagsMarketSuccessor;
  /** Null when nothing can trade at a price that Bark reads: the asset left for DAMM v1, or its successor is empty. */
  readonly price: BagsMarketPrice | null;
  /**
   * The reserves of the pool that `venue` names. A curve's base reserve also holds the tokens kept for the migration, so
   * what a trader can reach is each side's `maximumAmountOut`. The curve completes when its quote reserve reaches the
   * threshold.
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
/** Without a list: shares of the largest amount the curve takes, or of the successor's reserve, in basis points. */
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
/** The same for every DAMM v2 vault. index.ts pins it for pool initializations too. */
const DAMM_POOL_AUTHORITY = "HLnpSz9h2S4hiLQ43rnSD9XkcUThA7B8hQMKmDaiTLcC";
/** A DAMM v2 Config: size, discriminator and who may create pools from it. */
const DAMM_CONFIG = { size: 328, discriminator: "9b0caae01efacc82", creatorAuthorityOffset: 40 } as const;
/** migration_progress once the successor pool exists. The program sets is_migrated in the same instruction. */
const CREATED_POOL = 3;
/** The DAMM v2 layout with both reserves in the pool account. */
const DAMM_LAYOUT = 1;
const LAST_COLLECT_FEE_MODE = 2;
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

/** The amount is larger than the curve, a price range, a reserve or a u64 takes. Every larger amount is refused too. */
const TOO_LARGE: readonly string[] =
  ["exceeds-curve", "exceeds-range", "exceeds-reserve", "overflow"] satisfies (DbcQuoteErrorCode | DammV2QuoteErrorCode)[];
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
interface Addresses extends Omit<DbcBoundMarket, "programId"> {
  /** Null for a curve that goes to DAMM v1. */
  readonly successor: SuccessorAddresses | null;
}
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

function readConfig(account: Account, address: string): DbcPoolConfig & { successorConfig: string | null } {
  const data = bytesOf(account, "config", METEORA_DBC_PROGRAM_ID,
    length => length === ACCOUNT_SIZES.poolConfig, ACCOUNT_DISCRIMINATORS.poolConfig);
  return readable("config", () => ({ ...decodeDbcPoolConfig(address, data), successorConfig: successorConfigOf(data) }));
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

type VaultName = "base-vault" | "quote-vault" | "successor-base-vault" | "successor-quote-vault";

/** The vault's balance, once it is an initialized, unfrozen account of this mint under the program's authority. */
function readVault(
  account: Account, name: VaultName, address: string, mint: string, program: string, authority = POOL_AUTHORITY,
): bigint {
  const data = bytesOf(account, name, program, tokenSize(program, TOKEN_ACCOUNT_MIN_LENGTH));
  if (data[VAULT_STATUS_OFFSET] !== VAULT_USABLE) throw new Refusal("unreadable", name);
  const vault = readable(name, () => decodeTokenAccount(address, data));
  if (!vault.mint.equals(mint) || !vault.owner.equals(authority)) throw new Refusal("mismatch", name);
  return vault.amount;
}

/** The successor pool, once its accounts prove that this curve migrated to it. */
function readSuccessor(
  accounts: readonly Account[], addresses: Addresses & { successor: SuccessorAddresses }, pool: DbcQuotePool, config: DbcPoolConfig,
): DammV2QuotePool {
  const [poolAccount, configAccount, baseVaultAccount, quoteVaultAccount] = accounts;
  const { successor, baseMint, quoteMint } = addresses;
  const data = bytesOf(poolAccount, "successor-pool", METEORA_DAMM_V2_PROGRAM_ID,
    length => length === ACCOUNT_SIZES.pool, ACCOUNT_DISCRIMINATORS.pool);
  const damm = readable("successor-pool", () => decodeDammV2QuotePool(data));
  if (damm.tokenAMint !== baseMint || damm.tokenBMint !== quoteMint ||
      damm.tokenAVault !== successor.baseVault || damm.tokenBVault !== successor.quoteVault ||
      damm.tokenAFlag !== pool.poolType || damm.tokenBFlag !== config.quoteTokenFlag) throw new Refusal("mismatch", "successor-pool");
  if (damm.layoutVersion !== DAMM_LAYOUT || damm.poolStatus.status !== "observed" || damm.collectFeeMode > LAST_COLLECT_FEE_MODE ||
      damm.sqrtPrice === 0n || damm.sqrtPrice < damm.sqrtMinPrice || damm.sqrtPrice > damm.sqrtMaxPrice) {
    throw new Refusal("unreadable", "successor-pool");
  }

  const dammConfig = bytesOf(configAccount, "successor-config", METEORA_DAMM_V2_PROGRAM_ID,
    length => length === DAMM_CONFIG.size, DAMM_CONFIG.discriminator);
  const at = DAMM_CONFIG.creatorAuthorityOffset;
  if (!new PublicKey(dammConfig.slice(at, at + 32)).equals(POOL_AUTHORITY)) throw new Refusal("mismatch", "successor-config");

  const baseHeld = readVault(baseVaultAccount, "successor-base-vault", successor.baseVault, baseMint,
    tokenProgram(damm.tokenAFlag, "pool"), DAMM_POOL_AUTHORITY);
  const quoteHeld = readVault(quoteVaultAccount, "successor-quote-vault", successor.quoteVault, quoteMint,
    tokenProgram(damm.tokenBFlag, "config"), DAMM_POOL_AUTHORITY);
  // Unclaimed fees and rewards come on top of the reserves.
  if (baseHeld < damm.tokenAAmount) throw new Refusal("mismatch", "successor-base-vault");
  if (quoteHeld < damm.tokenBAmount) throw new Refusal("mismatch", "successor-quote-vault");
  return damm;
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

/**
 * The smallest and the largest amount that a quote takes. The largest one's quote too. Null when it takes none. The
 * output never falls as the amount in grows, so the refused amounts are one range below the smallest quoted amount and
 * one above the largest.
 */
function limitsOf<Q>(
  quote: (amountIn: bigint) => { readonly ok: true; readonly quote: Q } | { readonly ok: false; readonly error: { readonly code: string } },
): { readonly minimum: bigint; readonly maximum: bigint; readonly best: Q } | null {
  const maximum = lastHolding(0n, U64_MAX + 1n, amount => {
    const result = quote(amount);
    return result.ok || !TOO_LARGE.includes(result.error.code);
  });
  const best = quote(maximum);
  if (!best.ok) return null;
  return { minimum: lastHolding(0n, maximum, amount => !quote(amount).ok) + 1n, maximum, best: best.quote };
}

/**
 * 10,000 x (1 - amountOut / (amountIn x spot)), rounded up. Without a fee in either amount it is what the pool alone
 * costs. A pool never pays more than its spot rate, so this is never negative.
 */
function shortfallBps(side: "buy" | "sell", amountIn: bigint, amountOut: bigint, spot: SpotPrice): bigint {
  const [perIn, perOut] = side === "buy" ? [spot.denominator, spot.numerator] : [spot.numerator, spot.denominator];
  const ideal = amountIn * perIn;
  return ceilDiv(BPS * (ideal - amountOut * perOut), ideal);
}

/** A curve's sqrt_price is a Q64.64 root. The price is its square over 2^128. */
const curveSpot = (sqrtPrice: bigint): SpotPrice => ({ numerator: sqrtPrice * sqrtPrice, denominator: Q128 });

function estimates(pricing: Pricing, side: "buy" | "sell", ladder: readonly bigint[]): BagsTradeEstimate[] {
  const result = summarizeDbcQuoteMatrix({ quote: { ...pricing, side }, ladder });
  if (!result.ok) throw new Error("trade sizes were not checked: " + result.error.code);
  const spot = curveSpot(pricing.pool.sqrtPrice);
  return result.matrix.steps.map((step): BagsTradeEstimate => {
    if (!step.ok) return { status: "refused", amountIn: step.amountIn, reason: step.error.code };
    const { amountIn, amountOut, curveAmountIn, curveAmountOut, fee } = step.quote;
    return {
      status: "quoted", amountIn, amountOut,
      priceImpactBps: shortfallBps(side, curveAmountIn, curveAmountOut, spot),
      totalCostBps: step.priceImpactBps,
      venueFee: { token: fee.token, total: fee.total, protocol: fee.protocol, trading: fee.trading },
      barkFee: 0n,
    };
  });
}

/** One side of the curve. */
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
  const limits = limitsOf(quote);
  if (limits === null) return { state: "closed", reason: "no-liquidity" };
  const { minimum, maximum, best } = limits;
  const shares = DEFAULT_SHARES_BPS.map(share => maximum * share / BPS).filter(amount => amount >= minimum);
  const { token, numerator } = best.fee;
  return {
    state: "open", minimumAmountIn: minimum, maximumAmountIn: maximum, maximumAmountOut: best.amountOut,
    venueFee: { token, numerator, denominator: DBC_FEE_DENOMINATOR },
    trades: estimates(pricing, side, sizes ?? shares),
  };
}

/** Both sides of the successor pool. */
function successorSides(
  pool: DammV2QuotePool, spot: SpotPrice | null, clock: Pricing["clock"], controlled: boolean, transferFee: TransferFee | null,
  sizes: Observation["sizes"],
): { buy: BagsMarketSide; sell: BagsMarketSide } {
  const both = (side: BagsMarketSide) => ({ buy: side, sell: side });
  if (pool.poolStatus.status !== "observed" || pool.poolStatus.value !== "enabled") return both({ state: "closed", reason: "pool-disabled" });
  if (pool.activationType > 1) return both({ state: "unknown", reason: "unknown-activation-type" });
  const point = pool.activationType === 0 ? clock.slot : clock.unixTimestamp;
  if (point < pool.activationPoint) return both({ state: "closed", reason: "not-activated" });
  if (spot === null) return both({ state: "closed", reason: "no-liquidity" });
  if (controlled) return both({ state: "unknown", reason: "token-controls" });
  // As on the curve: a Token-2022 quote mint can have a fee or a rule of its own that Bark does not price.
  if (pool.tokenBFlag !== 0) return both({ state: "unknown", reason: "unsupported-quote-token" });
  const numerator = successorFeeNumerator(pool, point);
  if (typeof numerator === "string") return both({ state: "unknown", reason: numerator });

  const sideOfSuccessor = (side: "buy" | "sell", reserveIn: bigint): BagsMarketSide => {
    const quote = (amountIn: bigint) => quoteSuccessor(pool, numerator, transferFee, side, amountIn);
    const limits = limitsOf(quote);
    if (limits === null) return { state: "closed", reason: transferFee?.basisPoints === Number(BPS) ? "transfer-fee" : "no-liquidity" };
    const { minimum, maximum, best } = limits;
    const shares = DEFAULT_SHARES_BPS.map(share => reserveIn * share / BPS).filter(amount => amount >= minimum && amount <= maximum);
    return {
      state: "open", minimumAmountIn: minimum, maximumAmountIn: maximum, maximumAmountOut: best.amountOut,
      venueFee: { token: best.venueFee.token, numerator, denominator: DBC_FEE_DENOMINATOR },
      trades: (sizes[side] ?? shares).map((amountIn): BagsTradeEstimate => {
        const result = quote(amountIn);
        if (!result.ok) return { status: "refused", amountIn, reason: result.error.code };
        const { amountOut, poolAmountIn, poolAmountOut, venueFee, assetTransferFee } = result.quote;
        return {
          status: "quoted", amountIn, amountOut,
          priceImpactBps: shortfallBps(side, poolAmountIn, poolAmountOut, spot),
          totalCostBps: shortfallBps(side, amountIn, amountOut, spot),
          venueFee, barkFee: 0n, assetTransferFee,
        };
      }),
    };
  };
  return { buy: sideOfSuccessor("buy", pool.tokenBAmount), sell: sideOfSuccessor("sell", pool.tokenAAmount) };
}

function phaseOf(pool: DbcQuotePool, config: DbcPoolConfig, clock: Pricing["clock"]): BagsMarketPhase {
  if (pool.isMigrated) return "migrated";
  if (pool.quoteReserve >= config.migrationQuoteThreshold) return "curve-complete";
  // An unknown activation_type is left to the quote, which refuses it by name.
  const point = config.activationType === 0 ? clock.slot : config.activationType === 1 ? clock.unixTimestamp : null;
  return point !== null && point < pool.activationPoint ? "not-activated" : "trading";
}

function priceOf({ numerator, denominator }: SpotPrice, decimals: { base: number; quote: number }): BagsMarketPrice {
  const top = numerator * 10n ** BigInt(decimals.base);
  const bottom = denominator * 10n ** BigInt(decimals.quote);
  const enough = 10n ** BigInt(PRICE_DIGITS - 1);
  let places = 0;
  let scaled = top / bottom;
  while (scaled < enough) {
    places += 1;
    scaled = top * 10n ** BigInt(places) / bottom;
  }
  return { numerator, denominator, text: formatAmount(scaled, places) };
}

/** Whether something outside the curve could stop a holder's transfer. */
function hasControls(mint: Token2022Mint): boolean {
  return mint.freezeAuthority !== null || mint.extensions.some(extension => !DBC_MINT_EXTENSIONS.includes(extension.name));
}

/** The fee that the asset's own mint takes from a transfer in this epoch, or null when it takes nothing. */
function transferFeeOf(mint: Token2022Mint, epoch: bigint): TransferFee | null {
  if (mint.transferFeeConfig === null) return null;
  const { basisPoints, maximumFee } = token2022TransferFeeAt(mint.transferFeeConfig, epoch).current;
  return basisPoints > 0 && maximumFee > 0n ? { basisPoints, maximumFee } : null;
}

interface Observation {
  readonly network: DbcNetwork;
  readonly genesisHash: string;
  readonly slot: number;
  readonly commitment: "confirmed" | "finalized";
  readonly observedAt: string;
  readonly sizes: { readonly buy: readonly bigint[] | undefined; readonly sell: readonly bigint[] | undefined };
}

/** Pool, config, both mints, both vaults and the Clock. The successor's four accounts come after them. */
const CURVE_ACCOUNTS = 7;

/** Check the accounts of one slot against each other. Then describe the market they show. */
function detailOf(addresses: Addresses, accounts: readonly Account[], seen: Observation): BagsMarketDetail {
  const [poolAccount, configAccount, baseMintAccount, quoteMintAccount, baseVaultAccount, quoteVaultAccount, clockAccount] = accounts;
  const clock = readClock(clockAccount, seen.slot);
  const pool = readPool(poolAccount);
  if (pool.config !== addresses.config || pool.baseMint !== addresses.baseMint ||
      pool.baseVault !== addresses.baseVault || pool.quoteVault !== addresses.quoteVault) throw new Refusal("mismatch", "pool");
  if (pool.sqrtPrice === 0n) throw new Refusal("unreadable", "pool");
  const config = readConfig(configAccount, addresses.config);
  const { successor } = addresses;
  if (config.quoteMint !== addresses.quoteMint || config.successorConfig !== (successor === null ? null : successor.config)) {
    throw new Refusal("mismatch", "config");
  }
  const graduated = pool.isMigrated && pool.migrationProgress === CREATED_POOL;
  if (successor !== null) {
    if (pool.migrationProgress > CREATED_POOL) throw new Refusal("unreadable", "pool");
    // Any other sign of a migration: the curve takes no trade any more, and no successor is proven yet.
    if (!graduated && (pool.isMigrated || pool.migrationProgress > 0 || pool.quoteReserve >= config.migrationQuoteThreshold)) {
      throw new Refusal("migrating", "pool");
    }
  }

  const baseProgram = tokenProgram(pool.poolType, "pool");
  const quoteProgram = tokenProgram(config.quoteTokenFlag, "config");
  const baseMint = readMint(baseMintAccount, "base-mint", baseProgram);
  const quoteMint = readMint(quoteMintAccount, "quote-mint", quoteProgram);
  if (baseMint.decimals !== config.tokenDecimal) throw new Refusal("mismatch", "base-mint");
  const decimals = { base: baseMint.decimals, quote: quoteMint.decimals };
  const controlled = hasControls(baseMint);
  const transferFee = transferFeeOf(baseMint, clock.epoch);
  const market = {
    status: "live", network: seen.network, genesisHash: seen.genesisHash,
    baseMint: addresses.baseMint, pool: addresses.pool, config: addresses.config, quoteMint: addresses.quoteMint, decimals,
    slot: seen.slot, commitment: seen.commitment, observedAt: seen.observedAt,
    bankTime: new Date(Number(clock.unixTimestamp) * 1_000).toISOString(),
    barkFeeBps: 0,
  } as const;

  if (successor !== null && graduated) {
    // The curve is history now. Its reserves, vaults and price say nothing about the asset today, so they are left out.
    const damm = readSuccessor(accounts.slice(CURVE_ACCOUNTS), { ...addresses, successor }, pool, config);
    const spot = successorSpot(damm);
    return {
      ...market, venue: "meteora-damm-v2", phase: "graduated",
      successor: { pool: successor.pool, config: successor.config, circuitBreaker: "not-read" },
      ...successorSides(damm, spot, clock, controlled, transferFee, seen.sizes),
      price: spot === null ? null : priceOf(spot, decimals),
      reserves: { base: damm.tokenAAmount, quote: damm.tokenBAmount, migrationQuoteThreshold: config.migrationQuoteThreshold },
    };
  }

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
    baseTransferFee: pool.poolType !== 1 ? null : transferFee === null ? "none" : "charged",
  };
  return {
    ...market, venue: "meteora-dbc", phase,
    buy: sideOf(pricing, "buy", phase, controlled, seen.sizes.buy),
    sell: sideOf(pricing, "sell", phase, controlled, seen.sizes.sell),
    price: phase === "migrated" ? null : priceOf(curveSpot(pool.sqrtPrice), decimals),
    reserves: { base: pool.baseReserve, quote: pool.quoteReserve, migrationQuoteThreshold: config.migrationQuoteThreshold },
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
  /** The newest bank that answered for the market, refusals included. An older one is never used. */
  let newest: { readonly genesisHash: string; readonly slot: number } | null = null;
  let lastObserved: BagsMarketUnavailable["lastObserved"] = null;
  let latest: BagsMarketView = unavailable("not-read");
  let running: Promise<BagsMarketView> | null = null;

  function unavailable(reason: BagsMarketUnavailableReason, account: BagsMarketAccount | null = null): BagsMarketUnavailable {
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
    const { quoteMint, successorConfig } = readConfig((await accountsAt([found.config])).value[0], found.config);
    const { config, baseVault, quoteVault } = found;
    const addresses = { pool, config, baseMint, quoteMint, baseVault, quoteVault };
    if (!matchesPool(addresses)) throw new Refusal("mismatch", "pool");
    return { ...addresses, successor: successorConfig === null ? null : successorAddresses(successorConfig, baseMint, quoteMint) };
  }

  /** One bank's answer: the market, or why it cannot be shown. A round that got no answer throws its refusal. */
  interface Answer {
    readonly genesisHash: string;
    readonly slot: number;
    readonly addresses: Addresses;
    readonly result: BagsMarketDetail | Refusal;
  }

  async function observe(startedAt: number): Promise<Answer> {
    let genesis: unknown;
    try { genesis = await reads.getGenesisHash(); } catch { throw new Refusal("read-failed"); }
    const { network, genesisHash } = admitted(genesis, reads.host);
    const addresses = known?.genesisHash === genesisHash ? known.addresses : await discover();
    const { successor } = addresses;
    const { slot, value } = await accountsAt([
      addresses.pool, addresses.config, addresses.baseMint, addresses.quoteMint, addresses.baseVault, addresses.quoteVault, CLOCK_SYSVAR,
      ...(successor === null ? [] : [successor.pool, successor.config, successor.baseVault, successor.quoteVault]),
    ]);
    const answer = (result: Answer["result"]): Answer => ({ genesisHash, slot, addresses, result });
    if (newest?.genesisHash === genesisHash && slot < newest.slot) return answer(new Refusal("node-behind"));
    try {
      const observedAt = new Date(startedAt).toISOString();
      const detail = frozen(detailOf(addresses, value, { network, genesisHash, slot, commitment, observedAt, sizes }));
      return answer(startedAt - Date.parse(detail.bankTime) > maxBankLagMs ? new Refusal("stale", "clock") : detail);
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      return answer(error);
    }
  }

  function refused({ reason, account }: Refusal): void {
    // Prove the addresses again unless they are not in doubt: a reset local validator has other accounts.
    if (reason !== "read-failed" && reason !== "migrating") known = null;
    latest = unavailable(reason, account);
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
      const { genesisHash, slot, addresses, result } = await Promise.race([observe(startedAt), deadline]);
      known = { genesisHash, addresses };
      if (!(result instanceof Refusal)) {
        newest = { genesisHash, slot };
        lastObserved = { slot, observedAt: result.observedAt };
        latest = result;
      } else if (result.reason === "node-behind") {
        // A node that trails must not replace what a newer bank showed. That detail still turns stale by its age.
        if (read().status !== "live") latest = unavailable("node-behind");
      } else {
        // A bank that says "migrating" binds as much as one with a price. Without a sound clock, a slot proves nothing.
        if (result.account !== "clock") newest = { genesisHash, slot };
        refused(result);
      }
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      refused(error);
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

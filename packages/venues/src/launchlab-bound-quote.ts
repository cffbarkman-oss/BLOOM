import { createHash } from "node:crypto";
import { findProgramAddress, NATIVE_SOL_MINT, PublicKey } from "@bark/solana";
import type { LaunchLabQuote } from "./launchlab-quote.js";
import { LAUNCHLAB_DEVNET_PROGRAM_ID, LAUNCHLAB_TRADE_SEEDS } from "./launchlab-trade-ix.js";

/**
 * A Raydium LaunchLab quote bound for consent, for steps D6 (buy) and D7 (sell) of the devnet rehearsal
 * (docs/bark/backend/DEVNET-E2E-REHEARSAL.md). Before consent the operator must see the action, the asset, the
 * recipient, the amount in, the minimum out, the expiry, every charge and the total potential debit (VISION).
 * bindQuote fixes all of them, in one frozen object with a digest over them. checkBoundQuote runs right before
 * signing, and refuses the object once it has expired, has been used or has been changed. Both functions are
 * pure: no network, no clock, no signing and no send.
 *
 * What bindQuote binds:
 *   - The action and the amounts of a quote from launchlab-quote.ts. Its amount in is the instruction's amount_in.
 *   - The minimum out, which is the instruction's minimum_amount_out:
 *     floor(quotedAmountOut x (10,000 - slippageBps) / 10,000). slippageBps is a bigint from 0 to 10,000; owner
 *     pick N7 caps it there. A minimum of 0 is refused, as launchlab-trade-ix.ts refuses it.
 *   - The asset: the program, the pool and both mints. Only LAUNCHLAB_DEVNET_PROGRAM_ID is accepted. The pool
 *     must be the "pool" PDA of the two mints (LAUNCHLAB_TRADE_SEEDS.pool_state), so the mint shown is the mint
 *     traded.
 *   - The recipient: the wallet whose token account receives the output.
 *   - The expiry: the blockhash the transaction is built with, and its lastValidBlockHeight, from one
 *     getLatestBlockhash read. The blockhash is bound too, because on a newer one the transaction could still
 *     land after the consented height.
 *   - Every charge. Bark: 0 bps and 0 lamports (zero-fee policy); a quote whose barkFeeBps is not 0 is refused.
 *     Venue: the split copied from the quote. Network: the signature fee, the priority fee and the rent of new
 *     accounts, all from the caller (rehearsal spec 4.2). A missing charge is refused, never shown as 0.
 *   - The total potential debit. In lamports: a buy's amount in plus the network cost, or a sell's network cost
 *     alone. In base units: a sell's amount in. The venue fees are inside those amounts (a buy pays them out of
 *     its amount in, a sell out of its proceeds), so they are never added a second time.
 *
 * The digest is the SHA-256, in lowercase hex, of the canonical JSON of every bound field but the digest: object
 * keys sorted, no whitespace, bigints as decimal strings. That is the encoding of canonicalJson in
 * packages/quote/src/hash.ts (the tests compare the two). The field `schema` names this layout; any change to the
 * fields or to their meaning needs a new schema name, because it changes every digest.
 *
 * Consent, in order:
 *   1. bindQuote. Show the bound quote and its digest to the operator.
 *   2. The operator confirms that digest, once.
 *   3. Right before signing, checkBoundQuote with the latest block height, the consumed digests and the confirmed
 *      digest. Build the instruction from the quote it returns, not from the object passed in.
 *   4. Mark the digest consumed before the send, not after it. A send whose outcome is unknown has used up its
 *      consent (6 Dec #7), so any retry needs a new quote and a new confirmation.
 *
 * Refused on purpose (fail closed):
 *   - A capped buy. launchlab-quote.ts has replayed no recorded capped buy, so its charge is unqualified, and its
 *     amount_in would differ from what it is charged.
 *   - A quote mint other than wrapped SOL. Every lamport amount must be in one asset, as in the rehearsal plan.
 *   - A signature fee of 0. Every transaction pays one, so a 0 can only be a missing value.
 *   - A quote whose numbers do not add up. Its venue split must sum to its total, its amount in or out must fit
 *     the curve amount, and it must charge what it asked for.
 *   - Any amount that is not a u64 bigint, and any address that is not canonical base58 of 32 bytes.
 *
 * Not covered: whether the quote is fresh. bindQuote checks that the quote's numbers agree with each other, not
 * that they match the pool now, so price it from a pool read made just before binding. Token-2022 transfer fees
 * are not applied (launchlab-trade-ix.ts refuses Token-2022 pools). Devnet evidence only.
 */

/** Names the bound quote's layout. A change to its fields or to their meaning needs a new name. */
export const LAUNCHLAB_BOUND_QUOTE_SCHEMA = "bark.launchlab-bound-quote.v1";

/** Slippage is in basis points of the quoted output: 10,000 is all of it. */
const BPS = 10_000n;
const U64_MAX = 0xffff_ffff_ffff_ffffn;
const PROGRAM = new PublicKey(LAUNCHLAB_DEVNET_PROGRAM_ID);
const SHA256_HEX = /^[0-9a-f]{64}$/;

export type LaunchLabBoundKind = LaunchLabQuote["kind"];

/** Where the trade runs. Every address is canonical base58 of 32 bytes. */
export interface LaunchLabBoundMarket {
  /** The program that owns the pool. Only LAUNCHLAB_DEVNET_PROGRAM_ID is accepted. */
  programId: string;
  /** The PoolState address. It must be the "pool" PDA that programId derives from baseMint and quoteMint. */
  pool: string;
  /** The token the curve sells. */
  baseMint: string;
  /** Wrapped SOL (NATIVE_SOL_MINT) only, so every lamport amount is one asset. */
  quoteMint: string;
}

/** The trade transaction's network costs in lamports, as the caller worked them out (rehearsal spec 4.2). */
export interface LaunchLabNetworkCost {
  /** Signature fees: lamports per signature times the signatures. Never 0. */
  networkFeeLamports: bigint;
  /** The compute-unit price times the compute-unit limit, rounded up. 0 without a priority fee. */
  priorityFeeLamports: bigint;
  /** Rent of the accounts the transaction creates. 0 when it creates none. */
  rentLamports: bigint;
}

export interface LaunchLabBindRequest {
  /** From quoteLaunchLabBuyExactIn or quoteLaunchLabSellExactIn, priced on market.pool. */
  quote: LaunchLabQuote;
  market: LaunchLabBoundMarket;
  /** A bigint from 0 to 10,000. */
  slippageBps: bigint;
  /** The wallet whose token account receives the output: in the rehearsal, the approved address. */
  recipient: string;
  /** The blockhash the transaction is built with, from the same read as lastValidBlockHeight. */
  blockhash: string;
  /** Above 0. checkBoundQuote refuses the quote from this block height on. */
  lastValidBlockHeight: bigint;
  /** Required. A null, or a missing field, is refused rather than priced at 0. */
  networkCost: LaunchLabNetworkCost | null;
}

export interface LaunchLabBoundCharges {
  /** Bark's own fee: 0 bps and 0 lamports on every trade (zero-fee policy). */
  readonly bark: { readonly bps: 0; readonly amount: 0n };
  /**
   * The venue's fees in lamports, copied from the quote; the protocol share keeps the split's rounding remainder.
   * They are already inside amountIn (buy) or quotedAmountOut (sell): never add them to the debit again.
   */
  readonly venue: {
    readonly total: bigint;
    readonly protocol: bigint;
    readonly platform: bigint;
    readonly creator: bigint;
  };
  /** The caller's network costs in lamports, and their sum. */
  readonly network: {
    readonly networkFeeLamports: bigint;
    readonly priorityFeeLamports: bigint;
    readonly rentLamports: bigint;
    readonly totalLamports: bigint;
  };
}

/** One quote bound for one consent. bindQuote returns it frozen, nested objects included. */
export interface LaunchLabBoundQuote {
  readonly schema: typeof LAUNCHLAB_BOUND_QUOTE_SCHEMA;
  readonly kind: LaunchLabBoundKind;
  readonly market: Readonly<LaunchLabBoundMarket>;
  readonly recipient: string;
  /** The instruction's amount_in: lamports a buy spends, or base units a sell sells. */
  readonly amountIn: bigint;
  /** The quoted output: base units for a buy, lamports after the venue fees for a sell. */
  readonly quotedAmountOut: bigint;
  readonly slippageBps: bigint;
  /** floor(quotedAmountOut x (10,000 - slippageBps) / 10,000), above 0: the instruction's minimum_amount_out. */
  readonly minimumAmountOut: bigint;
  readonly blockhash: string;
  readonly lastValidBlockHeight: bigint;
  readonly charges: LaunchLabBoundCharges;
  /** The most that can leave the wallet, per asset. */
  readonly totalPotentialDebit: {
    /** A buy's amountIn plus the network total, or a sell's network total alone. */
    readonly lamports: bigint;
    /** A sell's amountIn. 0 for a buy. */
    readonly baseUnits: bigint;
  };
  /** The amounts do not include Token-2022 transfer fees. */
  readonly token2022TransferFee: "not-applied";
  /** SHA-256, lowercase hex, of the canonical JSON of every field above. */
  readonly digest: string;
}

export type LaunchLabBindErrorCode =
  /** The request is not an object. */
  | "invalid-request"
  /** No quote, an unknown kind, an amount that is not a u64 bigint, or numbers that do not add up. */
  | "invalid-quote"
  /** The quote's barkFeeBps is not exactly the number 0. */
  | "bark-fee-not-zero"
  /** A capped buy: no recorded trade qualifies its charge, and that charge is not its amount_in. */
  | "capped-buy-unqualified"
  /** The venue fees, the network cost or one of their fields is missing, or the signature fee is 0. */
  | "missing-charge"
  /** A charge that is not a u64 bigint, a venue split that does not add up, or a lamport debit above u64. */
  | "invalid-charge"
  /** market.programId is not the devnet LaunchLab program: mainnet and every other program are refused. */
  | "wrong-program"
  /** No market, an address that is not canonical base58 of 32 bytes, or the same mint on both sides. */
  | "invalid-market"
  /** The quote mint is not wrapped SOL. */
  | "unqualified-quote-mint"
  /** market.pool is not the LaunchLab pool PDA of the two mints. */
  | "pool-mismatch"
  /** The recipient is not canonical base58 of 32 bytes. */
  | "invalid-recipient"
  /** slippageBps is not a bigint from 0 to 10,000. */
  | "invalid-slippage"
  /** The minimum out rounds down to 0: the trade would have no slippage bound. */
  | "zero-minimum-out"
  /** The blockhash is not canonical base58 of 32 bytes, or lastValidBlockHeight is not a u64 above 0. */
  | "invalid-expiry";

export type LaunchLabCheckErrorCode =
  /** blockHeight, consumedDigests or consentedDigest is malformed. */
  | "invalid-check-input"
  /** The object is not what bindQuote gives for its own fields: a value, a key or the digest differs. */
  | "altered"
  /** A well-formed bound quote, but not the one the operator confirmed. */
  | "not-consented"
  /** Its digest is in consumedDigests: its consent is used. */
  | "reused"
  /** The block height has reached lastValidBlockHeight. */
  | "expired";

export interface LaunchLabBindError {
  code: LaunchLabBindErrorCode;
  message: string;
}

export interface LaunchLabCheckError {
  code: LaunchLabCheckErrorCode;
  message: string;
}

export type LaunchLabBindResult = { ok: true; bound: LaunchLabBoundQuote } | { ok: false; error: LaunchLabBindError };

/** On success `bound` is a fresh frozen copy, rebuilt from the checked values. Build the instruction from it. */
export type LaunchLabCheckResult = { ok: true; bound: LaunchLabBoundQuote } | { ok: false; error: LaunchLabCheckError };

export interface LaunchLabBoundQuoteCheck {
  /**
   * The latest block height as a bigint, read right before signing at confirmed commitment. A finalized
   * height lags behind the cluster and would pass a quote whose blockhash has already expired.
   */
  blockHeight: bigint;
  /**
   * Every digest whose consent is used up. That is each bound quote that was sent or handed to a signer,
   * whatever came of it.
   */
  consumedDigests: ReadonlySet<string> | readonly string[];
  /** The digest the operator confirmed for this trade. */
  consentedDigest: string;
}

type BindRefusal = { ok: false; error: LaunchLabBindError };
type VenueCharges = LaunchLabBoundCharges["venue"];
type NetworkCharges = LaunchLabBoundCharges["network"];

/** Bark's charge on every bound quote. Frozen, so one object serves them all. */
const BARK_CHARGE: LaunchLabBoundCharges["bark"] = Object.freeze({ bps: 0, amount: 0n });

function refuse(code: LaunchLabBindErrorCode, message: string): BindRefusal {
  return { ok: false, error: { code, message } };
}

function refuseCheck(code: LaunchLabCheckErrorCode, message: string): { ok: false; error: LaunchLabCheckError } {
  return { ok: false, error: { code, message } };
}

function isU64(value: unknown): value is bigint {
  return typeof value === "bigint" && value >= 0n && value <= U64_MAX;
}

/** An own data property's value. Missing fields, accessors and non-objects all give undefined. */
function own(source: unknown, key: string): unknown {
  if (source === null || typeof source !== "object") return undefined;
  const descriptor = Object.getOwnPropertyDescriptor(source, key);
  return descriptor !== undefined && "value" in descriptor ? descriptor.value : undefined;
}

/** The public key of a canonical base58 string of 32 bytes, or null. Any other spelling of a key is refused. */
function addressOf(value: unknown): PublicKey | null {
  if (typeof value !== "string") return null;
  try {
    const key = new PublicKey(value);
    return key.toBase58() === value ? key : null;
  } catch {
    return null;
  }
}

/** A lamport charge: missing (undefined or null) and malformed are refused with different codes. */
function lamportCharge(source: unknown, key: string, label: string): bigint | BindRefusal {
  const value = own(source, key);
  if (value === undefined || value === null) return refuse("missing-charge", label + " is missing");
  if (!isU64(value)) return refuse("invalid-charge", label + " must be a u64 bigint of lamports");
  return value;
}

function venueCharges(fees: unknown): { ok: true; venue: VenueCharges } | BindRefusal {
  if (fees === undefined || fees === null) return refuse("missing-charge", "the quote carries no venue fees");
  const total = lamportCharge(fees, "total", "the venue fee total");
  if (typeof total !== "bigint") return total;
  const protocol = lamportCharge(fees, "protocol", "the venue protocol fee");
  if (typeof protocol !== "bigint") return protocol;
  const platform = lamportCharge(fees, "platform", "the venue platform fee");
  if (typeof platform !== "bigint") return platform;
  const creator = lamportCharge(fees, "creator", "the venue creator fee");
  if (typeof creator !== "bigint") return creator;
  if (protocol + platform + creator !== total) {
    return refuse("invalid-charge", "the venue fee split does not add up to its total");
  }
  return { ok: true, venue: Object.freeze({ total, protocol, platform, creator }) };
}

function networkCharges(cost: unknown): { ok: true; network: NetworkCharges } | BindRefusal {
  if (cost === undefined || cost === null) {
    return refuse("missing-charge", "no network cost was supplied, and a missing cost is never priced at 0");
  }
  if (typeof cost !== "object") return refuse("invalid-charge", "networkCost must be an object of lamport amounts");
  const networkFeeLamports = lamportCharge(cost, "networkFeeLamports", "networkCost.networkFeeLamports");
  if (typeof networkFeeLamports !== "bigint") return networkFeeLamports;
  const priorityFeeLamports = lamportCharge(cost, "priorityFeeLamports", "networkCost.priorityFeeLamports");
  if (typeof priorityFeeLamports !== "bigint") return priorityFeeLamports;
  const rentLamports = lamportCharge(cost, "rentLamports", "networkCost.rentLamports");
  if (typeof rentLamports !== "bigint") return rentLamports;
  if (networkFeeLamports === 0n) {
    return refuse("missing-charge",
      "networkCost.networkFeeLamports is 0: every transaction pays a signature fee, so 0 stands for a missing value");
  }
  const totalLamports = networkFeeLamports + priorityFeeLamports + rentLamports;
  if (totalLamports > U64_MAX) return refuse("invalid-charge", "the network cost adds up to more than a u64");
  return { ok: true, network: Object.freeze({ networkFeeLamports, priorityFeeLamports, rentLamports, totalLamports }) };
}

function boundMarket(market: unknown): { ok: true; market: Readonly<LaunchLabBoundMarket> } | BindRefusal {
  if (market === null || typeof market !== "object") return refuse("invalid-market", "no market was supplied");
  if (own(market, "programId") !== LAUNCHLAB_DEVNET_PROGRAM_ID) {
    return refuse("wrong-program", "only the devnet LaunchLab program " + LAUNCHLAB_DEVNET_PROGRAM_ID + " is accepted");
  }
  const pool = addressOf(own(market, "pool"));
  const baseMint = addressOf(own(market, "baseMint"));
  const quoteMint = addressOf(own(market, "quoteMint"));
  if (pool === null || baseMint === null || quoteMint === null) {
    return refuse("invalid-market", "pool, baseMint and quoteMint must each be a canonical base58 address of 32 bytes");
  }
  if (!quoteMint.equals(NATIVE_SOL_MINT)) {
    return refuse("unqualified-quote-mint",
      "only wrapped SOL is bound as the quote mint, so that every lamport amount is one asset");
  }
  if (baseMint.equals(quoteMint)) return refuse("invalid-market", "the base mint and the quote mint are the same");
  // Seeds in the order LAUNCHLAB_TRADE_SEEDS.pool_state cites: prefix, base mint, quote mint.
  const seed = LAUNCHLAB_TRADE_SEEDS.pool_state;
  if (!findProgramAddress([seed.prefix, baseMint.toBytes(), quoteMint.toBytes()], PROGRAM).address.equals(pool)) {
    return refuse("pool-mismatch", "the pool is not the LaunchLab pool PDA of its base and quote mints");
  }
  return {
    ok: true,
    market: Object.freeze({
      programId: LAUNCHLAB_DEVNET_PROGRAM_ID,
      pool: pool.toBase58(),
      baseMint: baseMint.toBase58(),
      quoteMint: quoteMint.toBase58(),
    }),
  };
}

/**
 * Canonical JSON: object keys sorted, no whitespace, bigints as decimal strings. Every key and string bound here
 * is base58 or one of this module's fixed words, so none needs JSON escaping. Anything else throws, unwritten.
 */
function canonicalText(value: unknown): string {
  if (typeof value === "bigint") return '"' + value.toString(10) + '"';
  if (typeof value === "number" && Number.isSafeInteger(value)) return value.toString(10);
  if (typeof value === "string" && /^[0-9A-Za-z.-]*$/.test(value)) return '"' + value + '"';
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    const record = value as Readonly<Record<string, unknown>>;
    const members = Object.keys(record).sort().map(key => canonicalText(key) + ":" + canonicalText(record[key]));
    return "{" + members.join(",") + "}";
  }
  throw new TypeError("a bound value is not a bigint, a safe integer, a plain word or an object");
}

/**
 * What a bound quote is made from. bindQuote takes it from a quote, and checkBoundQuote from the bound quote
 * itself.
 */
interface BindingInputs {
  kind: unknown;
  market: unknown;
  recipient: unknown;
  amountIn: unknown;
  quotedAmountOut: unknown;
  venueFees: unknown;
  slippageBps: unknown;
  blockhash: unknown;
  lastValidBlockHeight: unknown;
  networkCost: unknown;
}

/** Every rule both entry points share. bindQuote adds the quote's own checks; checkBoundQuote compares the result. */
function bindInputs(inputs: BindingInputs): LaunchLabBindResult {
  const kind = inputs.kind;
  if (kind !== "buy-exact-in" && kind !== "sell-exact-in") {
    return refuse("invalid-quote", "the kind must be buy-exact-in or sell-exact-in");
  }
  const amountIn = inputs.amountIn;
  if (!isU64(amountIn) || amountIn === 0n) return refuse("invalid-quote", "the amount in must be a u64 bigint above 0");
  const quotedAmountOut = inputs.quotedAmountOut;
  if (!isU64(quotedAmountOut) || quotedAmountOut === 0n) {
    return refuse("invalid-quote", "the quoted amount out must be a u64 bigint above 0");
  }
  const venue = venueCharges(inputs.venueFees);
  if (!venue.ok) return venue;
  const market = boundMarket(inputs.market);
  if (!market.ok) return market;
  const recipient = addressOf(inputs.recipient);
  if (recipient === null) return refuse("invalid-recipient", "the recipient must be canonical base58 of 32 bytes");

  const slippageBps = inputs.slippageBps;
  if (typeof slippageBps !== "bigint" || slippageBps < 0n || slippageBps > BPS) {
    return refuse("invalid-slippage", "slippageBps must be a bigint from 0 to 10,000");
  }
  const minimumAmountOut = (quotedAmountOut * (BPS - slippageBps)) / BPS;
  if (minimumAmountOut === 0n) {
    return refuse("zero-minimum-out",
      "the minimum out rounds down to 0, which would leave the trade with no slippage bound");
  }

  const blockhash = addressOf(inputs.blockhash);
  if (blockhash === null) return refuse("invalid-expiry", "the blockhash must be canonical base58 of 32 bytes");
  const lastValidBlockHeight = inputs.lastValidBlockHeight;
  if (!isU64(lastValidBlockHeight) || lastValidBlockHeight === 0n) {
    return refuse("invalid-expiry", "lastValidBlockHeight must be a u64 bigint above 0");
  }

  const network = networkCharges(inputs.networkCost);
  if (!network.ok) return network;
  const buy = kind === "buy-exact-in";
  const debitLamports = (buy ? amountIn : 0n) + network.network.totalLamports;
  if (debitLamports > U64_MAX) return refuse("invalid-charge", "the lamport debit would be more than a u64");

  const fields = Object.freeze({
    schema: LAUNCHLAB_BOUND_QUOTE_SCHEMA,
    kind,
    market: market.market,
    recipient: recipient.toBase58(),
    amountIn,
    quotedAmountOut,
    slippageBps,
    minimumAmountOut,
    blockhash: blockhash.toBase58(),
    lastValidBlockHeight,
    charges: Object.freeze({
      bark: BARK_CHARGE,
      venue: venue.venue,
      network: network.network,
    }),
    totalPotentialDebit: Object.freeze({ lamports: debitLamports, baseUnits: buy ? 0n : amountIn }),
    token2022TransferFee: "not-applied" as const,
  });
  const digest = createHash("sha256").update(canonicalText(fields), "utf8").digest("hex");
  return { ok: true, bound: Object.freeze({ ...fields, digest }) };
}

/**
 * Binds a LaunchLab quote for one consent: the minimum out, the asset, the recipient, the expiry, every charge and
 * the total potential debit, with a digest over all of them. Refusals name what is missing or wrong, never the value.
 */
export function bindQuote(request: LaunchLabBindRequest): LaunchLabBindResult {
  if (request === null || typeof request !== "object") {
    return refuse("invalid-request", "the request must be an object");
  }
  const quote = own(request, "quote");
  if (quote === null || typeof quote !== "object") return refuse("invalid-quote", "no quote was supplied");
  const kind = own(quote, "kind");
  if (kind !== "buy-exact-in" && kind !== "sell-exact-in") {
    return refuse("invalid-quote", "the quote kind must be buy-exact-in or sell-exact-in");
  }
  if (own(quote, "barkFeeBps") !== 0) {
    return refuse("bark-fee-not-zero", "the quote's barkFeeBps must be exactly 0: Bark charges no fee");
  }
  if (own(quote, "token2022TransferFee") !== "not-applied") {
    return refuse("invalid-quote", "the quote must state that Token-2022 transfer fees are not applied");
  }
  const capped = own(quote, "capped");
  if (capped === true) {
    return refuse("capped-buy-unqualified",
      "a capped buy is not bound: no recorded trade qualifies its charge, and that charge is not its amount_in");
  }
  if (capped !== false) return refuse("invalid-quote", "the quote's capped flag must be a boolean");

  const requested = own(quote, "requestedAmountIn");
  const amountIn = own(quote, "amountIn");
  const amountOut = own(quote, "amountOut");
  const curveQuote = own(quote, "curveQuote");
  if (!isU64(requested) || !isU64(amountIn) || !isU64(amountOut) || !isU64(curveQuote)) {
    return refuse("invalid-quote", "the quote's amounts must be u64 bigints");
  }
  if (requested !== amountIn) {
    return refuse("invalid-quote", "an uncapped quote charges exactly the amount it requested");
  }
  const fees = own(quote, "fees");
  const venue = venueCharges(fees);
  if (!venue.ok) return venue;
  const total = venue.venue.total;
  const addsUp = kind === "buy-exact-in" ? amountIn === curveQuote + total : curveQuote === amountOut + total;
  if (!addsUp) {
    return refuse("invalid-quote", kind === "buy-exact-in"
      ? "the buy's amount in is not its curve amount plus the venue fees"
      : "the sell's curve proceeds are not its amount out plus the venue fees");
  }

  return bindInputs({
    kind,
    market: own(request, "market"),
    recipient: own(request, "recipient"),
    amountIn,
    quotedAmountOut: amountOut,
    venueFees: fees,
    slippageBps: own(request, "slippageBps"),
    blockhash: own(request, "blockhash"),
    lastValidBlockHeight: own(request, "lastValidBlockHeight"),
    networkCost: own(request, "networkCost"),
  });
}

/** The consumed digests as a list, or null when the input is not a Set or an array of lowercase SHA-256 hex. */
function consumedList(value: unknown): readonly string[] | null {
  const list: unknown[] | null = value instanceof Set ? [...value] : Array.isArray(value) ? [...value] : null;
  if (list === null) return null;
  return list.every(entry => typeof entry === "string" && SHA256_HEX.test(entry)) ? (list as string[]) : null;
}

/** The path of the first place where `actual` is not `expected`, or null. Only own data properties count. */
function firstDifference(actual: unknown, expected: unknown, path: string): string | null {
  if (expected === null || typeof expected !== "object") return Object.is(actual, expected) ? null : path;
  if (actual === null || typeof actual !== "object" || Array.isArray(actual)) return path;
  const prototype = Object.getPrototypeOf(actual);
  if (prototype !== Object.prototype && prototype !== null) return path;
  const keys = Object.keys(expected);
  const actualKeys = Reflect.ownKeys(actual);
  const sameKeys = actualKeys.length === keys.length &&
    actualKeys.every(key => typeof key === "string" && keys.includes(key));
  if (!sameKeys) return path;
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(actual, key);
    if (descriptor === undefined || !("value" in descriptor)) return path + "." + key;
    const inner = firstDifference(descriptor.value, (expected as Record<string, unknown>)[key], path + "." + key);
    if (inner !== null) return inner;
  }
  return null;
}

/**
 * Refuses a bound quote that was changed after binding, is not the one the operator confirmed, has had its consent
 * used, or has expired, in that order. Pure: it reads its arguments and changes nothing.
 */
export function checkBoundQuote(quote: LaunchLabBoundQuote, context: LaunchLabBoundQuoteCheck): LaunchLabCheckResult {
  const blockHeight = own(context, "blockHeight");
  if (!isU64(blockHeight)) return refuseCheck("invalid-check-input", "blockHeight must be a u64 bigint");
  const consumed = consumedList(own(context, "consumedDigests"));
  if (consumed === null) {
    return refuseCheck("invalid-check-input",
      "consumedDigests must be a Set or an array of lowercase SHA-256 hex digests");
  }
  const consentedDigest = own(context, "consentedDigest");
  if (typeof consentedDigest !== "string" || !SHA256_HEX.test(consentedDigest)) {
    return refuseCheck("invalid-check-input", "consentedDigest must be a lowercase SHA-256 hex digest");
  }

  const charges = own(quote, "charges");
  const rebound = bindInputs({
    kind: own(quote, "kind"),
    market: own(quote, "market"),
    recipient: own(quote, "recipient"),
    amountIn: own(quote, "amountIn"),
    quotedAmountOut: own(quote, "quotedAmountOut"),
    venueFees: own(charges, "venue"),
    slippageBps: own(quote, "slippageBps"),
    blockhash: own(quote, "blockhash"),
    lastValidBlockHeight: own(quote, "lastValidBlockHeight"),
    networkCost: own(charges, "network"),
  });
  if (!rebound.ok) {
    return refuseCheck("altered",
      "its own fields no longer bind (" + rebound.error.code + "): " + rebound.error.message);
  }
  const bound = rebound.bound;
  const difference = firstDifference(quote, bound, "quote");
  if (difference === "quote.digest") return refuseCheck("altered", "the digest is not the SHA-256 of the bound fields");
  if (difference !== null) {
    return refuseCheck("altered", difference + " is not what binding the quote's own fields gives");
  }

  if (bound.digest !== consentedDigest) {
    return refuseCheck("not-consented", "this bound quote is not the one the operator confirmed");
  }
  if (consumed.includes(bound.digest)) {
    return refuseCheck("reused", "its consent is already used: a new trade needs a new quote and a new confirmation");
  }
  if (blockHeight >= bound.lastValidBlockHeight) {
    return refuseCheck("expired",
      "the block height has reached lastValidBlockHeight, so its blockhash can no longer land");
  }
  return { ok: true, bound };
}

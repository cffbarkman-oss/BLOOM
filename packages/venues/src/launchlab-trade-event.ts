import { encodeBase58, PublicKey, toHex } from "@bark/solana";
import type { LaunchLabFeeSplit } from "./launchlab-quote.js";

/**
 * Raydium LaunchLab TradeEvent: decode it, then check a landed trade against its quote.
 * It serves rehearsal steps D6 (buy), D7 (sell) and D9 (receipt).
 * The spec is docs/bark/backend/DEVNET-E2E-REHEARSAL.md.
 * Pure code: no network, no transaction, no signing.
 *
 * Layout source: raydium-io/raydium-docs-v1 at commit 2d040c47b2a5c8117c030102798c9ed9660b7f22.
 * That MIT repository is pinned in packages/venues/idl/README.md.
 * No SDK code (GPL-3.0) and no program code is used.
 *   - public/idl/launchlab/2026-09-09/raydium_launchpad.json, SHA-256 94f2405a…c643b3bb.
 *     Its events entry TradeEvent (line 4684) gives the discriminator.
 *     Its types entry TradeEvent (line 6145) gives the field order.
 *     PoolStatus (line 6104) and TradeDirection (line 6127) give the variant order.
 *   - public/idl/launchlab/2026-12-07/raydium_launchpad.json, SHA-256 ea68c063…37d76f7a.
 *     It has the same event and fields, at lines 4761, 6247, 6206 and 6229.
 * Layout facts are cited, not copied (packages/venues/idl/NOTICE).
 *
 * Input: the Anchor event bytes from a "Program data:" log line.
 * Offsets, with every u64 little-endian:
 *     0  discriminator bddb7fd34ee661ee, 8 bytes.
 *     8  pool_state, 32 bytes.
 *    40  total_base_sell.
 *    48  virtual_base.
 *    56  virtual_quote.
 *    64  real_base_before.
 *    72  real_quote_before.
 *    80  real_base_after.
 *    88  real_quote_after.
 *    96  amount_in.
 *   104  amount_out.
 *   112  protocol_fee.
 *   120  platform_fee.
 *   128  creator_fee.
 *   136  share_fee.
 *   144  trade_direction: 0 Buy, 1 Sell.
 *   145  pool_status after the trade: 0 Fund, 1 Migrate, 2 Trade.
 *   146  exact_in, a Borsh bool: 0 or 1.
 * That makes 147 bytes. Any other length is refused.
 *
 * Evidence: three finalized devnet trades, two buys and a sell.
 * They are in packages/frontier-solana/test/fixtures/recorded/devnet/.
 * Each one decodes to its recorded amounts, pool and share fee.
 * This is devnet evidence, not a qualification of the mainnet program.
 *
 * Balance check. The discriminator hashes only the event name.
 * A reordered struct would keep it, with misread fields.
 * So a decoded event must also add up, in exact bigint.
 *   Buy: real_base_after = real_base_before + amount_out.
 *   Buy: real_quote_after + fees = real_quote_before + amount_in.
 *   Sell: real_base_before = real_base_after + amount_in.
 *   Sell: real_quote_before = real_quote_after + amount_out + fees.
 * Here fees = protocol_fee + platform_fee + creator_fee + share_fee.
 * All three recorded trades add up exactly.
 * Their share fees are 0, so the share term is unrecorded.
 * An event that does not add up is not trusted.
 * packages/solana/src/receipt-replay.ts treats a self-contradicting reply the same way.
 *
 * compareWithQuote gives one of the three D9 dispositions.
 *   - unknown: no trusted event, or invalid terms.
 *   - unmatched: the event contradicts the terms. Each contradiction is one reason.
 *   - matched: same pool, direction and amount in; an exact-in trade;
 *     at least the minimum out; share fee 0; each venue fee leg as quoted.
 * Without a trusted event and valid terms nothing is compared.
 * So unknown and unmatched reasons never mix.
 *
 * Not covered, so a caller must not read these as checked:
 *   - Where the bytes came from. Any program can log the same bytes.
 *     Take them only from a line that LaunchLab itself logged.
 *     scripts/frontier/launchlab-observed.mjs shows how (lines 111-124).
 *   - Whether the transaction landed, finalized and moved balances.
 *     The receipt replay checks that.
 *   - Who gets each leg. The platform leg goes to the PlatformConfig's fee vault.
 *     Whether that is Bark's zero-fee platform is a separate check.
 *     Bark passes no referral share, so that leg must be 0.
 *   - Token-2022 transfer fees, as in launchlab-quote.ts.
 *   - Exact-out trades and a capped last buy: no recorded event pins them.
 *     An exact-out event is unmatched. So is a capped buy with another amount in.
 */

/** TradeEvent's Anchor discriminator, as hex: sha256("event:TradeEvent"), first 8 bytes. */
export const LAUNCHLAB_TRADE_EVENT_DISCRIMINATOR = "bddb7fd34ee661ee";

/** Discriminator 8, pool_state 32, thirteen u64 104, then three single bytes. */
export const LAUNCHLAB_TRADE_EVENT_SIZE = 147;

const U64_MAX = 0xffff_ffff_ffff_ffffn;
const POOL_AT = 8;
const U64_AT = 40;
const DIRECTION_AT = 144;
const POOL_STATUS_AT = 145;
const EXACT_IN_AT = 146;

/** A decoded TradeEvent. Amounts are token base units. Fees are in the quote token. */
export interface LaunchLabTradeEvent {
  /** pool_state, base58. */
  pool: string;
  totalBaseSell: bigint;
  virtualBase: bigint;
  virtualQuote: bigint;
  realBaseBefore: bigint;
  realQuoteBefore: bigint;
  realBaseAfter: bigint;
  realQuoteAfter: bigint;
  /** Buy: quote paid, fees included. Sell: base sold. */
  amountIn: bigint;
  /** Buy: base received. Sell: quote received after fees. */
  amountOut: bigint;
  /** Raydium's fee, at the GlobalConfig trade_fee_rate. */
  protocolFee: bigint;
  /** The launch platform's fee, at the PlatformConfig fee_rate. */
  platformFee: bigint;
  /** The token creator's fee, at the PlatformConfig creator_fee_rate. */
  creatorFee: bigint;
  /** The referral share, at the trade's share_fee_rate. */
  shareFee: bigint;
  direction: "buy" | "sell";
  /** After the trade: 0 funding, 1 waiting for migration, 2 migrated. */
  poolStatus: 0 | 1 | 2;
  exactIn: boolean;
}

export type LaunchLabTradeEventErrorCode =
  /** No bytes, or not a Uint8Array. */
  | "missing-event"
  /** Fewer than 147 bytes. */
  | "short-event"
  /** More than 147 bytes: an unknown layout. */
  | "long-event"
  /** The first 8 bytes are not TradeEvent's discriminator. */
  | "not-trade-event"
  /** trade_direction is not 0 or 1. */
  | "unknown-direction"
  /** pool_status is not 0, 1 or 2. */
  | "unknown-pool-status"
  /** exact_in is not 0 or 1. */
  | "invalid-exact-in"
  /** The reserves do not move by the event's amounts and fees. */
  | "unbalanced-event";

export interface LaunchLabTradeEventError {
  code: LaunchLabTradeEventErrorCode;
  message: string;
}

export type LaunchLabTradeEventResult =
  | { ok: true; event: LaunchLabTradeEvent }
  | { ok: false; error: LaunchLabTradeEventError };

/**
 * What compareWithQuote reads from a consented quote. Structural: any object with these fields fits.
 * One example is a LaunchLabQuote plus its pool and minimum out.
 */
export interface LaunchLabQuoteTerms {
  /** The pool the quote was made for, base58. */
  pool: string;
  kind: "buy-exact-in" | "sell-exact-in";
  /** What may leave the trader: quote for a buy, base for a sell. */
  amountIn: bigint;
  /** Least accepted out: base (buy) or quote net of fees (sell). Above 0. */
  minimumAmountOut: bigint;
  /** The venue fee legs the quote showed. total must equal the three legs. */
  fees: LaunchLabFeeSplit;
  barkFeeBps: 0;
}

export type LaunchLabTradeEventReasonCode =
  | LaunchLabTradeEventErrorCode
  /** The terms are not a valid consent, so nothing is compared. */
  | "invalid-quote-terms"
  | "pool-mismatch"
  | "direction-mismatch"
  /** The event is an exact-out trade; the terms are exact-in. */
  | "not-exact-in"
  | "amount-in-mismatch"
  | "below-minimum-out"
  /** A referral share was paid. Bark passes share_fee_rate 0. */
  | "share-fee-nonzero"
  | "protocol-fee-mismatch"
  | "platform-fee-mismatch"
  | "creator-fee-mismatch";

export interface LaunchLabTradeEventReason {
  code: LaunchLabTradeEventReasonCode;
  /** unknown: evidence is missing or not trusted. unmatched: the event contradicts the terms. */
  disposition: "unmatched" | "unknown";
  message: string;
}

export interface LaunchLabTradeEventCheck {
  disposition: "matched" | "unmatched" | "unknown";
  /** Empty exactly when matched. */
  reasons: LaunchLabTradeEventReason[];
  /** The decoded event. Null when it is missing, does not decode or does not add up. */
  event: LaunchLabTradeEvent | null;
}

/** The terms after validation, each field read once. */
interface CheckedTerms {
  pool: string;
  direction: "buy" | "sell";
  amountIn: bigint;
  minimumAmountOut: bigint;
  protocol: bigint;
  platform: bigint;
  creator: bigint;
}

function refusal(code: LaunchLabTradeEventErrorCode, message: string): { ok: false; error: LaunchLabTradeEventError } {
  return { ok: false, error: { code, message } };
}

function isU64(value: unknown): value is bigint {
  return typeof value === "bigint" && value >= 0n && value <= U64_MAX;
}

function addsUp(event: LaunchLabTradeEvent): boolean {
  const fees = event.protocolFee + event.platformFee + event.creatorFee + event.shareFee;
  if (event.direction === "buy") {
    return event.realBaseAfter === event.realBaseBefore + event.amountOut &&
      event.realQuoteAfter + fees === event.realQuoteBefore + event.amountIn;
  }
  return event.realBaseBefore === event.realBaseAfter + event.amountIn &&
    event.realQuoteBefore === event.realQuoteAfter + event.amountOut + fees;
}

/** Decodes one TradeEvent. It refuses with a named code and never guesses a field. */
export function decodeLaunchLabTradeEvent(bytes: Uint8Array | null | undefined): LaunchLabTradeEventResult {
  if (!(bytes instanceof Uint8Array)) return refusal("missing-event", "no TradeEvent bytes were given");
  if (bytes.length < 8) return refusal("short-event", bytes.length + " bytes hold no discriminator");
  if (toHex(bytes.subarray(0, 8)) !== LAUNCHLAB_TRADE_EVENT_DISCRIMINATOR) {
    return refusal("not-trade-event", "the discriminator is not TradeEvent's");
  }
  if (bytes.length < LAUNCHLAB_TRADE_EVENT_SIZE) return refusal("short-event", "only " + bytes.length + " of 147 bytes");
  if (bytes.length > LAUNCHLAB_TRADE_EVENT_SIZE) return refusal("long-event", bytes.length + " bytes, not 147");

  const directionByte = bytes[DIRECTION_AT];
  const direction = directionByte === 0 ? "buy" : directionByte === 1 ? "sell" : null;
  if (direction === null) return refusal("unknown-direction", "trade_direction " + directionByte + " is not 0 or 1");
  const statusByte = bytes[POOL_STATUS_AT];
  const poolStatus = statusByte === 0 ? 0 : statusByte === 1 ? 1 : statusByte === 2 ? 2 : null;
  if (poolStatus === null) return refusal("unknown-pool-status", "pool_status " + statusByte + " is not 0, 1 or 2");
  const exactInByte = bytes[EXACT_IN_AT];
  const exactIn = exactInByte === 1 ? true : exactInByte === 0 ? false : null;
  if (exactIn === null) return refusal("invalid-exact-in", "exact_in " + exactInByte + " is not 0 or 1");

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u64 = (field: number): bigint => view.getBigUint64(U64_AT + 8 * field, true);
  const event: LaunchLabTradeEvent = {
    pool: encodeBase58(bytes.slice(POOL_AT, POOL_AT + 32)),
    totalBaseSell: u64(0),
    virtualBase: u64(1),
    virtualQuote: u64(2),
    realBaseBefore: u64(3),
    realQuoteBefore: u64(4),
    realBaseAfter: u64(5),
    realQuoteAfter: u64(6),
    amountIn: u64(7),
    amountOut: u64(8),
    protocolFee: u64(9),
    platformFee: u64(10),
    creatorFee: u64(11),
    shareFee: u64(12),
    direction,
    poolStatus,
    exactIn,
  };
  if (!addsUp(event)) return refusal("unbalanced-event", "its reserves do not move by its amounts and fees");
  return { ok: true, event };
}

/** The address in its one base58 spelling, or null when it is not a 32-byte address. */
function canonicalAddress(text: string): string | null {
  try {
    return new PublicKey(text).toBase58();
  } catch {
    return null;
  }
}

/** Each field is read once: checks and comparison see one value. */
function checkTerms(bound: unknown): { ok: true; terms: CheckedTerms } | { ok: false; message: string } {
  if (bound === null || typeof bound !== "object") return { ok: false, message: "no quote terms were given" };
  const { pool, kind, amountIn, minimumAmountOut, fees, barkFeeBps } = bound as Record<string, unknown>;
  if (barkFeeBps !== 0) return { ok: false, message: "barkFeeBps must be 0: Bark charges no fee" };
  if (kind !== "buy-exact-in" && kind !== "sell-exact-in") {
    return { ok: false, message: "kind must be buy-exact-in or sell-exact-in" };
  }
  const canonicalPool = typeof pool === "string" ? canonicalAddress(pool) : null;
  if (canonicalPool === null) return { ok: false, message: "pool must be a base58 address" };
  if (!isU64(amountIn) || amountIn === 0n) return { ok: false, message: "amountIn must be a u64 above 0" };
  if (!isU64(minimumAmountOut) || minimumAmountOut === 0n) {
    return { ok: false, message: "minimumAmountOut must be a u64 above 0" };
  }
  if (fees === null || typeof fees !== "object") return { ok: false, message: "fees must hold the quoted fee legs" };
  const { total, protocol, platform, creator } = fees as Record<string, unknown>;
  if (!isU64(protocol) || !isU64(platform) || !isU64(creator) || !isU64(total)) {
    return { ok: false, message: "each fee leg and the total must be a u64" };
  }
  if (total !== protocol + platform + creator) return { ok: false, message: "fees.total is not the sum of its legs" };
  return {
    ok: true,
    terms: {
      pool: canonicalPool,
      direction: kind === "buy-exact-in" ? "buy" : "sell",
      amountIn,
      minimumAmountOut,
      protocol,
      platform,
      creator,
    },
  };
}

/**
 * Checks a landed LaunchLab trade against its consented quote.
 * `event` is the raw TradeEvent bytes, decoded here.
 */
export function compareWithQuote(event: Uint8Array | null | undefined, bound: LaunchLabQuoteTerms): LaunchLabTradeEventCheck {
  const decoded = decodeLaunchLabTradeEvent(event);
  const checked = checkTerms(bound);
  if (!decoded.ok || !checked.ok) {
    const missing: LaunchLabTradeEventReason[] = [];
    if (!decoded.ok) missing.push({ code: decoded.error.code, disposition: "unknown", message: decoded.error.message });
    if (!checked.ok) missing.push({ code: "invalid-quote-terms", disposition: "unknown", message: checked.message });
    return { disposition: "unknown", reasons: missing, event: decoded.ok ? decoded.event : null };
  }

  const landed = decoded.event;
  const terms = checked.terms;
  const found: LaunchLabTradeEventReason[] = [];
  const contradiction = (code: LaunchLabTradeEventReasonCode, message: string): void => {
    found.push({ code, disposition: "unmatched", message });
  };
  if (landed.pool !== terms.pool) contradiction("pool-mismatch", "event pool " + landed.pool + ", quoted " + terms.pool);
  if (landed.direction !== terms.direction) {
    contradiction("direction-mismatch", "event " + landed.direction + ", quoted " + terms.direction);
  }
  if (!landed.exactIn) contradiction("not-exact-in", "the event is an exact-out trade");
  if (landed.amountIn !== terms.amountIn) {
    contradiction("amount-in-mismatch", "amount in " + landed.amountIn + ", quoted " + terms.amountIn);
  }
  if (landed.amountOut < terms.minimumAmountOut) {
    contradiction("below-minimum-out", "amount out " + landed.amountOut + ", minimum " + terms.minimumAmountOut);
  }
  if (landed.shareFee !== 0n) contradiction("share-fee-nonzero", "share fee " + landed.shareFee + ", expected 0");
  if (landed.protocolFee !== terms.protocol) {
    contradiction("protocol-fee-mismatch", "protocol fee " + landed.protocolFee + ", quoted " + terms.protocol);
  }
  if (landed.platformFee !== terms.platform) {
    contradiction("platform-fee-mismatch", "platform fee " + landed.platformFee + ", quoted " + terms.platform);
  }
  if (landed.creatorFee !== terms.creator) {
    contradiction("creator-fee-mismatch", "creator fee " + landed.creatorFee + ", quoted " + terms.creator);
  }
  return { disposition: found.length === 0 ? "matched" : "unmatched", reasons: found, event: landed };
}

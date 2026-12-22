import { toHex } from "@bark/solana";
import { LaunchLabClaimReadError, launchLabFeeVaultAddresses } from "./launchlab-claim-read.js";
import type { LaunchLabClaimRead, LaunchLabClaimReadRequest, LaunchLabFeeVaultAddresses } from "./launchlab-claim-read.js";
import { decodeLaunchLabTradeEvent } from "./launchlab-trade-event.js";
import type { LaunchLabTradeEventErrorCode } from "./launchlab-trade-event.js";

/**
 * LaunchLab creator fee vault attribution: which pools paid a vault's growth between two reads.
 * Read only. Pure code: no network, no transaction, no signing. No fee is charged on this path.
 *
 * Why. One creator fee vault holds the fees of every launch by one creator with one quote mint.
 * Per docs/frontier/claims-ledger.md:83, only a reconciled and project-attributed fee event creates a project entitlement.
 * An equal split or a first claim wins rule is never allowed there.
 * This module is that reconciliation, and nothing more.
 * It creates no entitlement, payout or claim. Its output is evidence.
 * What an attributed amount entitles anyone to is claim policy (Q03, Charlie's), decided elsewhere.
 *
 * Input:
 *   - vault: the creator fee vault, a LaunchLabClaimReadRequest of kind creator on the devnet program.
 *   - vaultBefore, vaultAfter: readLaunchLabClaimBalance answers for that vault, at both ends of the window.
 *   - events: every TradeEvent of the window, each as raw bytes with an id unique in the call.
 *     Equal bytes under two ids are one trade listed twice. The answer is then unknown.
 * decodeLaunchLabTradeEvent (launchlab-trade-event.ts) decodes and balance-checks each event here.
 *
 * Rule, in exact bigint. delta is vaultAfter.amount minus vaultBefore.amount.
 * Each trade pays the creator_fee its event states.
 *   - attributed: delta equals the sum of all creator fees. Each pool gets the sum over its own trades.
 *   - unattributed: trusted inputs that disagree. No pool gets anything, not even a part.
 *       vault-decreased: delta is below 0. A claim or another debit is in the window.
 *       unexplained-delta: delta is above the sum. An event is missing, or tokens were sent in.
 *       fee-not-in-vault: the sum is above delta. An event paid another vault or never landed.
 *   - unknown: an input is missing or not trusted. Nothing is compared and no pool amount is given.
 * So unknown and unattributed reasons never mix. Each reason names its input, for example "events[2]".
 *
 * Zero fees (F1; rehearsal step D10 under R5). The zero-fee profile pays creator_fee 0 on every trade.
 * The vault then stays put: attributed, with delta 0 and an observed 0 for each pool.
 * An unknown or unavailable read never stands in for 0 (Z35 in docs/bark/backend/ZERO-FEE-CONFIG-INVENTORY.md).
 * Nor does a vault that is not there yet. The claim read calls it unavailable, so the answer is unknown.
 *
 * Proposal (open question F5-O14 in docs/frontier/claims-ledger.md).
 * The docs say a trade moves exactly its event's creator_fee into this vault.
 * No recorded pair of reads around one trade confirms it yet.
 * Source: products/launchlab/instructions.mdx at LAUNCHLAB_DOCS_COMMIT (launchlab-trade-ix.ts),
 * sections Trade remaining accounts and ClaimCreatorFee. Cited, not copied (packages/venues/idl/NOTICE).
 * The synthetic test shows that the recorded devnet trades passed the vaults the claim read derives.
 *
 * Not covered, so a caller must not read these as checked:
 *   - Where the bytes came from. Take them only from a line that LaunchLab itself logged.
 *   - Which vault an event paid. An event names its pool, not the creator or quote mint of that pool.
 *     Pass only events of pools whose PoolState names this creator and quote mint.
 *     A stray event raises the sum, so on its own it shows as fee-not-in-vault.
 *   - The window itself. Claim reads carry no slot, so the caller keeps both slots and one commitment.
 *     The events must be all of those that landed after the first read and by the second.
 *   - A claim inside the window. A claim and a missing event of equal size cancel out.
 *     The given trades are then attributed, yet the list was incomplete. So end a window at each claim.
 *   - A MigrateFeeVault between the two vault reads of one claim read can count a balance twice.
 *     That shows here as unexplained-delta, never as an attribution.
 */

/** One TradeEvent of the window, as the caller found it. */
export interface LaunchLabFeeEventInput {
  /** The caller's name for this event, unique in one call. For example "<signature>:<log line>". */
  readonly id: string;
  /** The raw TradeEvent bytes. They are decoded and balance-checked here. */
  readonly data: Uint8Array | null | undefined;
}

export interface LaunchLabVaultDeltaInput {
  /** The creator fee vault that both reads are of. */
  readonly vault: LaunchLabClaimReadRequest;
  /** readLaunchLabClaimBalance(port, vault) at the start of the window. */
  readonly vaultBefore: LaunchLabClaimRead;
  /** The same read at the end of the window. */
  readonly vaultAfter: LaunchLabClaimRead;
  /** Every TradeEvent in the window, from pools that pay this vault. */
  readonly events: readonly LaunchLabFeeEventInput[];
}

export type LaunchLabAttributionReasonCode =
  /** The input is not an object. */
  | "invalid-input"
  /** The claim reader refuses `vault`: not an object, another program, or a bad address. */
  | "invalid-vault"
  /** `vault` is a platform fee vault. Only creator fees are attributed here. */
  | "not-creator-vault"
  /** A read is unknown or unavailable, so it holds no amount. */
  | "read-not-observed"
  /** A read is not a claim read, or its amount is not what its vaults hold. */
  | "malformed-read"
  /** A read lists other vault addresses than the ones `vault` derives. */
  | "wrong-vault"
  /** `events` is not an array. */
  | "invalid-events"
  /** An entry is not an object with a non-empty string id. */
  | "invalid-event-entry"
  /** Two entries share one id. */
  | "duplicate-event-id"
  /** Two entries hold the same TradeEvent bytes. Real trades never do, since the reserves move each time. */
  | "duplicate-event"
  /** The bytes are not a trusted TradeEvent. The code is the decoder's own. */
  | LaunchLabTradeEventErrorCode
  /** The vault fell between the reads. */
  | "vault-decreased"
  /** The vault grew by more than the events pay. */
  | "unexplained-delta"
  /** The events pay more than the vault grew. */
  | "fee-not-in-vault";

export interface LaunchLabAttributionReason {
  readonly code: LaunchLabAttributionReasonCode;
  /** unknown: evidence is missing or not trusted. unattributed: trusted evidence disagrees. */
  readonly disposition: "unattributed" | "unknown";
  /** Where: "input", "vault", "vaultBefore", "vaultAfter", "events", "events[<i>]", or "window". */
  readonly input: string;
  readonly message: string;
}

/** The vault the window was read on: owner, mint and addresses. */
export interface LaunchLabAttributedVault extends LaunchLabFeeVaultAddresses {
  /** The pool creator's wallet. */
  readonly owner: string;
  readonly quoteMint: string;
}

/** One trade's creator fee, as its event states it, in quote base units. */
export interface LaunchLabAttributedTrade {
  readonly id: string;
  readonly creatorFee: bigint;
}

/** What one pool's trades put into the vault. A LaunchLab pool is one launch. */
export interface LaunchLabPoolAttribution {
  /** pool_state, base58. Mapping it to a Bark project is the caller's job. */
  readonly pool: string;
  /** The sum over its trades. 0n is an observed 0. */
  readonly creatorFee: bigint;
  /** In input order. */
  readonly trades: readonly LaunchLabAttributedTrade[];
}

export type LaunchLabVaultAttribution =
  | {
    readonly disposition: "attributed";
    readonly reasons: readonly [];
    readonly vault: LaunchLabAttributedVault;
    /** vaultAfter.amount minus vaultBefore.amount. It equals the sum over all pools. */
    readonly delta: bigint;
    /** In order of first appearance. Empty when the window holds no trade. */
    readonly pools: readonly LaunchLabPoolAttribution[];
  }
  | {
    readonly disposition: "unattributed";
    /** Exactly one reason, about the window. */
    readonly reasons: readonly LaunchLabAttributionReason[];
    readonly vault: LaunchLabAttributedVault;
    readonly delta: bigint;
    /** The sum of all creator fees the events state. */
    readonly eventTotal: bigint;
  }
  | {
    readonly disposition: "unknown";
    /** Every problem found, in input order. */
    readonly reasons: readonly LaunchLabAttributionReason[];
    /** Only when the vault and both reads are trusted. A change in the vault, not an attribution. */
    readonly delta: bigint | null;
  };

const U64_MAX = 0xffff_ffff_ffff_ffffn;

/** A trade whose event decoded and balanced. */
interface TrustedTrade {
  id: string;
  pool: string;
  creatorFee: bigint;
}

/** One vault of a claim read: its address and amount, null when absent. */
interface VaultPart {
  address: string;
  amount: bigint | null;
}

function unknownReason(code: LaunchLabAttributionReasonCode, input: string, message: string): LaunchLabAttributionReason {
  return { code, disposition: "unknown", input, message };
}

function isU64(value: unknown): value is bigint {
  return typeof value === "bigint" && value >= 0n && value <= U64_MAX;
}

/** The vault's addresses, or why there are none. Each field is read once. */
function checkVault(value: unknown): { ok: true; vault: LaunchLabAttributedVault } | { ok: false; reason: LaunchLabAttributionReason } {
  const refused = (code: LaunchLabAttributionReasonCode, message: string) => ({ ok: false as const, reason: unknownReason(code, "vault", message) });
  if (value === null || typeof value !== "object") return refused("invalid-vault", "vault must be a claim read request");
  const { programId, kind, owner, quoteMint } = value as Record<string, unknown>;
  let addresses: LaunchLabFeeVaultAddresses;
  try {
    addresses = launchLabFeeVaultAddresses({ programId, kind, owner, quoteMint } as LaunchLabClaimReadRequest);
  } catch (error) {
    // Its messages never echo the refused value.
    if (error instanceof LaunchLabClaimReadError) return refused("invalid-vault", error.message);
    throw error;
  }
  if (kind !== "creator") return refused("not-creator-vault", "a platform fee vault: only creator fees are attributed here");
  // The claim reader took both as base58 strings of 32 bytes, and such a string has one spelling only.
  return { ok: true, vault: { owner: owner as string, quoteMint: quoteMint as string, ...addresses } };
}

function vaultPart(value: unknown, derivation: "current" | "legacy"): VaultPart | null {
  if (value === null || typeof value !== "object") return null;
  const { derivation: named, address, state, amount } = value as Record<string, unknown>;
  if (named !== derivation || typeof address !== "string") return null;
  if (state === "absent") return { address, amount: null };
  if (state === "observed" && isU64(amount)) return { address, amount };
  return null;
}

/** An absent vault holds nothing. This only counts once the other address held a checked vault. */
function heldBy(part: VaultPart): bigint {
  return part.amount === null ? 0n : part.amount;
}

/**
 * The amount of one claim read, or null once its reason is pushed.
 * `expected` is null when the vault itself was refused; then no address is compared.
 */
function readAmount(value: unknown, input: "vaultBefore" | "vaultAfter", expected: LaunchLabFeeVaultAddresses | null,
  reasons: LaunchLabAttributionReason[]): bigint | null {
  const refuse = (code: LaunchLabAttributionReasonCode, message: string): null => {
    reasons.push(unknownReason(code, input, input + " " + message));
    return null;
  };
  if (value === null || typeof value !== "object") return refuse("malformed-read", "is not a claim read");
  const { state, amount, vaults } = value as Record<string, unknown>;
  if (state === "unknown" || state === "unavailable") return refuse("read-not-observed", "is " + state + ", so it holds no amount");
  if (state !== "observed") return refuse("malformed-read", "is not a claim read");
  if (!isU64(amount)) return refuse("malformed-read", "has no u64 amount");
  if (!Array.isArray(vaults) || vaults.length !== 2) return refuse("malformed-read", "does not list its current and legacy vault");
  // The claim read lists the current vault, then the legacy one.
  const current = vaultPart(vaults[0], "current");
  const legacy = vaultPart(vaults[1], "legacy");
  if (current === null || legacy === null) return refuse("malformed-read", "lists a vault that is neither observed nor absent");
  if (current.amount === null && legacy.amount === null) return refuse("malformed-read", "is observed with neither vault there");
  if (heldBy(current) + heldBy(legacy) !== amount) return refuse("malformed-read", "states an amount its vaults do not hold");
  if (expected !== null && (current.address !== expected.current || legacy.address !== expected.legacy)) {
    return refuse("wrong-vault", "lists other vault addresses than the vault request derives");
  }
  return amount;
}

/** The trusted trades, in input order, or null when any entry is not trusted. Each entry is read once. */
function checkTrades(value: unknown, reasons: LaunchLabAttributionReason[]): TrustedTrade[] | null {
  if (!Array.isArray(value)) {
    reasons.push(unknownReason("invalid-events", "events", "events must be an array of TradeEvent entries"));
    return null;
  }
  const given: unknown[] = [...value];
  // id -> position of its first entry. No prototype, so any string is a plain key.
  const firstAt = Object.create(null) as Record<string, number>;
  // Hex of decoded bytes -> position of their first entry. One trade under two ids would count twice.
  const firstBytesAt = Object.create(null) as Record<string, number>;
  const trades: TrustedTrade[] = [];
  let trusted = true;
  for (let at = 0; at < given.length; at += 1) {
    const input = "events[" + at + "]";
    const entry = given[at];
    if (entry === null || typeof entry !== "object") {
      reasons.push(unknownReason("invalid-event-entry", input, input + " is not an object with an id and data"));
      trusted = false;
      continue;
    }
    const { id, data } = entry as Record<string, unknown>;
    if (typeof id !== "string" || id.length === 0) {
      reasons.push(unknownReason("invalid-event-entry", input, input + " has no non-empty string id"));
      trusted = false;
      continue;
    }
    if (Object.hasOwn(firstAt, id)) {
      reasons.push(unknownReason("duplicate-event-id", input, input + " repeats the id of events[" + firstAt[id] + "]"));
      trusted = false;
      continue;
    }
    firstAt[id] = at;
    const decoded = decodeLaunchLabTradeEvent(data as Uint8Array | null | undefined);
    if (!decoded.ok) {
      reasons.push(unknownReason(decoded.error.code, input, input + ": " + decoded.error.message));
      trusted = false;
      continue;
    }
    // The decoder took these as a Uint8Array of 147 bytes.
    const hex = toHex(data as Uint8Array);
    if (Object.hasOwn(firstBytesAt, hex)) {
      reasons.push(unknownReason("duplicate-event", input, input + " holds the same bytes as events[" + firstBytesAt[hex] + "]"));
      trusted = false;
      continue;
    }
    firstBytesAt[hex] = at;
    trades.push({ id, pool: decoded.event.pool, creatorFee: decoded.event.creatorFee });
  }
  return trusted ? trades : null;
}

function disagreement(delta: bigint, eventTotal: bigint): LaunchLabAttributionReason {
  const reason = (code: LaunchLabAttributionReasonCode, message: string): LaunchLabAttributionReason =>
    ({ code, disposition: "unattributed", input: "window", message });
  if (delta < 0n) return reason("vault-decreased", "the vault fell by " + -delta + ": a claim or another debit is in the window");
  if (delta > eventTotal) {
    return reason("unexplained-delta", "the vault grew by " + delta + ", its events pay " + eventTotal + ": "
      + (delta - eventTotal) + " has no event");
  }
  return reason("fee-not-in-vault", "the events pay " + eventTotal + ", the vault grew by " + delta + ": "
    + (eventTotal - delta) + " never reached it");
}

/** Each pool's own trades and their sum. Pools in order of first appearance. */
function byPool(trades: readonly TrustedTrade[]): LaunchLabPoolAttribution[] {
  const pools: { pool: string; creatorFee: bigint; trades: LaunchLabAttributedTrade[] }[] = [];
  // pool -> its place in `pools`. No prototype, so any string is a plain key.
  const placeOf = Object.create(null) as Record<string, number>;
  for (const trade of trades) {
    if (!Object.hasOwn(placeOf, trade.pool)) {
      placeOf[trade.pool] = pools.length;
      pools.push({ pool: trade.pool, creatorFee: 0n, trades: [] });
    }
    const entry = pools[placeOf[trade.pool]];
    entry.creatorFee += trade.creatorFee;
    entry.trades.push({ id: trade.id, creatorFee: trade.creatorFee });
  }
  return pools;
}

/**
 * Attributes a creator fee vault's change between two reads to the pools whose trades paid it.
 * It never throws for what the caller passes. It reads each input field once.
 */
export function attributeVaultDelta(input: LaunchLabVaultDeltaInput): LaunchLabVaultAttribution {
  if (input === null || typeof input !== "object") {
    return { disposition: "unknown", reasons: [unknownReason("invalid-input", "input", "the input must be an object")], delta: null };
  }
  const { vault, vaultBefore, vaultAfter, events } = input as unknown as Record<string, unknown>;
  const reasons: LaunchLabAttributionReason[] = [];
  const checked = checkVault(vault);
  if (!checked.ok) reasons.push(checked.reason);
  const expected = checked.ok ? checked.vault : null;
  const before = readAmount(vaultBefore, "vaultBefore", expected, reasons);
  const after = readAmount(vaultAfter, "vaultAfter", expected, reasons);
  const trades = checkTrades(events, reasons);
  if (expected === null || before === null || after === null || trades === null) {
    const delta = expected !== null && before !== null && after !== null ? after - before : null;
    return { disposition: "unknown", reasons, delta };
  }

  const delta = after - before;
  let eventTotal = 0n;
  for (const trade of trades) eventTotal += trade.creatorFee;
  if (delta !== eventTotal) {
    return { disposition: "unattributed", reasons: [disagreement(delta, eventTotal)], vault: expected, delta, eventTotal };
  }
  return { disposition: "attributed", reasons: [], vault: expected, delta, pools: byPool(trades) };
}

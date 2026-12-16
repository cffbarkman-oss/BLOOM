import { decodeBase58 } from "@bark/solana";
import { isIdentity } from "./pair-identity.js";

/**
 * LP protection evidence for one pool: which part of its LP is burned, sits at a burn address or is
 * held by a named locker, and the evidence that decided each part.
 *
 * Pure. No RPC, no clock and no provider call: the caller reads and decodes the accounts at one slot,
 * passes those facts and passes the clock (`asOf`). Unix seconds throughout.
 *
 * The honesty rules come from the risk-states spec section 3 (L-1 to L-11), the owner's "facts only"
 * pick M1 (9 Dec 2026) and the research-lp-locker-coverage report:
 * - There is no "unlocked" state (L-3). The LP that is not observed burned, at a burn address or in a
 *   counted lock is `notKnown`: its holder may be a wallet or a locker Bark does not recognise.
 * - "burned" means only an SPL burn, seen as the LP mint supply falling below the venue's own count of
 *   LP minted (PumpSwap `Pool.lp_supply`). LP parked at a burn address is a separate part.
 * - A lock counts only when its program is on the reviewed list, its unlock time and its
 *   cancellability are both known, and it has not reached its unlock time (L-1, L-8, report L4). Any
 *   other lock is listed in `uncounted` with its reason and adds nothing to a share.
 * - A part with no tokens is left out, so no part ever reads "0% burned" or "0% locked" (L-3).
 * - A pre-graduation curve has no LP token: unavailable (L-6). A concentrated-liquidity pool keeps its
 *   liquidity in position NFTs, which this module does not read: unknown (L-5).
 * - Facts that contradict each other give unknown, never a partial claim.
 * - Provider figures (GoPlus, RugCheck, the Raydium API) are not decoded facts. Never pass a provider
 *   percentage in as an amount.
 * Nothing here is a safety verdict, a badge or a "protected" label (M1, L-11).
 */

/** A locker program on the reviewed list. The name is what a display shows ("held by <name>"). */
export interface LpLocker {
  readonly programId: string;
  readonly name: string;
}

/**
 * The reviewed locker list (spec L-1). Raydium LP-Lock: the program pinned as `LOCK` in
 * raydium-migration-events and observed as the Burn & Earn escrow (report W11, O1). Streamflow: the
 * program id from Streamflow's chain-address page (report W9); it runs time locks and vesting
 * contracts in one program, so its decoder must report cancellability. UNCX, Team Finance and Flux
 * are absent because their Solana program ids are unverified: their locks read as unrecognised.
 * Bark's own liquidity controller is absent: it is localnet only (L-10).
 */
export const LP_LOCKERS: readonly LpLocker[] = Object.freeze([
  Object.freeze({ programId: "LockrWmn6K5twhz3y9w1dQERbmgSaRkfnTeTKbpofwE", name: "Raydium LP-Lock" }),
  Object.freeze({ programId: "strmRqUCoQUgGUan5YhzUZa6KqdzwX5L6FpUxfmKg5m", name: "Streamflow" }),
]);

/**
 * Owners no one can sign for. A token account owned by one can never send its tokens. The Solana
 * incinerator is the only entry.
 */
export const LP_BURN_ADDRESSES: readonly string[] = Object.freeze(["1nc1nerator11111111111111111111111111111111"]);

/** One token account of the LP mint, as read at the facts' slot. */
export interface LpTokenAccount {
  readonly address: string;
  readonly mint: string;
  /** The token account's owner (its authority), not the program that owns the account. */
  readonly owner: string;
  readonly amount: bigint;
}

export type LpUnlock =
  | { readonly kind: "permanent" }
  /** The earliest time any of the amount can leave the lock: the cliff or start of a vesting schedule, not its end. */
  | { readonly kind: "at"; readonly time: number }
  | { readonly kind: "not-known" };

/** A lock decoded from an account that a locker program owns. */
export interface LpLock {
  /** The program that owns the lock account, as read. */
  readonly programId: string;
  readonly lockAccount: string;
  readonly mint: string;
  /** The token account holding the locked LP. It must be among the facts' token accounts. */
  readonly vault: string;
  /** LP base units this lock still holds; withdrawn or claimed units are not included. */
  readonly amount: bigint;
  readonly unlock: LpUnlock;
  /** Whether anyone can cancel the lock before it unlocks. Null when the decoded account does not say. */
  readonly cancellable: boolean | null;
  /** Who holds the lock's fee rights (for Raydium LP-Lock, the Fee Key owner). Null when not established. */
  readonly feeRightHolder: string | null;
}

export type LpPoolFacts =
  /** A pre-graduation bonding curve: no LP token exists yet. */
  | { readonly kind: "no-lp-token" }
  /** A concentrated-liquidity pool: liquidity sits in position NFTs, not in a fungible LP token. */
  | { readonly kind: "position-liquidity" }
  | {
    readonly kind: "fungible-lp";
    readonly lpMint: string;
    /** The LP mint's supply at the slot. */
    readonly mintSupply: bigint;
    /**
     * The venue's own count of LP minted, which an SPL burn does not lower (PumpSwap `Pool.lp_supply`).
     * Null when the venue keeps no such verified count: no burn can then be observed.
     */
    readonly supplyWithoutBurns: bigint | null;
    /** At least every lock vault and every account at a burn address. Other holders may be listed; they stay not known. */
    readonly tokenAccounts: readonly LpTokenAccount[];
    readonly locks: readonly LpLock[];
  };

/** Decoded facts for one pool, all read at one slot. */
export interface LpProtectionFacts {
  readonly pool: string;
  readonly venue: string;
  /** Who read the accounts, for example Bark's own RPC read. */
  readonly source: string;
  readonly slot: number;
  /** When the accounts were read. */
  readonly observedAt: number;
  readonly lp: LpPoolFacts;
}

/** An exact fraction of the basis amount; a display rounds a burned or locked share down, never up. */
export interface LpShare {
  readonly numerator: bigint;
  readonly denominator: bigint;
}

export type LpPart =
  | {
    readonly kind: "burned";
    readonly amount: bigint;
    readonly share: LpShare;
    readonly mintSupply: bigint;
    readonly supplyWithoutBurns: bigint;
  }
  | {
    readonly kind: "burn-address";
    readonly amount: bigint;
    readonly share: LpShare;
    readonly tokenAccount: string;
    readonly owner: string;
  }
  | {
    readonly kind: "locked";
    readonly amount: bigint;
    readonly share: LpShare;
    readonly locker: string;
    readonly programId: string;
    readonly lockAccount: string;
    readonly vault: string;
    readonly unlock: Exclude<LpUnlock, { kind: "not-known" }>;
    readonly cancellable: boolean;
    readonly feeRightHolder: string | null;
  };

export type LpUncountedReason = "unrecognised-locker" | "unlock-time-not-known" | "lock-expired" | "cancellability-not-known";

/** A lock that adds nothing to any share; its amount is part of `notKnown`. */
export interface LpUncountedLock {
  readonly reason: LpUncountedReason;
  readonly programId: string;
  /** The locker's name when its program is on the reviewed list, otherwise null. */
  readonly locker: string | null;
  readonly lockAccount: string;
  readonly vault: string;
  readonly amount: bigint;
  /** For "lock-expired" only: the unlock time that has passed ("lock expired at <time>", L-8). */
  readonly expiredAt: number | null;
}

interface LpProvenance {
  readonly pool: string;
  readonly venue: string;
  readonly source: string;
  readonly slot: number;
  readonly observedAt: number;
  /** The clock expiry was judged against: the later of the caller's clock and `observedAt`. */
  readonly asOf: number;
}

export type LpProtection = LpProvenance & (
  | {
    readonly state: "observed";
    readonly lpMint: string;
    /** The denominator of every share: the venue's minted count when known, else the current mint supply. */
    readonly basis: { readonly kind: "supply-without-burns" | "mint-supply"; readonly amount: bigint };
    /** Only parts with tokens, in a fixed order: burned, burn addresses, counted locks. */
    readonly parts: readonly LpPart[];
    /** The rest of the basis. It is "not known", never "unlocked" (L-3). */
    readonly notKnown: { readonly amount: bigint; readonly share: LpShare };
    readonly uncounted: readonly LpUncountedLock[];
  }
  | { readonly state: "unknown"; readonly reason: "no-burn-or-named-lock"; readonly lpMint: string; readonly uncounted: readonly LpUncountedLock[] }
  | { readonly state: "unknown"; readonly reason: "no-lp-supply"; readonly lpMint: string }
  | { readonly state: "unknown"; readonly reason: "inconsistent-facts"; readonly lpMint: string; readonly detail: string }
  | { readonly state: "unknown"; readonly reason: "position-liquidity" }
  | { readonly state: "unavailable"; readonly reason: "no-lp-token" }
);

const U64_MAX = 0xffff_ffff_ffff_ffffn;

function contract(field: string, rule: string): never {
  throw new TypeError("lp-protection: " + field + " " + rule);
}

function key(value: unknown, field: string): string {
  let bytes = 0;
  if (typeof value === "string" && value.length >= 32 && value.length <= 44) {
    try { bytes = decodeBase58(value).length; } catch { bytes = 0; }
  }
  if (bytes !== 32) contract(field, "must be a base58 32-byte address");
  return value as string;
}

function wholeNumber(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) contract(field, "must be a non-negative safe integer");
  return value;
}

function units(value: unknown, field: string): bigint {
  if (typeof value !== "bigint" || value < 0n || value > U64_MAX) contract(field, "must be a u64 bigint");
  return value;
}

function list<T>(value: unknown, field: string): readonly T[] {
  if (!Array.isArray(value)) contract(field, "must be an array");
  return value as readonly T[];
}

function checkedUnlock(value: unknown, field: string): LpUnlock {
  const kind = typeof value === "object" && value !== null ? (value as { kind?: unknown }).kind : undefined;
  if (kind === "permanent" || kind === "not-known") return { kind };
  if (kind === "at") return { kind, time: wholeNumber((value as { time?: unknown }).time, field + ".time") };
  return contract(field, "must be permanent, at or not-known");
}

function checkedLock(value: unknown, at: string): LpLock {
  const lock = (typeof value === "object" && value !== null ? value : contract(at, "must be an object")) as LpLock;
  if (lock.cancellable !== null && typeof lock.cancellable !== "boolean") contract(at + ".cancellable", "must be a boolean or null");
  return {
    programId: key(lock.programId, at + ".programId"),
    lockAccount: key(lock.lockAccount, at + ".lockAccount"),
    mint: key(lock.mint, at + ".mint"),
    vault: key(lock.vault, at + ".vault"),
    amount: units(lock.amount, at + ".amount"),
    unlock: checkedUnlock(lock.unlock, at + ".unlock"),
    cancellable: lock.cancellable,
    feeRightHolder: lock.feeRightHolder === null ? null : key(lock.feeRightHolder, at + ".feeRightHolder"),
  };
}

function checkedAccount(value: unknown, at: string): LpTokenAccount {
  const account = (typeof value === "object" && value !== null ? value : contract(at, "must be an object")) as LpTokenAccount;
  return {
    address: key(account.address, at + ".address"),
    mint: key(account.mint, at + ".mint"),
    owner: key(account.owner, at + ".owner"),
    amount: units(account.amount, at + ".amount"),
  };
}

/** The first contradiction between the facts, or null when they agree. Never echoes an input value. */
function contradiction(lpMint: string, mintSupply: bigint, supplyWithoutBurns: bigint | null,
  accounts: readonly LpTokenAccount[], locks: readonly LpLock[]): string | null {
  if (supplyWithoutBurns !== null && supplyWithoutBurns < mintSupply) return "mint supply above the venue's count of LP minted";
  if (accounts.some(account => account.mint !== lpMint)) return "token account of another mint";
  if (accounts.some((account, i) => accounts.slice(i + 1).some(other => other.address === account.address))) return "token account listed twice";
  if (accounts.reduce((sum, account) => sum + account.amount, 0n) > mintSupply) return "token accounts hold more than the mint supply";
  if (locks.some(lock => lock.mint !== lpMint)) return "lock of another mint";
  if (locks.some((lock, i) => locks.slice(i + 1).some(other => other.lockAccount === lock.lockAccount))) return "lock listed twice";
  for (const lock of locks) {
    const vault = accounts.find(account => account.address === lock.vault);
    if (vault === undefined) return "lock vault not among the token accounts";
    if (LP_BURN_ADDRESSES.includes(vault.owner)) return "lock vault owned by a burn address";
    const held = locks.filter(other => other.vault === lock.vault).reduce((sum, other) => sum + other.amount, 0n);
    if (held > vault.amount) return "locks exceed their vault balance";
  }
  return null;
}

/** A counted lock part, or the reason the lock adds nothing (the first that applies, in this order). */
function judgedLock(lock: LpLock, asOf: number, share: LpShare): LpPart | LpUncountedLock {
  const locker = LP_LOCKERS.find(entry => entry.programId === lock.programId);
  const ids = { programId: lock.programId, lockAccount: lock.lockAccount, vault: lock.vault, amount: lock.amount };
  const uncounted = (reason: LpUncountedReason, expiredAt: number | null = null): LpUncountedLock =>
    ({ reason, ...ids, locker: locker?.name ?? null, expiredAt });
  if (locker === undefined) return uncounted("unrecognised-locker");
  const { unlock, cancellable } = lock;
  if (unlock.kind === "not-known") return uncounted("unlock-time-not-known");
  if (unlock.kind === "at" && unlock.time <= asOf) return uncounted("lock-expired", unlock.time);
  if (cancellable === null) return uncounted("cancellability-not-known");
  return { kind: "locked", ...ids, share, locker: locker.name, unlock, cancellable, feeRightHolder: lock.feeRightHolder };
}

/**
 * The LP protection of one pool from decoded facts, judged at `asOf` (unix seconds). Malformed facts
 * (wrong types, negative or oversized amounts, invalid addresses) throw a TypeError: that is a caller
 * contract error, not an observation. Well-formed facts that contradict each other give unknown.
 */
export function evaluateLpProtection(facts: LpProtectionFacts, asOf: number): LpProtection {
  if (typeof facts !== "object" || facts === null) contract("facts", "must be an object");
  if (!isIdentity(facts.venue)) contract("venue", "must be a non-empty identifier");
  if (!isIdentity(facts.source)) contract("source", "must be a non-empty identifier");
  const provenance: LpProvenance = {
    pool: key(facts.pool, "pool"),
    venue: facts.venue,
    source: facts.source,
    slot: wholeNumber(facts.slot, "slot"),
    observedAt: wholeNumber(facts.observedAt, "observedAt"),
    asOf: Math.max(wholeNumber(asOf, "asOf"), facts.observedAt),
  };
  const lp = typeof facts.lp === "object" && facts.lp !== null ? facts.lp : contract("lp", "must be an object");
  if (lp.kind === "no-lp-token") return { ...provenance, state: "unavailable", reason: "no-lp-token" };
  if (lp.kind === "position-liquidity") return { ...provenance, state: "unknown", reason: "position-liquidity" };
  if (lp.kind !== "fungible-lp") return contract("lp.kind", "must be no-lp-token, position-liquidity or fungible-lp");

  const lpMint = key(lp.lpMint, "lp.lpMint");
  const mintSupply = units(lp.mintSupply, "lp.mintSupply");
  const supplyWithoutBurns = lp.supplyWithoutBurns === null ? null : units(lp.supplyWithoutBurns, "lp.supplyWithoutBurns");
  const accounts = list<unknown>(lp.tokenAccounts, "lp.tokenAccounts").map((value, i) => checkedAccount(value, "lp.tokenAccounts[" + i + "]"));
  const locks = list<unknown>(lp.locks, "lp.locks").map((value, i) => checkedLock(value, "lp.locks[" + i + "]"));

  const detail = contradiction(lpMint, mintSupply, supplyWithoutBurns, accounts, locks);
  if (detail !== null) return { ...provenance, state: "unknown", reason: "inconsistent-facts", lpMint, detail };
  const denominator = supplyWithoutBurns ?? mintSupply;
  if (denominator === 0n) return { ...provenance, state: "unknown", reason: "no-lp-supply", lpMint };
  const share = (numerator: bigint): LpShare => ({ numerator, denominator });

  const parts: LpPart[] = [];
  if (supplyWithoutBurns !== null && supplyWithoutBurns > mintSupply) {
    const amount = supplyWithoutBurns - mintSupply;
    parts.push({ kind: "burned", amount, share: share(amount), mintSupply, supplyWithoutBurns });
  }
  for (const account of accounts) {
    if (account.amount === 0n || !LP_BURN_ADDRESSES.includes(account.owner)) continue;
    parts.push({ kind: "burn-address", amount: account.amount, share: share(account.amount), tokenAccount: account.address, owner: account.owner });
  }
  const uncounted: LpUncountedLock[] = [];
  for (const lock of locks) {
    if (lock.amount === 0n) continue;
    const judged = judgedLock(lock, provenance.asOf, share(lock.amount));
    if ("reason" in judged) uncounted.push(judged);
    else parts.push(judged);
  }
  if (parts.length === 0) return { ...provenance, state: "unknown", reason: "no-burn-or-named-lock", lpMint, uncounted };
  const accounted = parts.reduce((sum, part) => sum + part.amount, 0n);
  return {
    ...provenance, state: "observed", lpMint,
    basis: { kind: supplyWithoutBurns === null ? "mint-supply" : "supply-without-burns", amount: denominator },
    parts, notKnown: { amount: denominator - accounted, share: share(denominator - accounted) }, uncounted,
  };
}

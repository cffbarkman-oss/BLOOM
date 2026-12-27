/**
 * Holder exclusions with evidence, and both views of the top holders.
 *
 * analyseConcentration (holders.ts) drops an excluded owner without a record.
 * This module keeps the record. Every exclusion names its class and its source.
 * A claim without them is refused and listed, and that holder stays in the
 * distribution: missing evidence never removes a holder.
 *
 * The raw view (every holder with a positive balance) and the after-exclusion
 * view (evidenced exclusions removed) are separate lists. They are never merged
 * into one, and both divide by the same named denominator. For balances that
 * is the mint's total supply. Removing a pool or the curve does not shrink the
 * denominator into a "circulating supply" that nobody proved.
 *
 * The trade-net basis (buys minus sells per attributed trader, as derived in
 * metrics.ts) is not a balance and not a share of supply. Its denominator is the
 * net bought across those traders, every share carries that denominator kind,
 * and its label never mentions supply. A trade-net input that carries a total
 * supply is rejected.
 *
 * Exact bigint maths throughout. Shares are exact fractions tagged with their
 * denominator kind. This module is not exported from src/index.ts yet; a later
 * wire-market-intel row does that.
 */

import {
  assertHolderConservation,
  holderIdentityScope,
  type HolderBalance,
  type HolderIdentity,
  type HolderIdentityScope,
} from "./holders.js";

/**
 * Mirrors EXCLUSION_CLASSES in packages/evidence/src/holders.ts, the evidence
 * slot these exclusions fill. A test pins the two lists together (the evidence
 * package depends on this one, so it cannot be imported here).
 */
export const HOLDER_EXCLUSION_CLASSES = ["curve", "pool", "burn", "team-vesting", "known-program-account"] as const;
export type HolderExclusionClass = typeof HOLDER_EXCLUSION_CLASSES[number];

/** What the holder amounts are: observed balances, or trade-derived net buys. */
export type HolderBasis = "balances" | "trade-net";
export type DenominatorKind = "total-supply" | "trade-net-holdings";

/**
 * A request to exclude one holder. Identity is required: a pool's token account
 * and its owner are different keys, and an exclusion applies only to the key it
 * names. Classification and source are the evidence; without them the claim is
 * refused rather than applied.
 */
export interface HolderExclusionClaim {
  readonly owner: string;
  readonly identity: HolderIdentity;
  readonly classification?: string | null;
  /** Who established the class (for example a Bark account read or a venue registry). */
  readonly source?: string | null;
  /** Unix seconds of that observation; null or absent when the source gave none. */
  readonly observedAt?: number | null;
}

export interface ExclusionSource {
  readonly source: string;
  readonly observedAt: number | null;
}

/**
 * Why a claim was not applied. `no-balance`: the named key has no positive
 * balance in this input, which often means the claim named the wrong identity.
 */
export type ExclusionRefusal = "missing-class" | "unknown-class" | "missing-source" | "conflicting-class" | "no-balance";

export interface RefusedExclusion {
  /** Position of the claim in the input list. */
  readonly index: number;
  readonly owner: string;
  readonly identity: HolderIdentity;
  readonly reason: ExclusionRefusal;
}

/** An exact fraction that always names what it is a fraction of. */
export interface BasisShare {
  readonly numerator: bigint;
  readonly denominator: bigint;
  readonly of: DenominatorKind;
}

/**
 * The named denominator. Label wording is a proposal; the final UI copy is
 * open and belongs to the token-page pass. The trade-net label must never
 * mention supply, whatever copy is chosen.
 */
export type HolderDenominator =
  | {
      readonly kind: "total-supply";
      /** Null when total supply was not observed; every share is then null. */
      readonly amount: bigint | null;
      readonly label: "of total supply";
    }
  | {
      readonly kind: "trade-net-holdings";
      readonly amount: bigint;
      readonly label: "of net bought in observed trades";
      readonly caveat: string;
    };

export const TRADE_NET_CAVEAT =
  "Buys minus sells per attributed trader in observed trades. Transfers are not indexed, " +
  "so this is not a holding and not a share of supply.";

export interface HolderRow {
  /** 1-based position in this view; equal amounts are ordered by identity, then key. */
  readonly rank: number;
  readonly owner: string;
  readonly identity: HolderIdentity;
  readonly amount: bigint;
  readonly share: BasisShare | null;
}

export interface RawHolderRow extends HolderRow {
  /** The evidenced class that removes this holder from the after-exclusion view, or null. */
  readonly excludedAs: HolderExclusionClass | null;
}

export interface TopCut {
  /** Requested cut. */
  readonly n: number;
  /** Holders actually summed: fewer than n when the view is smaller. */
  readonly holders: number;
  readonly amount: bigint;
  readonly share: BasisShare | null;
}

export interface HolderView<Row extends HolderRow> {
  readonly identity: HolderIdentityScope;
  readonly holderCount: number;
  readonly amount: bigint;
  readonly share: BasisShare | null;
  readonly top: readonly Row[];
  readonly topCuts: readonly TopCut[];
}

export interface AppliedExclusion {
  readonly owner: string;
  readonly identity: HolderIdentity;
  readonly classification: HolderExclusionClass;
  /** Every agreeing source, deduplicated, ordered by source then time. */
  readonly sources: readonly ExclusionSource[];
  readonly amount: bigint;
  readonly share: BasisShare | null;
}

export interface HolderExclusionReport {
  readonly basis: HolderBasis;
  readonly denominator: HolderDenominator;
  /** Every holder with a positive balance, excluded ones included and marked. */
  readonly raw: HolderView<RawHolderRow>;
  /** Holders left after evidenced exclusions, over the same denominator. */
  readonly afterExclusion: HolderView<HolderRow>;
  /** Applied exclusions, in raw-view order. */
  readonly exclusions: readonly AppliedExclusion[];
  /** Claims not applied, in input order. */
  readonly refused: readonly RefusedExclusion[];
}

export type HolderExclusionInput =
  | {
      readonly basis: "balances";
      readonly holders: readonly HolderBalance[];
      /** Required; null when total supply was not observed. */
      readonly totalSupply: bigint | null;
      readonly exclusions?: readonly HolderExclusionClaim[];
    }
  | {
      readonly basis: "trade-net";
      /** Positive net base bought per attributed trader (owner identity). */
      readonly holders: readonly HolderBalance[];
      readonly exclusions?: readonly HolderExclusionClaim[];
    };

export interface HolderExclusionOptions {
  /** Rows kept per view. Default 50. */
  readonly limit?: number;
  /** Top-N cuts per view. Default [1, 5, 10, 20]. */
  readonly topCuts?: readonly number[];
}

// Plain arrays and null-prototype records, not Map or Set: this module holds no
// store, and the privacy data map gate counts every Map or Set as storage.
const IDENTITY_KINDS: readonly string[] = ["owner", "token-account"];
const isIdentity = (value: unknown): value is HolderIdentity =>
  typeof value === "string" && IDENTITY_KINDS.includes(value);
const isExclusionClass = (value: unknown): value is HolderExclusionClass =>
  typeof value === "string" && (HOLDER_EXCLUSION_CLASSES as readonly string[]).includes(value);
const CONTROL = /[\u0000-\u001f\u007f]/u;
const SOURCE_MAX = 128;

interface Entry {
  readonly owner: string;
  readonly identity: HolderIdentity;
  readonly amount: bigint;
}

const keyOf = (identity: string, owner: string): string => identity + ":" + owner;
const isBlank = (value: unknown): boolean =>
  value === undefined || value === null || (typeof value === "string" && value.trim() === "");

function compareEntries(a: Entry, b: Entry): number {
  if (a.amount !== b.amount) return a.amount > b.amount ? -1 : 1;
  if (a.identity !== b.identity) return a.identity < b.identity ? -1 : 1;
  return a.owner < b.owner ? -1 : a.owner > b.owner ? 1 : 0;
}

function positiveCount(value: unknown, name: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) {
    throw new RangeError(name + " must be a positive safe integer");
  }
  return value;
}

function readOptions(options: HolderExclusionOptions): { limit: number; cuts: number[] } {
  const limit = positiveCount(options.limit ?? 50, "limit");
  const requested = options.topCuts ?? [1, 5, 10, 20];
  if (!Array.isArray(requested)) throw new RangeError("topCuts must be an array");
  const cuts = requested.map(cut => positiveCount(cut, "topCuts entry"));
  if (cuts.some((cut, i) => cuts.indexOf(cut) !== i)) throw new RangeError("topCuts must not repeat a cut");
  return { limit, cuts };
}

/** Validate every row, then merge owner rows. Duplicate token accounts are an error, as in holders.ts. */
function mergeHolders(holders: unknown, basis: HolderBasis, totalSupply: bigint | null): Record<string, Entry | undefined> {
  if (!Array.isArray(holders)) throw new TypeError("holders must be an array");
  for (const holder of holders as unknown[]) {
    if (typeof holder !== "object" || holder === null) throw new TypeError("holder rows must be objects");
  }
  const rows = holders as readonly HolderBalance[];
  assertHolderConservation(rows.map(holder => holder.amount), totalSupply);
  const merged: Record<string, Entry | undefined> = Object.create(null);
  for (const holder of rows) {
    const identity: unknown = holder.identity ?? "owner";
    if (!isIdentity(identity)) throw new TypeError("invalid holder identity");
    if (basis === "trade-net" && identity !== "owner") {
      throw new TypeError("trade-net holders are traders: owner identity only");
    }
    if (typeof holder.owner !== "string" || holder.owner.trim() === "") throw new TypeError("missing holder identity");
    const key = keyOf(identity, holder.owner);
    const current = merged[key];
    if (identity === "token-account" && current !== undefined) {
      throw new Error("duplicate token account in holder balances");
    }
    merged[key] = { owner: holder.owner, identity, amount: (current?.amount ?? 0n) + holder.amount };
  }
  return merged;
}

interface Claim {
  readonly index: number;
  readonly owner: string;
  readonly identity: HolderIdentity;
  readonly classification: unknown;
  readonly source: unknown;
  readonly observedAt: number | null;
}

/** Structural checks throw; missing or unrecognised evidence is decided later, as a refusal. */
function readClaims(claims: unknown): Claim[] {
  if (claims === undefined) return [];
  if (!Array.isArray(claims)) throw new TypeError("exclusions must be an array");
  return (claims as unknown[]).map((value, index): Claim => {
    if (typeof value !== "object" || value === null) throw new TypeError("exclusion claims must be objects");
    const claim = value as Record<string, unknown>;
    const { owner, identity, classification, source } = claim;
    if (typeof owner !== "string" || owner.trim() === "") throw new TypeError("exclusion owner must be a non-blank string");
    if (!isIdentity(identity)) {
      throw new TypeError("exclusion identity must be owner or token-account");
    }
    if (classification !== undefined && classification !== null && typeof classification !== "string") {
      throw new TypeError("exclusion classification must be a string");
    }
    if (!isBlank(source) && (typeof source !== "string" || source !== source.trim() ||
        source.length > SOURCE_MAX || CONTROL.test(source))) {
      throw new TypeError("exclusion source must be a trimmed single-line string of at most 128 characters");
    }
    const observedAt = claim.observedAt ?? null;
    if (observedAt !== null && (typeof observedAt !== "number" || !Number.isSafeInteger(observedAt) || observedAt < 0)) {
      throw new RangeError("exclusion observedAt must be nonnegative unix seconds or null");
    }
    return { index, owner, identity, classification, source, observedAt };
  });
}

function evidenceRefusal(claim: Claim): ExclusionRefusal | null {
  if (isBlank(claim.classification)) return "missing-class";
  if (!isExclusionClass(claim.classification)) return "unknown-class";
  if (isBlank(claim.source)) return "missing-source";
  return null;
}

function sortSources(sources: readonly ExclusionSource[]): ExclusionSource[] {
  const sorted = sources.slice().sort((a, b) =>
    a.source < b.source ? -1 : a.source > b.source ? 1
      : a.observedAt === b.observedAt ? 0 : a.observedAt === null ? -1 : b.observedAt === null ? 1
        : a.observedAt - b.observedAt);
  // Equal sources sort next to each other, so dropping a repeat of the previous one deduplicates.
  return sorted.filter((item, i) =>
    i === 0 || item.source !== sorted[i - 1]!.source || item.observedAt !== sorted[i - 1]!.observedAt);
}

/**
 * Builds the raw and after-exclusion views of a holder distribution.
 *
 * Throws on malformed input: amounts that are not nonnegative bigints, balances
 * above a known total supply, duplicate token accounts, a trade-net input with a
 * total supply or a token-account holder, malformed claims or options. Claims
 * whose evidence is missing, unrecognised or conflicting are refused, not thrown.
 */
export function analyseHolderExclusions(
  input: HolderExclusionInput,
  options: HolderExclusionOptions = {},
): HolderExclusionReport {
  if (typeof input !== "object" || input === null) throw new TypeError("holder exclusion input must be an object");
  const basis: unknown = input.basis;
  if (basis !== "balances" && basis !== "trade-net") throw new TypeError("basis must be balances or trade-net");
  let totalSupply: bigint | null = null;
  if (basis === "balances") {
    if (!Object.hasOwn(input, "totalSupply")) {
      throw new TypeError("balances basis needs totalSupply (null when not observed)");
    }
    totalSupply = (input as { totalSupply: bigint | null }).totalSupply;
  } else if (Object.hasOwn(input, "totalSupply")) {
    throw new TypeError("trade-net basis has no supply denominator; totalSupply is not accepted");
  }
  const { limit, cuts } = readOptions(options);
  const merged = mergeHolders(input.holders, basis, totalSupply);
  const claims = readClaims(input.exclusions);

  const entries = Object.values(merged)
    .filter((entry): entry is Entry => entry !== undefined && entry.amount > 0n)
    .sort(compareEntries);
  let rawAmount = 0n;
  for (const entry of entries) rawAmount += entry.amount;

  const denominator: HolderDenominator = basis === "balances"
    ? Object.freeze({ kind: "total-supply" as const, amount: totalSupply, label: "of total supply" as const })
    : Object.freeze({
        kind: "trade-net-holdings" as const, amount: rawAmount,
        label: "of net bought in observed trades" as const, caveat: TRADE_NET_CAVEAT,
      });
  const share = (amount: bigint): BasisShare | null =>
    denominator.amount === null || denominator.amount === 0n
      ? null
      : Object.freeze({ numerator: amount, denominator: denominator.amount, of: denominator.kind });

  // Group evidenced claims by key; refuse the rest.
  const refused: RefusedExclusion[] = [];
  const refuse = (claim: Claim, reason: ExclusionRefusal): void => {
    refused.push(Object.freeze({ index: claim.index, owner: claim.owner, identity: claim.identity, reason }));
  };
  const groups: Record<string, Claim[] | undefined> = Object.create(null);
  for (const claim of claims) {
    const reason = evidenceRefusal(claim);
    if (reason !== null) {
      refuse(claim, reason);
      continue;
    }
    const key = keyOf(claim.identity, claim.owner);
    groups[key] = [...(groups[key] ?? []), claim];
  }
  const accepted: Record<string, { classification: HolderExclusionClass; sources: ExclusionSource[] } | undefined> =
    Object.create(null);
  for (const key of Object.keys(groups)) {
    const group = groups[key]!;
    const classification = group[0]!.classification as HolderExclusionClass;
    // S-8: disagreeing sources are a conflict, not a silent pick; the holder stays included.
    const reason: ExclusionRefusal | null = group.some(claim => claim.classification !== classification) ? "conflicting-class"
      : (merged[key]?.amount ?? 0n) > 0n ? null : "no-balance";
    if (reason !== null) {
      for (const claim of group) refuse(claim, reason);
      continue;
    }
    accepted[key] = {
      classification,
      sources: sortSources(group.map(claim => ({ source: claim.source as string, observedAt: claim.observedAt }))),
    };
  }
  refused.sort((a, b) => a.index - b.index);

  const row = (entry: Entry, index: number): HolderRow => ({
    rank: index + 1, owner: entry.owner, identity: entry.identity, amount: entry.amount, share: share(entry.amount),
  });
  function view<Row extends HolderRow>(members: readonly Entry[], toRow: (entry: Entry, index: number) => Row): HolderView<Row> {
    let amount = 0n;
    for (const member of members) amount += member.amount;
    const topCuts = cuts.map((n): TopCut => {
      const holders = Math.min(n, members.length);
      let sum = 0n;
      for (let i = 0; i < holders; i += 1) sum += members[i]!.amount;
      return Object.freeze({ n, holders, amount: sum, share: share(sum) });
    });
    return Object.freeze({
      identity: holderIdentityScope(members as Entry[]),
      holderCount: members.length,
      amount,
      share: share(amount),
      top: Object.freeze(members.slice(0, limit).map((member, index) => Object.freeze(toRow(member, index)))),
      topCuts: Object.freeze(topCuts),
    });
  }

  const raw = view<RawHolderRow>(entries, (entry, index) => ({
    ...row(entry, index), excludedAs: accepted[keyOf(entry.identity, entry.owner)]?.classification ?? null,
  }));
  const afterExclusion = view<HolderRow>(entries.filter(entry => accepted[keyOf(entry.identity, entry.owner)] === undefined), row);
  const exclusions = entries.flatMap((entry): AppliedExclusion[] => {
    const found = accepted[keyOf(entry.identity, entry.owner)];
    return found === undefined ? [] : [Object.freeze({
      owner: entry.owner, identity: entry.identity, classification: found.classification,
      sources: Object.freeze(found.sources.map(item => Object.freeze({ ...item }))),
      amount: entry.amount, share: share(entry.amount),
    })];
  });

  return Object.freeze({
    basis, denominator, raw, afterExclusion, exclusions: Object.freeze(exclusions), refused: Object.freeze(refused),
  });
}

/** Hundredths of a percent, rounded half up; a nonzero share never prints as 0 and a partial one never as 100. */
function percentText(numerator: bigint, denominator: bigint): string {
  if (denominator <= 0n || numerator < 0n || numerator > denominator) throw new RangeError("share must be within [0, 1]");
  const hundredths = (numerator * 20_000n + denominator) / (2n * denominator);
  if (numerator > 0n && hundredths === 0n) return "<0.01%";
  if (numerator < denominator && hundredths === 10_000n) return ">99.99%";
  return String(hundredths / 100n) + "." + String(hundredths % 100n).padStart(2, "0") + "%";
}

/**
 * Display text for one share, labelled by its own denominator. A share from
 * another denominator is rejected, so a trade-net share cannot be printed as
 * a share of supply.
 */
export function shareLabel(share: BasisShare | null, denominator: HolderDenominator): string {
  if (share === null) {
    if (denominator.amount !== null && denominator.amount !== 0n) {
      throw new TypeError("share missing for an observed nonzero denominator");
    }
    if (denominator.kind === "trade-net-holdings") return "share unavailable: no net buys observed";
    return denominator.amount === null
      ? "share unavailable: total supply not observed"
      : "share unavailable: total supply is zero";
  }
  if (share.of !== denominator.kind || share.denominator !== denominator.amount) {
    throw new TypeError("share does not belong to this denominator");
  }
  return percentText(share.numerator, share.denominator) + " " + denominator.label;
}

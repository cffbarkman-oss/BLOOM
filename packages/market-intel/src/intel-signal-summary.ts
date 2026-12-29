/**
 * Composite market-intel signal summary for one token: authority flags,
 * bundled entry and community belief.
 *
 * One call runs three existing analyses and states the result as one summary
 * for a token page:
 * - `assessAuthorityFlags` gives the eight authority and Token-2022 checks;
 * - `detectBundles` gives the bundled-entry check over the mint's early buys;
 * - `beliefSplit` gives the believer and doubter split.
 *
 * The rules come from the risk-state spec, `docs/bark/engineering/risk-states/SPEC.md`.
 * - Missing evidence never reads as absence (S-2). An empty buy set, zero votes,
 *   or no bundle found while a funder is unresolved, reads "not known", never "no
 *   bundle" or "0%". Each unanswered check is listed as a gap, with one reason
 *   code and its exact text (S-5).
 * - There is no aggregate score (S-4). The summary counts answered checks and
 *   lists each concern with its own evidence text; nothing is averaged or
 *   weighted, and no concern hides a gap.
 * - Belief is community opinion, not evidence. It is reported beside the nine
 *   checks and never raises, lowers or completes them.
 * - Sharing a funder that the caller has labelled as an exchange or a service is
 *   no bundle, because such an address funds many unrelated wallets. It is not an
 *   answer either: with no bundle found, the check then reads "not known".
 * - Token amounts use exact bigint maths, and every share is integer basis points.
 *
 * Inputs are checked before use and malformed input throws: buys, votes and
 * their non-observed reasons are contract errors, never defaults. Pure and
 * deterministic: no network, clock, file system or environment. Buys are put in
 * one canonical order first, so the same buys in any order give the same summary.
 */

import {
  FLAG_REASON_TEXT,
  assessAuthorityFlags,
  type AuthorityFlagId,
  type AuthorityFlagReport,
  type Fact,
  type FactUnavailableReason,
  type FactUnknownReason,
  type FlagReason,
  type FlagStatus,
  type SourcedAuthorityFacts,
} from "./authority-flags.js";
import { beliefSplit, type BeliefSplit } from "./belief-sentiment.js";
import { detectBundles, type Bundle, type BundleConfidence, type ServiceFunding, type WalletBuy } from "./bundles.js";
import type { FunderLabel } from "./clusters.js";

/** The nine risk checks: the eight authority flags, then bundled entry. */
export type IntelCheckId = AuthorityFlagId | "bundled-entry";

/** The spec's reason codes plus four this summary adds for its own inputs. */
export type IntelReason = FlagReason | "no-buys-examined" | "funders-unresolved" | "service-funder" | "no-votes";

/** Exact display text per reason code. The spec's codes keep the spec's words. */
export const INTEL_REASON_TEXT: Readonly<Record<IntelReason, string>> = Object.freeze({
  ...FLAG_REASON_TEXT,
  "no-buys-examined": "Not known: no early buys were examined.",
  "funders-unresolved": "Not known: no bundle found, but some funders are unresolved.",
  "service-funder": "Not known: no bundle found, but wallets share an exchange or service funder.",
  "no-votes": "Not known: no believers or doubters yet.",
});

/**
 * Largest believer plus doubter total accepted. It keeps every intermediate of
 * the belief share below 2^53, so the share is exact to the basis point.
 */
export const MAX_BELIEF_VOTES = 100_000_000_000;

/** Believer and doubter counts for one token. */
export interface BeliefVotes {
  believers: number;
  doubters: number;
}

export interface TokenIntelSignalInput {
  /** The mint every authority source must describe. */
  mint: string;
  /** Every authority source read for the mint. Empty means none is integrated. */
  authoritySources: readonly SourcedAuthorityFacts[];
  /** The mint's early buys (about its first block or two), or the reason they are missing. */
  earlyBuys: Fact<readonly WalletBuy[]>;
  /** Labels already held for the funders of those buys. A labelled exchange or service makes no bundle. */
  funderLabels?: readonly FunderLabel[];
  /** The belief vote counts, or why they are missing. */
  belief: Fact<BeliefVotes>;
}

/** One check as the summary states it. */
export interface IntelSignalLine {
  id: IntelCheckId;
  status: FlagStatus;
  /** Set exactly when the status is unknown or unavailable. */
  reason: IntelReason | null;
  text: string;
}

/** What the bundle detector examined and found, at its default settings. */
export interface BundledEntryFacts {
  buysExamined: number;
  /** Examined buys with no resolved funder; the shared-funder pass cannot see these buys. */
  buysWithoutFunder: number;
  firstSlot: number;
  lastSlot: number;
  /** The detector's bundles, in its order. */
  bundles: Bundle[];
  /** Shared exchange or service funding that a label kept out of the bundles, and out of every number here. */
  serviceFunding: ServiceFunding[];
  bundledWallets: number;
  largestBundle: number;
  /** Null when no bundle was found. */
  highestConfidence: BundleConfidence | null;
  /** Token base units bought inside reported bundles. */
  bundledTokens: bigint;
  /** Token base units bought by every examined buy. */
  examinedTokens: bigint;
  /** bundledTokens / examinedTokens in basis points, rounded up so a bundle never reads as 0; null when no tokens were examined. */
  bundledShareBps: number | null;
}

export interface BundledEntrySignal {
  id: "bundled-entry";
  status: FlagStatus;
  reason: IntelReason | null;
  text: string;
  /** Null unless at least one buy was examined. */
  facts: BundledEntryFacts | null;
}

/** An opinion is not true or false: it is observed, unknown or unavailable. */
export type BeliefStatus = "observed" | "unknown" | "unavailable";

export interface BeliefSignal {
  status: BeliefStatus;
  reason: IntelReason | null;
  text: string;
  /**
   * `beliefSplit`'s own result, unchanged. Its whole percent rounds a
   * floating-point quotient, so an exact half can round down (29 of 200 gives
   * 14). Show `beliefBps` where the exact figure matters.
   */
  split: BeliefSplit | null;
  /** Believers' share in basis points, exact and rounded half up; null unless observed. */
  beliefBps: number | null;
}

/**
 * The summary's first line. "concerns-observed" wins over gaps. "incomplete"
 * means no concern among the answered checks, with at least one check unanswered.
 */
export type IntelHeadline = "concerns-observed" | "incomplete" | "no-concern-observed";

/** Answered-check counts over the nine checks (S-1, S-4): never a grade. */
export interface IntelCheckCounts {
  total: number;
  /** Observed checks, true or false. */
  answered: number;
  /** Answered authority flags resting on providers alone; spec Q5 is open. */
  answeredByProviderOnly: number;
  /** Observed-true checks. */
  concerns: number;
  unknown: number;
  unavailable: number;
}

export interface TokenIntelSignalSummary {
  mint: string;
  headline: IntelHeadline;
  headlineText: string;
  /** Observed-true checks: authority flags in spec order, then bundled entry. */
  concerns: IntelSignalLine[];
  /** Unknown or unavailable checks in the same order, each with its reason code. */
  gaps: IntelSignalLine[];
  checks: IntelCheckCounts;
  /** The full authority report, for the expanded view. */
  authority: AuthorityFlagReport;
  bundledEntry: BundledEntrySignal;
  belief: BeliefSignal;
}

const ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const U64_MAX = 18_446_744_073_709_551_615n;
const UNKNOWN_REASONS: readonly FactUnknownReason[] = ["field-missing", "no-provider-record", "ambiguous", "method-unpublished"];
const UNAVAILABLE_REASONS: readonly FactUnavailableReason[] = ["not-integrated", "source-error", "mainnet-read-off"];
const CONFIDENCE_RANK: Readonly<Record<BundleConfidence, number>> = Object.freeze({ low: 1, medium: 2, high: 3 });

function asRecord(name: string, value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new TypeError(name + " must be an object");
  return value as Record<string, unknown>;
}

function requireAddress(name: string, value: unknown): string {
  if (typeof value !== "string" || !ADDRESS.test(value)) throw new TypeError(name + " must be a base58 address");
  return value;
}

function requireCount(name: string, value: unknown, max: number): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > max) {
    throw new RangeError(name + " must be an integer from 0 to " + max);
  }
  return value;
}

function requireUnits(name: string, value: unknown): bigint {
  if (typeof value !== "bigint" || value < 0n || value > U64_MAX) throw new RangeError(name + " must be u64 base units");
  return value;
}

function checkFact<T>(name: string, fact: unknown, checkValue: (value: unknown) => T): Fact<T> {
  const record = asRecord(name, fact);
  const { status, reason } = record;
  if (status === "observed") return { status, value: checkValue(record.value) };
  if (status === "unknown") {
    if (!(UNKNOWN_REASONS as readonly unknown[]).includes(reason)) {
      throw new TypeError(name + " is unknown without an unknown reason from the spec table");
    }
    return { status, reason: reason as FactUnknownReason };
  }
  if (status === "unavailable") {
    if (!(UNAVAILABLE_REASONS as readonly unknown[]).includes(reason)) {
      throw new TypeError(name + " is unavailable without an unavailable reason from the spec table");
    }
    return { status, reason: reason as FactUnavailableReason };
  }
  throw new TypeError(name + ".status must be observed, unknown or unavailable");
}

function checkBuys(name: string, value: unknown): WalletBuy[] {
  if (!Array.isArray(value)) throw new TypeError(name + " must be an array");
  const checked: WalletBuy[] = [];
  // An index loop, so a hole in a sparse array is refused like any other non-object.
  for (let position = 0; position < value.length; position += 1) {
    const label = name + "[" + position + "]";
    const record = asRecord(label, value[position]);
    const buy: WalletBuy = {
      wallet: requireAddress(label + ".wallet", record.wallet),
      slot: requireCount(label + ".slot", record.slot, Number.MAX_SAFE_INTEGER),
      txIndex: requireCount(label + ".txIndex", record.txIndex, Number.MAX_SAFE_INTEGER),
      tokens: requireUnits(label + ".tokens", record.tokens),
      sol: requireUnits(label + ".sol", record.sol),
    };
    if (record.funder !== undefined) buy.funder = requireAddress(label + ".funder", record.funder);
    checked.push(buy);
  }
  return checked;
}

function checkFunderLabels(name: string, value: unknown): FunderLabel[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new TypeError(name + " must be an array");
  // Array.from also visits the holes of a sparse array, so they are refused.
  return Array.from(value, (item: unknown, position) => {
    const label = name + "[" + position + "]";
    const { address, kind, source } = asRecord(label, item);
    for (const [field, text] of Object.entries({ kind, source })) {
      if (typeof text !== "string" || text.trim().length === 0) throw new TypeError(label + "." + field + " must be a nonempty string");
    }
    return { address: requireAddress(label + ".address", address), kind: kind as string, source: source as string };
  });
}

function checkVotes(name: string, value: unknown): BeliefVotes {
  const record = asRecord(name, value);
  const believers = requireCount(name + ".believers", record.believers, MAX_BELIEF_VOTES);
  const doubters = requireCount(name + ".doubters", record.doubters, MAX_BELIEF_VOTES);
  if (believers + doubters > MAX_BELIEF_VOTES) {
    throw new RangeError(name + " must hold at most " + MAX_BELIEF_VOTES + " votes in total");
  }
  return { believers, doubters };
}

/** A total order on every field, so ties at one position no longer depend on input order. */
function compareBuys(a: WalletBuy, b: WalletBuy): number {
  if (a.slot !== b.slot) return a.slot - b.slot;
  if (a.txIndex !== b.txIndex) return a.txIndex - b.txIndex;
  if (a.wallet !== b.wallet) return a.wallet < b.wallet ? -1 : 1;
  const left = a.funder ?? "";
  const right = b.funder ?? "";
  if (left !== right) return left < right ? -1 : 1;
  if (a.tokens !== b.tokens) return a.tokens < b.tokens ? -1 : 1;
  if (a.sol !== b.sol) return a.sol < b.sol ? -1 : 1;
  return 0;
}

/** part / whole in basis points, rounded up. `whole` must be positive. */
function shareBpsRoundedUp(part: bigint, whole: bigint): number {
  return Number((part * 10_000n + whole - 1n) / whole);
}

/**
 * part / whole in basis points, rounded half up. Both are safe integers with
 * part <= whole <= MAX_BELIEF_VOTES and whole > 0, so the numerator and
 * denominator below are exact doubles. The true quotient is then a whole
 * number, or at least 1/denominator (5e-12) below the next one. That gap is
 * wider than half a double's spacing at 10,000 (about 9.1e-13), so flooring the
 * double quotient gives the exact floor.
 */
function shareBpsHalfUp(part: number, whole: number): number {
  return Math.floor((20_000 * part + whole) / (2 * whole));
}

function grouped(value: number | bigint): string {
  return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

function plural(count: number, word: string): string {
  return grouped(count) + " " + word + (count === 1 ? "" : "s");
}

function percentText(bps: number): string {
  return Math.floor(bps / 100) + "." + String(bps % 100).padStart(2, "0") + "%";
}

function bundledEntrySignal(earlyBuys: Fact<WalletBuy[]>, funderLabels: readonly FunderLabel[]): BundledEntrySignal {
  if (earlyBuys.status !== "observed") {
    return { id: "bundled-entry", status: earlyBuys.status, reason: earlyBuys.reason, text: INTEL_REASON_TEXT[earlyBuys.reason], facts: null };
  }
  const ordered = [...earlyBuys.value].sort(compareBuys);
  const first = ordered[0];
  const last = ordered[ordered.length - 1];
  if (first === undefined || last === undefined) {
    return { id: "bundled-entry", status: "unknown", reason: "no-buys-examined", text: INTEL_REASON_TEXT["no-buys-examined"], facts: null };
  }
  const report = detectBundles(ordered, { funderLabels });
  const serviceFunding = report.serviceFunding ?? [];
  let examinedTokens = 0n;
  let buysWithoutFunder = 0;
  for (const buy of ordered) {
    examinedTokens += buy.tokens;
    if (buy.funder === undefined) buysWithoutFunder += 1;
  }
  let bundledTokens = 0n;
  let highestConfidence: BundleConfidence | null = null;
  for (const bundle of report.bundles) {
    bundledTokens += bundle.tokens;
    if (highestConfidence === null || CONFIDENCE_RANK[bundle.confidence] > CONFIDENCE_RANK[highestConfidence]) {
      highestConfidence = bundle.confidence;
    }
  }
  const facts: BundledEntryFacts = {
    buysExamined: ordered.length,
    buysWithoutFunder,
    firstSlot: first.slot,
    lastSlot: last.slot,
    bundles: report.bundles,
    serviceFunding,
    bundledWallets: report.bundledWallets,
    largestBundle: report.largestBundle,
    highestConfidence,
    bundledTokens,
    examinedTokens,
    bundledShareBps: examinedTokens === 0n ? null : shareBpsRoundedUp(bundledTokens, examinedTokens),
  };
  // One fixed phrase for any slot span keeps each sentence's word count the same for every input.
  const scope = plural(facts.buysExamined, "examined buy") + " from slot " + facts.firstSlot + " to slot " + facts.lastSlot;
  if (report.bundles.length > 0) {
    let text =
      "Bundled entry: " + plural(facts.bundledWallets, "wallet") + " in " + plural(report.bundles.length, "bundle") +
      ", highest confidence " + highestConfidence + ". " +
      (facts.bundledShareBps === null
        ? "Their token share is not known: the " + scope + " report no token amounts."
        : "Together they bought " + percentText(facts.bundledShareBps) + " of the tokens in " + scope + ".");
    if (buysWithoutFunder > 0) {
      text += " " + grouped(buysWithoutFunder) + " of " + grouped(facts.buysExamined) +
        " buys have no resolved funder, so more shared-funder bundles may exist.";
    }
    if (serviceFunding.length > 0) text += " Shared funding from an exchange or service is not counted as a link.";
    return { id: "bundled-entry", status: "observed-true", reason: null, text, facts };
  }
  if (buysWithoutFunder > 0) {
    return { id: "bundled-entry", status: "unknown", reason: "funders-unresolved", text: INTEL_REASON_TEXT["funders-unresolved"], facts };
  }
  if (serviceFunding.length > 0) {
    return { id: "bundled-entry", status: "unknown", reason: "service-funder", text: INTEL_REASON_TEXT["service-funder"], facts };
  }
  return {
    id: "bundled-entry",
    status: "observed-false",
    reason: null,
    text: "No bundle found in the " + scope + ", with every funder resolved, at the detector's default settings.",
    facts,
  };
}

function beliefSignal(belief: Fact<BeliefVotes>): BeliefSignal {
  if (belief.status !== "observed") {
    return { status: belief.status, reason: belief.reason, text: INTEL_REASON_TEXT[belief.reason], split: null, beliefBps: null };
  }
  const split = beliefSplit(belief.value.believers, belief.value.doubters);
  if (split.total === 0) {
    return { status: "unknown", reason: "no-votes", text: INTEL_REASON_TEXT["no-votes"], split, beliefBps: null };
  }
  const beliefBps = shareBpsHalfUp(split.believers, split.total);
  const text =
    "Belief " + percentText(beliefBps) + " from " + plural(split.total, "vote") + ": " + plural(split.believers, "believer") +
    " and " + plural(split.doubters, "doubter") + ". Community opinion, not evidence: it is not counted as a check.";
  return { status: "observed", reason: null, text, split, beliefBps };
}

function headlineText(headline: IntelHeadline, checks: IntelCheckCounts): string {
  const gaps = checks.unknown + checks.unavailable;
  if (headline === "concerns-observed") {
    return (
      "Concern observed in " + checks.concerns + " of " + checks.total + " checks" +
      (gaps > 0 ? "; " + gaps + " checks not known or unavailable." : ".")
    );
  }
  if (headline === "incomplete") {
    if (checks.answered === 0) return "None of the " + checks.total + " checks answered: nothing is known yet.";
    return (
      gaps + " of " + checks.total + " checks not known or unavailable; the other " +
      checks.answered + " show no concern, each for its stated scope."
    );
  }
  return "No concern observed in any of the " + checks.total + " checks; each holds only for its stated scope. This is not a guarantee.";
}

/**
 * Summarizes the authority, bundled-entry and belief signals for one mint.
 *
 * Throws on malformed input, such as an invalid mint, authority source, buy,
 * funder label or vote count. A non-observed fact needs a reason from the table of its
 * state, or it throws too. The authority rules are `assessAuthorityFlags`'s own. Bundles use
 * the detector's default settings, so every summary means the same thing.
 */
export function summarizeTokenIntelSignals(input: TokenIntelSignalInput): TokenIntelSignalSummary {
  const record = asRecord("input", input);
  const earlyBuys = checkFact("input.earlyBuys", record.earlyBuys, (value) => checkBuys("input.earlyBuys.value", value));
  const funderLabels = checkFunderLabels("input.funderLabels", record.funderLabels);
  const belief = checkFact("input.belief", record.belief, (value) => checkVotes("input.belief.value", value));
  const authority = assessAuthorityFlags(record.mint as string, record.authoritySources as readonly SourcedAuthorityFacts[]);
  const bundledEntry = bundledEntrySignal(earlyBuys, funderLabels);

  const concerns: IntelSignalLine[] = [];
  const gaps: IntelSignalLine[] = [];
  const lines: IntelSignalLine[] = authority.flags.map((flag) => ({ id: flag.id, status: flag.status, reason: flag.reason, text: flag.text }));
  lines.push({ id: bundledEntry.id, status: bundledEntry.status, reason: bundledEntry.reason, text: bundledEntry.text });
  const checks: IntelCheckCounts = {
    total: lines.length,
    answered: 0,
    answeredByProviderOnly: authority.checks.observedByProviderOnly,
    concerns: 0,
    unknown: 0,
    unavailable: 0,
  };
  for (const line of lines) {
    if (line.status === "observed-true") {
      concerns.push(line);
      checks.concerns += 1;
      checks.answered += 1;
    } else if (line.status === "observed-false") {
      checks.answered += 1;
    } else {
      gaps.push(line);
      if (line.status === "unknown") checks.unknown += 1;
      else checks.unavailable += 1;
    }
  }
  const headline: IntelHeadline = concerns.length > 0 ? "concerns-observed" : gaps.length > 0 ? "incomplete" : "no-concern-observed";
  return {
    mint: authority.mint,
    headline,
    headlineText: headlineText(headline, checks),
    concerns,
    gaps,
    checks,
    authority,
    bundledEntry,
    belief: beliefSignal(belief),
  };
}

import { CompliancePendingError, type DenialReason } from "@bark/compliance";
import { OwnerDecisionPending, requireAssumption, requireDecision } from "@bark/frontier-gates/decisions";
import { flagEnabled } from "@bark/frontier-gates/flags";
import type { Hook, MatrixSource } from "./hooks.js";
import { publicationHooks } from "./publication.js";
import { checkSyntheticAcceptance, retentionReview, type Acceptance, type Terms } from "./review.js";

// Synthetic F14 qualification only. It reads caller fixtures plus the host MatrixSource.
// No listing, posting or announcement service is ever reached, and nothing is granted.

type Handlers = ReturnType<typeof publicationHooks>;
type Tail<T> = T extends readonly [unknown, ...infer Rest] ? Rest : never;

/** One consent prerequisite: exactly the arguments `checkSyntheticAcceptance` receives. */
export interface AcceptanceCheck {
  readonly id: string;
  readonly subject: string;
  readonly current: Terms;
  readonly record: Acceptance | undefined;
  readonly grantedAt?: bigint;
}

/** One already collected record: exactly the arguments `retentionReview` receives. */
export interface RetentionCheck {
  readonly id: string;
  readonly rule: Parameters<typeof retentionReview>[0];
  readonly record: Parameters<typeof retentionReview>[1];
  readonly held: boolean | undefined;
  readonly unresolved: boolean | undefined;
}

/**
 * One publication route of `publicationHooks`, with the domain arguments the host would pass.
 * `visible` is left out because it filters silently without a reason.
 */
export type PublicationProbe =
  | { readonly id: string; readonly route: "review"; readonly args: Tail<Parameters<Handlers["review"]>> }
  | { readonly id: string; readonly route: "delist"; readonly args: Tail<Parameters<Handlers["delist"]>> }
  | { readonly id: string; readonly route: "admit"; readonly args: Tail<Parameters<Handlers["admit"]>> }
  | { readonly id: string; readonly route: "remove"; readonly args: Tail<Parameters<Handlers["remove"]>> }
  | { readonly id: string; readonly route: "post"; readonly args: Tail<Parameters<Handlers["post"]>> }
  | { readonly id: string; readonly route: "publish"; readonly args: Tail<Parameters<Handlers["publish"]>> }
  | { readonly id: string; readonly route: "reuse"; readonly args: Parameters<Handlers["reuse"]> };

/** A publication hook profile: the host evidence source plus the checks owed under it. */
export interface ComplianceHookProfile {
  readonly id: string;
  readonly source: MatrixSource | undefined;
  readonly acceptance: readonly AcceptanceCheck[];
  readonly retention: readonly RetentionCheck[];
}

export interface ComplianceRetentionMatrixInput {
  /** Trusted current time for acceptance and retention. Hook checks use each source's own clock. */
  readonly now: bigint;
  /** Applied to every profile, so each profile row answers the same publication routes. */
  readonly probes: readonly PublicationProbe[];
  readonly profiles: readonly ComplianceHookProfile[];
}

export type AcceptanceStatus = "accepted" | "missing" | "refused";
export type RetentionOutcome = ReturnType<typeof retentionReview>;
/** Why a retention check could not be reviewed. A broken timestamp or window is named before a missing policy. */
export type RetentionFault = "trigger-invalid" | "trigger-in-future" | "duration-invalid" | "policy-unavailable";
export type PublicationStatus = "permitted" | "refused" | "unavailable";
export type ComplianceVerdict = "clean" | "review-due" | "blocked";

export interface PublicationResult {
  readonly id: string;
  readonly route: PublicationProbe["route"];
  /** The hook the composition actually consulted, observed rather than assumed; null if none was. */
  readonly hook: Hook | null;
  readonly status: PublicationStatus;
  readonly reason: string;
}

/**
 * A fail-closed reason the profile cannot be called clean. `coverage` means a dimension had no checks at all.
 * A `retention` reason is a `RetentionFault`: the outcome stays `policy-unavailable`, the reason says what to repair.
 */
export interface ComplianceBlocker {
  readonly profile: string;
  readonly kind: "coverage" | "acceptance" | "retention" | "publication";
  readonly id: string;
  readonly reason: string;
}

export interface ComplianceRetentionRow {
  readonly profile: string;
  readonly verdict: ComplianceVerdict;
  readonly acceptance: readonly { readonly id: string; readonly status: AcceptanceStatus }[];
  readonly retention: readonly { readonly id: string; readonly outcome: RetentionOutcome }[];
  readonly publication: readonly PublicationResult[];
  /** Retention ids whose period has run out and now await a disposal review. */
  readonly expired: readonly string[];
  readonly blockers: readonly ComplianceBlocker[];
}

export interface ComplianceRetentionMatrix {
  readonly synthetic: true;
  readonly profile: "test";
  readonly now: bigint;
  readonly verdict: ComplianceVerdict;
  readonly rows: readonly ComplianceRetentionRow[];
  readonly blockers: readonly ComplianceBlocker[];
  readonly totals: {
    readonly profiles: number;
    readonly verdicts: Readonly<Record<ComplianceVerdict, number>>;
    readonly acceptance: Readonly<Record<AcceptanceStatus, number>>;
    readonly retention: Readonly<Record<RetentionOutcome, number>>;
    readonly publication: Readonly<Record<PublicationStatus, number>>;
  };
}

const INVALID = "compliance-matrix-input-invalid";
const UNRECOGNIZED = "refusal-unrecognized";

// A full Record type: a new eligibility denial reason fails typecheck until listed here.
const KNOWN_REFUSALS: Readonly<Record<DenialReason | "eligibility-unavailable", true>> = Object.freeze({
  "matrix-unapproved": true, "context-invalid": true, "non-synthetic-context": true, "clock-unavailable": true,
  "matrix-not-effective": true, "matrix-expired": true, "unknown-service": true, "unknown-country": true,
  "unknown-age": true, "unknown-verification": true, "scope-unlisted": true, "row-refused": true,
  "review-required": true, "eligibility-unavailable": true,
});

const ROUTES: Readonly<Record<PublicationProbe["route"], true>> = Object.freeze({
  review: true, delist: true, admit: true, remove: true, post: true, publish: true, reuse: true,
});

// Module-private, so neither a host source nor a domain argument can forge it.
const DOMAIN_REACHED = Symbol("domain-reached");
function reach(): never {
  throw DOMAIN_REACHED;
}

// Profile fences abort the whole summary: a refused profile must never read as a row status.
function isFence(error: unknown): boolean {
  return error instanceof OwnerDecisionPending || error instanceof CompliancePendingError;
}

/** A caller entry and its id, read once: the id that was validated is the id that is reported. */
interface Keyed<T> {
  readonly id: string;
  readonly entry: T;
}

function sortById<T extends { readonly id: string }>(list: readonly T[]): Keyed<T>[] {
  if (!Array.isArray(list)) throw Error(INVALID);
  const sorted: Keyed<T>[] = [];
  // Walked by position: a list with its own iterator could otherwise leave out a failing entry.
  const { length } = list;
  for (let at = 0; at < length; at++) {
    const entry = list[at] as T | null | undefined;
    const id: unknown = typeof entry === "object" && entry !== null ? entry.id : undefined;
    if (typeof id !== "string" || !id.trim()) throw Error(INVALID);
    sorted.push({ id, entry: entry as T });
  }
  // Code-unit order, independent of locale and of input order. Only this copy is sorted.
  sorted.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (let at = 1; at < sorted.length; at++) if (sorted[at - 1]!.id === sorted[at]!.id) throw Error(INVALID);
  return sorted;
}

function readProbe({ id, entry }: Keyed<PublicationProbe>): PublicationProbe {
  const route: unknown = entry.route;
  const args: unknown = entry.args;
  if (typeof route !== "string" || !Object.hasOwn(ROUTES, route) || !Array.isArray(args)) throw Error(INVALID);
  // The list is copied, its values are not: the host must see the very objects the domain would get.
  return { id, route, args: Array.from({ length: args.length }, (_, at) => args[at] as unknown) } as unknown as PublicationProbe;
}

// The review functions read a field several times. These copies read it once, so a host object that
// changes between reads cannot pass the check with one timestamp and be judged on another.
function copyTerms({ scope, version, hash }: Terms): Terms {
  return { scope, version, hash };
}
function copyAcceptance({ synthetic, lane, profile, subject, scope, version, hash, acceptedAt }: Acceptance): Acceptance {
  return { synthetic, lane, profile, subject, scope, version, hash, acceptedAt };
}
function copyRule({ matrixVersion, recordClass, purpose, duration }: NonNullable<RetentionCheck["rule"]>) {
  return { matrixVersion, recordClass, purpose, duration };
}
function copyRecord({ matrixVersion, recordClass, purpose, trigger }: RetentionCheck["record"]) {
  return { matrixVersion, recordClass, purpose, trigger };
}

function acceptanceStatus(check: AcceptanceCheck, now: bigint): AcceptanceStatus {
  let missing = false;
  try {
    const { subject, current, record, grantedAt } = check;
    missing = record === undefined || record === null;
    // The shared check trusts both of these. The terms store never records a blank subject, so matching
    // blanks prove nobody accepted, and a grant dated after the trusted clock cannot have happened yet.
    if (typeof subject !== "string" || !subject.trim() || (typeof grantedAt === "bigint" && grantedAt > now)) throw Error(INVALID);
    checkSyntheticAcceptance(record && copyAcceptance(record), subject, copyTerms(current), now, grantedAt);
    return "accepted";
  } catch (error) {
    if (isFence(error)) throw error;
    return missing ? "missing" : "refused";
  }
}

function retentionFault(rule: RetentionCheck["rule"], { trigger }: RetentionCheck["record"], now: bigint): RetentionFault {
  if (typeof trigger !== "bigint" || trigger < 0n) return "trigger-invalid";
  if (trigger > now) return "trigger-in-future";
  // A check without any rule is a missing policy, not a broken window.
  if (rule && (typeof rule.duration !== "bigint" || rule.duration < 0n)) return "duration-invalid";
  return "policy-unavailable";
}

function retentionResult(check: RetentionCheck, now: bigint): { outcome: RetentionOutcome; fault: RetentionFault | null } {
  let fault: RetentionFault = "policy-unavailable";
  try {
    const { rule: givenRule, record: givenRecord, held, unresolved } = check;
    const rule = givenRule ? copyRule(givenRule) : undefined;
    const record = copyRecord(givenRecord);
    // Named before the review, which throws on a rule whose names are not text and would lose the reason.
    fault = retentionFault(rule, record, now);
    const outcome = retentionReview(rule, record, now, held, unresolved);
    // Listed one by one, so an outcome added later blocks until someone decides what it means here.
    if (outcome === "held" || outcome === "not-due" || outcome === "disposal-review") return { outcome, fault: null };
  } catch (error) {
    // A malformed record cannot be reviewed, which is the same as no applicable policy.
    if (isFence(error)) throw error;
  }
  return { outcome: "policy-unavailable", fault };
}

// Only a known denial reason is echoed; any other error text stays out of the summary.
function refusalReason(error: unknown): string {
  try {
    const message: unknown = error instanceof Error ? error.message : undefined;
    if (typeof message === "string" && Object.hasOwn(KNOWN_REFUSALS, message)) return message;
  } catch {
    // A message that cannot be read is not a known reason.
  }
  return UNRECOGNIZED;
}

function invokeRoute(handlers: Handlers, probe: PublicationProbe): ReturnType<Handlers["reuse"]> | undefined {
  switch (probe.route) {
    case "review": handlers.review({ review: reach }, ...probe.args); break;
    case "delist": handlers.delist({ delist: reach }, ...probe.args); break;
    case "admit": handlers.admit({ decide: reach }, ...probe.args); break;
    case "remove": handlers.remove({ remove: reach }, ...probe.args); break;
    case "post": handlers.post({ post: reach }, ...probe.args); break;
    case "publish": handlers.publish({ publish: reach }, ...probe.args); break;
    case "reuse": return handlers.reuse(...probe.args);
  }
  return undefined;
}

function publicationRow(source: MatrixSource | undefined, probes: readonly PublicationProbe[]): PublicationResult[] {
  let consulted: Hook | null = null;
  // Transparent to requireHook: an absent source still yields no evidence and a throwing source still throws.
  const handlers = publicationHooks((hook, scope) => {
    consulted = hook;
    return source?.(hook, scope);
  });
  return probes.map(probe => {
    consulted = null;
    let status: PublicationStatus = "refused";
    let reason: string = UNRECOGNIZED;
    try {
      const result = invokeRoute(handlers, probe);
      if (result?.state === "unavailable") {
        status = "unavailable";
        reason = result.reason;
      }
    } catch (error) {
      if (error === DOMAIN_REACHED) {
        // Reaching the domain without a consulted hook would be a bypass, never a permission.
        if (consulted !== null) {
          status = "permitted";
          reason = "synthetic-match";
        } else reason = "hook-not-consulted";
      } else if (isFence(error)) throw error;
      else reason = refusalReason(error);
    }
    return Object.freeze({ id: probe.id, route: probe.route, hook: consulted, status, reason });
  });
}

/**
 * Summarize synthetic terms acceptance, retention review and publication hook outcomes for each profile.
 *
 * Fail-closed: a profile is `clean` only when it has at least one check in every dimension, every
 * acceptance passes, every retention record is `held` or `not-due`, and every route is permitted. A
 * missing, refused or unknown result is a blocker. With no blocker, an expired retention period makes
 * the row `review-due`. Malformed structure (bad clock, empty or duplicate ids, unknown route) throws.
 * Refuses outside the test profile, and while F14 is enabled, before reading any input.
 *
 * Order of work: the whole structure is validated, then every acceptance and retention check of every
 * profile is judged, and only then is any source called. So a source that edits the caller's input
 * cannot change a row, and rows do not depend on input order. The caller's lists are never written.
 */
export function summarizeComplianceRetentionMatrix(input: ComplianceRetentionMatrixInput): ComplianceRetentionMatrix {
  if (requireAssumption("ASSUME-Q05-DENY-EFFECTFUL").profile !== "test" || flagEnabled("F14")) {
    requireDecision(requireAssumption("ASSUME-Q05-DENY-EFFECTFUL").question);
  }
  const now = input?.now;
  if (typeof now !== "bigint" || now < 0n) throw Error(INVALID);
  const profiles = sortById(input.profiles);
  if (profiles.length === 0) throw Error(INVALID);
  const probes = sortById(input.probes).map(readProbe);
  const structured = profiles.map(({ id, entry }) => ({
    owner: id,
    source: entry.source,
    acceptance: sortById(entry.acceptance),
    retention: sortById(entry.retention),
  }));
  const judged = structured.map(({ owner, source, acceptance, retention }) => ({
    owner,
    source,
    accepted: acceptance.map(({ id, entry }) => Object.freeze({ id, status: acceptanceStatus(entry, now) })),
    retained: retention.map(({ id, entry }) => ({ id, ...retentionResult(entry, now) })),
  }));

  const verdicts: Record<ComplianceVerdict, number> = { clean: 0, "review-due": 0, blocked: 0 };
  const acceptanceTotals: Record<AcceptanceStatus, number> = { accepted: 0, missing: 0, refused: 0 };
  const retentionTotals: Record<RetentionOutcome, number> = {
    "not-due": 0, held: 0, "disposal-review": 0, "policy-unavailable": 0,
  };
  const publicationTotals: Record<PublicationStatus, number> = { permitted: 0, refused: 0, unavailable: 0 };
  const blockers: ComplianceBlocker[] = [];

  const summaries = judged.map(({ owner, source, accepted, retained }) => {
    const found: ComplianceBlocker[] = [];
    const block = (kind: ComplianceBlocker["kind"], id: string, reason: string) =>
      found.push(Object.freeze({ profile: owner, kind, id, reason }));

    if (accepted.length === 0) block("coverage", "acceptance", "no-checks");
    for (const result of accepted) {
      acceptanceTotals[result.status]++;
      if (result.status !== "accepted") block("acceptance", result.id, result.status);
    }

    if (retained.length === 0) block("coverage", "retention", "no-checks");
    for (const result of retained) {
      retentionTotals[result.outcome]++;
      if (result.fault !== null) block("retention", result.id, result.fault);
    }
    const reviewed = retained.map(({ id, outcome }) => Object.freeze({ id, outcome }));
    const expired = reviewed.filter(result => result.outcome === "disposal-review").map(result => result.id);

    const publication = publicationRow(source, probes);
    if (publication.length === 0) block("coverage", "publication", "no-checks");
    for (const result of publication) {
      publicationTotals[result.status]++;
      if (result.status !== "permitted") block("publication", result.id, result.reason);
    }

    const verdict: ComplianceVerdict = found.length > 0 ? "blocked" : expired.length > 0 ? "review-due" : "clean";
    verdicts[verdict]++;
    blockers.push(...found);
    return Object.freeze({
      profile: owner, verdict,
      acceptance: Object.freeze(accepted), retention: Object.freeze(reviewed),
      publication: Object.freeze(publication), expired: Object.freeze(expired), blockers: Object.freeze(found),
    });
  });

  const verdict: ComplianceVerdict = verdicts.blocked > 0 ? "blocked" : verdicts["review-due"] > 0 ? "review-due" : "clean";
  return Object.freeze({
    synthetic: true, profile: "test", now, verdict,
    rows: Object.freeze(summaries),
    blockers: Object.freeze(blockers),
    totals: Object.freeze({
      profiles: summaries.length,
      verdicts: Object.freeze(verdicts),
      acceptance: Object.freeze(acceptanceTotals),
      retention: Object.freeze(retentionTotals),
      publication: Object.freeze(publicationTotals),
    }),
  });
}

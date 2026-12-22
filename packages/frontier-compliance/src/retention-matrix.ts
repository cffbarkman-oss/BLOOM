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

/** A fail-closed reason the profile cannot be called clean. `coverage` means a dimension had no checks at all. */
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

function sortById<T extends { readonly id: string }>(list: readonly T[]): T[] {
  if (!Array.isArray(list)) throw Error(INVALID);
  for (const entry of list as readonly unknown[]) {
    const id = typeof entry === "object" && entry !== null ? (entry as { id?: unknown }).id : undefined;
    if (typeof id !== "string" || !id.trim()) throw Error(INVALID);
  }
  // Code-unit order, independent of locale and of input order.
  const sorted = [...list].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (let at = 1; at < sorted.length; at++) if (sorted[at - 1]!.id === sorted[at]!.id) throw Error(INVALID);
  return sorted;
}

function acceptanceStatus(check: AcceptanceCheck, now: bigint): AcceptanceStatus {
  try {
    checkSyntheticAcceptance(check.record, check.subject, check.current, now, check.grantedAt);
    return "accepted";
  } catch (error) {
    if (isFence(error)) throw error;
    return check.record === undefined || check.record === null ? "missing" : "refused";
  }
}

function retentionOutcome(check: RetentionCheck, now: bigint): RetentionOutcome {
  try {
    return retentionReview(check.rule, check.record, now, check.held, check.unresolved);
  } catch (error) {
    // A malformed record cannot be reviewed, which is the same as no applicable policy.
    if (isFence(error)) throw error;
    return "policy-unavailable";
  }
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
    let reason = "refusal-unrecognized";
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
      // Only a known denial reason is echoed; any other error text stays out of the summary.
      else if (error instanceof Error && Object.hasOwn(KNOWN_REFUSALS, error.message)) reason = error.message;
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
 */
export function summarizeComplianceRetentionMatrix(input: ComplianceRetentionMatrixInput): ComplianceRetentionMatrix {
  if (requireAssumption("ASSUME-Q05-DENY-EFFECTFUL").profile !== "test" || flagEnabled("F14")) {
    requireDecision(requireAssumption("ASSUME-Q05-DENY-EFFECTFUL").question);
  }
  const now = input?.now;
  if (typeof now !== "bigint" || now < 0n) throw Error(INVALID);
  const profiles = sortById(input.profiles);
  if (profiles.length === 0) throw Error(INVALID);
  const probes = sortById(input.probes);
  for (const probe of probes) {
    if (!Object.hasOwn(ROUTES, probe.route) || !Array.isArray(probe.args)) throw Error(INVALID);
  }
  const checked = profiles.map(profile => ({
    profile,
    acceptance: sortById(profile.acceptance),
    retention: sortById(profile.retention),
  }));

  const verdicts: Record<ComplianceVerdict, number> = { clean: 0, "review-due": 0, blocked: 0 };
  const acceptanceTotals: Record<AcceptanceStatus, number> = { accepted: 0, missing: 0, refused: 0 };
  const retentionTotals: Record<RetentionOutcome, number> = {
    "not-due": 0, held: 0, "disposal-review": 0, "policy-unavailable": 0,
  };
  const publicationTotals: Record<PublicationStatus, number> = { permitted: 0, refused: 0, unavailable: 0 };
  const blockers: ComplianceBlocker[] = [];

  const summaries = checked.map(({ profile, acceptance, retention }) => {
    const owner = profile.id;
    const found: ComplianceBlocker[] = [];
    const block = (kind: ComplianceBlocker["kind"], id: string, reason: string) =>
      found.push(Object.freeze({ profile: owner, kind, id, reason }));

    const accepted = acceptance.map(check => Object.freeze({ id: check.id, status: acceptanceStatus(check, now) }));
    if (accepted.length === 0) block("coverage", "acceptance", "no-checks");
    for (const result of accepted) {
      acceptanceTotals[result.status]++;
      if (result.status !== "accepted") block("acceptance", result.id, result.status);
    }

    const reviewed = retention.map(check => Object.freeze({ id: check.id, outcome: retentionOutcome(check, now) }));
    if (reviewed.length === 0) block("coverage", "retention", "no-checks");
    for (const result of reviewed) {
      retentionTotals[result.outcome]++;
      if (result.outcome === "policy-unavailable") block("retention", result.id, result.outcome);
    }
    const expired = reviewed.filter(result => result.outcome === "disposal-review").map(result => result.id);

    const publication = publicationRow(profile.source, probes);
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

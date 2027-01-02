import { requireAssumption, requireDecision } from "@bark/frontier-gates/decisions";

import { flagEnabled } from "@bark/frontier-gates/flags";

function testProfile(): void {
  if (requireAssumption("ASSUME-Q05-DENY-EFFECTFUL").profile !== "test" || flagEnabled("F14")) requireDecision(requireAssumption("ASSUME-Q05-DENY-EFFECTFUL").question);
}

// Host-resolved opaque scope binds the account, action, environment and locale.
// This in-memory test store is never exported by the package entry point.
export interface Terms {
  readonly scope: string;
  readonly version: string;
  readonly hash: string;
}

export interface Acceptance extends Terms {
  readonly synthetic: true;
  readonly lane: "synthetic";
  readonly profile: "test";
  readonly subject: string;
  readonly acceptedAt: bigint;
}

/** One rule for a subject, scope or version, so the check refuses whatever the store would refuse to record. */
function named(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function valid(terms: Terms): boolean {
  return typeof terms === "object" && terms !== null && named(terms.scope) && named(terms.version)
    && typeof terms.hash === "string" && /^[a-f0-9]{64}$/.test(terms.hash);
}

// Only this module's store supplies a record to the consent prerequisite.
export function checkSyntheticAcceptance(record: Acceptance | undefined, subject: string, current: Terms, now: bigint, grantedAt?: bigint): void {
  testProfile();
  if (!record || record.synthetic !== true || record.profile !== "test" || record.lane !== "synthetic"
    || !named(subject) || !valid(current) || record.subject !== subject || record.scope !== current.scope
    || record.version !== current.version || record.hash !== current.hash
    || typeof now !== "bigint" || (grantedAt !== undefined && typeof grantedAt !== "bigint")
    || typeof record.acceptedAt !== "bigint" || record.acceptedAt < 0n || record.acceptedAt > now
    || (grantedAt !== undefined && record.acceptedAt > grantedAt)) throw Error("terms-acceptance-required");
}

export class SyntheticTermsReview {
  readonly #records = new Map<string, Acceptance>();
  #lastTime = -1n;

  constructor(private readonly clock: () => bigint) { testProfile(); }

  #now(): bigint {
    const now = this.clock();
    if (typeof now !== "bigint" || now < 0n || now < this.#lastTime) throw Error("clock-unavailable");
    this.#lastTime = now;
    return now;
  }

  accept(subject: string, presented: Terms, current: Terms): Acceptance {
    testProfile();
    if (!named(subject) || !valid(current)
      || presented.scope !== current.scope || presented.version !== current.version
      || presented.hash !== current.hash) throw Error("terms-mismatch");
    const { scope, version, hash } = current;
    const record = Object.freeze({ synthetic: true, lane: "synthetic", profile: "test", subject, scope, version, hash, acceptedAt: this.#now() });
    this.#records.set(JSON.stringify([subject, scope]), record);
    return record;
  }

  requireBeforeConsent(subject: string, current: Terms, grantedAt?: bigint): void {
    // Absent terms match no record. The check then gives its documented refusal.
    const record = this.#records.get(JSON.stringify([subject, current?.scope]));
    checkSyntheticAcceptance(record, subject, current, this.#now(), grantedAt);
  }
}

interface SyntheticReviewSchedule {
  readonly matrixVersion: string;
  readonly recordClass: string;
  readonly purpose: string;
  readonly duration: bigint;
}

// For an already collected synthetic record. The caller supplies authoritative
// hold and unresolved-obligation status for this specific record and purpose.
export function retentionReview(
  rule: SyntheticReviewSchedule | undefined,
  record: { matrixVersion: string; recordClass: string; purpose: string; trigger: bigint },
  now: bigint, held: boolean | undefined, unresolved: boolean | undefined,
): "policy-unavailable" | "held" | "not-due" | "disposal-review" {
  testProfile();
  if (!rule || !rule.matrixVersion?.trim() || rule.matrixVersion !== record.matrixVersion
    || !rule.recordClass?.trim() || rule.recordClass !== record.recordClass
    || !rule.purpose?.trim() || rule.purpose !== record.purpose
    || typeof rule.duration !== "bigint" || rule.duration < 0n || typeof record.trigger !== "bigint"
    || record.trigger < 0n || typeof now !== "bigint" || now < record.trigger
    || typeof held !== "boolean" || typeof unresolved !== "boolean") return "policy-unavailable";
  if (held || unresolved) return "held";
  return now < record.trigger + rule.duration ? "not-due" : "disposal-review";
}

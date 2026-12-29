import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { FixtureEvent } from "@bark/projection";
import { requireAssumption } from "@bark/frontier-gates/decisions";
import type { Profile } from "@bark/frontier-gates/profile";
import { controls, replayPrerequisite, type FixturePlanEvidence, type Control } from "./conduct.js";

// Inputs are detached, scope-specific observations. Only the synthetic oracle can
// supply reconciled receipts here until F6 has a qualified execution corpus.
export type Trade = Pick<FixtureEvent, "synthetic" | "projectId" | "chain" | "mint" | "pool" |
  "programId" | "signature" | "slot" | "index" | "transactionIndex" | "commitment" | "payload">;
export interface RecordedTrade {
  readonly projection: Trade;
  readonly phase: Window["phase"];
  readonly evidenceStatus: "reconciled" | "stale" | "incomplete";
  readonly receipt: { readonly authority: string; readonly mint: string; readonly spendableUnits: bigint } | null;
}
export interface Window {
  readonly projectId: string;
  readonly chain: "synthetic";
  readonly mint: string;
  readonly decimals: bigint;
  readonly pool: string;
  readonly programId: string;
  readonly phase: "curve" | "direct" | "successor";
  readonly startSlot: bigint;
  readonly endSlot: bigint;
  readonly complete: boolean;
  readonly topK: bigint;
}
function fraction(numerator: bigint, denominator: bigint) {
  if (denominator === 0n) return null;
  let a = numerator;
  let b = denominator;
  while (b !== 0n) [a, b] = [b, a % b];
  return { numerator: numerator / a, denominator: denominator / a };
}

type Location = { slot: number; transactionIndex: number | null };
type PositionIssue =
  | { kind: "unmatched-position"; signature: string; slot: number; transactionIndex: number | null }
  | { kind: "unmatched-intent"; intent: string; signature: string | null };

function compareText(a: string, b: string) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function opening(window: Window, records: readonly RecordedTrade[], intents: readonly Intent[]) {
  if (typeof window.startSlot !== "bigint" || typeof window.endSlot !== "bigint" ||
      typeof window.topK !== "bigint" || typeof window.decimals !== "bigint" ||
      window.startSlot < 0n || window.endSlot <= window.startSlot || window.topK < 1n ||
      window.decimals < 0n || window.decimals > 255n || window.chain !== "synthetic") throw Error("Invalid opening window");
  let complete = window.complete === true;
  const positions = new Map<string, Set<string>>();
  const bySignature = new Map<string, Map<string, Location>>();
  const claimants = new Map<string, Intent[]>();
  for (const intent of intents) {
    if (intent.finalizedSignature) {
      const owners = claimants.get(intent.finalizedSignature) ?? [];
      owners.push(intent);
      claimants.set(intent.finalizedSignature, owners);
    }
  }
  const seen = new Map<string, string>();
  const acquired = new Map<string, bigint>();
  const ordered: { slot: number; tx: number | undefined; index: number; side: string; authority: string }[] = [];
  for (const { projection: e, receipt, evidenceStatus, phase } of records) {
    if (e.synthetic !== true || e.chain !== window.chain || e.projectId !== window.projectId || e.mint !== window.mint ||
        e.programId !== window.programId || e.pool !== window.pool || phase !== window.phase || !Number.isSafeInteger(e.slot) || e.slot < 0 ||
        typeof e.signature !== "string" || !e.signature || !Number.isSafeInteger(e.index) || e.index < 0 || e.payload.type !== "trade") {
      complete = false;
      continue;
    }
    const key = JSON.stringify([e.signature, e.index]);
    const side = e.payload.side;
    const value = JSON.stringify([e.slot, e.transactionIndex, e.commitment, evidenceStatus, side, receipt?.authority,
      receipt?.mint, receipt?.spendableUnits.toString(), e.payload.baseSize.toString(), e.payload.quoteSize.toString()]);
    const inWindow = BigInt(e.slot) >= window.startSlot && BigInt(e.slot) < window.endSlot;
    if (inWindow && e.commitment === "finalized") {
      const tx = Number.isSafeInteger(e.transactionIndex) && e.transactionIndex! >= 0 ? e.transactionIndex! : null;
      const position = JSON.stringify([e.slot, tx]);
      const signatures = positions.get(position) ?? new Set<string>();
      signatures.add(e.signature);
      positions.set(position, signatures);
      const locations = bySignature.get(e.signature) ?? new Map<string, Location>();
      locations.set(position, { slot: e.slot, transactionIndex: tx });
      bySignature.set(e.signature, locations);
      if (locations.size > 1 || (tx !== null && signatures.size > 1)) complete = false;
    }
    if (seen.has(key)) {
      if (seen.get(key) !== value) complete = false;
      continue;
    }
    seen.set(key, value);
    if (!inWindow) continue;
    if (evidenceStatus !== "reconciled" || e.commitment !== "finalized" || (side !== "buy" && side !== "sell") || !receipt?.authority || receipt.mint !== e.mint || typeof receipt.spendableUnits !== "bigint" || receipt.spendableUnits < 0n) {
      complete = false;
      continue;
    }
    if (side === "buy" && receipt.spendableUnits > 0n) {
      acquired.set(receipt.authority, (acquired.get(receipt.authority) ?? 0n) + receipt.spendableUnits);
    }
    ordered.push({ slot: e.slot, tx: e.transactionIndex, index: e.index, side, authority: receipt.authority });
  }
  const issues: PositionIssue[] = [];
  const matched = new Set<string>();
  for (const [signature, locations] of [...bySignature].sort(([a], [b]) => compareText(a, b))) {
    const owners = claimants.get(signature) ?? [];
    for (const [position, location] of [...locations].sort(([a], [b]) => compareText(a, b))) {
      if (location.transactionIndex !== null && locations.size === 1 && positions.get(position)?.size === 1 && owners.length === 1) {
        matched.add(owners[0].id);
      } else {
        issues.push({ kind: "unmatched-position", signature, ...location });
      }
    }
  }
  for (const intent of intents) {
    if ((intent.finalizedSignature !== undefined || ["full", "partial", "failed"].includes(intent.outcome)) && !matched.has(intent.id)) {
      issues.push({ kind: "unmatched-intent", intent: intent.id, signature: intent.finalizedSignature ?? null });
    }
  }
  if (!complete) return { issues, metrics: { status: "unknown", totalUnits: null, hhi: null, topShare: null, patternWindows: null } };
  const weights = [...acquired.values()].sort((a, b) => a > b ? -1 : a < b ? 1 : 0);
  const total = weights.reduce((sum, units) => sum + units, 0n);
  const squares = weights.reduce((sum, units) => sum + units * units, 0n);
  const largest = weights.reduce((sum, units, i) => BigInt(i) < window.topK ? sum + units : sum, 0n);
  ordered.sort((a, b) => a.slot - b.slot || (a.tx ?? 0) - (b.tx ?? 0) || a.index - b.index);
  let patterns = 0n;
  let knownOrder = true;
  for (const [i, last] of ordered.entries()) {
    const middle = ordered[i - 1];
    if (!Number.isSafeInteger(last.tx) || last.tx! < 0 ||
        (middle && last.slot === middle.slot && last.tx === middle.tx && last.index === middle.index)) knownOrder = false;
    const first = ordered[i - 2];
    if (first && first.authority === last.authority && first.authority !== middle.authority &&
        first.side === middle.side && first.side !== last.side) patterns++;
  }
  return { issues, metrics: { status: "observed", totalUnits: total, topShare: fraction(largest, total), hhi: fraction(squares, total * total),
    patternWindows: knownOrder ? patterns : null } };
}

// Eligibility is fixed before assignment. Submitted and outcome belong to
// each lane individually. A successful/failed finalized execution needs an attempt.
const outcomes = ["full", "partial", "failed", "mismatch", "unreconciled", "nonexecution", "unresolved", "denied", "held", "censored"] as const;
type Outcome = typeof outcomes[number];
type PairedObservation = { readonly outcome: Outcome; readonly submitted: boolean | null };
export interface Intent {
  readonly id: string;
  // Legacy finalized outcomes without a signature remain in their cohort as unmatched.
  readonly finalizedSignature?: string;
  readonly eligible: boolean | null;
  readonly submitted: boolean | null;
  readonly outcome: Outcome;
  readonly attempts: bigint | null;
  // Paired observations on this same assignment, one pre-scripted candidate
  // varied at a time. Absence of a paired observation is an unresolved outcome.
  readonly plan?: FixturePlanEvidence;
  readonly paired: Readonly<Partial<Record<Control, PairedObservation>>>;
}
function validOutcome(value: PairedObservation) {
  if (!outcomes.includes(value.outcome) || ![true, false, null].includes(value.submitted)) return false;
  if (["full", "partial", "failed", "unreconciled", "mismatch"].includes(value.outcome)) return value.submitted === true;
  if (["denied", "held"].includes(value.outcome)) return value.submitted === false;
  return true;
}
function cohort(intents: readonly Intent[], provenance: Provenance, candidate?: Control) {
  const counts = Object.fromEntries(outcomes.map(outcome => [outcome, 0n])) as Record<Outcome, bigint>;
  for (const row of intents) counts[candidate ? row.paired[candidate]?.outcome ?? "unresolved" : row.outcome]++;
  const assigned = BigInt(intents.length);
  return { provenance, intents: assigned, counts, availability: fraction(counts.full, assigned) };
}
function cohorts(rows: readonly Intent[], provenance: Provenance, candidate?: Control) {
  return {
    assigned: cohort(rows, provenance, candidate),
    preAdmissionEligible: cohort(rows.filter(row => row.eligible === true), provenance, candidate),
    eligibleSubmitted: cohort(rows.filter(row => row.eligible === true &&
      (candidate ? row.paired[candidate]?.submitted : row.submitted) === true), provenance, candidate),
    unknownEligibility: cohort(rows.filter(row => row.eligible === null), provenance, candidate),
  };
}
function verdict(status: string, issues: readonly PositionIssue[]): "clean" | "incomplete" {
  return status === "observed" && issues.length === 0 ? "clean" : "incomplete";
}

export function researchReport(input: Window, trades: readonly RecordedTrade[], assignments: readonly Intent[]) {
  const assumption = requireAssumption("DECISION-Q04-CONDUCT");
  // Measure and publish the same window, even for caller-supplied accessors.
  const { projectId, chain, mint, decimals, pool, programId, phase, startSlot, endSlot, complete, topK } = input;
  const window = { projectId, chain, mint, decimals, pool, programId, phase, startSlot, endSlot, complete, topK };
  const distinct = new Map<string, Intent>();
  for (const row of assignments) {
    if (typeof row.id !== "string" || !row.id ||
        (row.finalizedSignature !== undefined && (typeof row.finalizedSignature !== "string" || !row.finalizedSignature || row.submitted !== true)) ||
        ![true, false, null].includes(row.eligible) || !validOutcome(row) ||
        (row.attempts !== null && (typeof row.attempts !== "bigint" || row.attempts < 0n || (row.submitted && row.attempts === 0n))) ||
        Object.values(row.paired).some(value => !value || !validOutcome(value))) throw Error("Invalid intent evidence");
    const prior = distinct.get(row.id);
    if (prior) {
      if (!isDeepStrictEqual(prior, row)) throw Error("Conflicting intent evidence");
    } else distinct.set(row.id, row);
  }
  const rows = [...distinct.values()].sort((a, b) => compareText(a.id, b.id));
  const { metrics, issues } = opening(window, trades, rows);
  const provenance = simulationProvenance(assumption.profile);
  const report = {
    ...provenance,
    verdict: verdict(metrics.status, issues), issues: issues.map(issue => ({ ...issue, provenance })),
    schemaVersion: 3n, baselineLane: "rpc", assumption: assumption.id, status: assumption.status, window: { ...window, provenance },
    opening: { ...metrics, provenance },
    baseline: { provenance, ...cohorts(rows, provenance),
      attemptsPerIntent: rows.map(r => ({ provenance, intent: r.id, attempts: r.attempts })) },
    comparisons: controls.map(candidate => ({ provenance, candidate, ...cohorts(rows, provenance, candidate),
      pairs: rows.map(r => ({ provenance, intent: r.id, baseline: r.outcome, prerequisite: replayPrerequisite(candidate, r.plan), candidate: r.paired[candidate]?.outcome ?? "unresolved" })) })),
    devnet: { status: "unavailable", reason: "No qualified F6 execution receipts or paired observations." },
    limitations: [
      "Opening shares describe positive buy receipts per acquiring address. Common control of addresses is unknown.",
      "Ordered triples are sandwich-pattern interpretations. Intent, causal harm and field precision remain unknown.",
      "Candidate outcomes replay scripted fixture pairs. Native fees, admission, relay delivery and efficacy remain unmeasured.",
    ],
  } as const;
  return freezeReport({ ...report, measurementDigest: measurementDigest(report) } as const);
}

// Version of the offline projection/receipt adapter used by opening().
const adapterVersions = Object.freeze({ "synthetic-opening": "1" });
function simulationProvenance(profile: Profile) {
  return { synthetic: true, environment: "simulation", profile, cluster: "synthetic",
    genesisHash: null, adapterVersions, lane: "rpc" } as const;
}
type Provenance = ReturnType<typeof simulationProvenance>;

function freezeReport<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freezeReport(child);
    Object.freeze(value);
  }
  return value;
}

type Report = ReturnType<typeof researchReport>;

// Detached reports lack the source receipts. Even a different total can
// yield identical shares, and no issue list proves its own completeness.
// Bind the original measurements across clones and JSON round trips.
// This checksum detects edits. It does not authenticate the producer.
function measurementDigest(report: object): string {
  function content(value: unknown): unknown {
    if (typeof value === "bigint") return value.toString();
    if (Array.isArray(value)) return Array.from({ length: value.length }, (_, i) => content(value[i]));
    if (value === null || typeof value !== "object") return value;
    // Read data directly so toJSON cannot conceal a prior edit.
    // Profile labels are checked separately at every provenance site.
    const keys = Object.keys(value).filter(key => key !== "toJSON" && key !== "provenance" &&
      !(value === report && (key === "measurementDigest" || key === "profile")));
    return Object.fromEntries(keys.sort().map(key => [key, content((value as Record<string, unknown>)[key])]));
  }
  return createHash("sha256").update("bark/f11/measurement/v3\0").update(JSON.stringify(content(report))).digest("hex");
}

export function validateWindowProvenance(window: Pick<Report["window"], "chain" | "provenance">, profile: Profile): void {
  if (!["test", "localnet", "devnet"].includes(profile) || window?.chain !== "synthetic" ||
      !isDeepStrictEqual(window.provenance, simulationProvenance(profile))) {
    throw new TypeError("Invalid F11 window provenance");
  }
}

export function validateReportProvenance(report: Report): void {
  if (report?.synthetic !== true || report.environment !== "simulation" ||
      !["test", "localnet", "devnet"].includes(report.profile) || report.cluster !== "synthetic" ||
      report.genesisHash !== null || !isDeepStrictEqual(report.adapterVersions, adapterVersions) ||
      report.lane !== "rpc" || report.baselineLane !== report.lane || report.devnet?.status !== "unavailable") {
    throw new TypeError("Invalid F11 report provenance");
  }
  validateWindowProvenance(report.window, report.profile);
  const expected = simulationProvenance(report.profile);
  const groups = [report.baseline, ...report.comparisons];
  const evidence = [report.opening, ...report.issues, ...report.baseline.attemptsPerIntent,
    ...report.comparisons.flatMap(comparison => comparison.pairs),
    ...groups.flatMap(group => [group, group.assigned, group.preAdmissionEligible, group.eligibleSubmitted, group.unknownEligibility])];
  if (!evidence.every(row => isDeepStrictEqual(row.provenance, expected))) throw new TypeError("Invalid F11 evidence provenance");
}

function unsigned(value: unknown): bigint {
  if (typeof value === "bigint" && value >= 0n) return value;
  if (typeof value === "string" && /^(0|[1-9][0-9]*)$/.test(value)) return BigInt(value);
  throw new TypeError("Invalid F11 measurement integer");
}

// The reduced denominator must divide the original scale.
function fitsTotal(share: ReturnType<typeof fraction>, scale: bigint) {
  if (scale === 0n) return share === null;
  if (!share) return false;
  const numerator = unsigned(share.numerator);
  const denominator = unsigned(share.denominator);
  return numerator > 0n && numerator <= denominator && scale % denominator === 0n;
}

function checkComparisons({ baseline, comparisons }: Report) {
  const attempts = baseline.attemptsPerIntent;
  if (!Array.isArray(attempts) || unsigned(baseline.assigned.intents) !== BigInt(attempts.length) ||
      !Array.isArray(comparisons) || comparisons.length !== controls.length) {
    throw new TypeError("Incomplete F11 comparison groups");
  }
  for (const [i, control] of controls.entries()) {
    const { candidate, pairs, assigned } = comparisons[i];
    if (candidate !== control || !Array.isArray(pairs) || pairs.length !== attempts.length ||
        unsigned(assigned.intents) !== BigInt(attempts.length) ||
        pairs.some((pair, j) => pair.intent !== attempts[j].intent)) {
      throw new TypeError("Inconsistent F11 measurement pairs");
    }
  }
}

function checkMeasurements(report: Report): string {
  validateReportProvenance(report);
  const { window, opening, issues } = report;
  if (unsigned(report.schemaVersion) !== 3n || unsigned(window.endSlot) <= unsigned(window.startSlot) ||
      !Array.isArray(issues) || report.verdict !== verdict(opening.status, issues)) {
    throw new TypeError("Inconsistent F11 measurement report");
  }
  checkComparisons(report);
  if (opening.status === "observed") {
    const total = unsigned(opening.totalUnits);
    if (window.complete !== true || !fitsTotal(opening.topShare, total) || !fitsTotal(opening.hhi, total * total)) {
      throw new TypeError("Inconsistent F11 opening measurements");
    }
  } else if (opening.status !== "unknown" || opening.totalUnits !== null || opening.topShare !== null ||
      opening.hhi !== null || opening.patternWindows !== null) {
    throw new TypeError("Invalid F11 withheld measurements");
  }
  const digest = measurementDigest(report);
  if (report.measurementDigest !== digest) throw new TypeError("Changed F11 measurements");
  return digest;
}

export function serializeReport(report: Report): string {
  const digest = checkMeasurements(report);
  const profile = report.profile;
  const json = JSON.stringify(report, (_, value) => typeof value === "bigint" ? value.toString() : value, 2);
  const written = JSON.parse(json);
  if (checkMeasurements(written) !== digest || written.profile !== profile) {
    throw new TypeError("F11 measurements changed during serialization");
  }
  return json;
}

import { isDeepStrictEqual } from "node:util";
import type { FixtureEvent } from "@bark/projection";
import { requireAssumption } from "@bark/frontier-gates/decisions";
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

function opening(window: Window, records: readonly RecordedTrade[]) {
  if (window.startSlot < 0n || window.endSlot <= window.startSlot || window.topK < 1n ||
      window.decimals < 0n || window.decimals > 255n || window.chain !== "synthetic") throw Error("Invalid opening window");
  let complete = window.complete === true;
  const positions = new Map<string, string>();
  const seen = new Map<string, string>();
  const acquired = new Map<string, bigint>();
  const ordered: { slot: number; tx: number | undefined; index: number; side: string; authority: string }[] = [];
  for (const { projection: e, receipt, evidenceStatus, phase } of records) {
    if (e.synthetic !== true || e.chain !== window.chain || e.projectId !== window.projectId || e.mint !== window.mint ||
        e.programId !== window.programId || e.pool !== window.pool || phase !== window.phase || !Number.isSafeInteger(e.slot) || e.slot < 0 ||
        !e.signature || !Number.isSafeInteger(e.index) || e.index < 0 || e.payload.type !== "trade") {
      complete = false;
      continue;
    }
    const key = JSON.stringify([e.signature, e.index]);
    const side = e.payload.side;
    const value = JSON.stringify([e.slot, e.transactionIndex, e.commitment, evidenceStatus, side, receipt?.authority,
      receipt?.mint, receipt?.spendableUnits.toString(), e.payload.baseSize.toString(), e.payload.quoteSize.toString()]);
    if (seen.has(key)) {
      if (seen.get(key) !== value) complete = false;
      continue;
    }
    seen.set(key, value);
    if (BigInt(e.slot) < window.startSlot || BigInt(e.slot) >= window.endSlot) continue;
    if (evidenceStatus !== "reconciled" || e.commitment !== "finalized" || (side !== "buy" && side !== "sell") || !receipt?.authority || receipt.mint !== e.mint || typeof receipt.spendableUnits !== "bigint" || receipt.spendableUnits < 0n) {
      complete = false;
      continue;
    }
    if (e.transactionIndex !== undefined) {
      const position = JSON.stringify([e.slot, e.transactionIndex]);
      const previous = positions.get(position);
      if (previous !== undefined && previous !== e.signature) complete = false;
      positions.set(position, e.signature);
    }
    if (side === "buy" && receipt.spendableUnits > 0n) {
      acquired.set(receipt.authority, (acquired.get(receipt.authority) ?? 0n) + receipt.spendableUnits);
    }
    ordered.push({ slot: e.slot, tx: e.transactionIndex, index: e.index, side, authority: receipt.authority });
  }
  if (!complete) return { status: "unknown", totalUnits: null, hhi: null, topShare: null, patternWindows: null };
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
  return { status: "observed", totalUnits: total, topShare: fraction(largest, total), hhi: fraction(squares, total * total),
    patternWindows: knownOrder ? patterns : null };
}

// Eligibility is fixed before assignment. Submitted and outcome belong to
// each lane individually. A successful/failed finalized execution needs an attempt.
const outcomes = ["full", "partial", "failed", "mismatch", "unreconciled", "nonexecution", "unresolved", "denied", "held", "censored"] as const;
type Outcome = typeof outcomes[number];
type PairedObservation = { readonly outcome: Outcome; readonly submitted: boolean | null };
export interface Intent {
  readonly id: string;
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
function cohort(intents: readonly Intent[], candidate?: Control) {
  const counts = Object.fromEntries(outcomes.map(outcome => [outcome, 0n])) as Record<Outcome, bigint>;
  for (const row of intents) counts[candidate ? row.paired[candidate]?.outcome ?? "unresolved" : row.outcome]++;
  const assigned = BigInt(intents.length);
  return { intents: assigned, counts, availability: fraction(counts.full, assigned) };
}
function cohorts(rows: readonly Intent[], candidate?: Control) {
  return {
    assigned: cohort(rows, candidate),
    preAdmissionEligible: cohort(rows.filter(row => row.eligible === true), candidate),
    eligibleSubmitted: cohort(rows.filter(row => row.eligible === true &&
      (candidate ? row.paired[candidate]?.submitted : row.submitted) === true), candidate),
    unknownEligibility: cohort(rows.filter(row => row.eligible === null), candidate),
  };
}
export function researchReport(window: Window, trades: readonly RecordedTrade[], assignments: readonly Intent[]) {
  const assumption = requireAssumption("ASSUME-Q04-NONE");
  const distinct = new Map<string, Intent>();
  for (const row of assignments) {
    if (!row.id || ![true, false, null].includes(row.eligible) || !validOutcome(row) ||
        (row.attempts !== null && (typeof row.attempts !== "bigint" || row.attempts < 0n || (row.submitted && row.attempts === 0n))) ||
        Object.values(row.paired).some(value => !value || !validOutcome(value))) throw Error("Invalid intent evidence");
    const prior = distinct.get(row.id);
    if (prior) {
      if (!isDeepStrictEqual(prior, row)) throw Error("Conflicting intent evidence");
    } else distinct.set(row.id, row);
  }
  const rows = [...distinct.values()].sort((a, b) => a.id < b.id ? -1 : 1);
  return {
    schemaVersion: 1n, synthetic: true, environment: "simulation", baselineLane: "rpc", assumption: assumption.id, status: assumption.status, window,
    opening: opening(window, trades),
    baseline: { ...cohorts(rows),
      attemptsPerIntent: rows.map(r => ({ intent: r.id, attempts: r.attempts })) },
    comparisons: controls.map(candidate => ({ candidate, ...cohorts(rows, candidate),
      pairs: rows.map(r => ({ intent: r.id, baseline: r.outcome, prerequisite: replayPrerequisite(candidate, r.plan), candidate: r.paired[candidate]?.outcome ?? "unresolved" })) })),
    devnet: { status: "unavailable", reason: "No qualified F6 execution receipts or paired observations." },
    limitations: [
      "Opening shares describe positive buy receipts per acquiring address. Common control of addresses is unknown.",
      "Ordered triples are sandwich-pattern interpretations. Intent, causal harm and field precision remain unknown.",
      "Candidate outcomes replay scripted fixture pairs. Native fees, admission, relay delivery and efficacy remain unmeasured.",
    ],
  };
}

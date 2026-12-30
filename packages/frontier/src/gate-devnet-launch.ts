/**
 * Devnet launch evaluation: compare one evidence record per review gate with one build.
 *
 * The gates are the review gates G1-G11 of `docs/frontier/gates.json`. They are not the private-alpha
 * incident gates that share those IDs in `packages/support/src/pause-registry.ts`.
 * All eleven are always required: a request cannot ask for fewer, add a waiver or name another network.
 *
 * A ready report is a comparison result, never a permission. It closes no gate in the catalogue,
 * answers no owner question, releases no fence and grants no mainnet, custody, signing or spending.
 * The records are the caller's claims. This module does not authenticate who wrote them, open the
 * artefact behind a digest or read a clock, a file, the environment or the network.
 *
 * A report is one snapshot. It cannot know that evidence was revoked or that an older record came back.
 * Before a launch, call `evaluateLaunchReadiness` of `gate-evidence-revocation.ts`, which checks both.
 *
 * `index.ts` names the public exports. All other exports here are helpers for that second module only.
 */
import { isProxy } from "node:util/types";

export type LaunchGateId = `G${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11}`;

/** The outstanding reviews of a critical gate, worded as `missingReviewers` in the catalogue (N7). */
export type LaunchReviewer = "two reviewers from different Claude models" | "qualified named human";

export interface LaunchGate {
  readonly id: LaunchGateId;
  readonly definition: string;
  readonly signers: string;
  /** Reviews a pass must carry. Empty for G1, G6 and G9, which the catalogue does not list as critical. */
  readonly reviewers: readonly LaunchReviewer[];
}

const N7_REVIEWERS: readonly LaunchReviewer[] = Object.freeze(["two reviewers from different Claude models", "qualified named human"]);
const NO_REVIEWERS: readonly LaunchReviewer[] = Object.freeze([]);

function gate(id: LaunchGateId, definition: string, signers: string, reviewers = N7_REVIEWERS): LaunchGate {
  return Object.freeze({ id, definition, signers, reviewers });
}

/** The review gates of `docs/frontier/gates.json` in catalogue order. A test keeps the two equal. */
export const LAUNCH_GATES: readonly LaunchGate[] = Object.freeze([
  gate("G1", "Integration, green CI and F17 disposition", "T3 and Charlie", NO_REVIEWERS),
  gate("G2", "Curve invariants and independent arithmetic oracle", "Independent F1 reviewer"),
  gate("G3", "Fee waterfall and consent", "Independent F3 reviewer"),
  gate("G4", "Reconciliation and lifecycle guards", "Independent F4 reviewer"),
  gate("G5", "Claims, backing and accounting", "Independent accounting reviewer"),
  gate("G6", "API, projection, ingest and frontier security boundaries",
    "Independent F13 reviewer and Charlie for assumptions", NO_REVIEWERS),
  gate("G7", "Localnet create, trade, graduate and protected principal", "Frontier reviewer and external F7 reviewer"),
  gate("G8", "Funded-use security review and F16 closure", "Frontier and external reviewers and Charlie"),
  gate("G9", "UI accessibility and disclosure", "Independent frontier UI reviewer", NO_REVIEWERS),
  gate("G10", "Release eligibility and compliance", "Charlie and counsel"),
  gate("G11", "Final release authorization", "Charlie"),
]);

/** One gate's recorded outcome for one build. Every field is required and no extra field is allowed. */
export interface LaunchEvidence {
  readonly gate: LaunchGateId;
  readonly result: "passed" | "failed";
  /** The full lower-case Git commit that was reviewed. */
  readonly build: string;
  /** The lower-case SHA-256 of the reviewed evidence artefact. */
  readonly evidenceSha256: string;
  /** First valid instant, in the exact form of `Date.prototype.toISOString`. */
  readonly issuedAt: string;
  /** First instant at which the record is no longer valid. It must be later than `issuedAt`. */
  readonly expiresAt: string;
  /** The catalogue reviews that were completed. */
  readonly reviewers: readonly LaunchReviewer[];
}

/** What `evaluateDevnetLaunch` reads. Every field is required and no other field is allowed. */
export interface LaunchRequest {
  readonly network: "devnet";
  /** The full lower-case Git commit to launch. */
  readonly build: string;
  /** The current time, in the exact form of `Date.prototype.toISOString`. */
  readonly evaluatedAt: string;
  /** One record per gate, in any order. */
  readonly evidence: readonly LaunchEvidence[];
}

/** Only one record per gate can count. The rest of the allowance lets a report name the repeated ones too. */
export const MAX_LAUNCH_EVIDENCE = 64;

// The order in which a report lists a gate's problems.
const PROBLEMS = Object.freeze([
  "not-evaluated", "missing", "malformed", "duplicate", "conflicting",
  "failed", "not-yet-valid", "expired", "different-build", "unreviewed",
] as const);

/**
 * Why a gate blocks. A gate can have several problems, and every one of them is listed:
 * - `not-evaluated`: the request was refused, so nothing is known about this gate.
 * - `missing`: no record names this gate.
 * - `malformed`: a record names this gate but breaks the `LaunchEvidence` contract.
 * - `duplicate`: more than one record names this gate, even if all are the same.
 * - `conflicting`: the records for this gate disagree about its result.
 * - `failed`, `not-yet-valid`, `expired`, `different-build`: what at least one of its records says.
 * - `unreviewed`: a pass lacks a review that this gate requires.
 */
export type LaunchGateProblem = (typeof PROBLEMS)[number];

/**
 * Why the request itself is refused. For all but `unrecognized-evidence`, no gate is evaluated.
 * - `request`: not a plain object with exactly the `LaunchRequest` fields.
 * - `network`: anything other than `devnet`.
 * - `build` and `evaluated-at`: not in the documented form.
 * - `evidence`: not a plain list, or longer than `MAX_LAUNCH_EVIDENCE`.
 * - `unrecognized-evidence`: a record names no gate of the catalogue. `unrecognized` has its position.
 */
export type LaunchRefusal = "request" | "network" | "build" | "evaluated-at" | "evidence" | "unrecognized-evidence";

export interface LaunchGateReport {
  readonly gate: LaunchGateId;
  readonly definition: string;
  readonly signers: string;
  readonly blocking: boolean;
  readonly problems: readonly LaunchGateProblem[];
  /** Copies of this gate's well-formed records, in request order. */
  readonly evidence: readonly LaunchEvidence[];
}

/** The whole report is frozen, so a consumer cannot turn a blocked launch into a ready one. */
export interface DevnetLaunchReport {
  /** The only network this evaluation covers. */
  readonly network: "devnet";
  /** The requested build, or null when it was refused. */
  readonly build: string | null;
  /** The requested evaluation time, or null when it was refused. */
  readonly evaluatedAt: string | null;
  readonly refusals: readonly LaunchRefusal[];
  /** Positions in `evidence` of the records that name no catalogue gate. */
  readonly unrecognized: readonly number[];
  /** Always G1-G11 in catalogue order. */
  readonly gates: readonly LaunchGateReport[];
  /** The gates that have each problem, in catalogue order. */
  readonly byProblem: Readonly<Record<LaunchGateProblem, readonly LaunchGateId[]>>;
  readonly blocking: readonly LaunchGateId[];
  /** True only when nothing was refused and every gate has one valid, reviewed pass for `build`. */
  readonly launchReady: boolean;
  readonly fenceRelease: false;
}

/** The value of an own enumerable data property, else undefined. Getters are not run. */
function ownValue(value: object, key: string): unknown {
  const property = Object.getOwnPropertyDescriptor(value, key);
  // `in` would also find a `value` planted on Object.prototype.
  return property?.enumerable && Object.hasOwn(property, "value") ? property.value : undefined;
}

/** A non-proxy object. The proxy check comes first: `Array.isArray` throws on a revoked proxy. */
function isPlainTarget(value: unknown): value is object {
  return typeof value === "object" && value !== null && !isProxy(value);
}

/**
 * Copy an object that has exactly `keys`, each a data property with a value, or return undefined.
 * A list never matches, because it always owns `length`.
 */
export function copyExact<K extends string>(value: unknown, keys: readonly K[]): Readonly<Record<K, unknown>> | undefined {
  if (!isPlainTarget(value) || Reflect.ownKeys(value).length !== keys.length) return undefined;
  const copy = Object.create(null) as Record<K, unknown>;
  for (const key of keys) {
    copy[key] = ownValue(value, key);
    if (copy[key] === undefined) return undefined;
  }
  return copy;
}

/** Copy a list of at most `max` values, or return undefined for holes, getters or extra properties. */
export function copyList(value: unknown, max: number): readonly unknown[] | undefined {
  if (!isPlainTarget(value) || !Array.isArray(value) || value.length > max) return undefined;
  // Every index plus `length` itself.
  if (Reflect.ownKeys(value).length !== value.length + 1) return undefined;
  const copy = Array.from({ length: value.length }, (_, at) => ownValue(value, String(at)));
  return copy.includes(undefined) ? undefined : copy;
}

/** Lower-case hex of an exact length. All zeros is refused: tools print that for a missing object. */
export function isDigest(value: unknown, length: 40 | 64): value is string {
  return typeof value === "string" && value.length === length && /^[0-9a-f]+$/.test(value) && /[^0]/.test(value);
}

/** Exactly the `toISOString` form, so two instants compare correctly as strings. */
export function isInstant(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return false;
  const date = new Date(value);
  // The round trip refuses a date that `Date` would move, for example 30 February.
  return Number.isFinite(date.getTime()) && date.toISOString() === value;
}

export function isGateId(value: unknown): value is LaunchGateId {
  return LAUNCH_GATES.some(({ id }) => id === value);
}

function isReviewer(value: unknown): value is LaunchReviewer {
  return N7_REVIEWERS.some(reviewer => reviewer === value);
}

/** Read one record into a frozen copy, or undefined when it breaks the contract. */
export function readEvidence(value: unknown): LaunchEvidence | undefined {
  const raw = copyExact(value, ["gate", "result", "build", "evidenceSha256", "issuedAt", "expiresAt", "reviewers"]);
  if (raw === undefined) return undefined;
  const { gate: id, result, build, evidenceSha256, issuedAt, expiresAt } = raw;
  const reviewers = copyList(raw.reviewers, N7_REVIEWERS.length);
  if (!isGateId(id) || (result !== "passed" && result !== "failed") ||
      !isDigest(build, 40) || !isDigest(evidenceSha256, 64) ||
      !isInstant(issuedAt) || !isInstant(expiresAt) || issuedAt >= expiresAt ||
      reviewers === undefined || !reviewers.every(isReviewer) ||
      reviewers.some((reviewer, at) => reviewers.indexOf(reviewer) !== at)) return undefined;
  return Object.freeze({ gate: id, result, build, evidenceSha256, issuedAt, expiresAt, reviewers: Object.freeze(reviewers) });
}

/** A record and the gate it names. A malformed record has no `evidence`. */
interface Claim {
  readonly gate: LaunchGateId | undefined;
  readonly evidence: LaunchEvidence | undefined;
}

function readClaim(value: unknown): Claim {
  const id = isPlainTarget(value) ? ownValue(value, "gate") : undefined;
  return { gate: isGateId(id) ? id : undefined, evidence: readEvidence(value) };
}

/** What one record says against itself, without looking at other records of its gate. */
export type LaunchRecordProblem = Extract<LaunchGateProblem, "failed" | "not-yet-valid" | "expired" | "different-build" | "unreviewed">;

export function recordProblems(
  { reviewers }: LaunchGate,
  record: LaunchEvidence,
  build: string,
  now: string,
): readonly LaunchRecordProblem[] {
  const found: Readonly<Record<LaunchRecordProblem, boolean>> = {
    failed: record.result === "failed",
    "not-yet-valid": now < record.issuedAt,
    expired: now >= record.expiresAt,
    "different-build": record.build !== build,
    unreviewed: record.result === "passed" && !reviewers.every(kind => record.reviewers.includes(kind)),
  };
  return (Object.keys(found) as LaunchRecordProblem[]).filter(problem => found[problem]);
}

/** Judge every record that names the gate, so a good record never hides a bad one. */
function problemsOf(
  required: LaunchGate,
  claimed: number,
  evidence: readonly LaunchEvidence[],
  build: string,
  now: string,
): readonly LaunchGateProblem[] {
  const found: readonly LaunchGateProblem[] = [
    ...(claimed === 0 ? ["missing"] as const : []),
    ...(evidence.length < claimed ? ["malformed"] as const : []),
    ...(claimed > 1 ? ["duplicate"] as const : []),
    ...(evidence.some(record => record.result !== evidence[0]?.result) ? ["conflicting"] as const : []),
    ...evidence.flatMap(record => recordProblems(required, record, build, now)),
  ];
  return PROBLEMS.filter(problem => found.includes(problem));
}

/**
 * Report which launch gates block a devnet launch of one build, and why.
 * Use `evaluateLaunchReadiness` for a launch decision: this snapshot does not know about revocations.
 *
 * Pass a `LaunchRequest`, for example from `JSON.parse`. The function never throws: unreadable input
 * gives a report that is not ready. Refuse JSON text with repeated keys before you parse
 * it. `JSON.parse` keeps only the last value, so this function cannot see the others.
 */
export function evaluateDevnetLaunch(request: unknown): DevnetLaunchReport {
  const raw = copyExact(request, ["network", "build", "evaluatedAt", "evidence"]);
  const build = isDigest(raw?.build, 40) ? raw.build : null;
  const now = isInstant(raw?.evaluatedAt) ? raw.evaluatedAt : null;
  const listed = copyList(raw?.evidence, MAX_LAUNCH_EVIDENCE);
  const refusals: LaunchRefusal[] = [];
  if (raw === undefined) {
    refusals.push("request");
  } else {
    if (raw.network !== "devnet") refusals.push("network");
    if (build === null) refusals.push("build");
    if (now === null) refusals.push("evaluated-at");
    if (listed === undefined) refusals.push("evidence");
  }
  const evaluated = refusals.length === 0;
  const claims = evaluated && listed !== undefined ? listed.map(readClaim) : [];
  const unrecognized = claims.flatMap((claim, at) => claim.gate === undefined ? [at] : []);
  if (unrecognized.length > 0) refusals.push("unrecognized-evidence");

  const gates = LAUNCH_GATES.map((required): LaunchGateReport => {
    const named = claims.filter(claim => claim.gate === required.id);
    const evidence = named.flatMap(claim => claim.evidence ?? []);
    const problems: readonly LaunchGateProblem[] = evaluated && build !== null && now !== null
      ? problemsOf(required, named.length, evidence, build, now) : ["not-evaluated"];
    return Object.freeze({
      gate: required.id,
      definition: required.definition,
      signers: required.signers,
      blocking: problems.length > 0,
      problems: Object.freeze(problems),
      evidence: Object.freeze(evidence),
    });
  });
  const idsWhere = (keep: (report: LaunchGateReport) => boolean) =>
    Object.freeze(gates.filter(keep).map(report => report.gate));
  const blocking = idsWhere(report => report.blocking);
  return Object.freeze({
    network: "devnet",
    build,
    evaluatedAt: now,
    refusals: Object.freeze(refusals),
    unrecognized: Object.freeze(unrecognized),
    gates: Object.freeze(gates),
    byProblem: Object.freeze(Object.fromEntries(
      PROBLEMS.map(problem => [problem, idsWhere(report => report.problems.includes(problem))]),
    ) as Record<LaunchGateProblem, readonly LaunchGateId[]>),
    blocking,
    launchReady: refusals.length === 0 && blocking.length === 0,
    fenceRelease: false,
  });
}

/**
 * Launch readiness over time. `evaluateDevnetLaunch` judges one snapshot. This module adds what a
 * snapshot cannot show: which evidence was revoked, and which records earlier evaluations have seen.
 *
 * The caller keeps the returned `history` and passes it to the next evaluation. Nothing is stored here.
 * - A listed revocation counts at once, and it can never be taken back.
 * - Only the newest record of a gate counts, so an older record cannot replace a revoked or failed one.
 * - When the evidence behind G1-G10 changes, the launch needs a new G11 from Charlie as well.
 *   A G11 that was listed before the change does not count, even if it starts later.
 * - A failed read, an older clock or an older revocation list makes the launch not ready.
 *
 * As in the snapshot, records are the caller's claims and a ready result is a comparison, not a permission.
 * It closes no gate, waives nothing, changes no signer and releases no fence.
 */
import {
  copyExact, copyList, evaluateDevnetLaunch, isDigest, isGateId, isInstant, LAUNCH_GATES, readEvidence, recordProblems,
} from "./gate-devnet-launch.js";
import type {
  DevnetLaunchReport, LaunchEvidence, LaunchGateId, LaunchGateProblem, LaunchGateReport, LaunchRefusal, LaunchRequest,
} from "./gate-devnet-launch.js";

/** Names one evidence record that no longer counts. It takes effect once listed, so it needs no date of its own. */
export interface LaunchRevocation {
  readonly gate: LaunchGateId;
  /** The artefact of the revoked record. No gate can use this artefact again, in any record. */
  readonly evidenceSha256: string;
  /** `issuedAt` of the revoked record. Fresh evidence for `gate` must have a later one. */
  readonly issuedAt: string;
}

/** What `evaluateLaunchReadiness` reads. Every field is required and no other field is allowed. */
export interface LaunchReadinessRequest extends LaunchRequest {
  /** Every revocation so far, in any order. Leaving out one that the history holds is refused. */
  readonly revocations: readonly LaunchRevocation[];
}

/**
 * What later evaluations must remember. It is plain JSON data that a release script can save.
 * Replace the saved copy after every evaluation. This module cannot tell that a copy is an old one.
 */
export interface LaunchHistory {
  /** The time of the last evaluation, or null before the first. */
  readonly evaluatedAt: string | null;
  /** The newest record of each gate. Two different records with the same issue time are both here. */
  readonly latest: readonly LaunchEvidence[];
  /** The gates that did not block in the last evaluation. */
  readonly counted: readonly LaunchGateId[];
  /** The latest `issuedAt` of any G11 record that was ever listed. It can be later than `evaluatedAt`. */
  readonly newestAuthorization: string | null;
  /**
   * Changes to G1-G10 made every G11 record void that was issued at or before this instant.
   * It can be later than `evaluatedAt`: a void G11 with a late start also voids those that start before it.
   */
  readonly spentAuthorization: string | null;
  /** Every revocation that was ever read. */
  readonly revocations: readonly LaunchRevocation[];
}

/**
 * The history of a launch that was never evaluated. Use it once per launch, and only for that.
 * A missing or unreadable saved history is not a new launch, so null and undefined are refused.
 */
export const NEW_LAUNCH_HISTORY: LaunchHistory = Object.freeze({
  evaluatedAt: null, latest: Object.freeze([]), counted: Object.freeze([]),
  newestAuthorization: null, spentAuthorization: null, revocations: Object.freeze([]),
});

/** The largest number of different revocations of one launch. */
export const MAX_LAUNCH_REVOCATIONS = 1024;

/**
 * Why a gate blocks. The snapshot problems keep their meaning. The others are:
 * - `revoked`: a record uses a revoked artefact.
 * - `superseded`: another record of this gate is not older. It was seen before or is revoked.
 * - `outdated-authorization`: only for G11. It is not newer than all evidence for G1-G10, or it is void.
 *   A change to the counted evidence voids every authorization that an earlier evaluation listed.
 *   A gate that stops counting also voids the one listed now and all that were issued up to now.
 *   An authorization that is not newer than a void one is void as well.
 */
export type LaunchReadinessProblem = LaunchGateProblem | "revoked" | "superseded" | "outdated-authorization";

/**
 * Why the request is refused. The snapshot refusals keep their meaning. After one of the others, no gate is evaluated:
 * - `history`: not a complete and consistent `LaunchHistory`.
 * - `revocations`: not a plain list of revocations, or too long. At most `MAX_LAUNCH_REVOCATIONS`
 *   different ones fit, history included.
 * - `clock-rollback`: `evaluatedAt` is earlier than the last evaluation.
 * - `revocation-rollback`: a revocation that the history holds is not listed.
 */
export type LaunchReadinessRefusal = LaunchRefusal | "history" | "revocations" | "clock-rollback" | "revocation-rollback";

export interface LaunchReadinessGate extends Omit<LaunchGateReport, "problems"> {
  readonly problems: readonly LaunchReadinessProblem[];
}

/** The whole result is frozen. It describes `evaluatedAt` only, so evaluate again right before a launch. */
export interface LaunchReadiness extends Omit<DevnetLaunchReport, "refusals" | "gates" | "byProblem"> {
  readonly refusals: readonly LaunchReadinessRefusal[];
  /** Always G1-G11 in catalogue order. */
  readonly gates: readonly LaunchReadinessGate[];
  /**
   * The gates of G1-G10 for which no listed record can count. It is null when no gate was evaluated.
   * A gate is not here when it only has to wait for `issuedAt` or to lose a surplus record.
   * So an empty list does not mean ready. G11 is never here: `blocking` shows when Charlie must decide again.
   */
  readonly needsFreshEvidence: readonly LaunchGateId[] | null;
  /**
   * The gates that counted in the last evaluation and do not count now on that same record.
   * A refused request invalidates all of them. An unreadable history invalidates every gate.
   */
  readonly invalidated: readonly LaunchGateId[];
  /** Pass this to the next evaluation, also after a refusal. "unreadable" is refused until a good copy is restored. */
  readonly history: LaunchHistory | "unreadable";
}

const FINAL_GATE: LaunchGateId = "G11";

/** Copy a list whose every value `read` accepts, or return undefined. */
function readAll<T>(value: unknown, max: number, read: (entry: unknown) => T | undefined): readonly T[] | undefined {
  const copy = copyList(value, max);
  const accepted = copy?.flatMap(entry => read(entry) ?? []);
  return accepted?.length === copy?.length ? accepted && Object.freeze(accepted) : undefined;
}

function readRevocation(value: unknown): LaunchRevocation | undefined {
  const raw = copyExact(value, ["gate", "evidenceSha256", "issuedAt"]);
  if (raw === undefined) return undefined;
  const { gate, evidenceSha256, issuedAt } = raw;
  return isGateId(gate) && isDigest(evidenceSha256, 64) && isInstant(issuedAt)
    ? Object.freeze({ gate, evidenceSha256, issuedAt }) : undefined;
}

function sameRevocation(a: LaunchRevocation, b: LaunchRevocation): boolean {
  return a.evidenceSha256 === b.evidenceSha256 && a.gate === b.gate && a.issuedAt === b.issuedAt;
}

/** The order of the reviewers has no meaning. Every other difference makes it a different record. */
function sameRecord(a: LaunchEvidence, b: LaunchEvidence): boolean {
  return a.gate === b.gate && a.result === b.result && a.build === b.build && a.evidenceSha256 === b.evidenceSha256 &&
    a.issuedAt === b.issuedAt && a.expiresAt === b.expiresAt &&
    a.reviewers.length === b.reviewers.length && a.reviewers.every(reviewer => b.reviewers.includes(reviewer));
}

/**
 * The newest record of each gate. When different records share the newest issue time, nobody can say
 * which came last. Two of them are enough to remember that.
 */
function newestPerGate(records: readonly LaunchEvidence[]): readonly LaunchEvidence[] {
  return Object.freeze(LAUNCH_GATES.flatMap(({ id }) => {
    const own = records.filter(record => record.gate === id);
    const newest = own.filter(record => own.every(other => other.issuedAt <= record.issuedAt));
    return newest.filter((record, at) => !newest.slice(0, at).some(earlier => sameRecord(earlier, record))).slice(0, 2);
  }));
}

function newestInstant(...instants: readonly (string | null)[]): string | null {
  return instants.reduce((a, b) => (b ?? "") > (a ?? "") ? b : a, null);
}

/** Read a saved history into a frozen copy. Refuse one that this module could not have returned. */
function readHistory(value: unknown): LaunchHistory | undefined {
  const raw = copyExact(value, ["evaluatedAt", "latest", "counted", "newestAuthorization", "spentAuthorization", "revocations"]);
  if (raw === undefined) return undefined;
  const { evaluatedAt, newestAuthorization, spentAuthorization } = raw;
  const latest = readAll(raw.latest, 2 * LAUNCH_GATES.length, readEvidence);
  const counted = readAll(raw.counted, LAUNCH_GATES.length, id => isGateId(id) ? id : undefined);
  const revocations = readAll(raw.revocations, MAX_LAUNCH_REVOCATIONS, readRevocation);
  if (latest === undefined || counted === undefined || revocations === undefined ||
      !(evaluatedAt === null || isInstant(evaluatedAt)) ||
      !(newestAuthorization === null || isInstant(newestAuthorization)) ||
      !(spentAuthorization === null || isInstant(spentAuthorization))) return undefined;
  // Before the first evaluation nothing was seen, so then no instant is early enough.
  const seen = (instant: string) => evaluatedAt !== null && instant <= evaluatedAt;
  if (!latest.every(record => seen(record.issuedAt)) || newestPerGate(latest).length !== latest.length ||
      !counted.every((id, at) => counted.indexOf(id) === at && latest.filter(record => record.gate === id).length === 1) ||
      // A final authorization is remembered from the moment it is listed, so these two can be later than the clock.
      evaluatedAt === null && newestAuthorization !== null ||
      !latest.every(record => record.gate !== FINAL_GATE || record.issuedAt <= (newestAuthorization ?? "")) ||
      !(spentAuthorization === null || seen(spentAuthorization) || spentAuthorization <= (newestAuthorization ?? ""))) return undefined;
  return Object.freeze({ evaluatedAt, latest, counted, newestAuthorization, spentAuthorization, revocations });
}

/** True when the gate has no problem and still rests on the record of the last evaluation. */
function stillStands(id: LaunchGateId, gates: readonly LaunchReadinessGate[], known: LaunchHistory): boolean {
  return gates.some(row => row.gate === id && row.problems.length === 0 &&
    row.evidence.every(record => known.latest.some(earlier => sameRecord(earlier, record))));
}

interface Judgement {
  readonly gates: readonly LaunchReadinessGate[];
  readonly needsFreshEvidence: readonly LaunchGateId[];
  readonly history: LaunchHistory;
}

/** Add to the snapshot what the history and the revocations say, and work out the next history. */
function judge(
  snapshot: DevnetLaunchReport,
  known: LaunchHistory,
  revocations: readonly LaunchRevocation[],
  build: string,
  now: string,
): Judgement {
  // A record that is not valid yet must not displace the current one.
  const latest = newestPerGate([
    ...known.latest, ...snapshot.gates.flatMap(row => row.evidence).filter(record => record.issuedAt <= now),
  ]);
  const isRevoked = (record: LaunchEvidence) => revocations.some(entry => entry.evidenceSha256 === record.evidenceSha256);
  const isSuperseded = (record: LaunchEvidence) =>
    latest.some(other => other.gate === record.gate && other.issuedAt >= record.issuedAt && !sameRecord(other, record)) ||
    revocations.some(entry => entry.gate === record.gate && entry.issuedAt >= record.issuedAt &&
      entry.evidenceSha256 !== record.evidenceSha256);
  const withProblem = (row: LaunchReadinessGate, problem: LaunchReadinessProblem, found: boolean): LaunchReadinessGate =>
    found ? { ...row, blocking: true, problems: [...row.problems, problem] } : row;

  const rows = snapshot.gates.map(row =>
    withProblem(withProblem(row, "revoked", row.evidence.some(isRevoked)), "superseded", row.evidence.some(isSuperseded)));

  // An authorization covers only the evidence that counted when it was first listed, whenever it starts.
  // So a gate that starts or stops counting, or counts on another record, spends all that were listed before.
  const changed = rows.some(row => row.gate !== FINAL_GATE &&
    (known.counted.includes(row.gate) ? !stillStands(row.gate, rows, known) : !row.blocking));
  // A gate that counted and now blocks also spends those listed now, and every unlisted one up to now.
  const lost = rows.some(row => row.gate !== FINAL_GATE && row.blocking && known.counted.includes(row.gate));
  const listed = rows.flatMap(row => row.gate === FINAL_GATE ? row.evidence.map(record => record.issuedAt) : []);
  const spentAuthorization = newestInstant(
    known.spentAuthorization, changed ? known.newestAuthorization : null, ...(lost ? [now, ...listed] : []));
  const covered = rows.filter(row => row.gate !== FINAL_GATE).flatMap(row => row.evidence);
  const isOutdated = (record: LaunchEvidence) => covered.some(evidence => evidence.issuedAt >= record.issuedAt) ||
    spentAuthorization !== null && spentAuthorization >= record.issuedAt;
  const gates = rows.map(row => {
    const judged = withProblem(row, "outdated-authorization", row.gate === FINAL_GATE && row.evidence.some(isOutdated));
    return Object.freeze({ ...judged, problems: Object.freeze(judged.problems) });
  });

  const canCount = (record: LaunchEvidence) => !isRevoked(record) && !isSuperseded(record) && LAUNCH_GATES.some(required =>
    required.id === record.gate && recordProblems(required, record, build, now).every(problem => problem === "not-yet-valid"));
  return {
    gates: Object.freeze(gates),
    needsFreshEvidence: Object.freeze(
      gates.filter(row => row.gate !== FINAL_GATE && !row.evidence.some(canCount)).map(row => row.gate)),
    history: Object.freeze({
      evaluatedAt: now,
      latest,
      counted: Object.freeze(gates.filter(row => !row.blocking).map(row => row.gate)),
      newestAuthorization: newestInstant(known.newestAuthorization, ...listed),
      spentAuthorization,
      revocations,
    }),
  };
}

/**
 * Report whether a devnet launch of one build is ready now, and which gates need fresh evidence.
 *
 * Pass a `LaunchReadinessRequest` and the `history` of the previous result, or `NEW_LAUNCH_HISTORY` for
 * the first evaluation of a launch. The function never throws: unreadable input is not ready.
 * Save the returned history before you act on the result. When no gate was evaluated, it only gains revocations.
 */
export function evaluateLaunchReadiness(request: unknown, history: unknown): LaunchReadiness {
  const raw = copyExact(request, ["network", "build", "evaluatedAt", "evidence", "revocations"]);
  // Only this call reads the evidence. Everything after it uses the frozen copies in the snapshot.
  const snapshot = evaluateDevnetLaunch(raw === undefined ? undefined :
    { network: raw.network, build: raw.build, evaluatedAt: raw.evaluatedAt, evidence: raw.evidence });
  const { build, evaluatedAt: now } = snapshot;
  const known = readHistory(history);
  const listed = readAll(raw?.revocations, MAX_LAUNCH_REVOCATIONS, readRevocation);
  const held = known?.revocations ?? [];
  const added = (listed ?? []).filter((entry, at, all) =>
    !held.some(other => sameRevocation(other, entry)) && !all.slice(0, at).some(other => sameRevocation(other, entry)));
  const revocations = Object.freeze([...held, ...added]);
  const tooMany = revocations.length > MAX_LAUNCH_REVOCATIONS;

  const refusals: LaunchReadinessRefusal[] = [...snapshot.refusals];
  if (known === undefined) refusals.push("history");
  if (raw !== undefined && (listed === undefined || tooMany)) refusals.push("revocations");
  if (now !== null && now < (known?.evaluatedAt ?? now)) refusals.push("clock-rollback");
  if (listed !== undefined && !held.every(entry => listed.some(other => sameRevocation(other, entry)))) {
    refusals.push("revocation-rollback");
  }

  const evaluated = refusals.every(refusal => refusal === "unrecognized-evidence");
  const judged = evaluated && known !== undefined && build !== null && now !== null
    ? judge(snapshot, known, revocations, build, now) : undefined;
  const gates = judged?.gates ?? Object.freeze(LAUNCH_GATES.map((required): LaunchReadinessGate => Object.freeze({
    gate: required.id, definition: required.definition, signers: required.signers, blocking: true,
    problems: Object.freeze(["not-evaluated"] as const), evidence: Object.freeze([]),
  })));
  const blocking = Object.freeze(gates.filter(row => row.blocking).map(row => row.gate));
  const counted = known?.counted ?? LAUNCH_GATES.map(({ id }) => id);
  return Object.freeze({
    network: "devnet",
    build,
    evaluatedAt: now,
    refusals: Object.freeze(refusals),
    unrecognized: snapshot.unrecognized,
    gates,
    blocking,
    needsFreshEvidence: judged?.needsFreshEvidence ?? null,
    invalidated: Object.freeze(counted.filter(id => refusals.length > 0 || known === undefined || !stillStands(id, gates, known))),
    launchReady: refusals.length === 0 && blocking.length === 0,
    fenceRelease: false,
    history: judged?.history ?? (known === undefined ? "unreadable" : tooMany ? known : Object.freeze({ ...known, revocations })),
  });
}

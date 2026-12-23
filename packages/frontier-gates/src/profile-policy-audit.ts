import { decodeBase58, isBase58 } from "@bark/solana";
import { parseProfile, type Profile } from "./profile.js";

// A dry run of the frontier gates for one explicit configuration. It mirrors parseProfile,
// requireCluster, requireDecision, requireAssumption, flagEnabled and the root import rule of
// index.ts. It reads no environment, file or network. The caller passes the raw profile, the flag
// map, the observed genesis hash and the parsed registers. It never admits what a gate would refuse.
// It does not throw for input that matches its types; every value typed `unknown` is checked.
// The parity tests compare it with the real gates under the loaded profile.
// Loading this module still needs a profile, like every module that imports ./profile.js.

// Public genesis hashes, equal to the private ones in cluster.ts.
const DEVNET_GENESIS = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const TESTNET_GENESIS = "4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY";
const MAINNET_GENESIS = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
// flagEnabled's item names and the FrontierQuestion ids of @bark/frontier.
const FLAG_ITEM = /^F(?:0[1-9]|1[0-7])$/;
const QUESTION = /^Q(?:0[1-9]|1[0-7])$/;
const KNOWN_FLAGS: readonly string[] = Array.from({ length: 17 }, (_, i) => "F" + String(i + 1).padStart(2, "0"));
// decisions.ts accepts an answered owner row only from this source.
const OWNER_SOURCE = "Charlie via T3";

export type GateTarget = "devnet" | "localnet";
export type GateCheck = "profile" | "cluster" | "decision" | "assumption" | "flag" | "root";
export type GateProfileReason = "unset" | "unsupported";
export type GateClusterReason = "profile-refused" | "unknown-target" | "genesis-unavailable" | "genesis-malformed"
  | "mainnet-genesis" | "profile-not-admitted" | "public-cluster-pin" | "genesis-mismatch";
export type GateDecisionReason = "profile-refused" | "unknown-question" | "owner-decision-pending";
export type GateAssumptionReason = "profile-refused" | "registers-unavailable" | "registers-malformed"
  | "not-registered" | "duplicate-id" | "incomplete-row" | "profile-not-in-scope"
  | "decision-record-missing" | "decision-record-duplicate" | "fence-released" | "decision-record-incomplete"
  | "owner-answer-missing" | "owner-answer-duplicate" | "owner-answer-unrecorded" | "id-prefix-mismatch";
export type GateFlagReason = "profile-refused" | "unknown-item" | "invalid-value";
export type GateRootReason = "profile-refused" | "invalid-flag" | "owner-decision-pending";
export type GateReason = GateProfileReason | GateClusterReason | GateDecisionReason | GateAssumptionReason
  | GateFlagReason | GateRootReason;

/** The cluster a caller means to reach and the genesis hash its RPC reported (undefined when unavailable). */
export interface GateClusterRequest {
  readonly target: unknown;
  readonly genesisHash: unknown;
  /** The operator's local validator pin; only a localnet target reads it. */
  readonly localGenesis?: unknown;
}
/** The three frontier registers, already parsed by the caller. */
export interface GateRegisters {
  /** docs/frontier/assumptions.json. */
  readonly assumptions: unknown;
  /** The `decisions` array of docs/frontier/decisions.json. */
  readonly decisions: unknown;
  /** The `decisions` array of docs/frontier/owner/decisions.json. */
  readonly ownerAnswers: unknown;
}
export interface GateProfilePolicyInput {
  /** The raw profile, as BARK_FRONTIER_PROFILE would carry it; undefined means unset. */
  readonly profile: unknown;
  /** Only `true` lets an unset profile stand in as `test`, exactly as in parseProfile. */
  readonly nodeTestWorker?: boolean;
  /** Flag values by item name, as each BARK_FRONTIER_Fnn variable would carry its own. */
  readonly flags?: Readonly<Record<string, unknown>>;
  readonly cluster?: GateClusterRequest;
  /** Owner questions the caller's path passes to requireDecision. */
  readonly decisions?: readonly unknown[];
  /** Assumption ids the caller's path passes to requireAssumption. */
  readonly assumptions?: readonly unknown[];
  readonly registers?: GateRegisters;
}

export interface GateProfileVerdict {
  readonly verdict: "admitted" | "refused";
  readonly value: Profile | null;
  readonly source: "explicit" | "node-test-worker" | null;
  readonly reason: GateProfileReason | null;
}
export interface GateClusterVerdict {
  readonly target: GateTarget | null;
  readonly verdict: "admitted" | "refused";
  readonly reason: GateClusterReason | null;
}
export interface GateDecisionVerdict {
  readonly question: string | null;
  readonly verdict: "pending" | "refused";
  readonly reason: GateDecisionReason;
}
export interface GateAssumptionVerdict {
  readonly id: string | null;
  readonly question: string | null;
  readonly verdict: "assumed" | "refused";
  readonly reason: GateAssumptionReason | null;
}
export interface GateFlagVerdict {
  readonly item: string;
  readonly verdict: "enabled" | "disabled" | "refused";
  readonly reason: GateFlagReason | null;
}
export interface GateRootVerdict {
  readonly verdict: "loads" | "refused";
  readonly reason: GateRootReason | null;
}
export interface GateBlocker {
  readonly check: GateCheck;
  /** The cluster target, question, assumption id or flag item; null for profile and root. */
  readonly subject: string | null;
  readonly reason: GateReason;
}
export interface GateProfilePolicySummary {
  /** True only when `blockers` is empty. */
  readonly admitted: boolean;
  readonly profile: GateProfileVerdict;
  /** Null when no cluster was requested. */
  readonly cluster: GateClusterVerdict | null;
  /** In input order. A required decision never passes, since requireDecision always throws while G6 stays open. */
  readonly decisions: readonly GateDecisionVerdict[];
  /** In input order. */
  readonly assumptions: readonly GateAssumptionVerdict[];
  /** The map's own keys: known items in F01 to F17 order, then unknown keys in code-unit order. */
  readonly flags: readonly GateFlagVerdict[];
  /** The root import of @bark/frontier-gates, as index.ts would decide it. */
  readonly root: GateRootVerdict;
  /** Every check that did not pass, in section order. */
  readonly blockers: readonly GateBlocker[];
}

type Row = Readonly<Record<string, unknown>>;
interface Registers {
  readonly catalog: readonly Row[];
  readonly records: readonly Row[];
  readonly answers: readonly Row[];
}

function filled(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

function profileVerdict(value: unknown, nodeTestWorker: boolean): GateProfileVerdict {
  try {
    const admitted = parseProfile(value, nodeTestWorker);
    return { verdict: "admitted", value: admitted, source: value === undefined ? "node-test-worker" : "explicit", reason: null };
  } catch {
    return { verdict: "refused", value: null, source: null, reason: value === undefined ? "unset" : "unsupported" };
  }
}

// requireCluster wants a well-formed 32-byte hash that is not mainnet's and a profile naming
// the target. Then it wants devnet's own hash, or the local pin, which may not be a public hash.
function clusterVerdict(profile: Profile | null, request: GateClusterRequest): GateClusterVerdict {
  const target = request.target === "devnet" || request.target === "localnet" ? request.target : null;
  const refuse = (reason: GateClusterReason): GateClusterVerdict => ({ target, verdict: "refused", reason });
  if (profile === null) return refuse("profile-refused");
  if (target === null) return refuse("unknown-target");
  const hash = request.genesisHash;
  if (hash === undefined || hash === null) return refuse("genesis-unavailable");
  if (typeof hash !== "string" || hash.length > 44 || !isBase58(hash) || decodeBase58(hash).length !== 32) {
    return refuse("genesis-malformed");
  }
  if (hash === MAINNET_GENESIS) return refuse("mainnet-genesis");
  if (profile !== "test" && profile !== target) return refuse("profile-not-admitted");
  if (target === "localnet" && (hash === DEVNET_GENESIS || hash === TESTNET_GENESIS)) return refuse("public-cluster-pin");
  const expected = target === "devnet" ? DEVNET_GENESIS : request.localGenesis;
  return hash === expected ? { target, verdict: "admitted", reason: null } : refuse("genesis-mismatch");
}

function decisionVerdict(profile: Profile | null, question: unknown): GateDecisionVerdict {
  const subject = typeof question === "string" ? question : null;
  if (profile === null) return { question: subject, verdict: "refused", reason: "profile-refused" };
  if (subject === null || !QUESTION.test(subject)) return { question: subject, verdict: "refused", reason: "unknown-question" };
  return { question: subject, verdict: "pending", reason: "owner-decision-pending" };
}

// Stricter than decisions.ts in one way: an element that is not an object refuses every assumption.
function registerRows(value: unknown): readonly Row[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.every(row => typeof row === "object" && row !== null && !Array.isArray(row)) ? value : undefined;
}

// decisions.ts `unreleased`, with its two ways to fail named apart.
function decisionRecordReason(record: Row): GateAssumptionReason | null {
  if (record.fenceRelease !== false) return "fence-released";
  const complete = record.status === "answered" ? filled(record.source) && filled(record.answeredOn)
    : record.status === "unanswered" && record.source === null && record.answeredOn === null;
  return complete ? null : "decision-record-incomplete";
}

// decisions.ts `recorded`.
function ownerAnswerRecorded(answer: Row): boolean {
  if (answer.status === "answered") return answer.source === OWNER_SOURCE && !!answer.date;
  return answer.status === "unanswered" && filled(answer.note);
}

// requireAssumption's conditions in its own order, with the explicit profile.
function assumptionVerdict(profile: Profile | null, id: unknown,
  registers: Registers | "registers-unavailable" | "registers-malformed"): GateAssumptionVerdict {
  const subject = typeof id === "string" ? id : null;
  const refuse = (reason: GateAssumptionReason, question: string | null = null): GateAssumptionVerdict =>
    ({ id: subject, question, verdict: "refused", reason });
  if (profile === null) return refuse("profile-refused");
  if (typeof registers === "string") return refuse(registers);
  const matches = subject === null ? [] : registers.catalog.filter(row => row.id === subject);
  if (subject === null || matches.length === 0) return refuse("not-registered");
  if (matches.length > 1) return refuse("duplicate-id");
  const row = matches[0];
  if (typeof row.question !== "string") return refuse("incomplete-row");
  const question = row.question;
  if (!filled(row.source) || !filled(row.assumed) || !Array.isArray(row.profiles)) return refuse("incomplete-row", question);
  if (!row.profiles.includes(profile)) return refuse("profile-not-in-scope", question);
  const records = registers.records.filter(record => record.question === question);
  if (records.length !== 1) return refuse(records.length ? "decision-record-duplicate" : "decision-record-missing", question);
  const recordReason = decisionRecordReason(records[0]);
  if (recordReason !== null) return refuse(recordReason, question);
  const answers = registers.answers.filter(answer => answer.id === row.decision && answer.qid === question);
  if (answers.length !== 1) return refuse(answers.length ? "owner-answer-duplicate" : "owner-answer-missing", question);
  if (!ownerAnswerRecorded(answers[0])) return refuse("owner-answer-unrecorded", question);
  if (!(subject.startsWith("ASSUME-" + question + "-") || subject.startsWith("DECISION-" + question + "-")
    || subject === "ASSUME-SETTLEMENT-OPTION-3" && question === "Q01")) return refuse("id-prefix-mismatch", question);
  return { id: subject, question, verdict: "assumed", reason: null };
}

// flags.ts: a value equal to the profile enables its item, undefined or "off" leaves it off, and
// any other value makes the module throw at load. Keys outside F01 to F17 are refused here.
function flagVerdict(profile: Profile | null, item: string, value: unknown): GateFlagVerdict {
  if (profile === null) return { item, verdict: "refused", reason: "profile-refused" };
  if (!FLAG_ITEM.test(item)) return { item, verdict: "refused", reason: "unknown-item" };
  if (value === profile) return { item, verdict: "enabled", reason: null };
  if (value === undefined || value === "off") return { item, verdict: "disabled", reason: null };
  return { item, verdict: "refused", reason: "invalid-value" };
}

// index.ts: an invalid known flag fails the import of flags.ts, and any enabled flag makes the root
// call requireDecision for the Q08 store assumption, which throws while G6 is open.
function rootVerdict(profile: Profile | null, flags: readonly GateFlagVerdict[]): GateRootVerdict {
  if (profile === null) return { verdict: "refused", reason: "profile-refused" };
  if (flags.some(flag => flag.reason === "invalid-value")) return { verdict: "refused", reason: "invalid-flag" };
  if (flags.some(flag => flag.verdict === "enabled")) return { verdict: "refused", reason: "owner-decision-pending" };
  return { verdict: "loads", reason: null };
}

/**
 * Summarizes the frontier gates' decisions for one explicit configuration: the profile,
 * a cluster, required owner decisions and assumptions, the flag map and the root import.
 * Pure and deterministic. The result admits only when no check refuses or waits for the owner.
 */
export function summarizeGateProfilePolicy(input: GateProfilePolicyInput): GateProfilePolicySummary {
  const profile = profileVerdict(input.profile, input.nodeTestWorker === true);
  const admittedProfile = profile.value;
  const cluster = input.cluster === undefined ? null : clusterVerdict(admittedProfile, input.cluster);
  const decisions = (input.decisions ?? []).map(question => decisionVerdict(admittedProfile, question));
  let registers: Registers | "registers-unavailable" | "registers-malformed" = "registers-unavailable";
  if (input.registers !== undefined) {
    const catalog = registerRows(input.registers.assumptions);
    const records = registerRows(input.registers.decisions);
    const answers = registerRows(input.registers.ownerAnswers);
    registers = catalog && records && answers ? { catalog, records, answers } : "registers-malformed";
  }
  const assumptions = (input.assumptions ?? []).map(id => assumptionVerdict(admittedProfile, id, registers));
  const map = input.flags ?? {};
  const keys = Object.keys(map);
  const ordered = KNOWN_FLAGS.filter(item => keys.includes(item)).concat(keys.filter(key => !FLAG_ITEM.test(key)).sort());
  const flags = ordered.map(item => flagVerdict(admittedProfile, item, map[item]));
  const root = rootVerdict(admittedProfile, flags);

  const blockers: GateBlocker[] = [];
  if (profile.reason !== null) blockers.push({ check: "profile", subject: null, reason: profile.reason });
  if (cluster !== null && cluster.reason !== null) blockers.push({ check: "cluster", subject: cluster.target, reason: cluster.reason });
  for (const decision of decisions) blockers.push({ check: "decision", subject: decision.question, reason: decision.reason });
  for (const assumption of assumptions) {
    if (assumption.reason !== null) blockers.push({ check: "assumption", subject: assumption.id, reason: assumption.reason });
  }
  for (const flag of flags) if (flag.reason !== null) blockers.push({ check: "flag", subject: flag.item, reason: flag.reason });
  if (root.reason !== null) blockers.push({ check: "root", subject: null, reason: root.reason });
  return { admitted: blockers.length === 0, profile, cluster, decisions, assumptions, flags, root, blockers };
}

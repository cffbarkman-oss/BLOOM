import { MODERATION_GROUNDS } from "./types.js";

/**
 * Conduct case corroboration level.
 * Spec: docs/bark/engineering/conduct/SPEC.md.
 * Rules: CE-S1 to CE-S9.
 * Trading facts: CE-I1 to CE-I3.
 * Also CE-G1 and CE-G4.
 * Alpha rules: A27 and A28 (6 Dec #18, B11).
 *
 * The level is computed from items, never typed in.
 * - `reported`: no counted verified item.
 * - `reviewer-verified`: one counted item, enough to protect.
 * - `independently-corroborated`: two independent items, one ground.
 * Only that last level allows a lasting penalty.
 *
 * PROPOSAL, not adopted policy.
 * It builds the recommended option of three open questions.
 * - Q-C1 (b): the pair needs two different reviewers.
 * - Q-C2 (a): trading facts weigh zero.
 * - Q-C5 (b): reviewer captures alone stay protective only.
 * So the pair needs one first-party or on-chain part.
 * Grounds not yet in `MODERATION_GROUNDS` are named here (ce-01).
 *
 * Pure: no clock, no I/O, no environment.
 * Malformed input throws `ConductCorroborationError`.
 */

export const CONDUCT_CORROBORATION_VERSION = "conduct-corroboration-proposal-v1";
/** Open owner questions built as their recommended option. */
export const CONDUCT_CORROBORATION_OPEN_QUESTIONS = Object.freeze(["Q-C1", "Q-C2", "Q-C5"] as const);

export const CORROBORATION_LEVELS = Object.freeze(["reported", "reviewer-verified", "independently-corroborated"] as const);
export type CorroborationLevel = typeof CORROBORATION_LEVELS[number];

/** CE-S2 sources. */
export const CONDUCT_EVIDENCE_SOURCES = Object.freeze([
  "bark-journal", "bark-observed-data", "onchain-public-read",
  "reviewer-capture", "reporter-supplied", "external-unverified",
] as const);
export type ConductEvidenceSource = typeof CONDUCT_EVIDENCE_SOURCES[number];

/** CE-S3 item states; they are never merged. */
export const CONDUCT_EVIDENCE_STATES = Object.freeze(["reported", "reviewer-verified", "rejected", "unavailable"] as const);
export type ConductEvidenceStatus = typeof CONDUCT_EVIDENCE_STATES[number];

/** CE-I1 trading facts, a closed list. They weigh zero (Q-C2). */
export const TRADING_FACT_KINDS = Object.freeze([
  "trade-timing", "trade-size", "trade-count", "wallet-balance", "supply-share",
  "priority-fee", "transaction-route", "trading-score",
] as const);
/** CE-G4 heuristic signals. They route a case and never count. */
export const HEURISTIC_SIGNAL_KINDS = Object.freeze(["abuse-signal", "lookalike-match"] as const);
/** Hard evidence kinds a ground test may rest on. */
export const CONDUCT_RECORD_KINDS = Object.freeze([
  "content-record", "destination-capture", "role-record", "payment-proof", "observed-data", "report-record",
] as const);
export type ConductEvidenceKind =
  | typeof TRADING_FACT_KINDS[number] | typeof HEURISTIC_SIGNAL_KINDS[number] | typeof CONDUCT_RECORD_KINDS[number];

/** Grounds of the published list (CE-G1).
 * `scam-report` and `prohibited-link` never count. */
export const CONDUCT_GROUNDS = Object.freeze([
  "phishing-link", "impersonation-report", "undisclosed-paid-promotion", "fabricated-performance-claim",
  "threatening-content", "doxxing", "harassment", "spam", "coordinated-raid", "appeals-abuse",
] as const);
export type ConductGround = typeof CONDUCT_GROUNDS[number];

/**
 * CE-S6 rule 5: the parts one ground proof needs (SPEC.md section 2 table).
 * A unit that lacks a listed kind, or has fewer parts, does not count.
 * An item without a `proof` id is its own unit.
 * Proposal: ce-02 replaces this table with the versioned ground predicates.
 */
export const CONDUCT_PROOF_PARTS: Readonly<Record<ConductGround, { readonly kinds: readonly (typeof CONDUCT_RECORD_KINDS[number])[]; readonly minParts: number }>> = Object.freeze({
  "phishing-link": Object.freeze({ kinds: Object.freeze(["content-record", "destination-capture"] as const), minParts: 2 }),
  "impersonation-report": Object.freeze({ kinds: Object.freeze(["content-record", "role-record"] as const), minParts: 2 }),
  "undisclosed-paid-promotion": Object.freeze({ kinds: Object.freeze(["content-record", "payment-proof"] as const), minParts: 2 }),
  "fabricated-performance-claim": Object.freeze({ kinds: Object.freeze(["content-record", "observed-data"] as const), minParts: 2 }),
  "threatening-content": Object.freeze({ kinds: Object.freeze([] as const), minParts: 1 }),
  "doxxing": Object.freeze({ kinds: Object.freeze([] as const), minParts: 1 }),
  "harassment": Object.freeze({ kinds: Object.freeze([] as const), minParts: 2 }),
  "spam": Object.freeze({ kinds: Object.freeze([] as const), minParts: 2 }),
  "coordinated-raid": Object.freeze({ kinds: Object.freeze([] as const), minParts: 2 }),
  "appeals-abuse": Object.freeze({ kinds: Object.freeze([] as const), minParts: 1 }),
});

export interface ConductGroundTest {
  /** The ground whose test the reviewer ran. */
  readonly ground: string;
  /** Named, versioned predicate (`predicateRef`). */
  readonly predicate: string;
  readonly version: number;
}

/** CE-S1 evidence item, plus `suppliedBy` and `proof` for CE-S6. */
export interface ConductEvidenceItem {
  readonly id: string;
  readonly kind: ConductEvidenceKind;
  readonly source: ConductEvidenceSource;
  readonly capturedAt: number;
  /** sha256 of the captured bytes, lowercase hex. */
  readonly digest: string;
  /** The post, link or transaction captured (CE-S6 rule 4). */
  readonly subjectRef: string;
  readonly derivedFrom: readonly string[];
  readonly state: ConductEvidenceStatus;
  /** Required for `reporter-supplied`, absent otherwise (CE-S6 rule 3). */
  readonly suppliedBy?: string;
  /** Parts of one ground proof share this id (rule 5). */
  readonly proof?: string;
  /** Set only on a `reviewer-verified` or `rejected` item. */
  readonly verifiedBy?: string;
  readonly verifiedAt?: number;
  readonly groundTest?: ConductGroundTest;
}

export interface ConductCaseParties {
  /** Reporter, affected person and creator may not verify (CE-S4).
   * Every `suppliedBy` in the case is a reporter too.
   * Accounts linked to any of them may not verify either. */
  readonly conflictedPrincipals: readonly string[];
  /** Groups of linked accounts, joined transitively (rule 3). */
  readonly linkedAccounts: readonly (readonly string[])[];
}

export const CONDUCT_EXCLUSIONS = Object.freeze([
  "trading-fact", "heuristic-signal", "not-verified", "conflicted-verifier", "not-conduct-ground", "incomplete-proof",
] as const);
export type ConductExclusion = typeof CONDUCT_EXCLUSIONS[number];

export interface ConductGroundLevel {
  readonly ground: ConductGround;
  readonly level: CorroborationLevel;
  /** Counted ground proofs, as lists of item ids. */
  readonly proofs: readonly (readonly string[])[];
}

export interface ConductCorroboration {
  readonly version: typeof CONDUCT_CORROBORATION_VERSION;
  readonly level: CorroborationLevel;
  /** Grounds with a counted proof, in list order. */
  readonly grounds: readonly ConductGroundLevel[];
  /** Each item that does not count, with its reason. */
  readonly excluded: readonly { readonly id: string; readonly why: ConductExclusion }[];
}

export type ConductActionClass = "protective" | "lasting";

export class ConductCorroborationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConductCorroborationError";
  }
}

const MAX_ITEMS = 256;
const MAX_LINKS = 256;
const FIRST_PARTY_SOURCES: readonly ConductEvidenceSource[] = ["bark-journal", "bark-observed-data", "onchain-public-read"];
const ITEM_KEYS = [
  "id", "kind", "source", "capturedAt", "digest", "subjectRef", "derivedFrom", "state",
  "suppliedBy", "proof", "verifiedBy", "verifiedAt", "groundTest",
];

function fail(message: string): never { throw new ConductCorroborationError(message); }
function member<T extends string>(list: readonly T[], value: unknown): value is T {
  return typeof value === "string" && (list as readonly string[]).includes(value);
}
function plain(value: unknown, keys: readonly string[], what: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value) ||
      Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) fail(what + " must be a plain object");
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== "string" || !keys.includes(key)) fail(what + " has an unknown field");
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !("value" in descriptor)) fail(what + " field " + key + " must be a data field");
  }
  return value as Record<string, unknown>;
}
function list(value: unknown, max: number, what: string): readonly unknown[] {
  if (!Array.isArray(value) || value.length > max) fail(what + " must be an array of at most " + max);
  const copy: unknown[] = [];
  for (let i = 0; i < value.length; i++) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(i));
    if (!descriptor || !("value" in descriptor)) fail(what + " must be a dense array of data fields");
    copy.push(descriptor.value);
  }
  return copy;
}
function ident(value: unknown, what: string): string {
  if (typeof value !== "string" || !value.trim() || value.length > 1024 || /[\u0000-\u001f\u007f]/u.test(value)) fail(what + " must be an identifier");
  return value;
}
function time(value: unknown, what: string): number {
  if (!Number.isSafeInteger(value) || (value as number) < 0) fail(what + " must be a safe whole number");
  return value as number;
}
function idents(value: unknown, max: number, what: string): readonly string[] {
  const out = list(value, max, what).map(entry => ident(entry, what + " entry"));
  if (out.some((entry, i) => out.indexOf(entry) !== i)) fail(what + " has a duplicate");
  return out;
}

interface Item {
  readonly id: string;
  readonly kind: ConductEvidenceKind;
  readonly source: ConductEvidenceSource;
  readonly digest: string;
  readonly subjectRef: string;
  readonly derivedFrom: readonly string[];
  readonly state: ConductEvidenceStatus;
  readonly suppliedBy: string | undefined;
  readonly proof: string | undefined;
  readonly verifiedBy: string | undefined;
  readonly ground: string | undefined;
}

function checkedItem(value: unknown): Item {
  const raw = plain(value, ITEM_KEYS, "evidence item");
  const id = ident(raw.id, "id");
  const where = "item " + id + ": ";
  const kind = raw.kind;
  if (!member(TRADING_FACT_KINDS, kind) && !member(HEURISTIC_SIGNAL_KINDS, kind) && !member(CONDUCT_RECORD_KINDS, kind)) fail(where + "unknown kind");
  if (!member(CONDUCT_EVIDENCE_SOURCES, raw.source)) fail(where + "unknown source");
  if (!member(CONDUCT_EVIDENCE_STATES, raw.state)) fail(where + "unknown state");
  const capturedAt = time(raw.capturedAt, where + "capturedAt");
  if (typeof raw.digest !== "string" || !/^[0-9a-f]{64}$/u.test(raw.digest)) fail(where + "digest must be lowercase sha256 hex");
  const subjectRef = ident(raw.subjectRef, where + "subjectRef");
  const derivedFrom = idents(raw.derivedFrom, MAX_ITEMS, where + "derivedFrom");
  if (derivedFrom.includes(id)) fail(where + "derives from itself");
  const source: ConductEvidenceSource = raw.source;
  const state: ConductEvidenceStatus = raw.state;
  if ((source === "reporter-supplied") !== (raw.suppliedBy !== undefined)) fail(where + "suppliedBy belongs to reporter-supplied items only");
  const suppliedBy = raw.suppliedBy === undefined ? undefined : ident(raw.suppliedBy, where + "suppliedBy");
  const proof = raw.proof === undefined ? undefined : ident(raw.proof, where + "proof");
  const checked = state === "reviewer-verified" || state === "rejected";
  const review = [raw.verifiedBy, raw.verifiedAt, raw.groundTest];
  if (checked ? review.some(field => field === undefined) : review.some(field => field !== undefined)) {
    fail(where + "only checked items carry the review fields");
  }
  // CE-S2: external evidence stays unverified until Q-C5 is answered.
  if (source === "external-unverified" && state === "reviewer-verified") fail(where + "external-unverified evidence cannot be verified");
  let verifiedBy: string | undefined;
  let ground: string | undefined;
  if (checked) {
    verifiedBy = ident(raw.verifiedBy, where + "verifiedBy");
    if (time(raw.verifiedAt, where + "verifiedAt") < capturedAt) fail(where + "verifiedAt is before capturedAt");
    const test = plain(raw.groundTest, ["ground", "predicate", "version"], where + "groundTest");
    ground = ident(test.ground, where + "groundTest.ground");
    if (!member(MODERATION_GROUNDS, ground) && !member(CONDUCT_GROUNDS, ground)) fail(where + "unknown ground");
    ident(test.predicate, where + "groundTest.predicate");
    if (!Number.isSafeInteger(test.version) || (test.version as number) < 1) fail(where + "groundTest.version must be a positive integer");
  }
  return { id, kind, source, digest: raw.digest, subjectRef, derivedFrom, state, suppliedBy, proof, verifiedBy, ground };
}

function trading(item: Item): boolean { return member(TRADING_FACT_KINDS, item.kind); }
function heuristic(item: Item): boolean { return member(HEURISTIC_SIGNAL_KINDS, item.kind); }

/** Root of each principal's link group. An unlinked principal is its own root. */
function linkRoots(links: readonly (readonly string[])[]): (principal: string) => string {
  const parent: Record<string, string> = Object.create(null);
  const root = (principal: string): string => {
    let at = principal;
    while (parent[at] !== undefined && parent[at] !== at) at = parent[at]!;
    return at;
  };
  for (const group of links) {
    if (group.length === 0) continue;
    const first = root(group[0]!);
    if (parent[first] === undefined) parent[first] = first;
    for (const principal of group) {
      const other = root(principal);
      if (other !== first) parent[other] = first;
    }
  }
  return root;
}

function checkedParties(value: unknown): { readonly conflicted: readonly string[]; readonly root: (principal: string) => string } {
  const raw = plain(value, ["conflictedPrincipals", "linkedAccounts"], "case parties");
  const conflicted = idents(raw.conflictedPrincipals, MAX_LINKS, "conflictedPrincipals");
  const groups = list(raw.linkedAccounts, MAX_LINKS, "linkedAccounts").map(group => idents(group, MAX_LINKS, "linkedAccounts group"));
  return { conflicted, root: linkRoots(groups) };
}

/**
 * Corroboration of one conduct case.
 * `parties` is required, so no caller skips the conflict check.
 * The linked-reporter rule needs it too.
 * Pass empty arrays when there is nothing to declare.
 */
export function assessConductCorroboration(evidence: readonly ConductEvidenceItem[], parties: ConductCaseParties): ConductCorroboration {
  const items = list(evidence, MAX_ITEMS, "evidence").map(checkedItem);
  const { conflicted, root } = checkedParties(parties);
  const index: Record<string, number> = Object.create(null);
  items.forEach((item, i) => {
    if (index[item.id] !== undefined) fail("duplicate item id " + item.id);
    index[item.id] = i;
  });
  // Trading facts and other items never derive from each other.
  // So no chain between counted items runs through a trading fact.
  // Removing trading facts then never changes the level (CE-I3).
  for (const item of items) {
    for (const parent of item.derivedFrom) {
      const at = index[parent];
      if (at === undefined) fail("item " + item.id + " has an unknown parent");
      if (trading(items[at]!) !== trading(item)) fail("item " + item.id + " mixes trading and other evidence");
    }
  }
  // reach[i][j]: item i derives from item j.
  // Chains run through every item, excluded ones too (rule 2).
  const reach = items.map((_, start) => {
    const seen = items.map(() => false);
    const stack = [...items[start]!.derivedFrom.map(parent => index[parent]!)];
    while (stack.length) {
      const at = stack.pop()!;
      if (seen[at]) continue;
      seen[at] = true;
      for (const parent of items[at]!.derivedFrom) stack.push(index[parent]!);
    }
    return seen;
  });

  // CE-S4: conflicted principals and every case reporter, joined by link group.
  // Trading facts weigh zero (CE-I3), so a supplier named only on a trading fact is not a case reporter.
  const conflictRoots = [...conflicted, ...items.flatMap(item => item.suppliedBy === undefined || trading(item) ? [] : [item.suppliedBy])].map(root);
  const excluded: { id: string; why: ConductExclusion }[] = [];
  const candidates: number[] = [];
  items.forEach((item, i) => {
    let why: ConductExclusion | undefined;
    if (trading(item)) why = "trading-fact";
    else if (heuristic(item)) why = "heuristic-signal";
    else if (item.state !== "reviewer-verified") why = "not-verified";
    else if (conflictRoots.includes(root(item.verifiedBy!))) why = "conflicted-verifier";
    else if (!member(CONDUCT_GROUNDS, item.ground)) why = "not-conduct-ground";
    if (why) excluded.push({ id: item.id, why }); else candidates.push(i);
  });

  // Rule 5: the parts of one ground proof form one unit.
  // A unit counts only when each weighted part counts.
  // All parts of a unit must prove the same ground.
  // A unit also needs every part its ground lists.
  const unitKey = (item: Item): string => item.proof === undefined ? "item:" + item.id : "proof:" + item.proof;
  const keys: string[] = [];
  items.forEach(item => {
    if (!trading(item) && !heuristic(item) && !keys.includes(unitKey(item))) keys.push(unitKey(item));
  });
  const units: { readonly ground: ConductGround; readonly parts: readonly number[] }[] = [];
  for (const key of keys) {
    const parts = items.flatMap((item, i) => !trading(item) && !heuristic(item) && unitKey(item) === key ? [i] : []);
    if (!parts.every(i => candidates.includes(i))) {
      for (const i of parts) if (candidates.includes(i)) excluded.push({ id: items[i]!.id, why: "incomplete-proof" });
      continue;
    }
    const ground = items[parts[0]!]!.ground as ConductGround;
    if (parts.some(i => items[i]!.ground !== ground)) fail("proof " + key + " mixes grounds");
    const needs = CONDUCT_PROOF_PARTS[ground];
    // The same post captured twice is still one part: count distinct subjectRef values, not records.
    // Digests are not required to differ, because repeated posts can have identical bytes.
    // Only multi-post grounds (no required kinds) count distinct posts. A two-kind proof may name the same link twice.
    const subjects = parts.map(i => items[i]!.subjectRef);
    const countedParts = needs.kinds.length === 0 ? subjects.filter((subject, at) => subjects.indexOf(subject) === at).length : parts.length;
    if (countedParts < needs.minParts || !needs.kinds.every(kind => parts.some(i => items[i]!.kind === kind))) {
      for (const i of parts) excluded.push({ id: items[i]!.id, why: "incomplete-proof" });
      continue;
    }
    units.push({ ground, parts });
  }

  const independentItems = (a: number, b: number): boolean => {
    const x = items[a]!, y = items[b]!;
    if (x.digest === y.digest) return false;                         // rule 1
    if (reach[a]![b] || reach[b]![a]) return false;                  // rule 2
    if (x.source === "reporter-supplied" && y.source === "reporter-supplied" &&
        root(x.suppliedBy!) === root(y.suppliedBy!)) return false;    // rule 3
    return x.subjectRef !== y.subjectRef;                            // rule 4
  };
  const corroborating = (u: typeof units[number], v: typeof units[number]): boolean => {
    if (!u.parts.every(a => v.parts.every(b => independentItems(a, b)))) return false;
    // Q-C1 (b), proposal: two different reviewers, one per item.
    // Linked reviewer accounts are one person, so compare link roots.
    const reviewers = (parts: readonly number[]) => parts.map(i => root(items[i]!.verifiedBy!));
    if (!reviewers(u.parts).some(r => reviewers(v.parts).some(s => s !== r))) return false;
    // Q-C5 (b), proposal: one part comes from first-party data.
    return [...u.parts, ...v.parts].some(i => FIRST_PARTY_SOURCES.includes(items[i]!.source));
  };

  const grounds: ConductGroundLevel[] = [];
  for (const ground of CONDUCT_GROUNDS) {
    const mine = units.filter(unit => unit.ground === ground);
    if (!mine.length) continue;
    const paired = mine.some((u, i) => mine.slice(i + 1).some(v => corroborating(u, v)));
    grounds.push({
      ground,
      level: paired ? "independently-corroborated" : "reviewer-verified",
      proofs: mine.map(unit => unit.parts.map(i => items[i]!.id)),
    });
  }
  const level = grounds.some(entry => entry.level === "independently-corroborated") ? "independently-corroborated"
    : grounds.length ? "reviewer-verified" : "reported";
  return { version: CONDUCT_CORROBORATION_VERSION, level, grounds, excluded };
}

/** CE-S5 case level. */
export function corroborationLevel(evidence: readonly ConductEvidenceItem[], parties: ConductCaseParties): CorroborationLevel {
  return assessConductCorroboration(evidence, parties).level;
}

/**
 * B11 thresholds.
 * A protective action needs `reviewer-verified` or higher (CE-S8).
 * A lasting penalty needs `independently-corroborated` (CE-S9).
 * A `reported` case allows nothing, not even a warning.
 * Unknown input is refused.
 */
export function conductActionAllowed(level: CorroborationLevel, action: ConductActionClass): boolean {
  if (!member(CORROBORATION_LEVELS, level)) fail("unknown level");
  if (action === "protective") return level !== "reported";
  if (action === "lasting") return level === "independently-corroborated";
  return fail("unknown action class");
}

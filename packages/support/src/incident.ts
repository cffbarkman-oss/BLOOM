/** Private-alpha incident record (DRAFT-Q11-Q16 section 3, owner answer Q19 B).
 *
 * An incident is an append-only list of plain-data entries. `replayIncident`
 * rebuilds the record from that list and refuses anything inconsistent, so the
 * list is the only source of truth. The record holds the level and every level
 * change with its reason (I20), the timeline (I19), every decision with who,
 * when and why (I21), and the affected participants as opaque personIds only.
 *
 * `redactedSummary` (I26) and `affectedNotice` (I25) are internal to the alpha.
 * Nothing here is public before the legal answers (I27, pick B9). An output
 * that holds an identifier is refused (rule I28).
 *
 * Operational record only: it moves no money, grants no authority and never
 * pauses anything by itself. A recorded pause is a fact about a decision,
 * never the pause itself.
 */
import { assertNoSecrets } from "./secrets.js";
import { timestamp } from "./validate.js";

export const INCIDENT_LEVELS = Object.freeze(["S1", "S2", "S3", "S4"] as const);
export type IncidentLevel = typeof INCIDENT_LEVELS[number];

/** Short level names, as in DRAFT-Q11-Q16 section 3.1. */
export const INCIDENT_LEVEL_NAMES: Readonly<Record<IncidentLevel, string>> = Object.freeze({
  S1: "imminent user harm",
  S2: "serious, harm not yet happening",
  S3: "degraded",
  S4: "minor",
});

/** Timeline points of rule I19, in the order they must happen. */
export const INCIDENT_MILESTONES = Object.freeze(["started", "found", "contained", "fixed"] as const);
export type IncidentMilestone = typeof INCIDENT_MILESTONES[number];

/** Decision kinds. An agent may record only an automatic pause, per rules I8 and I9 of the draft. */
export const INCIDENT_DECISIONS = Object.freeze(
  ["pause", "unpause", "notify-affected", "share-summary", "other"] as const);
export type IncidentDecision = typeof INCIDENT_DECISIONS[number];

/** Who recorded an entry or made a decision. The id is an opaque staff or agent id. */
export interface IncidentActor {
  readonly kind: "human" | "agent";
  readonly id: string;
}

interface EntryBase {
  /** Unique within the incident. */
  readonly id: string;
  readonly incidentId: string;
  /** When the entry was recorded (UTC ISO-8601). Never moves backwards. */
  readonly at: string;
  readonly by: IncidentActor;
}

export type IncidentEntry = EntryBase & (
  | { readonly type: "opened"; readonly level: IncidentLevel; readonly reason: string }
  | { readonly type: "level-changed"; readonly level: IncidentLevel; readonly reason: string }
  | { readonly type: "milestone"; readonly milestone: IncidentMilestone; readonly occurredAt: string }
  | { readonly type: "decision"; readonly decision: IncidentDecision; readonly what: string; readonly why: string }
  | { readonly type: "affected"; readonly personIds: readonly string[] }
);

export interface IncidentLevelChange {
  /** Undefined for the opening level. */
  readonly from?: IncidentLevel;
  readonly to: IncidentLevel;
  readonly at: string;
  readonly by: IncidentActor;
  readonly reason: string;
}

export interface IncidentMilestoneMark {
  readonly occurredAt: string;
  readonly recordedAt: string;
  readonly by: IncidentActor;
}

export interface IncidentDecisionMark {
  readonly decision: IncidentDecision;
  readonly what: string;
  /** Who decided, when (the entry time) and why. */
  readonly by: IncidentActor;
  readonly at: string;
  readonly why: string;
}

/** Internal to the alpha: never published before the legal answers (I27). */
export type IncidentPublication = "alpha-internal-not-public-before-legal-answers";
export const INCIDENT_PUBLICATION: IncidentPublication = "alpha-internal-not-public-before-legal-answers";

export interface IncidentRecord {
  readonly incidentId: string;
  readonly openedAt: string;
  readonly updatedAt: string;
  /** Number of entries replayed. */
  readonly version: number;
  readonly level: IncidentLevel;
  /** The most severe level the incident ever had (S1 is the most severe). */
  readonly highestLevel: IncidentLevel;
  readonly levelChanges: readonly IncidentLevelChange[];
  readonly timeline: Readonly<Partial<Record<IncidentMilestone, IncidentMilestoneMark>>>;
  readonly decisionMarks: readonly IncidentDecisionMark[];
  /** Opaque personIds in the order they were recorded. Never addresses or contacts. */
  readonly affected: readonly string[];
  readonly publication: IncidentPublication;
}

/** Refusals carry a fixed reason and never echo the input. */
export class IncidentRecordError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "IncidentRecordError";
  }
}

function refuse(message: string): never {
  throw new IncidentRecordError(message);
}

const MAX_ID = 128;
const MAX_TEXT = 1000;
/** Short plain-words slots of the summary and the notice. */
export const INCIDENT_SLOT_MAX = 280;

function plainObject(value: unknown, required: readonly string[], label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) refuse("Invalid " + label);
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) refuse("Invalid " + label);
  const keys = Reflect.ownKeys(value);
  if (keys.length !== required.length || !required.every(key => Object.hasOwn(value, key))) {
    refuse("Invalid " + label + " fields");
  }
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor?.enumerable || !("value" in descriptor)) refuse("Invalid " + label);
  }
  return value as Record<string, unknown>;
}

function hasControl(value: string): boolean {
  for (const char of value) {
    const code = char.codePointAt(0)!;
    if (code < 0x20 || (code >= 0x7f && code < 0xa0)) return true;
  }
  return false;
}

function requireId(value: unknown, label: string): string {
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_ID ||
      value.trim() !== value || hasControl(value)) refuse("Invalid " + label);
  return value;
}

function requireText(value: unknown, label: string, max = MAX_TEXT): string {
  if (typeof value !== "string" || value.trim().length === 0 || value.length > max ||
      hasControl(value)) refuse("Missing or invalid " + label);
  return value;
}

function requireChoice<T extends string>(value: unknown, choices: readonly T[], label: string): T {
  if (typeof value !== "string" || !(choices as readonly string[]).includes(value)) refuse("Invalid " + label);
  return value as T;
}

function time(value: unknown, label: string): number {
  try {
    return timestamp(value);
  } catch {
    return refuse("Invalid " + label + " time");
  }
}

const PERSON_ID = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
/** Opaque personId made of letters, digits, `_` and `-`; six or more must be letters or digits.
 * Anything shaped like a wallet address, contact or link is refused.
 */
function requirePersonId(value: unknown): string {
  const id = requireId(value, "personId");
  if (!PERSON_ID.test(id) || compact(id).length < 6 || identifierKinds(id, []).length > 0) {
    refuse("Affected participants are recorded as personIds only");
  }
  return id;
}

function requireActor(value: unknown): IncidentActor {
  const actor = plainObject(value, ["kind", "id"], "actor");
  return { kind: requireChoice(actor.kind, ["human", "agent"] as const, "actor kind"), id: requireId(actor.id, "actor id") };
}

const SPECIFIC: Record<string, readonly string[]> = {
  opened: ["level", "reason"],
  "level-changed": ["level", "reason"],
  milestone: ["milestone", "occurredAt"],
  decision: ["decision", "what", "why"],
  affected: ["personIds"],
};

/** Strict structural check of one entry; returns a detached plain copy. */
function checkedEntry(value: unknown): IncidentEntry {
  if (!value || typeof value !== "object") refuse("Invalid incident entry");
  // Read through a descriptor so an accessor is never called.
  const typeField = Object.getOwnPropertyDescriptor(value, "type");
  const type = typeField && "value" in typeField ? typeField.value : undefined;
  if (typeof type !== "string" || !Object.hasOwn(SPECIFIC, type)) refuse("Invalid incident entry type");
  if ((type === "opened" || type === "level-changed") && !Object.hasOwn(value, "reason")) {
    refuse("Missing or invalid level reason");
  }
  const fields = plainObject(value, ["type", "id", "incidentId", "at", "by", ...SPECIFIC[type]!], "incident entry");
  const base = {
    id: requireId(fields.id, "entry id"),
    incidentId: requireId(fields.incidentId, "incident id"),
    at: fields.at as string,
    by: requireActor(fields.by),
  };
  time(base.at, "entry");
  switch (type) {
    case "opened":
    case "level-changed":
      return { ...base, type, level: requireChoice(fields.level, INCIDENT_LEVELS, "level"),
        reason: requireText(fields.reason, "level reason") };
    case "milestone":
      time(fields.occurredAt, "milestone");
      return { ...base, type, milestone: requireChoice(fields.milestone, INCIDENT_MILESTONES, "milestone"),
        occurredAt: fields.occurredAt as string };
    case "decision":
      return { ...base, type, decision: requireChoice(fields.decision, INCIDENT_DECISIONS, "decision"),
        what: requireText(fields.what, "decision text"), why: requireText(fields.why, "decision reason") };
    default: {
      const ids = fields.personIds;
      if (!Array.isArray(ids) || ids.length === 0 || Reflect.ownKeys(ids).length !== ids.length + 1) {
        refuse("Invalid affected personIds");
      }
      const copied: string[] = [];
      for (let i = 0; i < ids.length; i++) {
        const descriptor = Object.getOwnPropertyDescriptor(ids, String(i));
        if (!descriptor?.enumerable || !("value" in descriptor)) refuse("Invalid affected personIds");
        copied.push(requirePersonId(descriptor.value));
      }
      return { ...base, type: "affected", personIds: copied };
    }
  }
}

/** Also refuses proxies, accessors and non-plain objects before reading any field. */
function requireNoSecrets(value: unknown): void {
  try {
    assertNoSecrets(value);
  } catch {
    refuse("Incident entries must be plain data, with no credentials or key-shaped text in them");
  }
}

function rank(level: IncidentLevel): number {
  return INCIDENT_LEVELS.indexOf(level);
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Reflect.ownKeys(value)) deepFreeze((value as Record<PropertyKey, unknown>)[key]);
  }
  return value;
}

/** Rebuilds the record from its entries. Refuses an empty list, an entry for
 * another incident, a repeated entry id, time moving backwards, a level change
 * without a reason or to the same level, a timeline out of order, a repeated
 * milestone, an agent decision other than a pause, and a repeated personId.
 * The input is never mutated; the result is a frozen copy.
 */
export function replayIncident(entries: readonly IncidentEntry[]): IncidentRecord {
  if (!Array.isArray(entries) || entries.length === 0) refuse("Incident history is empty");
  requireNoSecrets(entries);
  let record: IncidentRecord | undefined;
  let lastAt = 0;
  const seen: string[] = [];
  for (const raw of entries) {
    const entry = checkedEntry(raw);
    if (seen.includes(entry.id)) refuse("Duplicate incident entry id");
    seen.push(entry.id);
    const at = time(entry.at, "entry");
    if (!record) {
      if (entry.type !== "opened") refuse("Incident must start with an opening entry");
      record = {
        incidentId: entry.incidentId,
        openedAt: entry.at,
        updatedAt: entry.at,
        version: 1,
        level: entry.level,
        highestLevel: entry.level,
        levelChanges: [{ to: entry.level, at: entry.at, by: entry.by, reason: entry.reason }],
        timeline: {},
        decisionMarks: [],
        affected: [],
        publication: INCIDENT_PUBLICATION,
      };
      lastAt = at;
      continue;
    }
    if (entry.incidentId !== record.incidentId) refuse("Entry belongs to another incident");
    if (at < lastAt) refuse("Incident time moved backwards");
    lastAt = at;
    record = { ...record, updatedAt: entry.at, version: record.version + 1 };
    switch (entry.type) {
      case "opened":
        refuse("Incident is already opened");
      case "level-changed": {
        if (entry.level === record.level) refuse("Level change must change the level");
        const highestLevel = rank(entry.level) < rank(record.highestLevel) ? entry.level : record.highestLevel;
        record = { ...record, level: entry.level, highestLevel, levelChanges: [...record.levelChanges,
          { from: record.level, to: entry.level, at: entry.at, by: entry.by, reason: entry.reason }] };
        break;
      }
      case "milestone":
        record = { ...record, timeline: withMilestone(record.timeline, entry) };
        break;
      case "decision":
        if (entry.by.kind === "agent" && entry.decision !== "pause") {
          refuse("An agent may only record an automatic pause");
        }
        record = { ...record, decisionMarks: [...record.decisionMarks,
          { decision: entry.decision, what: entry.what, by: entry.by, at: entry.at, why: entry.why }] };
        break;
      case "affected": {
        const added = entry.personIds;
        if (added.some((id, i) => record!.affected.includes(id) || added.slice(i + 1).includes(id))) {
          refuse("Affected participant recorded twice");
        }
        record = { ...record, affected: [...record.affected, ...added] };
        break;
      }
    }
  }
  return deepFreeze(structuredClone(record!));
}

function withMilestone(
  timeline: IncidentRecord["timeline"],
  entry: Extract<IncidentEntry, { type: "milestone" }>,
): IncidentRecord["timeline"] {
  if (timeline[entry.milestone]) refuse("Milestone already recorded");
  const occurred = time(entry.occurredAt, "milestone");
  if (occurred > time(entry.at, "entry")) refuse("Milestone cannot be in the future of its entry");
  const position = INCIDENT_MILESTONES.indexOf(entry.milestone);
  // Contain first, explain later (I5): containment needs the finding, a fix
  // needs containment. The start may be learned at any time after opening.
  if (entry.milestone === "contained" && !timeline.found) refuse("Record found before contained");
  if (entry.milestone === "fixed" && !timeline.contained) refuse("Record contained before fixed");
  INCIDENT_MILESTONES.forEach((other, i) => {
    const mark = timeline[other];
    if (!mark) return;
    const otherAt = time(mark.occurredAt, "milestone");
    if ((i < position && otherAt > occurred) || (i > position && otherAt < occurred)) {
      refuse("Timeline out of order");
    }
  });
  return { ...timeline, [entry.milestone]: { occurredAt: entry.occurredAt, recordedAt: entry.at, by: entry.by } };
}

/** Appends one entry and returns the new frozen list together with its record. The given
 * list is left unchanged; a refused entry leaves nothing behind.
 */
export function appendIncidentEntry(
  entries: readonly IncidentEntry[],
  entry: IncidentEntry,
): { readonly entries: readonly IncidentEntry[]; readonly record: IncidentRecord } {
  if (!Array.isArray(entries)) refuse("Invalid incident history");
  requireNoSecrets(entry);
  const next = [...entries, checkedEntry(entry)];
  const record = replayIncident(next);
  return { entries: deepFreeze(structuredClone(next)), record };
}

export type IdentifierKind = "person-id" | "chain-address" | "email" | "handle" | "phone" | "link" | "ip-address";

function folded(text: string): string {
  // NFKC folds full-width and compatibility forms; invisible format characters
  // (zero-width, soft hyphen, BOM) are dropped, so they never split an identifier apart.
  return text.normalize("NFKC").replace(/\p{Cf}/gu, "");
}

function compact(text: string): string {
  return folded(text).toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

const BASE58_RUN = /[1-9A-HJ-NP-Za-km-z]{32,}/u;
const HEX_RUN = /(?:0x)?[0-9a-f]{32,}/iu;
// A wallet name (amber.sol, amber.eth, amber.bnb) stands for an address.
const CHAIN_NAME = /\b[\p{L}\p{N}-]+\.(?:sol|eth|bnb)\b/iu;
// A shortened address (7xKX...sAsU, 0x1a20..ff03) stands for one too. NFKC turns the
// one-character ellipsis into three dots first. Prose with an ellipsis can over-refuse.
const SHORT_ADDRESS = /(?:0x)?(?:[1-9A-HJ-NP-Za-km-z]{4,}\.{2,}[1-9A-HJ-NP-Za-km-z]{4,}|[0-9a-f]{4,}\.{2,}[0-9a-f]{4,})/iu;
const EMAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/u;
const HANDLE = /(?:^|[^\p{L}\p{N}_])@[\p{L}\p{N}_]{2,}/u;
const PHONE = /\+\d(?:[\s().-]?\d){6,}|\d(?:[\s().-]?\d){8,}/u;
// A bare domain with a path, query or fragment (x.com/name, site.com?ref=a) counts as a link too.
// A scheme is read from its last letter only; from every letter it is quadratic on a long word.
const LINK = /(?:[a-z][0-9+.-]*:\/\/|www\.|\b[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9-]+)*\.[a-z]{2,}[\/?#])\S/iu;
const IP = /(?:^|[^\d.])\d{1,3}(?:\.\d{1,3}){3}(?![\d])/u;

/** Kinds of identifier found in `text`. Empty means none was found, never that
 * the text is anonymous. Conservative: an ordinary long number can count as a
 * phone number. A personId matches across case, spacing and punctuation.
 */
export function identifierKinds(text: string, personIds: readonly string[]): readonly IdentifierKind[] {
  const plain = folded(text);
  const found: IdentifierKind[] = [];
  const squeezed = compact(plain);
  if (personIds.some(id => compact(id).length > 0 && squeezed.includes(compact(id)))) found.push("person-id");
  if (BASE58_RUN.test(plain) || HEX_RUN.test(plain) || CHAIN_NAME.test(plain) ||
      SHORT_ADDRESS.test(plain)) found.push("chain-address");
  if (EMAIL.test(plain)) found.push("email");
  if (HANDLE.test(plain)) found.push("handle");
  if (PHONE.test(plain)) found.push("phone");
  if (LINK.test(plain)) found.push("link");
  if (IP.test(plain)) found.push("ip-address");
  return found;
}

/** Plain-words slots, filled by whoever drafts the text. */
export interface SummaryWording {
  /** What happened, in plain words, with no names, addresses or contacts. */
  readonly whatHappened: string;
}

export interface NoticeWording extends SummaryWording {
  /** What the participant can do now. */
  readonly whatYouCanDo: string;
}

export interface RedactedIncidentSummary {
  readonly audience: "all-alpha-participants";
  readonly publication: IncidentPublication;
  readonly level: IncidentLevel;
  readonly highestLevel: IncidentLevel;
  readonly affectedCount: number;
  readonly lines: readonly string[];
}

export interface AffectedIncidentNotice {
  readonly audience: "affected-participant";
  readonly publication: IncidentPublication;
  /** Delivery address for the alpha's own channel. Never part of the text. */
  readonly deliverTo: string;
  readonly lines: readonly string[];
}

const INTERNAL_LINE = "Internal to the Bark private alpha. Not public before the legal answers.";

function slot(value: unknown, label: string): string {
  if (typeof value !== "string" || value.trim().length === 0 || value.length > INCIDENT_SLOT_MAX ||
      /[\u2028\u2029]/u.test(value) || hasControl(value)) {
    refuse("Missing or invalid " + label + " wording");
  }
  return value.trim();
}

function requireShareable(record: IncidentRecord): void {
  // Q19 B and rules I25-I26 cover S1 and S2. A later downgrade keeps the duty.
  if (rank(record.highestLevel) > rank("S2")) refuse("Summary and notice follow S1 or S2 incidents only");
  // I25: told as soon as containment allows; nothing goes out before it.
  if (!record.timeline.contained) refuse("Record containment before telling participants");
}

function levelLine(record: IncidentRecord): string {
  const current = record.level + ", " + INCIDENT_LEVEL_NAMES[record.level];
  if (record.level === record.highestLevel) return "Level: " + current + ".";
  return "Level: " + current + ". Highest level reached: " + record.highestLevel + ", " +
    INCIDENT_LEVEL_NAMES[record.highestLevel] + ".";
}

function timelineLine(record: IncidentRecord): string {
  const t = record.timeline;
  return "Started: " + (t.started?.occurredAt ?? "not known yet") +
    ". Found: " + (t.found?.occurredAt ?? "not recorded") +
    ". Contained: " + (t.contained?.occurredAt ?? "not recorded") +
    ". Fixed: " + (t.fixed?.occurredAt ?? "not fixed yet") + ".";
}

const DECISION_WORDS: Readonly<Record<IncidentDecision, string>> = {
  pause: "paused",
  unpause: "unpaused",
  "notify-affected": "told affected participants",
  "share-summary": "shared this summary",
  other: "made another decision",
};

function actionsLine(record: IncidentRecord): string {
  if (record.decisionMarks.length === 0) return "What Bark did: no decision recorded yet.";
  return "What Bark did: " + record.decisionMarks.map(mark => DECISION_WORDS[mark.decision] + " at " + mark.at)
    .join("; ") + ".";
}

/** Every person-like id in the record: affected participants and every actor. */
function namedIds(record: IncidentRecord): readonly string[] {
  return [
    ...record.affected,
    ...record.levelChanges.map(change => change.by.id),
    ...record.decisionMarks.map(mark => mark.by.id),
    ...INCIDENT_MILESTONES.flatMap(name => record.timeline[name] ? [record.timeline[name]!.by.id] : []),
  ];
}

function requireNoIdentifier(lines: readonly string[], ids: readonly string[], label: string): void {
  for (const line of lines) {
    const kinds = identifierKinds(line, ids);
    if (kinds.length > 0) refuse(label + " contains an identifier (" + kinds.join(", ") + ")");
  }
}

/** Short redacted summary for all alpha participants (rule I26).
 * It is rebuilt from the incident entries. It never carries a personId, an actor id, a wallet address, a
 * contact, a reason or a decision text: only fixed wording, the level, the
 * timeline, a participant count and the `whatHappened` slot. The incident id stays out too.
 * Any identifier found in the result refuses it.
 */
export function redactedSummary(entries: readonly IncidentEntry[], wording: SummaryWording): RedactedIncidentSummary {
  const record = replayIncident(entries);
  requireShareable(record);
  const whatHappened = slot(wording?.whatHappened, "whatHappened");
  const lines = [
    INTERNAL_LINE,
    "Incident summary for all alpha participants.",
    levelLine(record),
    "What happened: " + whatHappened,
    timelineLine(record),
    "Participants affected: " + record.affected.length + ".",
    actionsLine(record),
  ];
  requireNoIdentifier(lines, namedIds(record), "Summary");
  return deepFreeze({
    audience: "all-alpha-participants" as const,
    publication: INCIDENT_PUBLICATION,
    level: record.level,
    highestLevel: record.highestLevel,
    affectedCount: record.affected.length,
    lines,
  });
}

/** Direct notice to one affected participant (I25), rebuilt from the entries.
 * The text uses fixed wording and the two slots only, and names no one, the
 * recipient included. `deliverTo` is for the alpha's own delivery channel.
 */
export function affectedNotice(
  entries: readonly IncidentEntry[],
  personId: string,
  wording: NoticeWording,
): AffectedIncidentNotice {
  const record = replayIncident(entries);
  requireShareable(record);
  if (typeof personId !== "string" || !record.affected.includes(personId)) {
    refuse("Notice goes to affected participants only");
  }
  const whatHappened = slot(wording?.whatHappened, "whatHappened");
  const whatYouCanDo = slot(wording?.whatYouCanDo, "whatYouCanDo");
  const lines = [
    INTERNAL_LINE,
    "You were affected by an incident. " + levelLine(record),
    "What happened: " + whatHappened,
    "What you can do: " + whatYouCanDo,
    timelineLine(record),
  ];
  requireNoIdentifier(lines, namedIds(record), "Notice");
  return deepFreeze({
    audience: "affected-participant" as const,
    publication: INCIDENT_PUBLICATION,
    deliverTo: personId,
    lines,
  });
}

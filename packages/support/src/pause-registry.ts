/**
 * Alpha pause chain: scoped automatic pauses for the devnet private alpha.
 *
 * Rules from the approved alpha draft `docs/bark/product/private-alpha/DRAFT-Q11-Q16.md`.
 * - G1-G11 pause the smallest scope: one participant, token, venue or feature, or the whole alpha.
 * - System, agent and owner actors may pause (I8). Only the owner may unpause (I9, A35).
 * - An unpause needs a recorded reason and a fresh review reference (I15, owner pick Q15 C).
 *   That reference is labelled same-model review. It is never an independent approval.
 * - A pause never blocks the user's own exit (I14). `isPaused` is always false for `exit`.
 * - A repeat of an active (scope, id, gate) pause by another actor or for another
 *   incident is appended as a `repeat` record linked to that pause by its hash, so each
 *   pause keeps its own who, when and why (I21). The same actor and incident again is a
 *   no-op. Lifting the pause lifts its repeats with it: they are evidence, not new holds.
 *
 * The chain is append-only. Each record carries a SHA-256 over its fields and the
 * previous record's hash, so `replayAlphaPauses` detects edits, gaps and reordering.
 * Every rule is checked again on replay, so a forged record with recomputed hashes still fails.
 * Record times never decrease along the chain, live or on replay.
 * Stopping is the safe direction, so a clock step back never blocks a pause. The pause or
 * repeat then takes the last record's time. An unpause is refused while the clock is behind.
 * A clock that throws or returns no valid time still refuses every record.
 * Without a trusted head (`expectedHead`), replay cannot see a cut-off tail.
 *
 * Boundaries: the `actor` value is asserted by the trusted host. This module does
 * not authenticate Charlie, store records durably or wire into execution, launch or claims.
 * Those are later CRITICAL items. Same-model review only. Nothing here is cleared for real funds.
 */
import { createHash } from "node:crypto";
import { isProxy } from "node:util/types";
import { timestamp } from "./validate.js";

export type PauseScope = "participant" | "token" | "venue" | "feature" | "alpha";
export type PauseActor = "system" | "agent" | "owner";
export type PauseGate = "G1" | "G2" | "G3" | "G4" | "G5" | "G6" | "G7" | "G8" | "G9" | "G10" | "G11";
/** Features that a feature-scope pause can stop (draft 3.4: launches, trades or claims). */
export type PausableFeature = "launch" | "trade" | "claim";
/** `access` is a participant using the alpha at all; `exit` is never paused. */
export type PauseAction = "access" | PausableFeature | "exit";

/** Narrowest first. `isPaused` reports the first scope here with an active pause. */
export const PAUSE_SCOPE_ORDER: readonly PauseScope[] = Object.freeze(["participant", "token", "venue", "feature", "alpha"]);
export const FRESH_REVIEW_LABEL = "same-model review, not independent approval";
export const PAUSE_CHAIN_GENESIS = "0".repeat(64);
const MAX_REASON = 500;

export interface PauseInput {
  readonly scope: PauseScope;
  readonly id: string;
  readonly gate: PauseGate;
  readonly actor: PauseActor;
  readonly incidentId?: string;
  readonly reason: string;
}
export interface FreshReviewRef {
  readonly ref: string;
  readonly label: typeof FRESH_REVIEW_LABEL;
}
export interface UnpauseInput {
  /** The `hash` of the pause record being lifted. */
  readonly pauseId: string;
  readonly actor: PauseActor;
  readonly reason: string;
  readonly freshReviewRef: FreshReviewRef;
}
/** Every scope must be stated: a string, or null when it does not apply. */
export interface PauseQuery {
  readonly action: PauseAction;
  readonly participant: string | null;
  readonly token: string | null;
  readonly venue: string | null;
}

interface Linked {
  readonly sequence: number;
  /**
   * Chain time, ISO-8601 UTC: never earlier than the record before. It is the clock's reading,
   * except on a pause or repeat made while the clock was behind the chain. That one carries
   * the last record's time, so `at` can be later than the real moment of the call.
   */
  readonly at: string;
  readonly previousHash: string;
  readonly hash: string;
}
export interface PauseRecord extends Linked {
  readonly kind: "pause";
  readonly scope: PauseScope;
  readonly id: string;
  readonly gate: PauseGate;
  readonly actor: PauseActor;
  readonly incidentId: string | null;
  readonly reason: string;
}
export interface UnpauseRecord extends Linked {
  readonly kind: "unpause";
  readonly pauseId: string;
  readonly actor: "owner";
  readonly reason: string;
  readonly freshReviewRef: FreshReviewRef;
}
/**
 * Another actor or incident asserting a pause that is already active. `repeatOf` is the
 * `hash` of that pause, which fixes the scope, id and gate. It is never a hold of its own.
 */
export interface PauseRepeatRecord extends Linked {
  readonly kind: "repeat";
  readonly repeatOf: string;
  readonly actor: PauseActor;
  readonly incidentId: string | null;
  readonly reason: string;
}
export type PauseChainRecord = PauseRecord | UnpauseRecord | PauseRepeatRecord;

export type AlphaPauseErrorCode =
  | "invalid" | "denied" | "reason-required" | "review-required" | "review-reused"
  | "unknown-pause" | "not-paused" | "tampered";

/** Fixed messages: no caller text is echoed. `sequence` names the failing record on replay. */
export class AlphaPauseError extends Error {
  constructor(readonly code: AlphaPauseErrorCode, readonly sequence: number | null = null) {
    super("Alpha pause " + code + (sequence === null ? "" : " at record " + sequence));
    this.name = "AlphaPauseError";
  }
}

export interface AlphaPauses {
  /**
   * Appends a pause and returns it. If an active pause already has this (scope, id, gate),
   * returns that pause instead. A new (actor, incident) pair is then appended as a linked
   * `repeat` record (see `repeats`). A pair already on that pause or its repeats appends nothing.
   */
  pause(input: PauseInput): PauseRecord;
  /** Owner only, with a reason and an unused fresh review reference. */
  unpause(input: UnpauseInput): UnpauseRecord;
  /** The narrowest active pause that applies, or false. Always false for `exit`. */
  isPaused(query: PauseQuery): PauseRecord | false;
  /** Active pauses in chain order. Repeats are not listed: they hold nothing on their own. */
  active(): readonly PauseRecord[];
  /** Repeat records linked to the pause with this hash, in chain order (kept after it is lifted). */
  repeats(pauseId: string): readonly PauseRepeatRecord[];
  /** The whole chain, frozen. */
  history(): readonly PauseChainRecord[];
  /** Hash of the last record, or the genesis value for an empty chain. */
  head(): string;
}

function fail(code: AlphaPauseErrorCode): never {
  throw new AlphaPauseError(code);
}

const IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9:._#/-]{0,127}$/u;
const HASH = /^[0-9a-f]{64}$/u;

function identifier(value: unknown): value is string {
  return typeof value === "string" && IDENTIFIER.test(value);
}

/** Own, enumerable data properties only: exactly `required`, plus any of `optional`. */
function plain(value: unknown, required: readonly string[], optional: readonly string[] = []): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value) || isProxy(value)) fail("invalid");
  const proto: unknown = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) fail("invalid");
  const keys = Reflect.ownKeys(value);
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (typeof key !== "string" || !descriptor?.enumerable || !("value" in descriptor) ||
      (!required.includes(key) && !optional.includes(key))) fail("invalid");
  }
  if (!required.every(key => keys.includes(key))) fail("invalid");
  return value as Record<string, unknown>;
}

/** A lone surrogate. With the `u` flag a valid pair counts as one code point and does not match. */
const LONE_SURROGATE = /[\uD800-\uDFFF]/u;

/**
 * Non-blank, at most 500 code units, no control characters, well-formed Unicode.
 * Missing or blank is `reason-required`. A lone surrogate is `invalid`: UTF-8 hashing
 * would turn it into U+FFFD, so two different reasons would share one record hash.
 */
function reasonText(value: unknown): string {
  if (typeof value !== "string" || value.trim().length === 0) fail("reason-required");
  if (value.length > MAX_REASON || /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u.test(value)) fail("invalid");
  if (LONE_SURROGATE.test(value)) fail("invalid");
  return value;
}

function isScope(value: unknown): value is PauseScope {
  return value === "participant" || value === "token" || value === "venue" || value === "feature" || value === "alpha";
}
function isActor(value: unknown): value is PauseActor {
  return value === "system" || value === "agent" || value === "owner";
}
function isGate(value: unknown): value is PauseGate {
  return typeof value === "string" && /^G(?:[1-9]|1[01])$/u.test(value);
}
function isFeature(value: unknown): value is PausableFeature {
  return value === "launch" || value === "trade" || value === "claim";
}
function isAction(value: unknown): value is PauseAction {
  return value === "access" || value === "exit" || isFeature(value);
}

function checkedAt(value: unknown): string {
  try {
    timestamp(value);
  } catch {
    fail("invalid");
  }
  return value as string;
}

/** Length-prefixed framing: no field value can shift into another field. */
function frame(values: readonly (string | number | null)[]): string {
  return values.map(value => value === null ? "n" : typeof value === "number" ? "i" + String(value)
    : "s" + String(value.length) + ":" + value).join("|");
}

type UnsignedRecord = Omit<PauseRecord, "hash"> | Omit<UnpauseRecord, "hash"> | Omit<PauseRepeatRecord, "hash">;

/**
 * SHA-256 hex over every record field except `hash`, including `previousHash`.
 * The pause and unpause frames are unchanged from the first version of this chain.
 * The `repeat` frame is new; its kind tag is framed, so it can never match either of those frames.
 */
export function pauseRecordHash(record: PauseChainRecord | UnsignedRecord): string {
  let fields: string;
  switch (record.kind) {
    case "pause":
      fields = frame(["bark-alpha-pause/v1", "pause", record.sequence, record.at, record.previousHash,
        record.scope, record.id, record.gate, record.actor, record.incidentId, record.reason]);
      break;
    case "unpause":
      fields = frame(["bark-alpha-pause/v1", "unpause", record.sequence, record.at, record.previousHash,
        record.pauseId, record.actor, record.reason, record.freshReviewRef.ref, record.freshReviewRef.label]);
      break;
    case "repeat":
      fields = frame(["bark-alpha-pause/v1", "repeat", record.sequence, record.at, record.previousHash,
        record.repeatOf, record.actor, record.incidentId, record.reason]);
      break;
    default:
      return fail("invalid");
  }
  return createHash("sha256").update(fields, "utf8").digest("hex");
}

function pauseFields(input: unknown): Omit<PauseRecord, keyof Linked | "kind"> {
  const value = plain(input, ["scope", "id", "gate", "actor", "reason"], ["incidentId"]);
  const { scope, id, gate, actor } = value;
  if (!isScope(scope) || !identifier(id) || !isGate(gate) || !isActor(actor)) fail("invalid");
  if ((scope === "alpha" && id !== "alpha") || (scope === "feature" && !isFeature(id))) fail("invalid");
  // Omitted means no incident. A key that is present must hold an identifier.
  const present = Object.hasOwn(value, "incidentId");
  if (present && !identifier(value.incidentId)) fail("invalid");
  const incidentId = present ? value.incidentId as string : null;
  return { scope, id, gate, actor, incidentId, reason: reasonText(value.reason) };
}

/** Checks in this order so a non-owner always gets `denied`, whatever else is wrong. */
function unpauseFields(input: unknown): Omit<UnpauseRecord, keyof Linked | "kind"> {
  const value = plain(input, ["pauseId", "actor", "reason", "freshReviewRef"]);
  if (value.actor !== "owner") fail(isActor(value.actor) ? "denied" : "invalid");
  const reason = reasonText(value.reason);
  const review = value.freshReviewRef;
  if (review === null || typeof review !== "object") fail("review-required");
  const { ref, label } = plain(review, ["ref", "label"]);
  if (!identifier(ref) || label !== FRESH_REVIEW_LABEL) fail("review-required");
  if (typeof value.pauseId !== "string" || !HASH.test(value.pauseId)) fail("unknown-pause");
  return { pauseId: value.pauseId, actor: "owner", reason, freshReviewRef: Object.freeze({ ref, label: FRESH_REVIEW_LABEL }) };
}

function applies(record: PauseRecord, query: PauseQuery): boolean {
  switch (record.scope) {
    case "participant": return query.participant === record.id;
    case "token": return query.token === record.id;
    case "venue": return query.venue === record.id;
    case "feature": return query.action === record.id;
    case "alpha": return true;
  }
}

function build(clock: (() => string) | null): AlphaPauses & { replayOne(raw: unknown): void } {
  const chain: PauseChainRecord[] = [];
  // Keys are pause hashes and review refs. Null-prototype objects, so no inherited keys.
  const lifted: Record<string, true | undefined> = Object.create(null) as Record<string, true | undefined>;
  const reviewed: Record<string, true | undefined> = Object.create(null) as Record<string, true | undefined>;

  const head = (): string => chain.length === 0 ? PAUSE_CHAIN_GENESIS : chain[chain.length - 1].hash;
  const active = (): PauseRecord[] =>
    chain.filter((record): record is PauseRecord => record.kind === "pause" && lifted[record.hash] !== true);
  const now = (): string => {
    if (clock === null) return fail("invalid");
    return checkedAt(clock());
  };
  /**
   * The time for a live pause or repeat: the clock, or the last record's time while the clock is behind it.
   * The reading is checked first, so a broken clock still refuses. Unpause and replay never use this.
   */
  const stopTime = (): string => {
    const at = now();
    const last = chain[chain.length - 1];
    return last !== undefined && timestamp(at) < timestamp(last.at) ? last.at : at;
  };

  /** Every record, live or replayed, goes through here: `at` may equal the last record's time, never precede it. */
  function link<T extends PauseChainRecord>(body: Omit<T, keyof Linked>, at: string): T {
    const last = chain[chain.length - 1];
    if (last !== undefined && timestamp(at) < timestamp(last.at)) fail("invalid");
    const unsigned = { ...body, sequence: chain.length, at, previousHash: head() } as Omit<T, "hash">;
    return Object.freeze({ ...unsigned, hash: pauseRecordHash(unsigned as UnsignedRecord) }) as T;
  }
  function existing(fields: Omit<PauseRecord, keyof Linked | "kind">): PauseRecord | undefined {
    return active().find(record => record.scope === fields.scope && record.id === fields.id && record.gate === fields.gate);
  }
  function repeats(pauseId: string): PauseRepeatRecord[] {
    return chain.filter((record): record is PauseRepeatRecord => record.kind === "repeat" && record.repeatOf === pauseId);
  }
  /** True when no record already on this pause (the pause or a repeat) has the same actor and incident. */
  function newWitness(target: PauseRecord, actor: PauseActor, incidentId: string | null): boolean {
    return ![target, ...repeats(target.hash)].some(record => record.actor === actor && record.incidentId === incidentId);
  }
  /** Rules shared by live calls and replay. Returns the pause an unpause lifts. */
  function liftable(fields: Omit<UnpauseRecord, keyof Linked | "kind">): PauseRecord {
    if (reviewed[fields.freshReviewRef.ref] === true) fail("review-reused");
    const target = chain.find(record => record.hash === fields.pauseId);
    if (target === undefined || target.kind !== "pause") fail("unknown-pause");
    if (lifted[target.hash] === true) fail("not-paused");
    return target;
  }
  function commit(record: PauseChainRecord): void {
    chain.push(record);
    if (record.kind === "unpause") {
      lifted[record.pauseId] = true;
      reviewed[record.freshReviewRef.ref] = true;
    }
  }

  return {
    pause(input) {
      const fields = pauseFields(input);
      const at = stopTime();
      const target = existing(fields);
      if (target === undefined) {
        const record = link<PauseRecord>({ kind: "pause", ...fields }, at);
        commit(record);
        return record;
      }
      if (newWitness(target, fields.actor, fields.incidentId)) {
        const { actor, incidentId, reason } = fields;
        commit(link<PauseRepeatRecord>({ kind: "repeat", repeatOf: target.hash, actor, incidentId, reason }, at));
      }
      return target;
    },
    unpause(input) {
      const fields = unpauseFields(input);
      liftable(fields);
      const record = link<UnpauseRecord>({ kind: "unpause", ...fields }, now());
      commit(record);
      return record;
    },
    isPaused(query) {
      // Read `action` once, before any other check. A malformed exit query still
      // answers false. So no pause can block the user's own exit (I14).
      const action: unknown = query !== null && typeof query === "object" ? (query as { action?: unknown }).action : undefined;
      if (action === "exit") return false;
      const value = plain(query, ["action", "participant", "token", "venue"]);
      if (!isAction(value.action) || value.action !== action) fail("invalid");
      for (const key of ["participant", "token", "venue"] as const) {
        if (value[key] !== null && !identifier(value[key])) fail("invalid");
      }
      const checked = value as unknown as PauseQuery;
      const live = active();
      for (const scope of PAUSE_SCOPE_ORDER) {
        const match = live.find(record => record.scope === scope && applies(record, checked));
        if (match !== undefined) return match;
      }
      return false;
    },
    active: () => Object.freeze(active()),
    repeats(pauseId) {
      if (typeof pauseId !== "string" || !HASH.test(pauseId)) fail("invalid");
      return Object.freeze(repeats(pauseId));
    },
    history: () => Object.freeze(chain.slice()),
    head,
    replayOne(raw) {
      const sequence = chain.length;
      try {
        const kind = raw !== null && typeof raw === "object" ? (raw as { kind?: unknown }).kind : undefined;
        const linked = ["kind", "sequence", "at", "previousHash", "hash"];
        let record: PauseChainRecord;
        if (kind === "pause") {
          const value = plain(raw, [...linked, "scope", "id", "gate", "actor", "incidentId", "reason"]);
          const { kind: _kind, sequence: _sequence, at: _at, previousHash: _previous, hash: _hash, incidentId, ...rest } = value;
          const fields = pauseFields(incidentId === null ? rest : { ...rest, incidentId });
          // A live call records a repeat of an active pause as `repeat`, never as a second `pause`.
          if (existing(fields) !== undefined) fail("tampered");
          record = link<PauseRecord>({ kind: "pause", ...fields }, checkedAt(value.at));
        } else if (kind === "unpause") {
          const value = plain(raw, [...linked, "pauseId", "actor", "reason", "freshReviewRef"]);
          const fields = unpauseFields({ pauseId: value.pauseId, actor: value.actor, reason: value.reason, freshReviewRef: value.freshReviewRef });
          liftable(fields);
          record = link<UnpauseRecord>({ kind: "unpause", ...fields }, checkedAt(value.at));
        } else if (kind === "repeat") {
          const value = plain(raw, [...linked, "repeatOf", "actor", "incidentId", "reason"]);
          const { repeatOf, actor, incidentId } = value;
          if (typeof repeatOf !== "string" || !HASH.test(repeatOf) || !isActor(actor) ||
            (incidentId !== null && !identifier(incidentId))) fail("tampered");
          const reason = reasonText(value.reason);
          // A live call links a repeat only to an active pause, and only for a new actor or incident.
          const target = chain.find(entry => entry.hash === repeatOf);
          if (target === undefined || target.kind !== "pause" || lifted[target.hash] === true ||
            !newWitness(target, actor, incidentId)) fail("tampered");
          record = link<PauseRepeatRecord>({ kind: "repeat", repeatOf, actor, incidentId, reason }, checkedAt(value.at));
        } else {
          return fail("tampered");
        }
        const claimed = raw as Linked;
        if (claimed.sequence !== record.sequence || claimed.previousHash !== record.previousHash ||
          claimed.hash !== record.hash) fail("tampered");
        commit(record);
      } catch {
        throw new AlphaPauseError("tampered", sequence);
      }
    },
  };
}

/**
 * A new, empty pause chain. `clock` returns ISO-8601 UTC (`2026-12-18T09:00:00.000Z`).
 * While it reads earlier than the last record, a pause or repeat takes that record's time, and
 * an unpause is refused as `invalid`. A clock that throws or returns no valid time appends nothing.
 */
export function createAlphaPauses(clock: () => string): AlphaPauses {
  if (typeof clock !== "function") fail("invalid");
  const { replayOne: _replay, ...pauses } = build(clock);
  return Object.freeze(pauses);
}

/**
 * Rebuilds a chain from stored records and checks every hash, link and rule.
 * Any failure throws `tampered` with the failing record's sequence. Pass the head
 * hash kept elsewhere as `expectedHead` to also catch a cut-off tail.
 */
export function replayAlphaPauses(raw: readonly unknown[], clock: () => string,
  expectedHead: string | null = null): AlphaPauses {
  if (typeof clock !== "function" || !Array.isArray(raw) || isProxy(raw)) fail("invalid");
  const replayed = build(clock);
  for (let i = 0; i < raw.length; i++) {
    const descriptor = Object.getOwnPropertyDescriptor(raw, String(i));
    if (descriptor === undefined || !("value" in descriptor)) throw new AlphaPauseError("tampered", i);
    replayed.replayOne(descriptor.value);
  }
  if (expectedHead !== null && replayed.head() !== expectedHead) throw new AlphaPauseError("tampered", raw.length);
  const { replayOne: _replay, ...pauses } = replayed;
  return Object.freeze(pauses);
}

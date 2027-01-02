/**
 * Private-alpha access core: one-use expiring invitations, the access states and redemption.
 *
 * The contract is docs/bark/engineering/alpha/invite-waitlist.md. Rules are cited as W-n and A-n,
 * open owner questions as QW-n and acceptance tests as T-W-n. This module covers issuing (W1-W9, W41,
 * W42), redemption (W16-W22), expiry (W23, W25), the access-state table of section 2.1, the
 * hash-chained event log of section 1 and the two budgets of section 6 that need a matched invitation
 * (W30, W33). The waitlist and its order (W10-W15, W26-W29) belong to alpha-02. The per-address and
 * global route limits of section 6 and privacy export and deletion (W38-W40) belong to later steps.
 *
 * Decisions that are easy to get wrong:
 *
 * 1. Codes follow keys.ts: 24 random bytes in base64url behind a fixed prefix, only the SHA-256
 *    hash stored, the plaintext returned once, strict parsing, and a constant-time compare over every
 *    stored hash. No event, log line, error, reason or requestId may ever hold a code or a confirmation.
 * 2. Roles come from the roster, never from the caller. The caller names an account id that the host
 *    has verified, and the store decides if that account is the owner or a named issuer. There is
 *    no agent actor, and a malformed actor is refused as `not-allowed`.
 * 3. State is never stored as a flag. Every change is one event in a SHA-256 chain, and one reducer
 *    applies both live and replayed events, so a replay re-checks every rule an event had to pass.
 * 4. Expiry is derived from the clock on every read. The `invite-expired` event is bookkeeping,
 *    written once by the first read of that invitation after expiry or by `sweep()`.
 * 5. Eligibility (alpha-08) and the notice version (alpha-07) are injected ports that fail closed:
 *    anything but an own `state: "allow"` is `not-eligible-yet`, and a port that throws is logged
 *    as unavailable, never as checked.
 * 6. Every operation is synchronous, so each one is a single serialized step (W20, W28). A durable
 *    adapter must keep that property.
 * 7. A budget is spent only after the code matched a live invitation, and before anything else happens.
 *    So guesses spend nothing, and a refused request sends nothing and writes no event. If the limits
 *    port throws or gives an unclear answer, the request is refused as `limits-unavailable`.
 * 8. The refusal log keeps the newest entries only and counts the ones it dropped.
 * 9. The chain alone cannot show that its end is missing, or that someone changed it and hashed it
 *    again. So a replay needs an anchor: the last sequence number and head, which the host saved apart
 *    from the log. A caller without one must say `unanchored`, and then gets a marked snapshot but no store.
 *
 * In-memory only, for the devnet and localnet alpha; it holds no contact detail (W37) and no real
 * personal data may enter it before W38 is met. Same-model review is not an audit.
 */

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export const ALPHA_INVITE_PREFIX = "bai_";
export const ALPHA_CONFIRMATION_PREFIX = "bac_";
const SECRET_BYTES = 24;
/** base64url of 24 bytes: 32 characters and never any padding. */
const SECRET_LENGTH = 32;
const ID_BYTES = 16;
const GENESIS = "0".repeat(64);
const CHAIN_DOMAIN = "bark-alpha-access-v1\n";

/** QW-5, proposal (a): default and maximum invitation life in seconds (W3). */
export const DEFAULT_INVITE_SECONDS = 7 * 24 * 60 * 60;
export const MAX_INVITE_SECONDS = 30 * 24 * 60 * 60;
/** W17: a redemption confirmation lives five minutes. */
export const CONFIRMATION_TTL_SECONDS = 300;
/** W31: the fifth failed confirmation on one invitation revokes it. */
export const MAX_CONFIRMATION_FAILURES = 5;
/** Refusals kept for owner review. The oldest leave first, and `droppedRefusals()` counts them. */
export const MAX_ACCESS_LOG_ENTRIES = 1_000;

/** One section 6 budget: at most `max` spends per `windowSeconds` for each subject. */
export interface AlphaBudget {
  /** The internal budget name of section 6, for the host's limiter to use as its bucket name. */
  readonly name: "alpha-access:contact-confirmation" | "alpha-access:redeem-invite";
  readonly max: number;
  readonly windowSeconds: number;
}
/** Section 6: three confirmation messages an hour. The subject is the `personId`, so a reissue adds none. */
export const CONTACT_CONFIRMATION_BUDGET: AlphaBudget = Object.freeze({
  name: "alpha-access:contact-confirmation", max: 3, windowSeconds: 3_600,
});
/** Section 6: five redemption attempts an hour. The subject is the `inviteId`. */
export const REDEEM_INVITE_BUDGET: AlphaBudget = Object.freeze({
  name: "alpha-access:redeem-invite", max: 5, windowSeconds: 3_600,
});
/** Largest wave this module sizes; it keeps the role-target arithmetic exact. */
const MAX_SEAT_TARGET = 1_000_000;
const MAX_TEXT = 500;

export const ALPHA_ROLES = Object.freeze(["experienced-trader", "beginner", "creator", "community-organizer"] as const);
export type AlphaRole = typeof ALPHA_ROLES[number];

/** The approved pilot mix that QW-2 scales to each wave (VISION: 30, 15, 10 and 5). */
const ROLE_MIX: Readonly<Record<AlphaRole, number>> = Object.freeze({
  "experienced-trader": 30, beginner: 15, creator: 10, "community-organizer": 5,
});
const ROLE_MIX_TOTAL = 60;

/** Values built from a recommendation Charlie has not answered yet (spec section 9). */
export const ALPHA_ACCESS_PROPOSALS = Object.freeze({
  "QW-1": "seat target caps live invitations plus active and paused people",
  "QW-2": "default role targets by largest remainder of the pilot mix",
  "QW-5": "invitations last 7 days by default and 30 days at most",
  "QW-7": "leaving is removal with cause left and never a penalty",
  "QW-9": "a leaver may be invited again under the same personId",
});

/** Automatic security gates that may pause access (A25; spec section 1, actor `system`). */
export const SYSTEM_PAUSE_GATES = Object.freeze(["G5", "G6", "G7", "G8", "G9", "G10", "G11"] as const);
export type SystemPauseGate = typeof SYSTEM_PAUSE_GATES[number];

// ---------------------------------------------------------------------------------------------
// Access states and the section 2.1 table

export type AccessState =
  | "none" | "invited" | "active" | "paused"
  | "removed:issuer-decision" | "removed:left" | "removed:left-while-paused";

export const ACCESS_STATES: readonly AccessState[] = Object.freeze([
  "none", "invited", "active", "paused", "removed:issuer-decision", "removed:left", "removed:left-while-paused",
]);

export type AccessEventKind =
  | "invite-issued" | "redeemed" | "invite-expired" | "invite-revoked"
  | "paused" | "unpaused" | "removed" | "left" | "restored";

export const ACCESS_EVENT_KINDS: readonly AccessEventKind[] = Object.freeze([
  "invite-issued", "redeemed", "invite-expired", "invite-revoked", "paused", "unpaused", "removed", "left", "restored",
]);

/** Section 2.1, row by row. A pair that is not listed here is `invalid-transition`. */
const TRANSITIONS: Readonly<Record<AccessState, Readonly<Partial<Record<AccessEventKind, AccessState>>>>> = Object.freeze({
  none: { "invite-issued": "invited" },
  invited: { redeemed: "active", "invite-expired": "none", "invite-revoked": "none" },
  active: { paused: "paused", removed: "removed:issuer-decision", left: "removed:left" },
  paused: { unpaused: "active", removed: "removed:issuer-decision", left: "removed:left-while-paused" },
  "removed:issuer-decision": { restored: "active" },
  "removed:left": { "invite-issued": "invited" },
  "removed:left-while-paused": { unpaused: "removed:left" },
});

/** The state an access event leads to from `from`, or null when section 2.1 does not list the pair. */
export function accessTransition(from: AccessState, event: AccessEventKind): AccessState | null {
  if (!Object.hasOwn(TRANSITIONS, from)) return null;
  const row = TRANSITIONS[from];
  return Object.hasOwn(row, event) ? row[event] ?? null : null;
}

// ---------------------------------------------------------------------------------------------
// Actors

export type ActorRole = "owner" | "named-issuer" | "participant" | "system";

/** What a caller presents. The host verifies the account or the person; the store decides the role. */
export type AlphaActorInput =
  | { readonly kind: "account"; readonly accountId: string }
  | { readonly kind: "participant"; readonly personId: string }
  | { readonly kind: "system"; readonly gate: SystemPauseGate };

/** The actor as it is recorded on an event. System ids: `expiry`, `confirmation-limit`, G5-G11. */
export interface RecordedActor {
  readonly role: ActorRole;
  readonly id: string;
}

export interface NamedIssuer {
  readonly accountId: string;
  /** The dated DECISIONS.md entry that named this issuer (A10, A24). */
  readonly decisionRef: string;
}

export interface AlphaRoster {
  readonly ownerAccountId: string;
  readonly namedIssuers: readonly NamedIssuer[];
}

/** Recorded roles allowed to write each event (sections 1 and 2.1). */
const EVENT_ACTORS: Readonly<Record<AlphaEventKind, readonly ActorRole[]>> = Object.freeze({
  "wave-opened": ["owner"],
  "wave-closed": ["owner"],
  "invite-issued": ["owner", "named-issuer"],
  "invite-expired": ["system"],
  "invite-revoked": ["owner", "named-issuer", "system"],
  "confirmation-issued": ["participant"],
  "confirmation-failed": ["participant"],
  redeemed: ["participant"],
  "notice-agreed": ["participant"],
  paused: ["owner", "named-issuer", "system"],
  unpaused: ["owner"],
  removed: ["owner", "named-issuer"],
  left: ["participant"],
  restored: ["owner"],
});

// ---------------------------------------------------------------------------------------------
// Events

export type AlphaEventKind =
  | AccessEventKind
  | "wave-opened" | "wave-closed" | "confirmation-issued" | "confirmation-failed" | "notice-agreed";

export type RoleCounts = Readonly<Record<AlphaRole, number>>;

export interface AlphaEventData {
  "wave-opened": { readonly waveId: number; readonly seatTarget: number; readonly roleTargets: RoleCounts; readonly reason: string };
  "wave-closed": { readonly waveId: number; readonly reason: string };
  "invite-issued": {
    readonly inviteId: string; readonly personId: string; readonly role: AlphaRole; readonly waveId: number;
    readonly source: "direct"; readonly codeHash: string; readonly codePrefix: string;
    readonly issuedAt: number; readonly expiresAt: number; readonly outOfOrderReason: string | null;
  };
  "invite-expired": { readonly inviteId: string; readonly personId: string; readonly expiresAt: number };
  "invite-revoked": { readonly inviteId: string; readonly personId: string; readonly reason: string };
  "confirmation-issued": {
    readonly inviteId: string; readonly personId: string; readonly confirmationId: string;
    readonly confirmationHash: string; readonly expiresAt: number;
  };
  "confirmation-failed": { readonly inviteId: string; readonly personId: string; readonly failures: number };
  redeemed: {
    readonly inviteId: string; readonly personId: string; readonly requestId: string;
    readonly confirmationId: string; readonly noticeVersion: string;
  };
  "notice-agreed": { readonly personId: string; readonly noticeVersion: string };
  paused: { readonly personId: string; readonly scope: string; readonly evidenceRefs: readonly string[]; readonly reason: string };
  unpaused: { readonly personId: string; readonly reason: string };
  removed: { readonly personId: string; readonly evidenceRefs: readonly string[]; readonly reason: string };
  left: { readonly personId: string };
  restored: { readonly personId: string; readonly reason: string };
}

export type AlphaAccessEvent = {
  [K in AlphaEventKind]: {
    readonly seq: number;
    readonly at: number;
    readonly kind: K;
    readonly actor: RecordedActor;
    readonly data: AlphaEventData[K];
    readonly prevHash: string;
    readonly hash: string;
  }
}[AlphaEventKind];

type UnsealedEvent = { [K in AlphaEventKind]: { kind: K; actor: RecordedActor; data: AlphaEventData[K] } }[AlphaEventKind];

// ---------------------------------------------------------------------------------------------
// Ports

/** alpha-08 wires the compliance evaluator here (G3 and A8). */
export interface AlphaEligibilityPort {
  check(query: { readonly personId: string; readonly role: AlphaRole; readonly waveId: number; readonly at: number }): unknown;
}

/** alpha-07 supplies the current participant notice version (A20, A21; G2). */
export interface AlphaNoticePort {
  currentVersion(): unknown;
}

/**
 * Hands a single-use confirmation to the person's confirmed contact (W12, W17). The store knows
 * only the personId; the host's restricted contact record resolves it (W37). Synchronous: a throw
 * means nothing was sent, and the store then writes nothing.
 */
export interface AlphaDeliveryPort {
  sendConfirmation(message: { readonly personId: string; readonly secret: string; readonly expiresAt: number }): void;
}

/** `retryAfterSeconds` is 0 when allowed, else the whole seconds (at least 1) until the next spend. */
export interface AlphaLimitDecision {
  readonly allowed: boolean;
  readonly retryAfterSeconds: number;
}

/**
 * Spends one unit of `budget` for `subject` at `now` (integer Unix seconds), or refuses and spends
 * nothing. The host backs it with its shared token buckets. For a `personId` it uses the `contactKey`
 * of W37. Synchronous and atomic. A spend is never returned, even when the send then fails. The store
 * passes ids only, never a code. Any other answer, a promise included, refuses the request. So does a
 * field that throws or that holds an object, a promise or a function.
 */
export interface AlphaLimitsPort {
  consume(budget: AlphaBudget, subject: string, now: number): AlphaLimitDecision;
}

export interface AlphaAccessOptions {
  readonly roster: AlphaRoster;
  readonly eligibility: AlphaEligibilityPort;
  readonly notice: AlphaNoticePort;
  readonly delivery: AlphaDeliveryPort;
  readonly limits: AlphaLimitsPort;
  /** Integer Unix seconds. Defaults to the system clock. */
  readonly now?: () => number;
  /** Must return exactly `size` random bytes. Defaults to node:crypto randomBytes. */
  readonly random?: (size: number) => Uint8Array;
}

// ---------------------------------------------------------------------------------------------
// Results

export type CommonRefusal = "not-allowed" | "invalid-input" | "invalid-transition" | "reason-required"
  | "clock-unavailable" | "random-unavailable";

export type Refused<R extends string> = { readonly ok: false; readonly reason: R };

export interface InvitationView {
  readonly inviteId: string;
  readonly personId: string;
  readonly role: AlphaRole;
  readonly waveId: number;
  readonly source: "direct";
  readonly codePrefix: string;
  readonly issuedAt: number;
  readonly expiresAt: number;
  readonly issuedBy: RecordedActor;
  readonly outOfOrderReason: string | null;
  readonly state: "issued" | "redeemed" | "expired" | "revoked";
}

export type IssueRefusal = CommonRefusal | "wave-not-open" | "seats-full" | "out-of-order";
export type IssueResult = { readonly ok: true; readonly code: string; readonly invitation: InvitationView } | Refused<IssueRefusal>;

/** W30: over budget, or the limits port gave no clear answer. */
export type LimitAnswer = "rate-limited" | "limits-unavailable";
export type RateLimited = Refused<"rate-limited"> & { readonly retryAfterSeconds: number };

/** What the person is told. W21: unknown, revoked and already-used share one answer. */
export type RedeemAnswer = "malformed" | "not-valid" | "expired" | "invalid-request" | "confirmation-required"
  | "confirmation-failed" | "notice-not-agreed" | "notice-unavailable" | "not-eligible-yet" | "invalid-transition"
  | "clock-unavailable" | LimitAnswer;

/** The exact reason the access log keeps for owner review (W21). */
export type AccessLogReason = Exclude<RedeemAnswer, "not-valid" | "clock-unavailable"> | "unknown" | "revoked"
  | "already-used" | "eligibility-unavailable" | "delivery-unavailable" | "random-unavailable";

export type RedeemResult =
  | { readonly ok: true; readonly inviteId: string; readonly personId: string; readonly state: "active"; readonly replay: boolean }
  | Refused<Exclude<RedeemAnswer, "rate-limited">> | RateLimited;

export type ConfirmationAnswer = "malformed" | "not-valid" | "expired" | "delivery-unavailable" | "random-unavailable"
  | "clock-unavailable" | LimitAnswer;
export type ConfirmationResult = { readonly ok: true; readonly expiresAt: number }
  | Refused<Exclude<ConfirmationAnswer, "rate-limited">> | RateLimited;

export interface AccessLogEntry {
  readonly at: number;
  readonly operation: "redeem" | "request-confirmation";
  readonly answer: RedeemAnswer | ConfirmationAnswer;
  readonly reason: AccessLogReason;
  readonly inviteId: string | null;
}

export type SessionResult =
  | { readonly ok: true; readonly personId: string; readonly noticeVersion: string }
  | Refused<"no-access" | "paused" | "notice-not-agreed" | "notice-unavailable" | "clock-unavailable">;

/** The one plain status line of section 2 (waitlist lines arrive with alpha-02). No count, position or date promise (W36). */
export type ShownStatus =
  | { readonly line: "removed"; readonly reason: string; readonly appealable: true }
  | { readonly line: "paused"; readonly scope: string }
  | { readonly line: "active"; readonly noticeAgreed: boolean | "unknown" }
  | { readonly line: "invited"; readonly expiresAt: number }
  | { readonly line: "you-left" }
  | { readonly line: "not-on-the-list" };

export interface SeatsView {
  readonly openWaveId: number | null;
  readonly seatTarget: number | null;
  readonly seatsHeld: RoleCounts;
  readonly need: RoleCounts | null;
}

export interface AlphaAccessSnapshot {
  readonly waves: readonly { readonly waveId: number; readonly seatTarget: number; readonly roleTargets: RoleCounts; readonly status: "open" | "closed" }[];
  readonly people: readonly { readonly personId: string; readonly role: AlphaRole; readonly access: AccessState; readonly noticeVersion: string | null; readonly pauseScope: string | null }[];
  readonly invitations: readonly InvitationView[];
  readonly head: string;
  readonly history: AlphaHistory;
}

/**
 * The end of a log: the number and the hash of its last event. `AlphaAccessStore.anchor()`
 * gives it, also for an empty log. The host saves it after every operation, where nobody who can
 * change the log can change it. An anchor taken from the log that is replayed proves nothing, and an
 * old log still fits its own old anchor, so the host keeps the newest one.
 */
export interface AlphaLogAnchor {
  readonly seq: number;
  readonly head: string;
}

/**
 * `anchored`: this store wrote every event, or an anchor confirmed the log that it was built from.
 * `unanchored`: nothing confirmed the log, so its end may be missing and its events may be rewritten.
 */
export type AlphaHistory = "anchored" | "unanchored";

/**
 * Only an anchored replay gives a store. A cut-off log can show a removed person as active. So an
 * unanchored replay gives a marked snapshot, which can be read but opens no session and takes no write.
 * `anchor-required`: the anchor is missing or malformed. `chain-broken`: the log is not the recorded one,
 * and `seq` is the first event that does not fit, or the last one when only the head differs.
 * `invalid-event`: the chain holds, but the event at `seq` breaks a rule of this module or roster.
 */
export type ReplayResult =
  | { readonly ok: true; readonly history: "anchored"; readonly store: AlphaAccessStore }
  | { readonly ok: true; readonly history: "unanchored"; readonly snapshot: AlphaAccessSnapshot & { readonly history: "unanchored" } }
  | { readonly ok: false; readonly reason: "anchor-required" | "chain-broken" | "invalid-event"; readonly seq: number };

// ---------------------------------------------------------------------------------------------
// Helpers

class Refusal extends Error {
  constructor(readonly reason: string) {
    super(reason);
  }
}
function refuse(reason: string): never {
  throw new Refusal(reason);
}

function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

/** Stable encoding over closed plain data; key order is not a semantic difference. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value !== null && typeof value === "object") {
    return "{" + Object.keys(value).sort().map(key =>
      JSON.stringify(key) + ":" + canonical((value as Record<string, unknown>)[key])).join(",") + "}";
  }
  return JSON.stringify(value);
}

function eventHash(event: Omit<AlphaAccessEvent, "hash">): string {
  return createHash("sha256").update(CHAIN_DOMAIN).update(canonical({
    seq: event.seq, at: event.at, kind: event.kind, actor: event.actor, data: event.data, prevHash: event.prevHash,
  })).digest("hex");
}

const ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/u;
const REQUEST_ID = /^[A-Za-z0-9_-]{16,128}$/u;
const NOTICE_VERSION = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/u;
const HEX64 = /^[0-9a-f]{64}$/u;
const SECRET_BODY = /^[A-Za-z0-9_-]{32}$/u;
/** Any prefixed alpha secret. A pasted code or confirmation must never enter an event (W7). */
const EMBEDDED_SECRET = /ba[ic]_[A-Za-z0-9_-]{32}/u;

function isSafeTime(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
function isId(value: unknown): value is string {
  return typeof value === "string" && ID.test(value);
}
function isRole(value: unknown): value is AlphaRole {
  return typeof value === "string" && (ALPHA_ROLES as readonly string[]).includes(value);
}
/** A reason, scope or reference: trimmed, short, printable, and never holding a code. */
function isText(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= MAX_TEXT && value.trim() === value
    && !/[\u0000-\u001f\u007f-\u009f]/u.test(value) && !EMBEDDED_SECRET.test(value);
}
function isEvidence(value: unknown, minimum: number): value is readonly string[] {
  return Array.isArray(value) && value.length >= minimum && value.length <= 20 && value.every(isText)
    && new Set(value).size === value.length;
}
function isNoticeVersion(value: unknown): value is string {
  return typeof value === "string" && NOTICE_VERSION.test(value);
}
function exactKeys(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return false;
  const own = Object.keys(value);
  return own.length === keys.length && keys.every(key => Object.hasOwn(value, key));
}
function isRoleCounts(value: unknown): value is RoleCounts {
  return exactKeys(value, ALPHA_ROLES) && ALPHA_ROLES.every(role => isSafeTime(value[role]));
}
function zeroCounts(): Record<AlphaRole, number> {
  return { "experienced-trader": 0, beginner: 0, creator: 0, "community-organizer": 0 };
}

/**
 * QW-2 (a): the pilot mix scaled to `seatTarget` by the largest-remainder method, ties broken in
 * role order. Integer arithmetic only. 15 gives 8/4/2/1, 30 gives 15/8/5/2, 60 gives 30/15/10/5.
 */
export function defaultRoleTargets(seatTarget: number): RoleCounts {
  if (!Number.isSafeInteger(seatTarget) || seatTarget < 1 || seatTarget > MAX_SEAT_TARGET) {
    throw new RangeError("seatTarget must be a whole number from 1 to " + MAX_SEAT_TARGET);
  }
  const targets = zeroCounts();
  const remainders: { role: AlphaRole; remainder: number; index: number }[] = [];
  let assigned = 0;
  ALPHA_ROLES.forEach((role, index) => {
    const scaled = seatTarget * ROLE_MIX[role];
    targets[role] = Math.floor(scaled / ROLE_MIX_TOTAL);
    assigned += targets[role];
    remainders.push({ role, remainder: scaled % ROLE_MIX_TOTAL, index });
  });
  remainders.sort((a, b) => b.remainder - a.remainder || a.index - b.index);
  for (let left = seatTarget - assigned, i = 0; left > 0; left--, i++) targets[remainders[i]!.role] += 1;
  return Object.freeze(targets);
}

/** Strict code parsing (W18): the exact prefix, base64url only, the exact length, nothing else. */
export function parseAlphaInviteCode(value: unknown): string | null {
  return parseSecret(value, ALPHA_INVITE_PREFIX);
}
function parseSecret(value: unknown, prefix: string): string | null {
  if (typeof value !== "string" || value.length !== prefix.length + SECRET_LENGTH || !value.startsWith(prefix)) return null;
  return SECRET_BODY.test(value.slice(prefix.length)) ? value : null;
}

/** Constant-time equality of two 64-hex digests; a malformed side never matches. */
function sameDigest(a: string, b: string): boolean {
  if (!HEX64.test(a) || !HEX64.test(b)) return false;
  return timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
}

// ---------------------------------------------------------------------------------------------
// State that the reducer derives from events

interface Wave {
  readonly waveId: number;
  readonly seatTarget: number;
  readonly roleTargets: RoleCounts;
  status: "open" | "closed";
}

interface Person {
  readonly personId: string;
  readonly role: AlphaRole;
  access: AccessState;
  inviteId: string | null;
  noticeVersion: string | null;
  pauseScope: string | null;
  removalReason: string | null;
}

interface Confirmation {
  readonly confirmationId: string;
  readonly hash: string;
  readonly expiresAt: number;
}

interface Invitation {
  readonly inviteId: string;
  readonly personId: string;
  readonly role: AlphaRole;
  readonly waveId: number;
  readonly source: "direct";
  readonly codeHash: string;
  readonly codePrefix: string;
  readonly issuedAt: number;
  readonly expiresAt: number;
  readonly issuedBy: RecordedActor;
  readonly outOfOrderReason: string | null;
  state: "issued" | "redeemed" | "expired" | "revoked";
  failures: number;
  pending: Confirmation | null;
  /** The W20 replay key and the outcome it answered. */
  redeemedWith: { readonly requestId: string; readonly confirmationHash: string } | null;
}

/** The language's own `then`, because a promise can hide or replace the one that it shows. */
const promiseThen = Promise.prototype.then;
const ignore = (): void => undefined;

function isObject(value: unknown): value is object {
  return (typeof value === "object" && value !== null) || typeof value === "function";
}

/**
 * Handles the rejection of a real promise, and is false for any other value. The promise's own code does
 * not run: its `then` is not read, and `constructor` shows the plain class during the call. The language
 * makes the result of `then` with that class, and a subclass or a getter there could stop it.
 */
function handled(value: unknown): boolean {
  try {
    const special = value instanceof Promise
      && (Object.getPrototypeOf(value) !== Promise.prototype || Object.hasOwn(value, "constructor"));
    const own = special ? Reflect.getOwnPropertyDescriptor(value, "constructor") : undefined;
    if (special) Reflect.defineProperty(value, "constructor", { value: Promise, configurable: true });
    try {
      void Reflect.apply(promiseThen, value, [ignore, ignore]);
    } finally {
      if (special) Reflect.deleteProperty(value, "constructor");
      if (own !== undefined) Reflect.defineProperty(value as object, "constructor", own);
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Handles the rejection of a promise of any make, because an unhandled one would end the process and print
 * the host's error. True for a real promise. Any other value is asked for its `then` once, through `readThen`.
 */
function dropRejection(value: object, readThen: () => unknown): boolean {
  if (handled(value)) return true;
  const then = readThen();
  if (typeof then === "function") {
    // another library's promise: its `then` runs after this operation, and what it returns, passes on or throws is handled too
    void Promise.resolve().then(() => handled(Reflect.apply(then, value, [handled, handled]))).catch(handled);
  } else {
    handled(then);
  }
  return false;
}

/**
 * A port answer's own fields, symbol keys included, each read once. Null when the answer is a promise or
 * not an object, or when a field throws or holds an object. So a clear answer has plain values only, and
 * it cannot hide a promise. A bad field never stops the read of the others, because each of them may hold
 * a rejected promise. An object in a field is refused, and its own fields are not searched.
 */
function readAnswer(answer: unknown): Readonly<Record<PropertyKey, unknown>> | null {
  if (!isObject(answer)) return null;
  const fields = Object.create(null) as Record<PropertyKey, unknown>;
  let clear = typeof answer === "object";
  const keys = Reflect.ownKeys(answer);
  // an inherited `then` counts as well, and reading it in this loop keeps it to one read
  if (!keys.includes("then")) keys.push("then");
  for (const key of keys) {
    try {
      const value = (answer as Record<PropertyKey, unknown>)[key];
      fields[key] = value;
      if (!isObject(value)) continue;
      clear = false;
      dropRejection(value, () => (value as { then?: unknown }).then);
    } catch (error) {
      clear = false;
      handled(error);
    }
  }
  if (dropRejection(answer, () => fields["then"])) clear = false;
  return clear ? fields : null;
}

function live(invitation: Invitation, now: number): boolean {
  return invitation.state === "issued" && now < invitation.expiresAt;
}

function viewOf(invitation: Invitation, now: number): InvitationView {
  return Object.freeze({
    inviteId: invitation.inviteId, personId: invitation.personId, role: invitation.role, waveId: invitation.waveId,
    source: invitation.source, codePrefix: invitation.codePrefix, issuedAt: invitation.issuedAt,
    expiresAt: invitation.expiresAt, issuedBy: Object.freeze({ ...invitation.issuedBy }),
    outOfOrderReason: invitation.outOfOrderReason,
    state: invitation.state === "issued" && now >= invitation.expiresAt ? "expired" : invitation.state,
  });
}

function freezeDeep<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    for (const inner of Object.values(value)) freezeDeep(inner);
    Object.freeze(value);
  }
  return value;
}

function copyEvent(event: AlphaAccessEvent): AlphaAccessEvent {
  return freezeDeep(structuredClone(event));
}

/** The caller's anchor as a private copy, so each field is read once. Undefined when it is missing or malformed. */
function readAnchor(value: unknown): AlphaLogAnchor | undefined {
  try {
    const anchor: unknown = structuredClone(value);
    if (!exactKeys(anchor, ["seq", "head"])) return undefined;
    const { seq, head } = anchor;
    return isSafeTime(seq) && typeof head === "string" && HEX64.test(head) ? { seq, head } : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Copies the log and checks every number, link and hash, then its end against the anchor. No rule runs
 * here, so a log that is not the recorded one is never judged by its content. Returns the copies, or the
 * number of the event that does not fit.
 */
function readChain(events: unknown, anchor: AlphaLogAnchor | null): readonly AlphaAccessEvent[] | number {
  if (!Array.isArray(events)) return 0;
  const chain: AlphaAccessEvent[] = [];
  const length = events.length;
  let head = GENESIS;
  for (let seq = 1; seq <= length; seq++) {
    if (anchor !== null && seq > anchor.seq) return seq;
    try {
      const event = structuredClone(events[seq - 1]) as AlphaAccessEvent;
      if (!exactKeys(event, ["seq", "at", "kind", "actor", "data", "prevHash", "hash"]) || event.seq !== seq
        || event.prevHash !== head || event.hash !== eventHash(event)) return seq;
      chain.push(freezeDeep(event));
      head = event.hash;
    } catch {
      // an event that cannot be copied or hashed was never in the chain
      return seq;
    }
  }
  if (anchor === null || (chain.length === anchor.seq && head === anchor.head)) return chain;
  return Math.min(chain.length + 1, anchor.seq);
}

// ---------------------------------------------------------------------------------------------
// The store

export class AlphaAccessStore {
  private readonly events: AlphaAccessEvent[] = [];
  private readonly waves = new Map<number, Wave>();
  private readonly people = new Map<string, Person>();
  private readonly invitations = new Map<string, Invitation>();
  private readonly log: AccessLogEntry[] = [];
  private readonly owner: string;
  private readonly issuers: ReadonlyMap<string, string>;
  private readonly eligibility: AlphaEligibilityPort;
  private readonly notice: AlphaNoticePort;
  private readonly delivery: AlphaDeliveryPort;
  private readonly limits: AlphaLimitsPort;
  private readonly clock: () => number;
  private readonly random: (size: number) => Uint8Array;
  private head = GENESIS;
  private openWaveId: number | null = null;
  private lastWaveId = 0;
  private dropped = 0;

  constructor(options: AlphaAccessOptions) {
    if (options === null || typeof options !== "object") throw new TypeError("alpha access options are required");
    const { roster, limits } = options;
    if (roster === null || typeof roster !== "object" || !isId(roster.ownerAccountId) || !Array.isArray(roster.namedIssuers)) {
      throw new TypeError("the roster needs an owner account id and a list of named issuers");
    }
    const issuers = new Map<string, string>();
    for (const issuer of roster.namedIssuers) {
      if (issuer === null || typeof issuer !== "object" || !isId(issuer.accountId) || !isText(issuer.decisionRef)
        || issuer.accountId === roster.ownerAccountId || issuers.has(issuer.accountId)) {
        throw new TypeError("every named issuer needs its own account id and a dated decision reference");
      }
      issuers.set(issuer.accountId, issuer.decisionRef);
    }
    for (const [name, port, method] of [["eligibility", options.eligibility, "check"], ["notice", options.notice, "currentVersion"],
      ["delivery", options.delivery, "sendConfirmation"], ["limits", limits, "consume"]] as const) {
      if (port === null || typeof port !== "object" || typeof (port as unknown as Record<string, unknown>)[method] !== "function") {
        throw new TypeError("the " + name + " port is required");
      }
    }
    if (options.now !== undefined && typeof options.now !== "function") throw new TypeError("now must be a function");
    if (options.random !== undefined && typeof options.random !== "function") throw new TypeError("random must be a function");
    this.owner = roster.ownerAccountId;
    this.issuers = issuers;
    this.eligibility = options.eligibility;
    this.notice = options.notice;
    this.delivery = options.delivery;
    this.limits = limits;
    this.clock = options.now ?? (() => Math.floor(Date.now() / 1000));
    this.random = options.random ?? (size => randomBytes(size));
  }

  /**
   * Replays an exported event log (T-W22). First the whole chain is checked, and its end against
   * `anchor`. So a removed, reordered or edited event fails, and so do a cut-off end, an extra event
   * and a rewrite with new hashes. Then the reducer that wrote the events applies them again, so an
   * event that breaks a rule fails too. The word `unanchored` skips only the check of the end, and
   * the result then carries that mark. The refusal log is not replayed.
   */
  static fromEvents(events: readonly unknown[], options: AlphaAccessOptions, anchor: AlphaLogAnchor | "unanchored"): ReplayResult {
    const store = new AlphaAccessStore(options);
    const expected = anchor === "unanchored" ? null : readAnchor(anchor);
    if (expected === undefined) return { ok: false, reason: "anchor-required", seq: 0 };
    const chain = readChain(events, expected);
    if (typeof chain === "number") return { ok: false, reason: "chain-broken", seq: chain };
    for (const event of chain) {
      try {
        store.validateEvent(event);
        store.apply(event);
      } catch (error) {
        if (error instanceof Refusal) return { ok: false, reason: "invalid-event", seq: event.seq };
        throw error;
      }
      store.events.push(event);
      store.head = event.hash;
    }
    if (expected !== null) return { ok: true, history: "anchored", store };
    return { ok: true, history: "unanchored", snapshot: Object.freeze({ ...store.snapshot(), history: "unanchored" }) };
  }

  /** Where the log ends now. The host saves it after every operation, apart from the log itself, for `fromEvents`. */
  anchor(): AlphaLogAnchor {
    return Object.freeze({ seq: this.events.length, head: this.head });
  }

  // -------------------------------------------------------------------------------------------
  // Waves (A14: only Charlie opens or closes a wave)

  openWave(actor: unknown, input: { waveId: number; seatTarget: number; roleTargets?: RoleCounts; reason: string }):
    { readonly ok: true; readonly event: AlphaAccessEvent } | Refused<CommonRefusal> {
    return this.run(now => {
      const recorded = this.resolve(actor, ["owner"]);
      if (input === null || typeof input !== "object") refuse("invalid-input");
      const { waveId, seatTarget, reason } = input;
      if (!Number.isSafeInteger(waveId) || waveId < 1 || !Number.isSafeInteger(seatTarget) || seatTarget < 1
        || seatTarget > MAX_SEAT_TARGET) refuse("invalid-input");
      const roleTargets = input.roleTargets === undefined ? defaultRoleTargets(seatTarget) : input.roleTargets;
      if (!isRoleCounts(roleTargets)) refuse("invalid-input");
      if (reason === undefined || reason === "") refuse("reason-required");
      if (!isText(reason)) refuse("invalid-input");
      return { ok: true, event: this.append(now, { kind: "wave-opened", actor: recorded, data: { waveId, seatTarget, roleTargets: { ...roleTargets }, reason } }) };
    });
  }

  closeWave(actor: unknown, input: { waveId: number; reason: string }):
    { readonly ok: true; readonly event: AlphaAccessEvent } | Refused<CommonRefusal> {
    return this.run(now => {
      const recorded = this.resolve(actor, ["owner"]);
      if (input === null || typeof input !== "object" || !Number.isSafeInteger(input.waveId)) refuse("invalid-input");
      if (input.reason === undefined || input.reason === "") refuse("reason-required");
      if (!isText(input.reason)) refuse("invalid-input");
      return { ok: true, event: this.append(now, { kind: "wave-closed", actor: recorded, data: { waveId: input.waveId, reason: input.reason } }) };
    });
  }

  // -------------------------------------------------------------------------------------------
  // Issuing (W1-W9, W41, W42)

  /**
   * Issues one invitation for one person, one role and one wave. Omit `personId` for a new person.
   * The code is in this result only; the host delivers it to the person's confirmed contact (W7).
   * Checks run in the spec's order: who, input, access state (W42), wave (W4), seats (W5), order (W6).
   */
  issue(actor: unknown, input: {
    personId?: string; role: AlphaRole; waveId: number; source: "direct"; expiresAt?: number; outOfOrderReason?: string;
  }): IssueResult {
    return this.run(now => {
      const recorded = this.resolve(actor, ["owner", "named-issuer"]);
      if (input === null || typeof input !== "object") refuse("invalid-input");
      const { personId, role, waveId, source, outOfOrderReason } = input;
      const expiresAt = input.expiresAt === undefined ? now + DEFAULT_INVITE_SECONDS : input.expiresAt;
      if (!isRole(role) || !Number.isSafeInteger(waveId) || waveId < 1 || source !== "direct"
        || (outOfOrderReason !== undefined && !isText(outOfOrderReason))
        || !isSafeTime(expiresAt) || expiresAt <= now || expiresAt - now > MAX_INVITE_SECONDS) refuse("invalid-input");
      let person: Person | undefined;
      if (personId !== undefined) {
        if (!isId(personId)) refuse("invalid-input");
        person = this.people.get(personId);
        if (person === undefined || person.role !== role) refuse("invalid-input");
      }
      const reason = outOfOrderReason ?? null;
      this.checkIssue(recorded, { role, waveId, outOfOrderReason: reason }, person, now);
      const id = person?.personId ?? "per_" + this.randomHex(ID_BYTES);
      const inviteId = "inv_" + this.randomHex(ID_BYTES);
      const code = ALPHA_INVITE_PREFIX + Buffer.from(this.randomBytes(SECRET_BYTES)).toString("base64url");
      const codeHash = sha256Hex(code);
      if ((person === undefined && this.people.has(id)) || this.invitations.has(inviteId)
        || [...this.invitations.values()].some(invitation => invitation.codeHash === codeHash)) refuse("random-unavailable");
      const data = {
        inviteId, personId: id, role, waveId, source, codeHash, codePrefix: code.slice(0, ALPHA_INVITE_PREFIX.length + 6),
        issuedAt: now, expiresAt, outOfOrderReason: this.inOrder(role, waveId, now) ? null : reason,
      };
      const prior = person === undefined ? null : this.priorInvitation(person, now);
      if (prior !== null) this.append(now, this.expiryEvent(prior));
      this.append(now, { kind: "invite-issued", actor: recorded, data });
      return { ok: true, code, invitation: viewOf(this.invitations.get(data.inviteId)!, now) };
    });
  }

  /** Withdraws a live invitation before use, with a reason (section 2.3). */
  revoke(actor: unknown, input: { inviteId: string; reason: string }): { readonly ok: true } | Refused<CommonRefusal> {
    return this.run(now => {
      const recorded = this.resolve(actor, ["owner", "named-issuer"]);
      if (input === null || typeof input !== "object" || !isId(input.inviteId)) refuse("invalid-input");
      const invitation = this.invitations.get(input.inviteId);
      if (invitation === undefined) refuse("invalid-input");
      if (input.reason === undefined || input.reason === "") refuse("reason-required");
      if (!isText(input.reason)) refuse("invalid-input");
      if (!live(invitation, now)) refuse("invalid-transition");
      this.append(now, { kind: "invite-revoked", actor: recorded, data: { inviteId: invitation.inviteId, personId: invitation.personId, reason: input.reason } });
      return { ok: true };
    });
  }

  // -------------------------------------------------------------------------------------------
  // Redemption (W16-W22)

  /**
   * Sends a fresh single-use confirmation to the invitation's contact (W17). The secret goes only
   * through the delivery port, never back to the caller: a forwarded code alone cannot redeem.
   * A new request replaces the pending confirmation. The event names the invited person, but the
   * request proves only that the caller holds the code. So the message budget is spent before sending,
   * and a request over budget leaves the pending confirmation as it was.
   */
  requestConfirmation(input: { code: unknown }): ConfirmationResult {
    const now = this.time();
    if (now === null) return { ok: false, reason: "clock-unavailable" };
    const found = this.lookup(input?.code, now, "request-confirmation");
    if (found.kind === "answer") return found.result;
    if (found.kind === "replay") throw new Error("alpha access: a confirmation request cannot replay a redemption");
    const invitation = found.invitation;
    const limited = this.overBudget(CONTACT_CONFIRMATION_BUDGET, invitation.personId, now, "request-confirmation", invitation.inviteId);
    if (limited !== null) return limited;
    let confirmationId: string;
    let secret: string;
    try {
      confirmationId = "conf_" + this.randomHex(ID_BYTES);
      secret = ALPHA_CONFIRMATION_PREFIX + Buffer.from(this.randomBytes(SECRET_BYTES)).toString("base64url");
    } catch {
      return this.answer(now, "request-confirmation", "random-unavailable", "random-unavailable", invitation.inviteId);
    }
    const expiresAt = now + CONFIRMATION_TTL_SECONDS;
    try {
      this.delivery.sendConfirmation({ personId: invitation.personId, secret, expiresAt });
    } catch {
      return this.answer(now, "request-confirmation", "delivery-unavailable", "delivery-unavailable", invitation.inviteId);
    }
    this.append(now, {
      kind: "confirmation-issued", actor: { role: "participant", id: invitation.personId },
      data: { inviteId: invitation.inviteId, personId: invitation.personId, confirmationId, confirmationHash: sha256Hex(secret), expiresAt },
    });
    return { ok: true, expiresAt };
  }

  /**
   * Redeems a code in one serialized step (W20). The invitation's state is checked first, so a
   * second redemption is told apart from a replay of the first, and neither spends budget. Then
   * come, in order, the attempt budget (section 6), proof of contact (W17), the current notice (G2),
   * eligibility (G3, A8) and the access state (G4). An attempt over budget is not a confirmation failure (W31, W33).
   */
  redeem(input: { code: unknown; requestId: unknown; confirmation?: unknown; agreedNoticeVersion?: unknown }): RedeemResult {
    const now = this.time();
    if (now === null) return { ok: false, reason: "clock-unavailable" };
    const found = this.lookup(input?.code, now, "redeem", input?.requestId, input?.confirmation);
    if (found.kind !== "live") return found.result;
    const invitation = found.invitation;
    const id = invitation.inviteId;
    const limited = this.overBudget(REDEEM_INVITE_BUDGET, id, now, "redeem", id);
    if (limited !== null) return limited;
    const { requestId, confirmation, agreedNoticeVersion } = input;
    // W7: a pasted code or confirmation never becomes a requestId
    if (typeof requestId !== "string" || !REQUEST_ID.test(requestId) || EMBEDDED_SECRET.test(requestId)
      || (confirmation !== undefined && typeof confirmation !== "string")) {
      return this.answer(now, "redeem", "invalid-request", "invalid-request", id);
    }
    const pending = invitation.pending !== null && now < invitation.pending.expiresAt ? invitation.pending : null;
    if (pending === null || confirmation === undefined) {
      return this.answer(now, "redeem", "confirmation-required", "confirmation-required", id);
    }
    if (!sameDigest(sha256Hex(confirmation), pending.hash)) {
      const failures = invitation.failures + 1;
      const participant = { role: "participant", id: invitation.personId } as const;
      this.append(now, { kind: "confirmation-failed", actor: participant, data: { inviteId: id, personId: invitation.personId, failures } });
      if (failures >= MAX_CONFIRMATION_FAILURES) {
        this.append(now, {
          kind: "invite-revoked", actor: { role: "system", id: "confirmation-limit" },
          data: { inviteId: id, personId: invitation.personId, reason: "too-many-confirmation-failures" },
        });
      }
      return this.answer(now, "redeem", "confirmation-failed", "confirmation-failed", id);
    }
    let current: unknown;
    try {
      current = this.notice.currentVersion();
    } catch {
      current = undefined;
    }
    if (!isNoticeVersion(current)) return this.answer(now, "redeem", "notice-unavailable", "notice-unavailable", id);
    if (agreedNoticeVersion !== current) return this.answer(now, "redeem", "notice-not-agreed", "notice-not-agreed", id);
    const verdict = this.eligible(invitation, now);
    if (verdict !== "allow") return this.answer(now, "redeem", "not-eligible-yet", verdict, id);
    const person = this.people.get(invitation.personId);
    if (person === undefined || person.access !== "invited" || person.inviteId !== id) {
      return this.answer(now, "redeem", "invalid-transition", "invalid-transition", id);
    }
    this.append(now, {
      kind: "redeemed", actor: { role: "participant", id: invitation.personId },
      data: { inviteId: id, personId: invitation.personId, requestId, confirmationId: pending.confirmationId, noticeVersion: current },
    });
    return { ok: true, inviteId: id, personId: invitation.personId, state: "active", replay: false };
  }

  // -------------------------------------------------------------------------------------------
  // Notice (A21) and sessions

  /** Records that the person agreed to the current notice version. */
  agreeNotice(actor: unknown, input: { personId: string; noticeVersion: string }):
    { readonly ok: true } | Refused<CommonRefusal | "notice-not-current" | "notice-unavailable"> {
    return this.run(now => {
      const recorded = this.resolve(actor, ["participant"]);
      const person = this.subject(input);
      if (recorded.id !== person.personId) refuse("not-allowed");
      if (person.access !== "active" && person.access !== "paused") refuse("invalid-transition");
      const current = this.currentNotice();
      if (current === null) refuse("notice-unavailable");
      if (input.noticeVersion !== current) refuse("notice-not-current");
      this.append(now, { kind: "notice-agreed", actor: recorded, data: { personId: person.personId, noticeVersion: current } });
      return { ok: true };
    });
  }

  /**
   * Whether a session may use the alpha now. When the notice version changes, an active person stays
   * active but every session is refused until they agree again (A21, G2); this is a gate, not a state.
   */
  session(personId: string): SessionResult {
    const now = this.time();
    if (now === null) return { ok: false, reason: "clock-unavailable" };
    const person = isId(personId) ? this.people.get(personId) : undefined;
    if (person === undefined) return { ok: false, reason: "no-access" };
    if (person.access === "paused") return { ok: false, reason: "paused" };
    if (person.access !== "active") return { ok: false, reason: "no-access" };
    const current = this.currentNotice();
    if (current === null) return { ok: false, reason: "notice-unavailable" };
    if (person.noticeVersion !== current) return { ok: false, reason: "notice-not-agreed" };
    return { ok: true, personId: person.personId, noticeVersion: current };
  }

  // -------------------------------------------------------------------------------------------
  // Pause, removal, leaving and restoring (section 2.1)

  /** The smallest scope that stops the problem, on one reviewer-verified item of hard evidence (A25, A27). */
  pause(actor: unknown, input: { personId: string; scope: string; evidenceRefs: readonly string[]; reason: string }):
    { readonly ok: true } | Refused<CommonRefusal> {
    return this.run(now => {
      const recorded = this.resolve(actor, ["owner", "named-issuer", "system"]);
      const person = this.subject(input);
      if (!isText(input.scope) || !isEvidence(input.evidenceRefs, 1)) refuse("invalid-input");
      this.transition(person, "paused");
      this.requireReason(input.reason);
      this.append(now, { kind: "paused", actor: recorded, data: { personId: person.personId, scope: input.scope, evidenceRefs: [...input.evidenceRefs], reason: input.reason } });
      return { ok: true };
    });
  }

  /**
   * Owner only. It needs a recorded reason, after a fresh review session checks the fix (10 Dec Q15 C).
   * That review is same-model review, not an independent approval. Also lifts a pause that outlived
   * the person's access (W42).
   */
  unpause(actor: unknown, input: { personId: string; reason: string }): { readonly ok: true } | Refused<CommonRefusal> {
    return this.run(now => {
      const recorded = this.resolve(actor, ["owner"]);
      const person = this.subject(input);
      this.transition(person, "unpaused");
      this.requireReason(input.reason);
      this.append(now, { kind: "unpaused", actor: recorded, data: { personId: person.personId, reason: input.reason } });
      return { ok: true };
    });
  }

  /** Two independent items of evidence; the removal stays appealable (A27, A30). */
  remove(actor: unknown, input: { personId: string; evidenceRefs: readonly string[]; reason: string }):
    { readonly ok: true } | Refused<CommonRefusal> {
    return this.run(now => {
      const recorded = this.resolve(actor, ["owner", "named-issuer"]);
      const person = this.subject(input);
      if (!isEvidence(input.evidenceRefs, 2)) refuse("invalid-input");
      this.transition(person, "removed");
      this.requireReason(input.reason);
      this.append(now, { kind: "removed", actor: recorded, data: { personId: person.personId, evidenceRefs: [...input.evidenceRefs], reason: input.reason } });
      return { ok: true };
    });
  }

  /** The person leaves at any time (A29). The cause follows from the state they leave, and a pause stays (W42). */
  leave(actor: unknown, input: { personId: string }): { readonly ok: true } | Refused<CommonRefusal> {
    return this.run(now => {
      const recorded = this.resolve(actor, ["participant"]);
      const person = this.subject(input);
      if (recorded.id !== person.personId) refuse("not-allowed");
      this.transition(person, "left");
      this.append(now, { kind: "left", actor: recorded, data: { personId: person.personId } });
      return { ok: true };
    });
  }

  /** Owner only, and only after an appeal or a material-error correction (6 Dec #12). Never automatic. */
  restore(actor: unknown, input: { personId: string; reason: string }): { readonly ok: true } | Refused<CommonRefusal> {
    return this.run(now => {
      const recorded = this.resolve(actor, ["owner"]);
      const person = this.subject(input);
      this.transition(person, "restored");
      this.requireReason(input.reason);
      this.append(now, { kind: "restored", actor: recorded, data: { personId: person.personId, reason: input.reason } });
      return { ok: true };
    });
  }

  /** Writes `invite-expired` for each invitation past expiry that no read has closed yet (W23). */
  sweep(): { readonly ok: true; readonly expired: number } | Refused<"clock-unavailable"> {
    const now = this.time();
    if (now === null) return { ok: false, reason: "clock-unavailable" };
    let expired = 0;
    for (const invitation of [...this.invitations.values()]) {
      if (invitation.state === "issued" && now >= invitation.expiresAt) {
        this.append(now, this.expiryEvent(invitation));
        expired++;
      }
    }
    return { ok: true, expired };
  }

  // -------------------------------------------------------------------------------------------
  // Reads

  /** The person's single status line (section 2). Reading closes an expired invitation (W23). */
  status(personId: string): ShownStatus | Refused<"clock-unavailable"> {
    const now = this.time();
    if (now === null) return { ok: false, reason: "clock-unavailable" };
    const person = isId(personId) ? this.people.get(personId) : undefined;
    if (person === undefined) return Object.freeze({ line: "not-on-the-list" });
    const prior = this.priorInvitation(person, now);
    if (prior !== null) this.append(now, this.expiryEvent(prior));
    switch (person.access) {
      case "removed:issuer-decision": return Object.freeze({ line: "removed", reason: person.removalReason ?? "", appealable: true });
      case "paused":
      case "removed:left-while-paused": return Object.freeze({ line: "paused", scope: person.pauseScope ?? "" });
      case "active": {
        const current = this.currentNotice();
        return Object.freeze({ line: "active", noticeAgreed: current === null ? "unknown" : person.noticeVersion === current });
      }
      case "invited": return Object.freeze({ line: "invited", expiresAt: this.invitations.get(person.inviteId!)!.expiresAt });
      case "removed:left": return Object.freeze({ line: "you-left" });
      case "none": return Object.freeze({ line: "not-on-the-list" });
    }
  }

  /** Seats held and need per role for the open wave (section 5.1, QW-1). Liveness comes from the clock. */
  seats(): SeatsView | Refused<"clock-unavailable"> {
    const now = this.time();
    if (now === null) return { ok: false, reason: "clock-unavailable" };
    const held = this.seatsHeld(now);
    const wave = this.openWaveId === null ? null : this.waves.get(this.openWaveId)!;
    const need = wave === null ? null : Object.freeze(Object.fromEntries(ALPHA_ROLES.map(role =>
      [role, wave.roleTargets[role] - held[role]])) as Record<AlphaRole, number>);
    return Object.freeze({ openWaveId: wave?.waveId ?? null, seatTarget: wave?.seatTarget ?? null, seatsHeld: Object.freeze(held), need });
  }

  /** Every event, oldest first, as frozen copies. */
  eventLog(): readonly AlphaAccessEvent[] {
    return Object.freeze(this.events.map(copyEvent));
  }

  /**
   * The newest refusals with their exact reasons, readable by the owner and the people the owner names
   * (W21, A33). Never a code. It starts empty in every store, a replayed one included, and has a gap
   * before its first entry once `droppedRefusals()` is above 0.
   */
  accessLog(): readonly AccessLogEntry[] {
    return Object.freeze(this.log.map(entry => Object.freeze({ ...entry })));
  }

  /** How many older refusals this store no longer holds, because the log keeps `MAX_ACCESS_LOG_ENTRIES`. */
  droppedRefusals(): number {
    return this.dropped;
  }

  /**
   * The derived state as plain data, for review and replay comparison. Holds no code or secret.
   * Its `history` is `anchored`, because an unanchored replay gives no store.
   */
  snapshot(): AlphaAccessSnapshot {
    const now = this.time() ?? this.lastAt();
    return freezeDeep({
      waves: [...this.waves.values()].map(w => ({ waveId: w.waveId, seatTarget: w.seatTarget, roleTargets: { ...w.roleTargets }, status: w.status })),
      people: [...this.people.values()].map(p => ({ personId: p.personId, role: p.role, access: p.access, noticeVersion: p.noticeVersion, pauseScope: p.pauseScope })),
      invitations: [...this.invitations.values()].map(i => viewOf(i, now)),
      head: this.head,
      history: "anchored",
    });
  }

  // -------------------------------------------------------------------------------------------
  // Internals: decisions shared by live operations and replay

  /** Runs one write operation. A refusal leaves no trace in the events. */
  private run<T>(operation: (now: number) => T): T | Refused<never> {
    const now = this.time();
    if (now === null) return { ok: false, reason: "clock-unavailable" as never };
    const length = this.events.length;
    try {
      return operation(now);
    } catch (error) {
      if (error instanceof Refusal) {
        if (this.events.length !== length) throw new Error("alpha access: a refused operation wrote an event");
        return { ok: false, reason: error.reason as never };
      }
      throw error;
    }
  }

  /** A valid integer clock reading that never goes back behind the log, or null. */
  private time(): number | null {
    let now: unknown;
    try {
      now = this.clock();
    } catch {
      return null;
    }
    return isSafeTime(now) && now >= this.lastAt() ? now : null;
  }

  private lastAt(): number {
    return this.events.at(-1)?.at ?? 0;
  }

  private randomBytes(size: number): Uint8Array {
    let bytes: unknown;
    try {
      bytes = this.random(size);
    } catch {
      refuse("random-unavailable");
    }
    if (!(bytes instanceof Uint8Array) || bytes.length !== size) refuse("random-unavailable");
    return Uint8Array.from(bytes);
  }

  private randomHex(size: number): string {
    return Buffer.from(this.randomBytes(size)).toString("hex");
  }

  /** Resolves a presented actor against the roster. Anything unexpected is `not-allowed`. */
  private resolve(actor: unknown, allowed: readonly ActorRole[]): RecordedActor {
    let recorded: RecordedActor | null = null;
    if (exactKeys(actor, ["kind", "accountId"]) && actor.kind === "account" && isId(actor.accountId)) {
      if (actor.accountId === this.owner) recorded = { role: "owner", id: actor.accountId };
      else if (this.issuers.has(actor.accountId)) recorded = { role: "named-issuer", id: actor.accountId };
    } else if (exactKeys(actor, ["kind", "gate"]) && actor.kind === "system"
      && (SYSTEM_PAUSE_GATES as readonly unknown[]).includes(actor.gate)) {
      recorded = { role: "system", id: actor.gate as string };
    } else if (exactKeys(actor, ["kind", "personId"]) && actor.kind === "participant" && isId(actor.personId)) {
      recorded = { role: "participant", id: actor.personId };
    }
    if (recorded === null || !allowed.includes(recorded.role)) refuse("not-allowed");
    return recorded;
  }

  private subject(input: unknown): Person {
    if (input === null || typeof input !== "object") refuse("invalid-input");
    const { personId } = input as { personId?: unknown };
    if (!isId(personId)) refuse("invalid-input");
    const person = this.people.get(personId);
    if (person === undefined) refuse("invalid-input");
    return person;
  }

  private transition(person: Person, event: AccessEventKind): AccessState {
    const next = accessTransition(person.access, event);
    if (next === null) refuse("invalid-transition");
    return next;
  }

  private requireReason(reason: unknown): void {
    if (reason === undefined || reason === "") refuse("reason-required");
    if (!isText(reason)) refuse("invalid-input");
  }

  private currentNotice(): string | null {
    try {
      const value = this.notice.currentVersion();
      return isNoticeVersion(value) ? value : null;
    } catch {
      return null;
    }
  }

  /** G3 and A8 through the port. Only an own `state: "allow"` passes. */
  private eligible(invitation: Invitation, now: number): "allow" | "not-eligible-yet" | "eligibility-unavailable" {
    try {
      const verdict = this.eligibility.check(Object.freeze({ personId: invitation.personId, role: invitation.role, waveId: invitation.waveId, at: now }));
      if (verdict === null || typeof verdict !== "object" || !Object.hasOwn(verdict, "state")) return "eligibility-unavailable";
      return (verdict as { state: unknown }).state === "allow" ? "allow" : "not-eligible-yet";
    } catch {
      return "eligibility-unavailable";
    }
  }

  /** The person's invitation if it has expired by the clock but no event has closed it yet. */
  private priorInvitation(person: Person, now: number): Invitation | null {
    if (person.access !== "invited" || person.inviteId === null) return null;
    const invitation = this.invitations.get(person.inviteId)!;
    return invitation.state === "issued" && now >= invitation.expiresAt ? invitation : null;
  }

  private expiryEvent(invitation: Invitation): UnsealedEvent {
    return {
      kind: "invite-expired", actor: { role: "system", id: "expiry" },
      data: { inviteId: invitation.inviteId, personId: invitation.personId, expiresAt: invitation.expiresAt },
    };
  }

  /** The access state with any clock-expired invitation counted as closed. */
  private effectiveAccess(person: Person, now: number): AccessState {
    return this.priorInvitation(person, now) === null ? person.access : "none";
  }

  /** Per role, the live invitations plus the active and paused people (section 5.1, QW-1). */
  private seatsHeld(now: number): Record<AlphaRole, number> {
    const held = zeroCounts();
    for (const invitation of this.invitations.values()) if (live(invitation, now)) held[invitation.role]++;
    for (const person of this.people.values()) if (person.access === "active" || person.access === "paused") held[person.role]++;
    return held;
  }

  /** W28 points 1 and 2 for a direct invitation: wave 1, and the role still has need. */
  private inOrder(role: AlphaRole, waveId: number, now: number): boolean {
    const wave = this.openWaveId === null ? undefined : this.waves.get(this.openWaveId);
    if (wave === undefined || waveId !== 1) return false;
    return wave.roleTargets[role] - this.seatsHeld(now)[role] > 0;
  }

  /** W42, W4, W5 and W6 in that order; shared by `issue` and replay. */
  private checkIssue(actor: RecordedActor, data: { role: AlphaRole; waveId: number; outOfOrderReason: string | null },
    person: Person | undefined, now: number): void {
    if (person !== undefined && accessTransition(this.effectiveAccess(person, now), "invite-issued") === null) refuse("invalid-transition");
    if (this.openWaveId === null || this.openWaveId !== data.waveId) refuse("wave-not-open");
    const wave = this.waves.get(data.waveId)!;
    const held = this.seatsHeld(now);
    const total = ALPHA_ROLES.reduce((sum, role) => sum + held[role], 0);
    if (total + 1 > wave.seatTarget) refuse("seats-full");
    if (!this.inOrder(data.role, data.waveId, now) && !(actor.role === "owner" && data.outOfOrderReason !== null)) refuse("out-of-order");
  }

  /** The one code lookup for confirmation requests and redemptions (W18, W19, W21, W23). */
  private lookup(code: unknown, now: number, operation: AccessLogEntry["operation"], requestId?: unknown, confirmation?: unknown):
    | { readonly kind: "live"; readonly invitation: Invitation }
    | { readonly kind: "answer"; readonly result: Refused<"malformed" | "not-valid" | "expired"> }
    | { readonly kind: "replay"; readonly result: Extract<RedeemResult, { ok: true }> } {
    const parsed = parseAlphaInviteCode(code);
    if (parsed === null) return { kind: "answer", result: this.answer(now, operation, "malformed", "malformed", null) };
    const presented = Buffer.from(sha256Hex(parsed), "hex");
    let match: Invitation | undefined;
    for (const invitation of this.invitations.values()) {
      // compare every stored hash, because stopping at the first match leaks which one matched
      if (timingSafeEqual(Buffer.from(invitation.codeHash, "hex"), presented)) match = invitation;
    }
    if (match === undefined) return { kind: "answer", result: this.answer(now, operation, "not-valid", "unknown", null) };
    if (match.state === "issued" && now >= match.expiresAt) this.append(now, this.expiryEvent(match));
    const state = match.state as Invitation["state"];
    if (state === "issued") return { kind: "live", invitation: match };
    if (state === "redeemed") {
      const key = match.redeemedWith!;
      // W20: the same requestId with the confirmation it consumed is a retry of the first redemption
      if (operation === "redeem" && requestId === key.requestId && typeof confirmation === "string"
        && sameDigest(sha256Hex(confirmation), key.confirmationHash)) {
        return { kind: "replay", result: { ok: true, inviteId: match.inviteId, personId: match.personId, state: "active", replay: true } };
      }
      return { kind: "answer", result: this.answer(now, operation, "not-valid", "already-used", match.inviteId) };
    }
    if (state === "revoked") return { kind: "answer", result: this.answer(now, operation, "not-valid", "revoked", match.inviteId) };
    return { kind: "answer", result: this.answer(now, operation, "expired", "expired", match.inviteId) };
  }

  /** Spends one unit of a budget. Null only for a clear yes; every other answer is a logged refusal. */
  private overBudget(budget: AlphaBudget, subject: string, now: number, operation: AccessLogEntry["operation"], inviteId: string):
    RateLimited | Refused<"limits-unavailable"> | null {
    let decision: Readonly<Record<PropertyKey, unknown>> | null = null;
    try {
      decision = readAnswer(this.limits.consume(budget, subject, now));
    } catch (error) {
      // the host's error may name the contact, so it is not logged or returned
      handled(error);
    }
    const allowed = decision?.["allowed"];
    const retryAfterSeconds = decision?.["retryAfterSeconds"];
    if (allowed === true && retryAfterSeconds === 0) return null;
    if (allowed === false && isSafeTime(retryAfterSeconds) && retryAfterSeconds > 0) {
      return { ...this.answer(now, operation, "rate-limited", "rate-limited", inviteId), retryAfterSeconds };
    }
    return this.answer(now, operation, "limits-unavailable", "limits-unavailable", inviteId);
  }

  private answer<A extends RedeemAnswer | ConfirmationAnswer>(now: number, operation: AccessLogEntry["operation"], answer: A,
    reason: AccessLogReason, inviteId: string | null): Refused<A> {
    this.log.push(Object.freeze({ at: now, operation, answer, reason, inviteId }));
    if (this.log.length > MAX_ACCESS_LOG_ENTRIES) {
      this.log.shift();
      this.dropped++;
    }
    return { ok: false, reason: answer };
  }

  /** Seals, checks and applies one event. Live writes only; replay checks its own links first. */
  private append(now: number, unsealed: UnsealedEvent): AlphaAccessEvent {
    const body = { seq: this.events.length + 1, at: now, kind: unsealed.kind, actor: { ...unsealed.actor }, data: structuredClone(unsealed.data), prevHash: this.head };
    const event = freezeDeep({ ...body, hash: eventHash(body as Omit<AlphaAccessEvent, "hash">) }) as AlphaAccessEvent;
    this.validateEvent(event);
    this.apply(event);
    this.events.push(event);
    this.head = event.hash;
    return copyEvent(event);
  }

  /** Shape, actor and time checks that do not depend on state. */
  private validateEvent(event: AlphaAccessEvent): void {
    if (!isSafeTime(event.at) || event.at < this.lastAt() || typeof event.kind !== "string"
      || !Object.hasOwn(EVENT_ACTORS, event.kind) || !validData(event)) refuse("invalid-event");
    const actor = event.actor;
    if (!exactKeys(actor, ["role", "id"]) || typeof actor.id !== "string"
      || !(EVENT_ACTORS[event.kind] as readonly unknown[]).includes(actor.role)) refuse("invalid-event");
    if (actor.role === "owner" && actor.id !== this.owner) refuse("invalid-event");
    if (actor.role === "named-issuer" && !this.issuers.has(actor.id)) refuse("invalid-event");
    if (actor.role === "participant" && (event.data as { personId: string }).personId !== actor.id) refuse("invalid-event");
    if (actor.role === "system") {
      const allowed = event.kind === "invite-expired" ? ["expiry"] : event.kind === "invite-revoked" ? ["confirmation-limit"]
        : event.kind === "paused" ? SYSTEM_PAUSE_GATES : [];
      if (!(allowed as readonly string[]).includes(actor.id)) refuse("invalid-event");
    }
  }

  /** The reducer. Every rule that an event depends on is checked here, live and on replay. */
  private apply(event: AlphaAccessEvent): void {
    const at = event.at;
    switch (event.kind) {
      case "wave-opened": {
        const { waveId, seatTarget, roleTargets } = event.data;
        const previous = this.waves.get(this.lastWaveId);
        const total = ALPHA_ROLES.reduce((sum, role) => sum + roleTargets[role], 0);
        if (this.openWaveId !== null || waveId !== this.lastWaveId + 1) refuse("invalid-transition");
        if (total !== seatTarget || (previous !== undefined && (seatTarget < previous.seatTarget
          || ALPHA_ROLES.some(role => roleTargets[role] < previous.roleTargets[role])))) refuse("invalid-input");
        this.waves.set(waveId, { waveId, seatTarget, roleTargets: Object.freeze({ ...roleTargets }), status: "open" });
        this.openWaveId = waveId;
        this.lastWaveId = waveId;
        return;
      }
      case "wave-closed": {
        if (this.openWaveId === null || event.data.waveId !== this.openWaveId) refuse("invalid-transition");
        this.waves.get(event.data.waveId)!.status = "closed";
        this.openWaveId = null;
        return;
      }
      case "invite-issued": {
        const data = event.data;
        const person = this.people.get(data.personId);
        if (person !== undefined && person.role !== data.role) refuse("invalid-input");
        if (data.issuedAt !== at || data.expiresAt <= at || data.expiresAt - at > MAX_INVITE_SECONDS
          || this.invitations.has(data.inviteId)
          || [...this.invitations.values()].some(other => other.codeHash === data.codeHash)) refuse("invalid-input");
        if (person !== undefined && this.priorInvitation(person, at) !== null) refuse("invalid-transition");
        this.checkIssue(event.actor, data, person, at);
        if (this.inOrder(data.role, data.waveId, at) !== (data.outOfOrderReason === null)) refuse("invalid-input");
        const target = person ?? { personId: data.personId, role: data.role, access: "none", inviteId: null, noticeVersion: null, pauseScope: null, removalReason: null };
        target.access = accessTransition(target.access, "invite-issued") ?? refuse("invalid-transition");
        target.inviteId = data.inviteId;
        this.people.set(target.personId, target);
        this.invitations.set(data.inviteId, {
          inviteId: data.inviteId, personId: data.personId, role: data.role, waveId: data.waveId, source: data.source,
          codeHash: data.codeHash, codePrefix: data.codePrefix, issuedAt: data.issuedAt, expiresAt: data.expiresAt,
          issuedBy: Object.freeze({ ...event.actor }), outOfOrderReason: data.outOfOrderReason,
          state: "issued", failures: 0, pending: null, redeemedWith: null,
        });
        return;
      }
      case "invite-expired":
      case "invite-revoked": {
        const invitation = this.invitationFor(event.data);
        const expired = event.kind === "invite-expired";
        if (invitation.state !== "issued" || (expired ? at < invitation.expiresAt : at >= invitation.expiresAt)) refuse("invalid-transition");
        if (expired && event.data.expiresAt !== invitation.expiresAt) refuse("invalid-input");
        if (!expired && event.actor.role === "system" && (invitation.failures < MAX_CONFIRMATION_FAILURES
          || event.data.reason !== "too-many-confirmation-failures")) refuse("invalid-transition");
        this.move(invitation.personId, event.kind, invitation.inviteId);
        invitation.state = expired ? "expired" : "revoked";
        invitation.pending = null;
        return;
      }
      case "confirmation-issued": {
        const invitation = this.invitationFor(event.data);
        if (!live(invitation, at) || event.data.expiresAt !== at + CONFIRMATION_TTL_SECONDS
          || [...this.invitations.values()].some(other => other.pending?.confirmationId === event.data.confirmationId)) refuse("invalid-transition");
        invitation.pending = Object.freeze({ confirmationId: event.data.confirmationId, hash: event.data.confirmationHash, expiresAt: event.data.expiresAt });
        return;
      }
      case "confirmation-failed": {
        const invitation = this.invitationFor(event.data);
        if (!live(invitation, at) || invitation.pending === null || at >= invitation.pending.expiresAt
          || event.data.failures !== invitation.failures + 1 || event.data.failures > MAX_CONFIRMATION_FAILURES) refuse("invalid-transition");
        invitation.failures = event.data.failures;
        return;
      }
      case "redeemed": {
        const invitation = this.invitationFor(event.data);
        const pending = invitation.pending;
        if (!live(invitation, at) || pending === null || at >= pending.expiresAt
          || pending.confirmationId !== event.data.confirmationId) refuse("invalid-transition");
        const person = this.move(invitation.personId, "redeemed", invitation.inviteId);
        person.noticeVersion = event.data.noticeVersion;
        invitation.state = "redeemed";
        invitation.pending = null;
        invitation.redeemedWith = Object.freeze({ requestId: event.data.requestId, confirmationHash: pending.hash });
        return;
      }
      case "notice-agreed": {
        const person = this.people.get(event.data.personId);
        if (person === undefined || (person.access !== "active" && person.access !== "paused")) refuse("invalid-transition");
        person.noticeVersion = event.data.noticeVersion;
        return;
      }
      case "paused":
      case "unpaused":
      case "removed":
      case "left":
      case "restored": {
        const person = this.move(event.data.personId, event.kind, null);
        if (event.kind === "paused") person.pauseScope = event.data.scope;
        if (event.kind === "unpaused" || event.kind === "restored") person.pauseScope = null;
        if (event.kind === "removed") {
          person.removalReason = event.data.reason;
          person.pauseScope = null;
        }
        if (event.kind === "restored") person.removalReason = null;
        return;
      }
    }
  }

  private invitationFor(data: { inviteId: string; personId: string }): Invitation {
    const invitation = this.invitations.get(data.inviteId);
    if (invitation === undefined || invitation.personId !== data.personId) refuse("invalid-input");
    return invitation;
  }

  /** Applies one section 2.1 transition to a person's record. */
  private move(personId: string, event: AccessEventKind, inviteId: string | null): Person {
    const person = this.people.get(personId);
    if (person === undefined) refuse("invalid-input");
    if (inviteId !== null && person.inviteId !== inviteId) refuse("invalid-transition");
    const next = accessTransition(person.access, event);
    if (next === null) refuse("invalid-transition");
    person.access = next;
    if (next !== "invited") person.inviteId = null;
    return person;
  }
}

/** Per-kind exact data shapes; replay refuses anything else. */
function validData(event: AlphaAccessEvent): boolean {
  const d = event.data as unknown as Record<string, unknown>;
  const person = (keys: readonly string[]) => exactKeys(d, keys) && isId(d.personId);
  const invite = (keys: readonly string[]) => person(keys) && isId(d.inviteId);
  switch (event.kind) {
    case "wave-opened":
      return exactKeys(d, ["waveId", "seatTarget", "roleTargets", "reason"]) && Number.isSafeInteger(d.waveId) && (d.waveId as number) >= 1
        && Number.isSafeInteger(d.seatTarget) && (d.seatTarget as number) >= 1 && (d.seatTarget as number) <= MAX_SEAT_TARGET
        && isRoleCounts(d.roleTargets) && isText(d.reason);
    case "wave-closed":
      return exactKeys(d, ["waveId", "reason"]) && Number.isSafeInteger(d.waveId) && isText(d.reason);
    case "invite-issued":
      return invite(["inviteId", "personId", "role", "waveId", "source", "codeHash", "codePrefix", "issuedAt", "expiresAt", "outOfOrderReason"])
        && isRole(d.role) && Number.isSafeInteger(d.waveId) && (d.waveId as number) >= 1 && d.source === "direct"
        && typeof d.codeHash === "string" && HEX64.test(d.codeHash) && typeof d.codePrefix === "string"
        && /^bai_[A-Za-z0-9_-]{6}$/u.test(d.codePrefix) && isSafeTime(d.issuedAt) && isSafeTime(d.expiresAt)
        && (d.outOfOrderReason === null || isText(d.outOfOrderReason));
    case "invite-expired":
      return invite(["inviteId", "personId", "expiresAt"]) && isSafeTime(d.expiresAt);
    case "invite-revoked":
      return invite(["inviteId", "personId", "reason"]) && isText(d.reason);
    case "confirmation-issued":
      return invite(["inviteId", "personId", "confirmationId", "confirmationHash", "expiresAt"]) && isId(d.confirmationId)
        && typeof d.confirmationHash === "string" && HEX64.test(d.confirmationHash) && isSafeTime(d.expiresAt);
    case "confirmation-failed":
      return invite(["inviteId", "personId", "failures"]) && Number.isSafeInteger(d.failures) && (d.failures as number) >= 1;
    case "redeemed":
      return invite(["inviteId", "personId", "requestId", "confirmationId", "noticeVersion"])
        && typeof d.requestId === "string" && REQUEST_ID.test(d.requestId) && !EMBEDDED_SECRET.test(d.requestId)
        && isId(d.confirmationId) && isNoticeVersion(d.noticeVersion);
    case "notice-agreed":
      return person(["personId", "noticeVersion"]) && isNoticeVersion(d.noticeVersion);
    case "paused":
      return person(["personId", "scope", "evidenceRefs", "reason"]) && isText(d.scope) && isEvidence(d.evidenceRefs, 1) && isText(d.reason);
    case "removed":
      return person(["personId", "evidenceRefs", "reason"]) && isEvidence(d.evidenceRefs, 2) && isText(d.reason);
    case "unpaused":
    case "restored":
      return person(["personId", "reason"]) && isText(d.reason);
    case "left":
      return person(["personId"]);
  }
}

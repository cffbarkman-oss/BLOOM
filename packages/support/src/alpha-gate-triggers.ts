/**
 * Alpha security gates G5-G11: map one detector signal to the smallest scoped pause
 * in the alpha pause chain (`pause-registry.ts`), plus one owner-page record per new pause.
 *
 * Rules from the approved alpha draft `docs/bark/product/private-alpha/DRAFT-Q11-Q16.md` 3.3-3.4.
 * - Security gates pause automatically, then page Charlie (G5-G11, I7). Agents may apply only
 *   these pauses (I8). The trigger actor is `system` or `agent`, never `owner`.
 * - A gate pauses the smallest scope that stops the harm (3.4).
 * - This module has no unpause path. Only the owner lifts a pause, through the registry,
 *   with a recorded reason and a fresh review (I9, I15).
 * - A pause never blocks the user's own exit (I14). No gate ever pauses `exit`.
 *
 * Scope per gate (the narrowest registry scope that holds the draft's target):
 * | Gate | Signal kind               | Draft target                         | Registry pause                     |
 * | G5   | cluster-check-failed      | all transaction building             | feature launch, trade and claim    |
 * | G6   | venue-program-changed     | that venue                           | venue                              |
 * | G7   | secret-may-be-exposed     | signing with the capped test wallet  | feature launch, trade and claim    |
 * | G8   | ledger-chain-mismatch     | claims for that launch               | token of that launch               |
 * | G9   | unknown-outcome           | retry of that attempt                | participant who owns the attempt   |
 * | G10  | phishing-link-verified    | the link (hidden at once)            | poster, else the token page        |
 * | G11  | open-s1                   | affected launches, trades or claims  | each named target; unknown = alpha |
 *
 * Proposal (open question for Charlie): the registry knows five scopes (participant, token,
 * venue, feature, alpha). It has no attempt, link, signing or token-plus-feature scope.
 * So G7, G8, G9 and G10 pause the narrowest registry scope that contains the draft's target,
 * which is wider than the draft's wording. The attempt hold itself stays in execution (3.5),
 * and hiding the link stays with moderation. A narrower registry scope is a later item.
 *
 * Owner pages are records only. Nothing here sends a message, opens a socket or reads
 * the environment. Delivery, durable storage and wiring into execution, launch or claims
 * are later CRITICAL items. Same-model review only. Nothing here is cleared for real funds.
 */
import { isProxy } from "node:util/types";
import type { AlphaPauses, PausableFeature, PauseInput, PauseRecord, PauseScope } from "./pause-registry.js";

export type TriggerGate = "G5" | "G6" | "G7" | "G8" | "G9" | "G10" | "G11";
export type TriggerActor = "system" | "agent";
export type GateSignalKind =
  | "cluster-check-failed" | "venue-program-changed" | "secret-may-be-exposed" | "ledger-chain-mismatch"
  | "unknown-outcome" | "phishing-link-verified" | "open-s1";

interface SignalBase {
  /** Detector-assigned id. The same id with the same content is a replay and changes nothing. */
  readonly signalId: string;
  readonly actor: TriggerActor;
  /** Optional, except for `open-s1`, where it names the open S1 incident. */
  readonly incidentId?: string;
}
export interface ClusterCheckFailedSignal extends SignalBase { readonly kind: "cluster-check-failed" }
export interface VenueProgramChangedSignal extends SignalBase { readonly kind: "venue-program-changed"; readonly venue: string }
/** Carries no name or value of the secret: only that one may be exposed. */
export interface SecretMayBeExposedSignal extends SignalBase { readonly kind: "secret-may-be-exposed" }
export interface LedgerChainMismatchSignal extends SignalBase { readonly kind: "ledger-chain-mismatch"; readonly token: string }
export interface UnknownOutcomeSignal extends SignalBase {
  readonly kind: "unknown-outcome";
  readonly attemptId: string;
  readonly participant: string;
  readonly token: string;
  readonly venue: string;
}
export interface PhishingLinkVerifiedSignal extends SignalBase {
  readonly kind: "phishing-link-verified";
  readonly linkId: string;
  /** Who posted the link, or null when no participant posted it. */
  readonly participant: string | null;
  /** The token page that shows the link, or null when it is not on a token page. */
  readonly token: string | null;
}
export interface AffectedTarget {
  readonly scope: PauseScope;
  readonly id: string;
}
export interface OpenS1Signal extends SignalBase {
  readonly kind: "open-s1";
  readonly incidentId: string;
  /** The affected launches, trades or claims, or "unknown" (I2: the whole alpha). */
  readonly affected: "unknown" | readonly AffectedTarget[];
}
export type GateSignal =
  | ClusterCheckFailedSignal | VenueProgramChangedSignal | SecretMayBeExposedSignal | LedgerChainMismatchSignal
  | UnknownOutcomeSignal | PhishingLinkVerifiedSignal | OpenS1Signal;

/** One record per new automatic pause. Recorded only: no external delivery. */
export interface OwnerPage {
  readonly kind: "owner-page";
  readonly to: "owner";
  readonly delivery: "recorded-only";
  readonly gate: TriggerGate;
  readonly scope: PauseScope;
  readonly scopeId: string;
  /** The `hash` of the pause record: the id an owner unpause names. */
  readonly pauseId: string;
  /** The pause record's time. */
  readonly at: string;
  readonly signalId: string;
  readonly incidentId: string | null;
}
export interface TriggerOutcome {
  readonly signalId: string;
  readonly gate: TriggerGate;
  /** Every pause that now holds this signal's scope, new or already active, narrowest first. */
  readonly pauses: readonly PauseRecord[];
  /** Pages for the pauses this call created. Empty on a replay or when every pause was already active. */
  readonly pages: readonly OwnerPage[];
  /** True when this signal id was already handled: nothing was paused or paged again. */
  readonly replayed: boolean;
}
/** The registry calls this module may make. It never receives or calls `unpause`. */
export type GatePauseSink = Pick<AlphaPauses, "pause" | "head">;

export interface AlphaGateTriggers {
  /**
   * Validates the signal, pauses its scope and records one page per new pause.
   * The same signal id with the same content returns `replayed: true` and changes nothing,
   * even after an owner unpause; a new detection needs a new signal id.
   */
  trigger(signal: GateSignal): TriggerOutcome;
  /** Every owner page in the order recorded, frozen. */
  pages(): readonly OwnerPage[];
}

export type GateTriggerErrorCode = "invalid" | "unknown-signal" | "denied" | "signal-conflict";

/** Fixed messages: no caller text is echoed. */
export class GateTriggerError extends Error {
  constructor(readonly code: GateTriggerErrorCode) {
    super("Alpha gate trigger " + code);
    this.name = "GateTriggerError";
  }
}

export const SIGNAL_GATES: Readonly<Record<GateSignalKind, TriggerGate>> = Object.freeze({
  "cluster-check-failed": "G5",
  "venue-program-changed": "G6",
  "secret-may-be-exposed": "G7",
  "ledger-chain-mismatch": "G8",
  "unknown-outcome": "G9",
  "phishing-link-verified": "G10",
  "open-s1": "G11",
});
/** Fixed registry reasons from the draft's gate text. Caller text is never copied in. */
const GATE_REASONS: Readonly<Record<TriggerGate, string>> = Object.freeze({
  G5: "G5: the cluster check failed. All transaction building stops.",
  G6: "G6: venue program change detected on real read data. Venue unavailable until a reviewed decoder update.",
  G7: "G7: a secret or key may be exposed. Signing stops and the secret is replaced.",
  G8: "G8: ledger and chain records disagree for this launch. Claims stop until the records agree.",
  G9: "G9: a transaction attempt has an unknown outcome. Retry of that attempt is blocked.",
  G10: "G10: a reported link is verified as phishing or wallet-draining. The link is hidden at once.",
  G11: "G11: an S1 incident is open. The affected launches, trades or claims stop.",
});
const TRANSACTION_FEATURES: readonly PausableFeature[] = Object.freeze(["launch", "trade", "claim"]);
const SCOPE_RANK: Readonly<Record<PauseScope, number>> = Object.freeze({ participant: 0, token: 1, venue: 2, feature: 3, alpha: 4 });
/** An S1 rarely names more targets than this. More means a malformed signal. */
export const MAX_AFFECTED_TARGETS = 32;

function fail(code: GateTriggerErrorCode): never {
  throw new GateTriggerError(code);
}

// Same identifier shape as the pause registry, so every id here is one it accepts.
const IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9:._#/-]{0,127}$/u;
function identifier(value: unknown): string {
  if (typeof value !== "string" || !IDENTIFIER.test(value)) fail("invalid");
  return value;
}
function nullableIdentifier(value: unknown): string | null {
  return value === null ? null : identifier(value);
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

function isKind(value: unknown): value is GateSignalKind {
  return typeof value === "string" && Object.hasOwn(SIGNAL_GATES, value);
}

/** One registry pause this signal asks for, before the registry adds the chain fields. */
interface Target {
  readonly scope: PauseScope;
  readonly id: string;
}
interface Checked {
  readonly signalId: string;
  readonly gate: TriggerGate;
  readonly actor: TriggerActor;
  readonly incidentId: string | null;
  /** Shown in the registry reason: the attempt or link the pause stands for. */
  readonly subject: string | null;
  /** Narrowest first, no duplicates. */
  readonly targets: readonly Target[];
}

function affectedTarget(raw: unknown): Target {
  const value = plain(raw, ["scope", "id"]);
  const id = identifier(value.id);
  switch (value.scope) {
    case "participant": case "token": case "venue":
      return { scope: value.scope, id };
    case "feature":
      // Only launches, trades or claims (3.4). `exit` and `access` are never a feature pause.
      if (id !== "launch" && id !== "trade" && id !== "claim") fail("invalid");
      return { scope: "feature", id };
    case "alpha":
      if (id !== "alpha") fail("invalid");
      return { scope: "alpha", id };
    default:
      return fail("invalid");
  }
}

function affectedTargets(raw: unknown): Target[] {
  if (raw === "unknown") return [{ scope: "alpha", id: "alpha" }];
  if (!Array.isArray(raw) || isProxy(raw) || raw.length === 0 || raw.length > MAX_AFFECTED_TARGETS) fail("invalid");
  const targets: Target[] = [];
  for (let i = 0; i < raw.length; i++) {
    const descriptor = Object.getOwnPropertyDescriptor(raw, String(i));
    if (descriptor === undefined || !("value" in descriptor)) fail("invalid");
    const target = affectedTarget(descriptor.value);
    if (!targets.some(seen => seen.scope === target.scope && seen.id === target.id)) targets.push(target);
  }
  return targets;
}

const COMMON = ["kind", "signalId", "actor"] as const;

/** Checks the whole signal before any pause, so a bad signal pauses nothing. */
function check(signal: unknown): Checked {
  const kind: unknown = signal !== null && typeof signal === "object" && !isProxy(signal)
    ? Object.getOwnPropertyDescriptor(signal, "kind")?.value : undefined;
  if (!isKind(kind)) fail(typeof kind === "string" ? "unknown-signal" : "invalid");
  const gate = SIGNAL_GATES[kind];
  let value: Record<string, unknown>;
  let targets: Target[];
  let subject: string | null = null;
  switch (kind) {
    case "cluster-check-failed":
    case "secret-may-be-exposed":
      value = plain(signal, [...COMMON], ["incidentId"]);
      targets = TRANSACTION_FEATURES.map((id): Target => ({ scope: "feature", id }));
      break;
    case "venue-program-changed":
      value = plain(signal, [...COMMON, "venue"], ["incidentId"]);
      targets = [{ scope: "venue", id: identifier(value.venue) }];
      break;
    case "ledger-chain-mismatch":
      value = plain(signal, [...COMMON, "token"], ["incidentId"]);
      targets = [{ scope: "token", id: identifier(value.token) }];
      break;
    case "unknown-outcome": {
      value = plain(signal, [...COMMON, "attemptId", "participant", "token", "venue"], ["incidentId"]);
      subject = "attempt " + identifier(value.attemptId);
      // Token and venue are checked but not paused: the participant is narrower.
      identifier(value.token);
      identifier(value.venue);
      targets = [{ scope: "participant", id: identifier(value.participant) }];
      break;
    }
    case "phishing-link-verified": {
      value = plain(signal, [...COMMON, "linkId", "participant", "token"], ["incidentId"]);
      subject = "link " + identifier(value.linkId);
      const poster = nullableIdentifier(value.participant);
      const page = nullableIdentifier(value.token);
      // The poster is narrower than the token page. A link with neither has nowhere to pause.
      if (poster !== null) targets = [{ scope: "participant", id: poster }];
      else if (page !== null) targets = [{ scope: "token", id: page }];
      else return fail("invalid");
      break;
    }
    case "open-s1":
      value = plain(signal, [...COMMON, "incidentId", "affected"]);
      targets = affectedTargets(value.affected);
      break;
  }
  const signalId = identifier(value.signalId);
  if (value.actor === "owner") fail("denied");
  if (value.actor !== "system" && value.actor !== "agent") fail("invalid");
  const incidentId = Object.hasOwn(value, "incidentId") ? identifier(value.incidentId) : null;
  targets.sort((a, b) => SCOPE_RANK[a.scope] - SCOPE_RANK[b.scope] || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return Object.freeze({ signalId, gate, actor: value.actor, incidentId, subject, targets: Object.freeze(targets) });
}

/** Length-prefixed, so no field can shift into another. Equal signals give equal text. */
function fingerprint(checked: Checked): string {
  const parts: (string | null)[] = [checked.gate, checked.actor, checked.incidentId, checked.subject];
  for (const target of checked.targets) parts.push(target.scope, target.id);
  return parts.map(part => part === null ? "n" : "s" + String(part.length) + ":" + part).join("|");
}

function pauseInput(checked: Checked, target: Target): PauseInput {
  // Defence in depth for I14: `check` already refuses it, and the registry refuses it too.
  if (target.scope === "feature" && !TRANSACTION_FEATURES.includes(target.id as PausableFeature)) fail("invalid");
  const reason = GATE_REASONS[checked.gate] + (checked.subject === null ? "" : " (" + checked.subject + ")");
  const base = { scope: target.scope, id: target.id, gate: checked.gate, actor: checked.actor, reason };
  return checked.incidentId === null ? base : { ...base, incidentId: checked.incidentId };
}

/**
 * Gate triggers over one pause chain. Pass the chain returned by `createAlphaPauses`;
 * only its `pause` and `head` are used. A signal that throws partway (for example a
 * clock failure) keeps the pauses and pages made so far and may be sent again.
 */
export function createAlphaGateTriggers(pauses: GatePauseSink): AlphaGateTriggers {
  if (pauses === null || typeof pauses !== "object" || typeof pauses.pause !== "function" ||
    typeof pauses.head !== "function") fail("invalid");
  // Bind once, so later changes to the caller's object cannot redirect calls.
  const pause = pauses.pause.bind(pauses);
  const head = pauses.head.bind(pauses);
  const pages: OwnerPage[] = [];
  const seen = new Map<string, { readonly fingerprint: string; readonly outcome: TriggerOutcome }>();

  return Object.freeze({
    trigger(signal: GateSignal): TriggerOutcome {
      const checked = check(signal);
      const print = fingerprint(checked);
      const replay = seen.get(checked.signalId);
      if (replay !== undefined) {
        if (replay.fingerprint !== print) fail("signal-conflict");
        return Object.freeze({ ...replay.outcome, pages: Object.freeze([]), replayed: true });
      }
      const held: PauseRecord[] = [];
      const paged: OwnerPage[] = [];
      for (const target of checked.targets) {
        const before = head();
        const record = pause(pauseInput(checked, target));
        held.push(record);
        // The registry returns the active record for a repeat and appends nothing.
        // So the chain head moves to this record only when the pause is new.
        if (before === head() || record.hash !== head() || record.previousHash !== before) continue;
        const page: OwnerPage = Object.freeze({
          kind: "owner-page", to: "owner", delivery: "recorded-only",
          gate: checked.gate, scope: record.scope, scopeId: record.id, pauseId: record.hash, at: record.at,
          signalId: checked.signalId, incidentId: checked.incidentId,
        });
        pages.push(page);
        paged.push(page);
      }
      const outcome: TriggerOutcome = Object.freeze({
        signalId: checked.signalId, gate: checked.gate, pauses: Object.freeze(held), pages: Object.freeze(paged), replayed: false,
      });
      seen.set(checked.signalId, { fingerprint: print, outcome });
      return outcome;
    },
    pages: () => Object.freeze(pages.slice()),
  });
}

/**
 * Alpha security gates G5-G11: map one detector signal to the smallest scoped pause
 * in the alpha pause chain (`pause-registry.ts`), plus one owner-page record per new pause.
 * A distinct detection that lands on an already active pause gets its own merged page,
 * so Charlie never lifts a pause without hearing of every event it stands for.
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
 * | G9   | unknown-outcome           | retry of that attempt                | none: execution holds the attempt  |
 * | G10  | phishing-link-verified    | the link (hidden at once)            | poster, else the token page        |
 * | G11  | open-s1                   | affected launches, trades or claims  | each named target; unknown = alpha |
 *
 * Proposal (open question for Charlie): the registry knows five scopes (participant, token,
 * venue, feature, alpha). It has no attempt, link, signing or token-plus-feature scope.
 * So G7, G8 and G10 pause the narrowest registry scope that contains the draft's target,
 * which is wider than the draft's wording. Hiding the link stays with moderation.
 * G9 writes no registry pause. Its narrowest scope, the participant, also blocks `access`,
 * and 8 Dec B2 lets the user place a new order after proof with fresh consent and no owner step.
 * The retry hold itself is execution's. `order-state.ts` refuses every other order for that payer
 * and destination while one is `unknown-pending-reconciliation`.
 * G9 records one attempt-hold page instead. A narrower registry scope is a later item.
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
  /** Detector-assigned id, copied into each page so Charlie can trace the detection. */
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

interface PageBase {
  readonly to: "owner";
  readonly delivery: "recorded-only";
  readonly gate: TriggerGate;
  readonly at: string;
  readonly signalId: string;
  readonly incidentId: string | null;
}
/** One record per new automatic pause. Recorded only: no external delivery. */
export interface OwnerPage extends PageBase {
  readonly kind: "owner-page";
  readonly scope: PauseScope;
  readonly scopeId: string;
  /** The `hash` of the pause record: the id an owner unpause names. */
  readonly pauseId: string;
  /** The pause record's time. */
  readonly at: string;
}
/**
 * A detection whose incident or subject differs from the active pause it lands on.
 * The registry keeps one pause per scope and gate, so this page is its only record.
 * Charlie checks it before he lifts `pauseId`. `at` is this module's clock time.
 */
export interface OwnerPageMerged extends PageBase {
  readonly kind: "owner-page-merged";
  readonly scope: PauseScope;
  readonly scopeId: string;
  /** The active pause this detection was merged into. */
  readonly pauseId: string;
  /** The attempt or link this detection names, or null. */
  readonly subject: string | null;
}
/** G9: execution holds the attempt (3.5); no registry pause. `at` is this module's clock time. */
export interface OwnerPageAttemptHold extends PageBase {
  readonly kind: "owner-page-attempt-hold";
  readonly gate: "G9";
  readonly attemptId: string;
  readonly participant: string;
  readonly token: string;
  readonly venue: string;
}
export type OwnerPageRecord = OwnerPage | OwnerPageMerged | OwnerPageAttemptHold;
export interface TriggerOutcome {
  readonly signalId: string;
  readonly gate: TriggerGate;
  /** Every pause that now holds this signal's scope, new or already active, narrowest first. Empty for G9. */
  readonly pauses: readonly PauseRecord[];
  /**
   * Pages this call recorded: one per new pause, one per distinct detection merged into an
   * active pause, and one G9 attempt-hold page. Empty for a true replay.
   */
  readonly pages: readonly OwnerPageRecord[];
}
/** The registry calls this module may make. It never receives or calls `unpause`. */
export type GatePauseSink = Pick<AlphaPauses, "pause" | "head">;

export interface AlphaGateTriggers {
  /**
   * Validates the signal, pauses its scope and records one page per new pause.
   * A replay while the pause is active adds no pause and no page (the registry returns
   * the active record). A different incident or subject on an active pause adds one merged
   * page, once. After an owner unpause, the same signal pauses and pages again:
   * a resend fails closed, and the new page shows Charlie that the detector still fires.
   */
  trigger(signal: GateSignal): TriggerOutcome;
  /** Every owner page in the order recorded, frozen. */
  pages(): readonly OwnerPageRecord[];
}

export type GateTriggerErrorCode = "invalid" | "unknown-signal" | "denied";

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
const GATE_REASONS: Readonly<Record<Exclude<TriggerGate, "G9">, string>> = Object.freeze({
  G5: "G5: the cluster check failed. All transaction building stops.",
  G6: "G6: venue program change detected on real read data. Venue unavailable until a reviewed decoder update.",
  G7: "G7: a secret or key may be exposed. Signing stops and the secret is replaced.",
  G8: "G8: ledger and chain records disagree for this launch. Claims stop until the records agree.",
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
  /** Narrowest first, no duplicates. Empty for G9. */
  readonly targets: readonly Target[];
  /** G9 only: the attempt execution holds. */
  readonly hold: { readonly attemptId: string; readonly participant: string; readonly token: string; readonly venue: string } | null;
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
  let hold: Checked["hold"] = null;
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
      // No registry pause: execution holds the attempt (see the header). One page names it.
      hold = Object.freeze({
        attemptId: identifier(value.attemptId), participant: identifier(value.participant),
        token: identifier(value.token), venue: identifier(value.venue),
      });
      targets = [];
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
  return Object.freeze({ signalId, gate, actor: value.actor, incidentId, subject, targets: Object.freeze(targets), hold });
}

function pauseInput(checked: Checked, target: Target): PauseInput {
  // Defence in depth for I14: `check` already refuses it, and the registry refuses it too.
  if (target.scope === "feature" && !TRANSACTION_FEATURES.includes(target.id as PausableFeature)) fail("invalid");
  if (checked.gate === "G9") fail("invalid");
  const reason = GATE_REASONS[checked.gate] + (checked.subject === null ? "" : " (" + checked.subject + ")");
  const base = { scope: target.scope, id: target.id, gate: checked.gate, actor: checked.actor, reason };
  return checked.incidentId === null ? base : { ...base, incidentId: checked.incidentId };
}

const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u;

/**
 * Gate triggers over one pause chain. Pass the chain returned by `createAlphaPauses`;
 * only its `pause` and `head` are used. `clock` returns an ISO time. It stamps merged
 * and attempt-hold pages; new-pause pages keep the pause record's time. A signal that
 * throws partway (for example a clock failure) keeps the pauses and pages made so far;
 * sending it again pauses the rest and pages only those.
 */
export function createAlphaGateTriggers(pauses: GatePauseSink, clock: () => string): AlphaGateTriggers {
  if (pauses === null || typeof pauses !== "object" || typeof pauses.pause !== "function" ||
    typeof pauses.head !== "function" || typeof clock !== "function") fail("invalid");
  const now = (): string => {
    const at: unknown = clock();
    if (typeof at !== "string" || !ISO_TIME.test(at) || Number.isNaN(Date.parse(at)) ||
      new Date(at).toISOString() !== at) fail("invalid");
    return at;
  };
  // Bind once, so later changes to the caller's object cannot redirect calls.
  const pause = pauses.pause.bind(pauses);
  const head = pauses.head.bind(pauses);
  // The only state: the page log. Deduplication rests on the registry's active pauses,
  // so no per-signal memory grows without bound.
  const pages: OwnerPageRecord[] = [];

  return Object.freeze({
    trigger(signal: GateSignal): TriggerOutcome {
      const checked = check(signal);
      const held: PauseRecord[] = [];
      const paged: OwnerPageRecord[] = [];
      const record = (page: OwnerPageRecord): void => {
        Object.freeze(page);
        pages.push(page);
        paged.push(page);
      };
      const common = { to: "owner", delivery: "recorded-only", signalId: checked.signalId, incidentId: checked.incidentId } as const;
      const hold = checked.hold;
      // One hold page per attempt: a replay of the same attempt finds it in the log.
      if (hold !== null && !pages.some(page => page.kind === "owner-page-attempt-hold" &&
        page.attemptId === hold.attemptId && page.participant === hold.participant)) {
        record({ kind: "owner-page-attempt-hold", gate: "G9", ...common, at: now(), ...hold });
      }
      for (const target of checked.targets) {
        const input = pauseInput(checked, target);
        const before = head();
        const pauseRecord = pause(input);
        held.push(pauseRecord);
        // For a repeat the registry returns the active pause. It may append a linked
        // `repeat` record, and that also moves the head. So the head moves to this
        // record only when the pause is new.
        if (before !== head() && pauseRecord.hash === head() && pauseRecord.previousHash === before) {
          record({
            kind: "owner-page", gate: checked.gate, scope: pauseRecord.scope, scopeId: pauseRecord.id,
            pauseId: pauseRecord.hash, ...common, at: pauseRecord.at,
          });
          continue;
        }
        // A repeat. Same incident and same subject: a true replay, nothing to tell.
        if (pauseRecord.incidentId === checked.incidentId && pauseRecord.reason === input.reason) continue;
        if (pages.some(page => page.kind === "owner-page-merged" && page.pauseId === pauseRecord.hash &&
          page.incidentId === checked.incidentId && page.subject === checked.subject)) continue;
        record({
          kind: "owner-page-merged", gate: checked.gate, scope: pauseRecord.scope, scopeId: pauseRecord.id,
          pauseId: pauseRecord.hash, subject: checked.subject, ...common, at: now(),
        });
      }
      return Object.freeze({
        signalId: checked.signalId, gate: checked.gate, pauses: Object.freeze(held), pages: Object.freeze(paged),
      });
    },
    pages: () => Object.freeze(pages.slice()),
  });
}

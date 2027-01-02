import { translate, type Locale } from "@bark/i18n";
import { createHash } from "node:crypto";
import type { LifecycleEvent, LifecycleEventType, LoggedLifecycleEvent } from "@bark/lifecycle";
import { lifecycleNotificationEvent, type ProjectAudience } from "./sources.js";
import type { LifecycleAlertKind, NotificationCategory, NotificationEvent } from "./types.js";

export { LIFECYCLE_ALERT_KINDS, type LifecycleAlertKind } from "./types.js";

/**
 * Creator lifecycle alerts L1-L3 (alerts SPEC 1.1, 2.4, 3.1 and section 5 "L1-L3").
 *
 * This wraps lifecycleNotificationEvent in sources.ts and does not change it. That adapter still
 * validates the log record and the host audience. It still turns every accepted record into the
 * neutral notice. This module names the alert kind of each record. It also narrows the recipients
 * to the launch creator.
 *
 * - L2 "Launch graduated" needs an observed `finalized` on the step's own finality evidence
 *   (SPEC H1). Confirmation, the event type, the log record or a timer never counts as finality
 *   (packages/lifecycle/src/states.ts, LifecycleStepRecord.finality). Unknown, unavailable or
 *   malformed finality gives the neutral L1 instead (SPEC 5 L1-L3 #2).
 * - L3 "Launch needs review" tells the creator not to retry. Its only next steps are review
 *   actions, never authority to start or repeat an effect (states.ts, REVIEW_ACTIONS).
 * - Creator only (proposal). Alerts SPEC question Q2 is still open for Charlie: who hears about a
 *   launch's graduation or migration? This builds its recommended option (a), the creator only,
 *   for the private alpha. A holder, follower or wallet is never matched. That keeps the 6 Dec #14
 *   deferral of wallet-following.
 *
 * No amount, receipt, evidence reference, stage value or chain time goes into an alert. The time
 * is the log clock, as for the neutral notice. A host gives lifecycleAlertNotificationEvent to
 * NotificationEngine.ingest, in place of the neutral notice. Each kind has its own repeat window
 * there (SPEC D5). An earlier stage notice never hides a graduation or a review.
 */

export type LifecycleAlertCategory = Extract<NotificationCategory, "lifecycle">;

/** A creator lifecycle alert. As with OrderNotificationEvent, `kind` is the alert kind; the
 * engine category is `category`. */
export interface LifecycleAlertEvent {
  readonly synthetic: true;
  /** "lifecycle:" plus a sha256 of (log record ID, alert kind). */
  readonly eventId: string;
  readonly category: LifecycleAlertCategory;
  readonly kind: LifecycleAlertKind;
  /** The launch ID the log record names. */
  readonly subjectId: string;
  /** Exactly the launch creator, and only when the host's audience also names them. */
  readonly recipientIds: readonly [string];
  /** Integer Unix seconds from the log record's recordedAt, never chain or retry time. */
  readonly observedAt: number;
}

/** Trusted host binding: the creator of this launch, from the project record
 * (packages/project Project.creatorId). Never derived from a wallet, a holder list, a subscriber
 * or a request body. */
export interface LaunchCreatorBinding {
  readonly synthetic: true;
  readonly launchId: string;
  readonly creatorId: string;
}

export type LifecycleAlertCopy = Readonly<Record<LifecycleAlertKind, { readonly title: string; readonly body: string }>>;
function alertCopy(locale: Locale): LifecycleAlertCopy {
  return Object.freeze({
    "launch-stage-recorded": Object.freeze({
      title: translate("notification.launch-stage-recorded.title", {}, locale),
      body: translate("notification.launch-stage-recorded.body", {}, locale),
    }),
    "launch-graduated": Object.freeze({
      title: translate("notification.launch-graduated.title", {}, locale),
      body: translate("notification.launch-graduated.body", {}, locale),
    }),
    "launch-needs-review": Object.freeze({
      title: translate("notification.launch-needs-review.title", {}, locale),
      body: translate("notification.launch-needs-review.body", {}, locale),
    }),
  });
}
/** Fixed English copy from alerts SPEC 3.1, word for word, with no inserted values. L1 keeps
 * today's neutral body. */
export const LIFECYCLE_ALERT_COPY = alertCopy("en");
/** The Swedish draft of the same copy. It still needs human review (SPEC 3.1). */
export const SWEDISH_LIFECYCLE_ALERT_COPY = alertCopy("sv");

/** SPEC 2.4, one row per lifecycle event type. It is keyed by every type. A new type in
 * @bark/lifecycle fails to compile here until its alert is chosen. */
const RULES: Readonly<Record<LifecycleEventType, "stage" | "graduation" | "review" | "none">> = Object.freeze({
  "validation-recorded": "none",
  "funding-started": "none",
  "publication-observed": "stage",
  "curve-trading-observed": "stage",
  "graduation-pending-observed": "stage",
  "migration-started": "stage",
  "graduation-observed": "graduation",
  "direct-pool-observed": "graduation",
  "incomplete-recorded": "review",
  "creator-departure-recorded": "none",
  "failure-recorded": "review",
  "reconciliation-required": "review",
});

const text = (value: unknown): boolean => typeof value === "string" && value.length > 0;

/** True only for observed `finalized` finality with a source reference. */
function finalityObserved(event: LifecycleEvent): boolean {
  const step: unknown = event.step;
  if (step === null || typeof step !== "object") return false;
  const finality: unknown = (step as { readonly finality?: unknown }).finality;
  if (finality === null || typeof finality !== "object") return false;
  const { status, value, evidence } = finality as { readonly status?: unknown; readonly value?: unknown; readonly evidence?: unknown };
  if (status !== "observed" || value !== "finalized" || evidence === null || typeof evidence !== "object") return false;
  const reference = evidence as { readonly id?: unknown; readonly source?: unknown; readonly observedAt?: unknown };
  return text(reference.id) && text(reference.source) && text(reference.observedAt);
}

/** The alert kind SPEC 2.4 gives this lifecycle event, or null for no alert. Any type it does
 * not list (validation, funding, creator departure, an unknown or forged type) gives null. */
export function lifecycleAlertKind(event: LifecycleEvent): LifecycleAlertKind | null {
  if (event === null || typeof event !== "object") return null;
  const { type } = event;
  if (typeof type !== "string" || !Object.hasOwn(RULES, type)) return null;
  switch (RULES[type]) {
    case "stage": return "launch-stage-recorded";
    case "graduation": return finalityObserved(event) ? "launch-graduated" : "launch-stage-recorded";
    case "review": return "launch-needs-review";
    default: return null;
  }
}

/**
 * The creator's alert for one accepted lifecycle log record, or null. The record and audience
 * must pass lifecycleNotificationEvent unchanged. The creator binding must name the record's
 * launch, and the host's audience must name the creator. Every other recipient in the audience
 * (a holder, a follower, anyone) is dropped. At most one person gets the alert.
 */
export function lifecycleAlertEvent(record: LoggedLifecycleEvent, audience: ProjectAudience,
  creator: LaunchCreatorBinding): LifecycleAlertEvent | null {
  const neutral = lifecycleNotificationEvent(record, audience);
  if (neutral === null || !creator) return null;
  // One read per field: the person who was checked is the person who is told.
  const { synthetic, launchId, creatorId } = creator;
  if (synthetic !== true || launchId !== neutral.subjectId || typeof creatorId !== "string" ||
      !neutral.recipientIds.includes(creatorId)) return null;
  const kind = lifecycleAlertKind(record.event);
  if (kind === null) return null;
  const digest = createHash("sha256").update(JSON.stringify([record.id, kind])).digest("hex");
  return Object.freeze({
    synthetic: true, eventId: "lifecycle:" + digest, category: "lifecycle", kind, subjectId: neutral.subjectId,
    recipientIds: Object.freeze([creatorId] as [string]), observedAt: neutral.observedAt,
  });
}

/** The same alert as NotificationEngine.ingest takes it. There `kind` is the category and `alert`
 * the alert kind. The arguments, the refusals and the event ID are those of lifecycleAlertEvent.
 * One kind differs. SPEC 2.4 gives a final direct pool L2, but that launch is `direct-pool-created`
 * and never `graduated` (packages/lifecycle/src/table.ts). Its creator gets the neutral L1. */
export function lifecycleAlertNotificationEvent(record: LoggedLifecycleEvent, audience: ProjectAudience,
  creator: LaunchCreatorBinding): NotificationEvent | null {
  const event = lifecycleAlertEvent(record, audience, creator);
  if (event === null) return null;
  const { synthetic, eventId, category, kind, subjectId, recipientIds, observedAt } = event;
  const alert = kind === "launch-graduated" && record.event.type !== "graduation-observed" ? "launch-stage-recorded" : kind;
  return Object.freeze({ synthetic, eventId, kind: category, alert, subjectId, recipientIds, observedAt });
}

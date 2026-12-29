import { requireReconCompliance } from "@bark/compliance";
import { createHash } from "node:crypto";
import { assertFixtureEvent, type FixtureEvent } from "@bark/projection";
import { LIFECYCLE_EVENT_TYPES, lifecycleEventId, type LoggedLifecycleEvent } from "@bark/lifecycle";
import type { Case, CaseEntry } from "@bark/support";
import { validateAbuseAssessment } from "@bark/community";
import type { SocialRecord, SocialModerationRecord, SocialModerationAction, Appeal } from "@bark/community";
import type { ClaimFact } from "@bark/ledger";
import type { NotificationEvent } from "./types.js";

/** Trusted synthetic host binding. The host must resolve CURRENT view permission
 * (including blocks, moderation and privacy) for each recipient and the exact
 * source observation. Never supplied by a notification subscriber or HTTP body.
 * A fixture marker is not production identity, permission or consent evidence.
 * TODO(frontier: F14) Q05/Q02: approved processing, audience and revocation policy.
 */
export interface SourceAudience {
  readonly synthetic: true;
  readonly sourceEventId: string;
  readonly recipientIds: readonly string[];
}

export interface ProjectAudience extends SourceAudience {
  readonly projectId: string;
}

export interface ProjectionAudience extends ProjectAudience {
  readonly chain: string;
}

export interface ClaimAudience extends ProjectAudience {
  readonly beneficiaryId: string;
}

export interface SupportAudience extends SourceAudience {
  readonly caseId: string;
  readonly subjectId: string;
}

const validId = (value: unknown): value is string => typeof value === "string" &&
  /^[A-Za-z0-9][A-Za-z0-9:._-]{0,199}$/.test(value);
const sourceId = (value: unknown): value is string => typeof value === "string" && value.length > 0 &&
  value.length <= 1024 && Buffer.from(value, "utf8").toString("utf8") === value;
/** A journal record can lack a nested part. That is no notice, never a crash. */
const isObject = (value: unknown): boolean => typeof value === "object" && value !== null;
/** Post visibilities that can reach another person. Private, missing and unknown values notify nobody. */
const SHARED_VISIBILITIES: readonly unknown[] = ["public", "followers", "friends"];
const validTime = (value: unknown): value is number => typeof value === "number" &&
  Number.isSafeInteger(value) && value >= 0 && Number.isFinite(new Date(value * 1000).getTime());

function timestamp(value: string): number {
  // Log/repository timestamps are already validated at acceptance; do not
  // substitute ingest time if absent or unparseable on a detached read.
  if (typeof value !== "string") return NaN;
  const parts = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.exec(value);
  if (!parts) return NaN;
  const [, y, m, d, h] = parts;
  const year = Number(y), month = Number(m), day = Number(d);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (month < 1 || month > 12 || day < 1 || day > days[month - 1] || Number(h) > 23) return NaN;
  return Math.floor(Date.parse(value) / 1000);
}

function event(
  namespace: string, identity: readonly string[], sourceEventId: string, kind: NotificationEvent["kind"],
  subjectId: string, observedAt: number, audience: SourceAudience, allow: (recipientId: string) => boolean = () => true,
): NotificationEvent | null {
  if (!audience || audience.synthetic !== true || !sourceId(sourceEventId) || audience.sourceEventId !== sourceEventId ||
      !identity.every(sourceId) ||
      !validId(subjectId) || !validTime(observedAt) || !Array.isArray(audience.recipientIds) ||
      !Array.from(audience.recipientIds).every(validId)) return null;
  // Source normalization is independently callable. Do not issue even a
  // synthetic audience-bound promotional observation outside the test lane.
  if (kind === "launch") requireReconCompliance("promotion");
  if (kind === "social") requireReconCompliance("publication");
  const recipientIds = [...new Set(audience.recipientIds.filter(allow))].sort();
  if (recipientIds.length === 0) return null;
  // Stable, source-separated occurrence identity. No source body, raw evidence
  // reference, amount, actor content, moderation reason or destination is retained.
  return {
    synthetic: true, eventId: namespace + ":" + createHash("sha256").update(JSON.stringify(identity)).digest("hex"),
    kind, subjectId, observedAt, recipientIds,
  };
}

/** Synthetic, finalized fixture launch/stage observations only. Never infer a
 * launch from a trade, a wallet, pool existence or migration instruction.
 * The canonical occurrence (not arrival/commitment) and block timestamp anchor replay.
 * Wallet notices use the separate conditional tracking adapter; this source
 * never matches by wallet or holder identity (TODO(Q14): release scope).
 */
export function projectionNotificationEvent(record: FixtureEvent, audience: ProjectionAudience): NotificationEvent | null {
  try { assertFixtureEvent(record); } catch { return null; }
  if (record.commitment !== "finalized" || !audience || audience.projectId !== record.projectId ||
      audience.chain !== record.chain) return null;
  if (record.payload.type !== "launch" && record.payload.type !== "stage") return null;
  return event("projection", [record.chain, record.signature, record.source, record.kind, String(record.index)],
    record.id, record.payload.type === "launch" ? "launch" : "lifecycle",
    record.projectId, record.blockTime, audience);
}

/** An accepted log record signals a status-record update only, not a proved or
 * completed lifecycle effect. Financial fields of the step are not read. */
export function lifecycleNotificationEvent(record: LoggedLifecycleEvent, audience: ProjectAudience): NotificationEvent | null {
  if (!record?.event || record.event.synthetic !== true ||
      !LIFECYCLE_EVENT_TYPES.includes(record.event.type) || !sourceId(record.event.idempotencyKey) ||
      !validId(record.event.launchId) || record.id !== lifecycleEventId(record.event) ||
      !audience || audience.projectId !== record.event.launchId) return null;
  return event("lifecycle", [record.id], record.id, "lifecycle", record.event.launchId, timestamp(record.recordedAt), audience);
}

/** Claim query facts (recorded journal/receipt observations). These record
 * presence only, NOT claim availability or an authoritative status computation.
 * An unknown
 * beneficiary, absent evidence or different bound project/beneficiary never
 * triggers a notification. No entitlement, eligibility or amounts inferred. */
export function claimNotificationEvent(record: ClaimFact, audience: ClaimAudience): NotificationEvent | null {
  if (!record || record.synthetic !== true || record.evidence?.status !== "observed" ||
      !audience || record.projectId !== audience.projectId) return null;
  let beneficiary: string | undefined;
  if (record.kind === "claimReceipt") beneficiary = record.beneficiaryId;
  else if (record.kind === "journalEntry" && record.beneficiary?.status === "observed") beneficiary = record.beneficiary.value;
  if (!validId(beneficiary) || beneficiary !== audience.beneficiaryId) return null;
  return event("claims", [record.projectId, record.kind, record.id], record.id, "claims",
    record.projectId, timestamp(record.recordedAt), audience);
}

/** The trusted host supplies the validated case snapshot with the bound subject.
 * Only explicit status changes and staff responses produce a neutral notice.
 * Internal notes, payment/compensation records and notification intents are not
 * automatically publishable merely because they exist in the support journal.
 */
export function supportNotificationEvent(record: CaseEntry, snapshot: Pick<Case, "id" | "subjectId">, audience: SupportAudience): NotificationEvent | null {
  if (!record || record.synthetic !== true || !snapshot || !audience ||
      record.caseId !== snapshot.id || snapshot.id !== audience.caseId || snapshot.subjectId !== audience.subjectId ||
      (record.type !== "status-changed" && record.type !== "response-recorded") ||
      record.role === "requester") return null;
  return event("support", [record.caseId, record.id], record.id, "support",
    record.caseId, timestamp(record.at), audience, recipient => recipient !== record.actorId);
}

/** Trusted synthetic social journal observation. The bound audience has already
 * passed the host's current visibility check. Never notify on profile data,
 * wallet sharing, mute/block feedback or friendship revocation. */
export function socialNotificationEvent(record: SocialRecord, audience: SourceAudience): NotificationEvent | null {
  if (!isObject(record)) return null;
  switch (record.kind) {
    case "post":
      if (!isObject(record.post)) return null;
      // Heuristic-held content is pending review, even if a stale host
      // audience still names recipients. No notice is fabricated.
      if (Object.hasOwn(record, "abuse")) {
        try { validateAbuseAssessment(record.abuse); } catch { return null; }
        if (record.abuse.reasons.length) return null;
      }
      // Do not enumerate followers or infer the audience from a public visibility label.
      return event("social", [record.id], record.id, "social", record.post.authorId, record.at, audience,
        recipient => recipient !== record.post.authorId && SHARED_VISIBILITIES.includes(record.post.visibility));
    case "follow":
      if (!isObject(record.follow) || record.follow.enabled !== true) return null;
      return event("social", [record.id], record.id, "social", record.follow.followerId, record.at, audience,
        recipient => recipient === record.follow.targetId && recipient !== record.follow.followerId);
    case "friendship":
      if (record.action !== "request" && record.action !== "accept") return null;
      return event("social", [record.id], record.id, "social", record.actorId, record.at, audience,
        recipient => recipient === record.targetId && recipient !== record.actorId);
    default: return null;
  }
}

/** Only the affected principal, never the reporter, moderator or public audience.
 * Reversals/appeal decisions include the already-validated journal associations
 * because those events alone do not name the affected user. Reasons and outcomes
 * are not copied into the notice. */
export function moderationNotificationEvent(
  record: SocialModerationRecord, audience: SourceAudience,
  association?: { readonly action: SocialModerationAction; readonly appeal?: Appeal },
): NotificationEvent | null {
  if (!isObject(record)) return null;
  let action: SocialModerationAction | undefined;
  let at: number;
  switch (record.kind) {
    case "moderation":
      action = record.action;
      if (!isObject(action) || record.id !== action.id) return null;
      at = action.createdAt;
      break;
    case "reversal":
      action = association?.action;
      if (!isObject(record.reversal) || !action || action.id !== record.actionId) return null;
      at = record.reversal.createdAt;
      break;
    case "appeal-decision": {
      action = association?.action;
      const appeal = association?.appeal;
      if (!isObject(record.decision) || !action || !appeal || appeal.id !== record.appealId || appeal.actionId !== action.id ||
          appeal.appellantId !== action.affectedId) return null;
      at = record.decision.createdAt;
      break;
    }
    default: return null;
  }
  // Without a known actor, nobody can rule out that the actor is the recipient.
  if (!sourceId(action.actorId)) return null;
  return event("moderation", [record.id], record.id, "moderation", action.id, at, audience,
    recipient => recipient === action.affectedId && recipient !== action.actorId);
}

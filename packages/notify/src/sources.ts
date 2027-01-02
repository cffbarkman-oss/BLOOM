import { requireReconCompliance } from "@bark/compliance";
import { createHash } from "node:crypto";
import { assertFixtureEvent, type FixtureEvent } from "@bark/projection";
import { LIFECYCLE_EVENT_TYPES, lifecycleEventId, type LoggedLifecycleEvent } from "@bark/lifecycle";
import type { Case, CaseEntry } from "@bark/support";
import { validateAbuseAssessment } from "@bark/community";
import type { SocialRecord, SocialModerationRecord, SocialModerationAction, Appeal } from "@bark/community";
import type { ClaimFact } from "@bark/ledger";
import { listValues } from "./preferences.js";
import type { NotificationEvent, NotificationIntake } from "./types.js";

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

/** An event of socialNotificationEvent. The mark tells the engine which notices count for the friend request limit. */
export interface SocialNotificationEvent extends NotificationEvent {
  readonly friendRequest?: true;
}

export interface SocialNotificationIntake extends NotificationIntake {
  /** How many of `unnoticed` were friend requests over the host's limit. Left out if none were. */
  readonly limited?: number;
}

/** How many friend requests of one person may give the same recipient a notice.
 * No period of windowSeconds holds more of them, in whatever order they arrive.
 * The times are those of the requests, not of their delivery. */
export interface FriendRequestLimit {
  readonly maxNotices: number;
  /** At most the retention period, since older requests are forgotten. */
  readonly windowSeconds: number;
}

/** What the trusted host decides about social notices. */
export interface SocialNoticeRules {
  /** Whether this reader may see the content behind this notice now: the post, for a
   * post notice. Asked on every read. Only `true` lists the notice. `eventId` is the
   * socialNotificationId of the journal record. The lookup answers for every social
   * notice, also for follows and friend requests. For an author's own post it is `true`. */
  readonly canSee?: (userId: string, eventId: string) => boolean;
  readonly friendRequests?: FriendRequestLimit;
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

/** Stable, source-separated occurrence identity. */
const occurrenceId = (namespace: string, identity: readonly string[]): string =>
  namespace + ":" + createHash("sha256").update(JSON.stringify(identity)).digest("hex");

/** The event ID of the notice for one social journal record. With it a host finds
 * the post behind a notice, also behind one from a saved copy. */
export function socialNotificationId(recordId: string): string {
  if (!sourceId(recordId)) throw new Error("Invalid social record identifier");
  return occurrenceId("social", [recordId]);
}

function event(
  namespace: string, identity: readonly string[], sourceEventId: string, kind: NotificationEvent["kind"],
  subjectId: string, observedAt: number, audience: SourceAudience, allow: (recipientId: string) => boolean = () => true,
): NotificationEvent | null {
  if (!audience || audience.synthetic !== true || !sourceId(sourceEventId) || audience.sourceEventId !== sourceEventId ||
      !identity.every(sourceId) || !validId(subjectId) || !validTime(observedAt)) return null;
  const named = listValues(audience.recipientIds);
  const valid = named?.filter(validId);
  if (!named || !valid) return null;
  // A social audience leaves out a bad ID and counts it. Any other audience is void.
  const skipped = named.length - valid.length;
  if (skipped > 0 && kind !== "social") return null;
  // Source normalization is independently callable. Do not issue even a
  // synthetic audience-bound promotional observation outside the test lane.
  if (kind === "launch") requireReconCompliance("promotion");
  if (kind === "social") requireReconCompliance("publication");
  const recipientIds = [...new Set(valid.filter(allow))].sort();
  // With only bad IDs the event still goes out, for nobody, so their count is not lost.
  if (recipientIds.length === 0 && skipped === 0) return null;
  // The event retains no source body, raw evidence reference, amount, actor
  // content, moderation reason or destination.
  return {
    synthetic: true, eventId: occurrenceId(namespace, identity),
    kind, subjectId, observedAt, recipientIds, ...(skipped > 0 ? { skippedRecipients: skipped } : {}),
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

/** `shared`: whether anyone but the author could see this version. Null if the entry does not tell. */
interface PostVersion { readonly postId: string; readonly authorId: string; readonly revision: number; readonly shared: boolean | null }
/** The post version in one journal entry, each field read once. Null if there is
 * none. With `later`, also null if it is no earlier version of that post. */
function postVersion(entry: unknown, later?: PostVersion): PostVersion | null {
  if (!isObject(entry)) return null;
  const { kind, post } = entry as Extract<SocialRecord, { kind: "post" }>;
  if (kind !== "post" || !isObject(post)) return null;
  const { id: postId, authorId, revision, visibility } = post;
  if (!sourceId(postId) || !Number.isSafeInteger(revision) || revision < 1 ||
      (later && (postId !== later.postId || revision >= later.revision))) return null;
  let shared = SHARED_VISIBILITIES.includes(visibility) ? true : visibility === "private" ? false : null;
  // Heuristic-held content is pending review, even if a stale host
  // audience still names recipients. No notice is fabricated.
  if (Object.hasOwn(entry as object, "abuse")) {
    try {
      const assessment: unknown = structuredClone((entry as { abuse?: unknown }).abuse);
      validateAbuseAssessment(assessment);
      if (assessment.reasons.length) shared = false;
    } catch { shared = null; }
  }
  return { postId, authorId, revision, shared };
}

/** An edit is news only if no earlier version was shared. A version missing from
 * the journal may have been. Then this throws, since a null would hide a lost notice. */
function isFirstShared(version: PostVersion, journal: readonly SocialRecord[]): boolean {
  const unshared = new Set<number>();
  for (const entry of version.revision > 1 ? listValues(journal) ?? [] : []) {
    const earlier = postVersion(entry, version);
    if (earlier?.shared) return false;
    if (earlier?.shared === false) unshared.add(earlier.revision);
  }
  if (unshared.size !== version.revision - 1) throw new Error("A shared post edit needs all earlier versions of the post");
  return true;
}

/** Trusted synthetic social journal observation. The bound audience has already
 * passed the host's current visibility check. Never notify on profile data,
 * wallet sharing, mute/block feedback or friendship revocation.
 * A post gives one notice, on its first shared version, in whatever order its
 * records arrive. For an edit, `journal` must hold every earlier version of
 * it. A host can pass its whole social journal. The subject is the actor.
 * A friend request carries a mark, so the engine can limit repeated ones. */
export function socialNotificationEvent(record: SocialRecord, audience: SourceAudience,
  journal: readonly SocialRecord[] = []): SocialNotificationEvent | null {
  if (!isObject(record)) return null;
  switch (record.kind) {
    case "post": {
      const { id, at } = record;
      const version = postVersion(record);
      if (!version?.shared || !isFirstShared(version, journal)) return null;
      // Do not enumerate followers or infer the audience from a public visibility label.
      return event("social", [id], id, "social", version.authorId, at, audience, recipient => recipient !== version.authorId);
    }
    case "follow":
      if (!isObject(record.follow) || record.follow.enabled !== true) return null;
      return event("social", [record.id], record.id, "social", record.follow.followerId, record.at, audience,
        recipient => recipient === record.follow.targetId && recipient !== record.follow.followerId);
    case "friendship": {
      const { action } = record;
      if (action !== "request" && action !== "accept") return null;
      const notice = event("social", [record.id], record.id, "social", record.actorId, record.at, audience,
        recipient => recipient === record.targetId && recipient !== record.actorId);
      return notice && action === "request" ? { ...notice, friendRequest: true } : notice;
    }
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

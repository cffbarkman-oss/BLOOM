import { createHash } from "node:crypto";
import { requireReconCompliance } from "@bark/compliance";
import { CreatorContent, CreatorContentError } from "./creator-content.js";
import { ModerationWorkspace } from "./moderation-workspace.js";
import { conservativeContentDecision } from "./policy.js";
import { sanitize } from "./sanitize.js";

export interface AnnouncementEditInput {
  readonly expectedVersion: number;
  readonly text: string;
  /** Unix seconds; null means a private unscheduled draft. */
  readonly publishAt: number | null;
}
export interface AnnouncementPublishInput { readonly expectedVersion: number }
export interface AnnouncementRevision {
  readonly version: number;
  readonly createdAt: number;
  readonly text: string;
  readonly publishAt: number | null;
}
export interface AnnouncementPublication {
  readonly version: number;
  readonly publishedAt: number;
}
export interface AnnouncementSnapshot {
  readonly synthetic: true;
  readonly projectId: string;
  readonly announcementId: string;
  readonly moderationTargetId: string;
  readonly status: "draft" | "scheduled" | "due" | "held" | "published-local";
  /** Structural admission only; no verified safety, identity or publication approval. For an
   * announcement that a publisher made public: can readers see it now? */
  readonly admission: "allow" | "hold" | "deny" | "unavailable";
  readonly revisions: readonly AnnouncementRevision[];
  /** Historic private local marker, not a delivery receipt. Without a publisher nothing public exists. */
  readonly publication: AnnouncementPublication | null;
}
/** The receipt of a cancellation. It is no snapshot: the announcement has no text, no time and no
 * place any more. It is about this private schedule: a public post that is known refuses it, but one
 * from an earlier process stays unknown while the publisher cannot read its journal. */
export interface AnnouncementCancellation {
  readonly synthetic: true;
  readonly projectId: string;
  readonly announcementId: string;
  readonly status: "cancelled";
  /** The latest version at that time. */
  readonly version: number;
  readonly cancelledAt: number;
}
/** A new announcement was refused and not stored. The reason is the limit that it met:
 * - "owner-share": this owner uses all places of one owner. Cancelling one of them frees a place.
 * - "all-places": all owners together use every place. Any cancellation frees one.
 * - "owner-history" and "all-history": too many cancellations are remembered, for this owner or for
 *   all. Another cancellation does not help. Announcements that are already stored work as before. */
export class AnnouncementCapacityError extends CreatorContentError {
  constructor(readonly reason: "owner-share" | "all-places" | "owner-history" | "all-history") { super("unavailable"); }
}
/** Puts due announcements in the community journal that public queries read. The one from
 * gateLaunchAnnouncements checks the creator, the token and moderation. */
export interface AnnouncementPublisher {
  /** The id of the public post, the same before and after it exists. Moderation targets this id. */
  postId(principalId: string, projectId: string, announcementId: string): string;
  /** May this text be published now? Writes nothing. "unavailable" when it cannot tell, which
   * includes a journal that it cannot read. */
  admission(principalId: string, projectId: string, announcementId: string, text: string): AnnouncementSnapshot["admission"];
  /** Can readers see the published post now? "unavailable" when there is no such post or when it
   * cannot tell. */
  visibility(postId: string): AnnouncementSnapshot["admission"];
  /** Checks again, then writes the post and returns its time. A repeat adds nothing and returns that
   * same time. Throws CreatorContentError when it refuses or when the outcome is unknown. The codes
   * "denied" and "conflict" are refusals that wrote no post. Any other error can come after the write. */
  publish(principalId: string, projectId: string, announcementId: string, text: string): number;
}
export interface AnnouncementSchedulerOptions {
  readonly synthetic: true;
  readonly content: CreatorContent;
  readonly clock: () => number;
  readonly moderation?: ModerationWorkspace;
  readonly publisher?: AnnouncementPublisher;
  /** How many of the 512 places one owner can use, across all of that owner's projects: a whole
   * number from 1 to 511, so nobody can take them all. Without it the share is 64. */
  readonly ownerShare?: number;
}

interface RecordState {
  readonly owner: string;
  readonly revisions: readonly AnnouncementRevision[];
  readonly publication: AnnouncementPublication | null;
  /** A publication attempt failed in a way that can leave a public post behind. */
  readonly publicationUnknown: boolean;
}
/** What stays of a cancelled announcement. It holds no text. */
interface CancelledState {
  readonly owner: string;
  readonly version: number;
  readonly cancelledAt: number;
}

/** Places for announcements. Only a cancellation frees one; a published announcement keeps its place. */
const MAX_ANNOUNCEMENTS = 512;
/** Proposed value, for a host that names no share. */
const DEFAULT_OWNER_SHARE = 64;
const MAX_REVISIONS = 32;
/** The most retry records that one announcement needs: one for each revision, then one for its
 * publication or its cancellation. */
const RETRIES_EACH = MAX_REVISIONS + 1;
/** Proposed value. Retry records for each place. A cancelled announcement leaves its own behind, so
 * there is room for twice what the places need. */
const RETRIES_PER_PLACE = 2 * RETRIES_EACH;
const MAX_RETRIES = MAX_ANNOUNCEMENTS * RETRIES_PER_PLACE;
const MAX_TEXT = 4000;

function fail(code: CreatorContentError["code"]): never { throw new CreatorContentError(code); }
function shape(input: unknown, fields: readonly string[]): Record<string, unknown> {
  if (!input || typeof input !== "object" || ![Object.prototype, null].includes(Object.getPrototypeOf(input)) ||
      Reflect.ownKeys(input).length !== fields.length ||
      !fields.every(field => {
        const d = Object.getOwnPropertyDescriptor(input, field);
        return d?.enumerable && "value" in d;
      })) fail("invalid");
  return input as Record<string, unknown>;
}
function identifier(id: unknown): asserts id is string {
  if (typeof id !== "string" || !/^[A-Za-z0-9][A-Za-z0-9:._-]{0,255}$/.test(id)) fail("invalid");
}
function natural(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && !Object.is(value, -0);
}
function editInput(input: unknown): AnnouncementEditInput {
  const body = shape(input, ["expectedVersion", "text", "publishAt"]);
  if (!natural(body.expectedVersion) || typeof body.text !== "string" || body.text.length > MAX_TEXT ||
      (body.publishAt !== null && !natural(body.publishAt))) fail("invalid");
  try {
    if (!body.text.trim() || !sanitize(body.text).some(node => node.text.trim())) fail("invalid");
  } catch { fail("invalid"); }
  return { expectedVersion: body.expectedVersion, text: body.text, publishAt: body.publishAt };
}
function publishInput(input: unknown): AnnouncementPublishInput {
  const body = shape(input, ["expectedVersion"]);
  if (!natural(body.expectedVersion) || body.expectedVersion === 0) fail("invalid");
  return { expectedVersion: body.expectedVersion };
}
function digest(parts: readonly unknown[]): string {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

/** Stable separate target namespace for the host's prompt-66 moderation target
 * resolver. This is not the id of a post in the existing community feed. */
export function announcementModerationTargetId(projectId: string, announcementId: string): string {
  identifier(projectId); identifier(announcementId);
  return "creator-announcement-" + digest([projectId, announcementId]);
}

/** Synthetic, synchronous, single-writer local history. No timers, external
 * publishers, real-media access or launch effects. Nothing here is public
 * unless a configured publisher adds it to the community journal. */
export class AnnouncementScheduler {
  private readonly records = new Map<string, RecordState>();
  /** Cancelled ids stay known, so a late copy of an earlier request cannot bring one back. */
  private readonly cancelled = new Map<string, CancelledState>();
  private readonly retries = new Map<string, string>();
  private readonly clock: () => number;
  private observedAt = 0;
  readonly content: CreatorContent;
  readonly moderation: ModerationWorkspace | undefined;
  private readonly publisher: AnnouncementPublisher | undefined;
  /** How many places one owner can use here. */
  readonly ownerShare: number;

  constructor(options: AnnouncementSchedulerOptions) {
    // TODO(frontier: F14): public creator communications, data handling and retention need approved Q05 scope.
    if (options.synthetic !== true || !(options.content instanceof CreatorContent) ||
        typeof options.clock !== "function" ||
        (options.moderation !== undefined && !(options.moderation instanceof ModerationWorkspace))) fail("unavailable");
    const { ownerShare = DEFAULT_OWNER_SHARE } = options;
    if (!natural(ownerShare) || ownerShare < 1 || ownerShare >= MAX_ANNOUNCEMENTS) fail("unavailable");
    this.ownerShare = ownerShare;
    this.content = options.content;
    this.moderation = options.moderation;
    this.publisher = options.publisher;
    this.clock = options.clock;
  }

  private now(): number {
    let now: number;
    try { now = this.clock(); } catch { return fail("unavailable"); }
    if (!natural(now) || now < this.observedAt) fail("unavailable");
    this.observedAt = now;
    return now;
  }

  private lookup(principalId: string, projectId: string, announcementId: string) {
    this.content.assertOwner(principalId, projectId);
    const targetId = announcementModerationTargetId(projectId, announcementId);
    const state = this.records.get(targetId), cancelled = this.cancelled.get(targetId);
    // No automatic transfer of private histories on a host binding change.
    const holder = state ?? cancelled;
    if (holder !== undefined && holder.owner !== principalId) fail("denied");
    return { targetId, state, cancelled };
  }

  /** Refuses a new announcement when it meets a limit. A stored announcement reserves every retry
   * record that it can still need. So none of these limits ever stops an edit, a publication or a
   * cancellation, and one owner's cancellations cannot use up the records of the others. */
  private requirePlace(principalId: string): void {
    let owned = 0, ownHistory = 0, history = 0;
    for (const { owner } of this.records.values()) if (owner === principalId) owned++;
    for (const { owner, version } of this.cancelled.values()) {
      const used = version + 1;
      history += used;
      if (owner === principalId) ownHistory += used;
    }
    if (owned >= this.ownerShare) throw new AnnouncementCapacityError("owner-share");
    if (this.records.size >= MAX_ANNOUNCEMENTS) throw new AnnouncementCapacityError("all-places");
    if (ownHistory + (owned + 1) * RETRIES_EACH > this.ownerShare * RETRIES_PER_PLACE) throw new AnnouncementCapacityError("owner-history");
    if (history + (this.records.size + 1) * RETRIES_EACH > MAX_RETRIES) throw new AnnouncementCapacityError("all-history");
  }

  private admission(owner: string, targetId: string, revision: AnnouncementRevision): AnnouncementSnapshot["admission"] {
    if (!this.moderation) return "unavailable";
    try {
      const target = { kind: "post" as const, id: targetId };
      if (this.moderation.isPostingRestricted(owner) || this.moderation.isHidden(target) ||
          this.moderation.isRemovedFromListings(target)) return "deny";
      return conservativeContentDecision(sanitize(revision.text)).decision;
    } catch { return "unavailable"; }
  }

  /** Structural admission first, then the publisher's. After publication the public post decides: a
   * later restriction of the account or a transfer of the project does not take it back. */
  private publicAdmission(projectId: string, announcementId: string, targetId: string, state: RecordState,
      latest: AnnouncementRevision): AnnouncementSnapshot["admission"] {
    const { publisher } = this;
    if (publisher && this.moderation && state.publication) {
      return publisher.visibility(publisher.postId(state.owner, projectId, announcementId));
    }
    const admission = this.admission(state.owner, targetId, latest);
    return publisher && admission === "allow" ? publisher.admission(state.owner, projectId, announcementId, latest.text) : admission;
  }

  private snapshot(projectId: string, announcementId: string, targetId: string, state: RecordState, now: number): AnnouncementSnapshot {
    const latest = state.revisions[state.revisions.length - 1]!;
    const admission = this.publicAdmission(projectId, announcementId, targetId, state, latest);
    const status = latest.publishAt === null ? "draft" : admission !== "allow" ? "held" :
      state.publication !== null ? "published-local" : latest.publishAt <= now ? "due" : "scheduled";
    return structuredClone({
      synthetic: true, projectId, announcementId, status, admission,
      moderationTargetId: this.publisher?.postId(state.owner, projectId, announcementId) ?? targetId,
      revisions: state.revisions, publication: state.publication,
    });
  }

  private retry(principalId: string, retryKey: string, payload: readonly unknown[]) {
    if (typeof retryKey !== "string" || !/^[!-~]{1,128}$/.test(retryKey) || retryKey.includes(",")) fail("invalid");
    const key = digest(["announcement", principalId, retryKey]);
    const fingerprint = digest(payload);
    const prior = this.retries.get(key);
    if (prior !== undefined && prior !== fingerprint) fail("conflict");
    if (prior === undefined && this.retries.size >= MAX_RETRIES) fail("unavailable");
    return { key, fingerprint, replay: prior !== undefined };
  }

  read(principalId: string, projectId: string, announcementId: string): AnnouncementSnapshot {
    const { targetId, state } = this.lookup(principalId, projectId, announcementId);
    if (!state) return fail("denied");
    const result = this.snapshot(projectId, announcementId, targetId, state, this.now());
    this.content.assertOwner(principalId, projectId);
    return result;
  }

  save(principalId: string, projectId: string, announcementId: string, retryKey: string, input: unknown): AnnouncementSnapshot {
    const { targetId, state, cancelled } = this.lookup(principalId, projectId, announcementId);
    const body = editInput(input);
    const retry = this.retry(principalId, retryKey, ["edit", targetId, body]);
    const now = this.now();
    // Also for an exact retry. A cancelled announcement has no state to show, and its id stays used.
    if (cancelled) return fail("conflict");
    if (retry.replay) {
      if (!state) return fail("unavailable");
      const result = this.snapshot(projectId, announcementId, targetId, state, now);
      this.content.assertOwner(principalId, projectId);
      return result;
    }
    const previous = state?.revisions ?? [];
    // Publication is an immutable local record; a subsequent communication
    // needs a new announcement id, not a replacement of the recorded version.
    if (state?.publication || body.expectedVersion !== previous.length) return fail("conflict");
    if (previous.length >= MAX_REVISIONS) fail("unavailable");
    // Only a new announcement takes a place; edits of existing ones go on.
    if (!state) this.requirePlace(principalId);
    const revision: AnnouncementRevision = {
      version: previous.length + 1, createdAt: now, text: body.text, publishAt: body.publishAt,
    };
    const next: RecordState = { owner: principalId, revisions: [...previous, revision], publication: null,
      publicationUnknown: state?.publicationUnknown ?? false };
    // Private edits may be saved while held; they cannot bypass moderation
    // or change an existing publication. No raw content enters moderation logs.
    const result = this.snapshot(projectId, announcementId, targetId, next, now);
    this.content.pinOwner(principalId, projectId);
    this.records.set(targetId, next);
    this.retries.set(retry.key, retry.fingerprint);
    return result;
  }

  publish(principalId: string, projectId: string, announcementId: string, retryKey: string, input: unknown): AnnouncementSnapshot {
    const { targetId, state, cancelled } = this.lookup(principalId, projectId, announcementId);
    requireReconCompliance("publication");
    if (!state) return fail(cancelled ? "conflict" : "denied");
    const body = publishInput(input);
    const retry = this.retry(principalId, retryKey, ["publish", targetId, body]);
    const now = this.now();
    const current = this.snapshot(projectId, announcementId, targetId, state, now);
    // Exact retries return the current private view; never restore visibility
    // or create another marker even after a subsequent moderation decision.
    if (retry.replay) {
      this.content.assertOwner(principalId, projectId);
      requireReconCompliance("publication");
      return current;
    }
    const latest = state.revisions[state.revisions.length - 1]!;
    if (state.publication || body.expectedVersion !== latest.version || latest.publishAt === null ||
        latest.publishAt > now) return fail("conflict");
    if (current.admission !== "allow") return fail(current.admission === "unavailable" ? "unavailable" : "denied");
    this.content.assertOwner(principalId, projectId);
    requireReconCompliance("publication");
    // The public post comes first, so a refusal or an unknown outcome leaves no marker here. Trying
    // the same publication again cannot make a second post.
    let publishedAt: number;
    try { publishedAt = this.publisher?.publish(principalId, projectId, announcementId, latest.text) ?? now; }
    catch (error) {
      if (!(error instanceof CreatorContentError) || (error.code !== "denied" && error.code !== "conflict")) {
        this.records.set(targetId, { ...state, publicationUnknown: true });
      }
      throw error;
    }
    const next: RecordState = { ...state, publication: { version: latest.version, publishedAt }, publicationUnknown: false };
    this.records.set(targetId, next);
    this.retries.set(retry.key, retry.fingerprint);
    return this.snapshot(projectId, announcementId, targetId, next, now);
  }

  /** Takes an unpublished announcement off the schedule for good and frees its place. Its text is
   * dropped and its id cannot be used again. To keep the text, save it with publishAt null instead:
   * that draft keeps its place. The input is the same as for publish. An exact retry returns the same
   * receipt. Moderation does not matter here, because nothing becomes public. */
  cancel(principalId: string, projectId: string, announcementId: string, retryKey: string, input: unknown): AnnouncementCancellation {
    const { targetId, state, cancelled } = this.lookup(principalId, projectId, announcementId);
    if (!state && !cancelled) return fail("denied");
    const body = publishInput(input);
    const retry = this.retry(principalId, retryKey, ["cancel", targetId, body]);
    const now = this.now();
    const receipt = ({ version, cancelledAt }: CancelledState): AnnouncementCancellation =>
      ({ synthetic: true, projectId, announcementId, status: "cancelled", version, cancelledAt });
    if (cancelled && retry.replay) {
      this.content.assertOwner(principalId, projectId);
      return receipt(cancelled);
    }
    if (!state || state.publication || body.expectedVersion !== state.revisions.length) return fail("conflict");
    this.requireNotPublic(projectId, announcementId, state);
    this.content.assertOwner(principalId, projectId);
    const next: CancelledState = { owner: principalId, version: state.revisions.length, cancelledAt: now };
    this.records.delete(targetId);
    this.cancelled.set(targetId, next);
    this.retries.set(retry.key, retry.fingerprint);
    return receipt(next);
  }

  /** "Cancelled" must not hide a public post: one from an earlier process, or one from an attempt with
   * an unknown outcome. After such an attempt, the publisher must first be able to answer again.
   * Then "unavailable" from visibility means that there is no post. */
  private requireNotPublic(projectId: string, announcementId: string, state: RecordState): void {
    const { publisher } = this;
    if (!publisher) return;
    if (publisher.visibility(publisher.postId(state.owner, projectId, announcementId)) !== "unavailable") fail("conflict");
    const { text } = state.revisions[state.revisions.length - 1]!;
    if (state.publicationUnknown &&
        publisher.admission(state.owner, projectId, announcementId, text) === "unavailable") fail("unavailable");
  }
}

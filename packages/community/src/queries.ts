import { abuseMetrics, abuseReviewExport } from "./abuse.js";
import { clampLimit, decodeCursor, paginate } from "@bark/api";
import { reconCompliance, requireReconCompliance } from "@bark/compliance";
import type { Page } from "@bark/api";
import type { EventEnvelope } from "@bark/stream";
import { currentCommunity, hasRole, isVisible, projectFeed, requireRead } from "./moderation.js";
import type { CommunityState, ProjectChange } from "./moderation.js";
import type { PreferenceStore } from "./preferences.js";
import type { CommunityRepository } from "./repository.js";
import type { Announcement, ChatMessage, CommunityIdentity, CommunityPost, CommunityRecord, ModerationState } from "./types.js";

export interface PageOptions { readonly limit?: number; readonly cursor?: string }

/** Reuse the stream envelope's common identity/source/payload contract.
 * The existing stream kinds and signature/slot/blockTime describe chain events,
 * not community activity; local sequence/time deliberately replace those fields. */
type LocalEnvelope<T> = Pick<EventEnvelope<T>, "id" | "source" | "payload"> & {
  readonly source: "bark";
  readonly projectId: string;
  /** Project-local, append-order sequence of public content changes. */
  readonly sequence: number;
  readonly recordedAt: number;
};

export type CommunityEvent =
  | (LocalEnvelope<{ readonly post: CommunityPost }> & { readonly kind: "community-post" })
  | (LocalEnvelope<{ readonly refresh: "project-posts" }> & { readonly kind: "community-visibility-changed" });

function page<T extends { id: string }>(items: T[], options: PageOptions): Page<T> {
  // Same stable id-cursor semantics as the existing API. The page is the caller's own copy.
  return structuredClone(paginate(items.reverse(), clampLimit(options.limit), options.cursor));
}

function projectOf(record: CommunityRecord, state: CommunityState): string | undefined {
  switch (record.kind) {
    case "post": return record.post.projectId;
    case "abuse-denied": return record.projectId;
    case "abuse-appeal": return state.posts.get(record.appeal.actionId)?.projectId;
    case "moderation": return record.action.projectId;
    case "reversal": return state.actions.get(record.actionId)?.action.projectId;
    case "appeal": return state.actions.get(record.appeal.actionId)?.action.projectId;
    case "appeal-decision": {
      const appeal = state.appeals.get(record.appealId)?.appeal;
      return appeal && state.actions.get(appeal.actionId)?.action.projectId;
    }
  }
}

export interface AffectedAction {
  readonly id: string;
  readonly moderation: ModerationState;
}

/** Read-only local pull adapter. Both the snapshot and paging are viewer-specific. */
export class CommunityQueries {
  constructor(
    private readonly repository: CommunityRepository<CommunityRecord>,
    private readonly preferences: PreferenceStore,
  ) {}

  /** The authors whose posts this viewer does not see. */
  private excluded(identity: CommunityIdentity): ReadonlySet<string> {
    const prefs = this.preferences.get(identity);
    return new Set([...prefs.muted, ...prefs.blocked]);
  }

  private visible(identity: CommunityIdentity, projectId: string, state: CommunityState): CommunityPost[] {
    const excluded = this.excluded(identity);
    return [...state.posts.values()].filter(post => post.projectId === projectId &&
      reconCompliance("publication").state === "allow" &&
      !excluded.has(post.authorId) && isVisible(state, post));
  }

  announcements(identity: CommunityIdentity, projectId: string, options: PageOptions = {}): Page<Announcement> {
    requireRead(identity);
    const { state } = currentCommunity(this.repository);
    return page(this.visible(identity, projectId, state).filter((post): post is Announcement => post.kind === "announcement"), options);
  }

  chat(identity: CommunityIdentity, projectId: string, options: PageOptions = {}): Page<ChatMessage> {
    requireRead(identity);
    const { state } = currentCommunity(this.repository);
    return page(this.visible(identity, projectId, state).filter((post): post is ChatMessage => post.kind === "chat"), options);
  }

  /** Feed is a pull projection, not an export of the private audit log. Old
   * post events never disclose newly hidden/removed or viewer-muted bodies.
   * Visibility changes invalidate a project's snapshot, without target or actor.
   * A page costs the events between its cursor and its end, whatever else the
   * journal holds. */
  feed(identity: CommunityIdentity, projectId: string, options: PageOptions = {}): Page<CommunityEvent> {
    requireRead(identity);
    const project = projectFeed(this.repository, projectId);
    // Retained invalidation events and ordinal metadata must not disclose
    // publication activity when the channel has no approved Q05 scope.
    if (reconCompliance("publication").state !== "allow") return page([], options);
    const excluded = this.excluded(identity);
    /** The event as this viewer may see it now. Undefined when its post is not shown to them. */
    const shown = ({ id, sequence, recordedAt, postId }: ProjectChange): CommunityEvent | undefined => {
      const base = { id, source: "bark" as const, projectId, sequence, recordedAt };
      if (postId === null) return { ...base, kind: "community-visibility-changed", payload: { refresh: "project-posts" } };
      const post = project.visiblePost(postId);
      return post && !excluded.has(post.authorId) ? { ...base, kind: "community-post", payload: { post } } : undefined;
    };
    const limit = clampLimit(options.limit), { cursor } = options;
    const lastId = cursor === undefined ? null : decodeCursor(cursor);
    const last = lastId === null ? undefined : project.find(lastId);
    // As in `paginate`, a cursor that names no event of this viewer's feed starts at the newest event there.
    let next = last && shown(last) ? last.sequence - 1 : project.size();
    const events: CommunityEvent[] = [];
    // With one event more than the page holds, `paginate` knows whether anything follows.
    for (; next > 0 && events.length <= limit; next--) {
      const event = shown(project.change(next)!);
      if (event) events.push(event);
    }
    return structuredClone(paginate(events, limit));
  }

  /** Affected users see grounds and their own appeal state; never others' cases. */
  ownModeration(identity: CommunityIdentity, projectId: string, options: PageOptions = {}): Page<AffectedAction> {
    requireRead(identity);
    const { state } = currentCommunity(this.repository);
    return page([...state.actions.values()].filter(({ action }) => action.projectId === projectId &&
      (action.target.kind === "participant" ? action.target.principalId === identity.principalId :
        state.posts.get(action.target.postId)?.authorId === identity.principalId))
      .map(moderation => ({ id: moderation.action.id, moderation })), options);
  }

  ownAppeals(identity: CommunityIdentity, projectId: string, options: PageOptions = {}) {
    requireRead(identity);
    const { state } = currentCommunity(this.repository);
    return page([...state.appeals.values()].filter(record => record.appeal.appellantId === identity.principalId &&
      state.actions.get(record.appeal.actionId)?.action.projectId === projectId)
      .map(record => ({ id: record.appeal.id, record })), options);
  }

  /** Host-only pending queue, no content, author or thread export. */
  abuseMetrics(identity: CommunityIdentity) {
    return abuseMetrics(identity, [...currentCommunity(this.repository).state.abuseEvidence.values()]);
  }

  abuseReviewExport(identity: CommunityIdentity) {
    return abuseReviewExport(identity, [...currentCommunity(this.repository).state.abuseEvidence.values()]);
  }

  ownAbuseHolds(identity: CommunityIdentity, projectId: string) {
    requireRead(identity); requireReconCompliance("privacy");
    const { state } = currentCommunity(this.repository);
    return structuredClone([...state.abuseHolds.values()].filter(hold => {
      const post = state.posts.get(hold.id);
      return post?.projectId === projectId && post.authorId === identity.principalId;
    }));
  }

  ownAbuseAppeals(identity: CommunityIdentity, projectId: string) {
    requireRead(identity); requireReconCompliance("privacy");
    const { state } = currentCommunity(this.repository);
    return structuredClone([...state.abuseAppeals.values()].filter(record => record.appeal.appellantId === identity.principalId &&
      state.posts.get(record.appeal.actionId)?.projectId === projectId));
  }

  /** Restricted audit pull. Local creators/moderators do not get bulk raw originals;
   * assigned independent reviewers use ModerationService.reviewCase instead. */
  audit(identity: CommunityIdentity, projectId: string, options: PageOptions = {}): Page<CommunityRecord> {
    requireRead(identity);
    if (!hasRole(identity, "bark-moderator", projectId)) throw new Error("Bark moderator grant required for audit");
    const { state, records } = currentCommunity(this.repository);
    return page(records.filter(record => projectOf(record, state) === projectId), options);
  }
}

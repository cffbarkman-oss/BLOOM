import { abuseMetrics, abuseReviewExport } from "./abuse.js";
import { createHash } from "node:crypto";
import { clampLimit, paginate } from "@bark/api";
import { reconCompliance, requireReconCompliance } from "@bark/compliance";
import type { Page } from "@bark/api";
import type { EventEnvelope } from "@bark/stream";
import { currentCommunity, hasRole, isVisible, requireRead } from "./moderation.js";
import type { CommunityState } from "./moderation.js";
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

function affectsPost(record: CommunityRecord, state: CommunityState): number | undefined {
  switch (record.kind) {
    case "moderation": return record.action.target.kind === "post" ? record.action.createdAt : undefined;
    case "reversal": return state.actions.get(record.actionId)?.action.target.kind === "post"
      ? record.reversal.createdAt : undefined;
    case "appeal-decision": {
      const appeal = state.appeals.get(record.appealId)?.appeal;
      return appeal && record.decision.outcome === "overturned" &&
        state.actions.get(appeal.actionId)?.action.target.kind === "post" ? record.decision.createdAt : undefined;
    }
    default: return undefined;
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

  private visible(identity: CommunityIdentity, projectId: string, state: CommunityState): CommunityPost[] {
    const prefs = this.preferences.get(identity);
    const excluded = new Set([...prefs.muted, ...prefs.blocked]);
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
   * Visibility changes invalidate a project's snapshot, without target or actor. */
  feed(identity: CommunityIdentity, projectId: string, options: PageOptions = {}): Page<CommunityEvent> {
    requireRead(identity);
    const { state, records } = currentCommunity(this.repository);
    // Retained invalidation events and ordinal metadata must not disclose
    // publication activity when the channel has no approved Q05 scope.
    if (reconCompliance("publication").state !== "allow") return page([], options);
    const visible = new Map(this.visible(identity, projectId, state).map(post => [post.id, post]));
    const events: CommunityEvent[] = [];
    let sequence = 0;
    for (const record of records) {
      if (projectOf(record, state) !== projectId ||
          (record.kind === "post" && state.abuseHolds.has(record.post.id))) continue;
      const recordedAt = record.kind === "post" ? record.post.createdAt : affectsPost(record, state);
      if (recordedAt === undefined) continue;
      const base = {
        // Local opaque id; not a transaction signature.
        id: "community-event-" + createHash("sha256").update(JSON.stringify([projectId, record.id])).digest("hex"),
        source: "bark" as const, projectId, sequence: ++sequence, recordedAt,
      };
      if (record.kind === "post") {
        const post = visible.get(record.post.id);
        if (post) events.push({ ...base, kind: "community-post", payload: { post } });
      } else {
        events.push({ ...base, kind: "community-visibility-changed", payload: { refresh: "project-posts" } });
      }
    }
    return page(events, options);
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

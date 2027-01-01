import { clampLimit, encodeCursor, MAX_LIMIT, paginate, type Page } from "@bark/api";
import { CompliancePendingError } from "@bark/compliance";
import type { CanonicalTokenId, Evidence } from "@bark/project";
import { AnnouncementScheduler, announcementModerationTargetId, type AnnouncementPublisher } from "./announcement-scheduler.js";
import { CreatorContent, CreatorContentError } from "./creator-content.js";
import type { ModerationWorkspace } from "./moderation-workspace.js";
import { currentCommunity, isRemoved, isRestricted, isVisible } from "./moderation.js";
import type { ChatPolicy, ContentPolicy } from "./policy.js";
import { communityPostId, PostingDenied, PostingService, type AnnouncementGate, type ProjectAbuseOptions } from "./posting.js";
import { PreferenceStore } from "./preferences.js";
import { CommunityQueries, type PageOptions } from "./queries.js";
import type { CommunityRepository } from "./repository.js";
import type { Profile, SocialVisibility } from "./social-types.js";
import type { Announcement, CommunityIdentity, CommunityPost, CommunityRecord, MarkupNode } from "./types.js";

/** Trusted host ports. The journal is the community journal the host already keeps for chat and
 * announcements. Its stored records are read as they are; only new announcements are added. */
export interface LaunchAnnouncementOptions {
  readonly synthetic: true;
  /** Its ownerOf names the current creator of a project. */
  readonly content: CreatorContent;
  /** The launched token of a project. Publishing needs an observed one. */
  readonly tokenOf: (projectId: string) => Evidence<CanonicalTokenId>;
  readonly journal: CommunityRepository<CommunityRecord>;
  readonly preferences: PreferenceStore;
  readonly policy?: ChatPolicy;
  readonly contentPolicy?: ContentPolicy;
  readonly abuse?: Omit<ProjectAbuseOptions, "preferences">;
}

export type LaunchAnnouncementQueries =
  Pick<CommunityQueries, "announcements" | "chat" | "feed" | "ownModeration" | "ownAppeals">;

export interface LaunchAnnouncements {
  /** For the creator routes. A due announcement that it publishes is what queries returns. */
  readonly scheduler: AnnouncementScheduler;
  /** For direct posts. Chat works as before; an announcement passes the same gate. */
  readonly posting: PostingService;
  /** For the public views. An announcement that moderation removed is not in it. A decision in the
   * moderation workspace adds no refresh event to feed, so read announcements again, do not cache them. */
  readonly queries: LaunchAnnouncementQueries;
  /** What a creator published, newest first. Empty for a reader who may not see the profile. */
  profile(viewer: CommunityIdentity, creatorId: string, options?: PageOptions): Page<Announcement>;
}

/** What SocialBackend supplies: one moderation state for social posts and announcements. */
export interface LaunchAnnouncementHost {
  readonly clock: () => number;
  readonly workspace: ModerationWorkspace;
  readonly moderation: AnnouncementModeration;
  /** Null for a profile that this reader may not find in a feed. */
  readonly listedProfile: (viewer: CommunityIdentity, principalId: string) => Profile | null;
}
type ModerationView = Required<Pick<SocialVisibility, "isHidden" | "isRemovedFromListings">>;
export interface AnnouncementModeration {
  isPostingRestricted(principalId: string): boolean;
  view(): ModerationView;
}

/** Lets the moderation workspace take reports and decisions about published announcements. */
export interface AnnouncementTargets {
  ownerOf(postId: string): string | null;
  canReport(identity: CommunityIdentity, postId: string): boolean;
  contentOf(postId: string): readonly MarkupNode[] | null;
}

function launched(tokenOf: LaunchAnnouncementOptions["tokenOf"], projectId: string): boolean {
  try {
    const evidence = tokenOf(projectId);
    if (evidence.status !== "observed") return false;
    const { chain, address } = evidence.value;
    return [chain, address].every(part => typeof part === "string" && part.trim() !== "");
  } catch { return false; }
}

function withdrawn(view: ModerationView, kind: "post" | "profile", id: string): boolean {
  return view.isHidden({ kind, id }) || view.isRemovedFromListings({ kind, id });
}

/** As in the social feeds: a removed author takes all announcements along, a posting restriction none. */
function listed(view: ModerationView, post: CommunityPost): boolean {
  return !withdrawn(view, "post", post.id) && !withdrawn(view, "profile", post.authorId);
}

/** A page of what is shown. It reads on until the page is full, so a removal leaves no gap, and it
 * gives a next cursor only when another shown item exists. */
function shownPage<T extends { id: string }>(read: (options: PageOptions) => Page<T>, shown: (item: T) => boolean,
    options: PageOptions = {}): Page<T> {
  const { limit, cursor: start } = options;
  const size = clampLimit(limit), kept: T[] = [];
  for (let cursor = start; ;) {
    const page = read({ limit: MAX_LIMIT, cursor });
    for (const item of page.items) {
      if (!shown(item)) continue;
      if (kept.length === size) return { items: kept, nextCursor: encodeCursor(kept[size - 1]!.id) };
      kept.push(item);
    }
    if (page.nextCursor === undefined) return { items: kept };
    cursor = page.nextCursor;
  }
}

/** Announcements of launched tokens, from schedule to public read. No permission is kept. Every
 * publication asks for the current creator, the token and moderation, and every read asks moderation
 * again. Unknown is a refusal. The public post id is a hash of the creator, the project
 * and the announcement id. So a removal still holds after a restart, a retry or a second schedule. */
export function gateLaunchAnnouncements(options: LaunchAnnouncementOptions, host: LaunchAnnouncementHost): {
  readonly announcements: LaunchAnnouncements;
  readonly targets: AnnouncementTargets;
} {
  const { synthetic, content, tokenOf, journal, preferences, policy, contentPolicy, abuse } = options;
  const { clock, workspace, moderation, listedProfile } = host;
  if (synthetic !== true || !(content instanceof CreatorContent) || typeof tokenOf !== "function" ||
      !(preferences instanceof PreferenceStore)) throw new CreatorContentError("unavailable");

  const gate: AnnouncementGate = {
    require(state, principalId, projectId, postIds) {
      let creator: string | null;
      try { creator = content.currentOwner(projectId); }
      catch { throw new PostingDenied(["Current creator unknown"], "unavailable"); }
      if (creator !== principalId) throw new PostingDenied(["Current creator required"]);
      if (!launched(tokenOf, projectId)) throw new PostingDenied(["Launched token unknown"], "unavailable");
      let restricted: boolean, removed: boolean;
      try {
        const view = moderation.view();
        // Creators and project moderators have no permission over announcements. A chat restriction
        // of theirs must not silence the project; only a Bark moderator's counts here.
        restricted = moderation.isPostingRestricted(principalId) || withdrawn(view, "profile", principalId) ||
          isRestricted(state, projectId, principalId, "bark-moderator");
        removed = postIds.some(id => {
          const post = state.posts.get(id);
          return withdrawn(view, "post", id) || (post !== undefined && isRemoved(state, post));
        });
      } catch { throw new PostingDenied(["Moderation state unknown"], "unavailable"); }
      if (restricted) throw new PostingDenied(["Account restricted by moderation"]);
      if (removed) throw new PostingDenied(["Announcement removed by moderation"]);
    },
  };
  const posting = new PostingService(journal, clock, policy, contentPolicy, abuse && { ...abuse, preferences }, gate);
  const community = new CommunityQueries(journal, preferences);
  const shown = (view: ModerationView) => (post: CommunityPost) => post.kind !== "announcement" || listed(view, post);

  const queries: LaunchAnnouncementQueries = {
    announcements: (viewer, projectId, page) =>
      shownPage(next => community.announcements(viewer, projectId, next), shown(moderation.view()), page),
    chat: (viewer, projectId, page) => community.chat(viewer, projectId, page),
    feed(viewer, projectId, page) {
      const visible = shown(moderation.view());
      return shownPage(next => community.feed(viewer, projectId, next),
        event => event.kind !== "community-post" || visible(event.payload.post), page);
    },
    ownModeration: (viewer, projectId, page) => community.ownModeration(viewer, projectId, page),
    ownAppeals: (viewer, projectId, page) => community.ownAppeals(viewer, projectId, page),
  };

  const announcement = (postId: string): Announcement | null => {
    const record = journal.get(postId);
    return record?.kind === "post" && record.post.kind === "announcement" ? record.post : null;
  };
  // The scheduler has already matched the principal with the current creator, and the gate asks again.
  // The grant below only names the role under which PostingService stores the announcement.
  const asCreator = (principalId: string, projectId: string): CommunityIdentity => ({
    principalId, credential: { id: "launch-announcement-scheduler", scopes: ["read"] },
    roles: [{ role: "creator", projectId }], chatProjects: [],
  });
  const publisher: AnnouncementPublisher = {
    postId: (principalId, projectId, announcementId) =>
      communityPostId(principalId, projectId, announcementModerationTargetId(projectId, announcementId)),
    admission(principalId, projectId, announcementId, text) {
      try {
        posting.checkAnnouncement(asCreator(principalId, projectId), { projectId, text,
          idempotencyKey: announcementModerationTargetId(projectId, announcementId) });
        return "allow";
      } catch (error) { return error instanceof PostingDenied && error.code === "denied" ? "deny" : "unavailable"; }
    },
    visibility(postId) {
      try {
        const { state } = currentCommunity(journal), post = state.posts.get(postId);
        if (!post) return "unavailable";
        if (!listed(moderation.view(), post) || isRemoved(state, post)) return "deny";
        return isVisible(state, post) ? "allow" : "hold";
      } catch { return "unavailable"; }
    },
    publish(principalId, projectId, announcementId, text) {
      try {
        return posting.post(asCreator(principalId, projectId), { projectId, kind: "announcement", text,
          source: { origin: "bark" }, idempotencyKey: announcementModerationTargetId(projectId, announcementId) }).createdAt;
      } catch (error) {
        if (error instanceof CompliancePendingError) throw error;
        // Any other error may come after the write. A later try finds the post by its id.
        throw new CreatorContentError(error instanceof PostingDenied ? error.code : "unavailable");
      }
    },
  };

  return {
    announcements: {
      scheduler: new AnnouncementScheduler({ synthetic: true, content, clock, moderation: workspace, publisher }),
      posting, queries,
      profile(viewer, creatorId, page = {}) {
        const { limit, cursor } = page;
        // Asks privacy, blocks, profile moderation and the Q05 scope, now.
        if (listedProfile(viewer, creatorId) === null) return { items: [] };
        const { muted, blocked } = preferences.get(viewer);
        if (muted.includes(creatorId) || blocked.includes(creatorId)) return { items: [] };
        const { state } = currentCommunity(journal), view = moderation.view();
        const authored = [...state.posts.values()].filter((post): post is Announcement => post.kind === "announcement" &&
          post.authorId === creatorId && isVisible(state, post) && listed(view, post));
        return structuredClone(paginate(authored.reverse(), clampLimit(limit), cursor, "launch-announcements:" + creatorId));
      },
    },
    targets: {
      // The author stays the affected person when the project moves to a new creator.
      ownerOf: postId => announcement(postId)?.authorId ?? null,
      canReport(identity, postId) {
        const post = announcement(postId);
        if (!post) return false;
        // Exactly what this reader can see. A private or removed announcement cannot be probed.
        for (let cursor: string | undefined; ;) {
          const page = queries.announcements(identity, post.projectId, { limit: MAX_LIMIT, cursor });
          if (page.items.some(item => item.id === postId)) return true;
          if (page.nextCursor === undefined) return false;
          cursor = page.nextCursor;
        }
      },
      contentOf: postId => announcement(postId)?.content ?? null,
    },
  };
}

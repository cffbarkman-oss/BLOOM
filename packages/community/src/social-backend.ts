import { resolve } from "node:path";
import { gateLaunchAnnouncements, type AnnouncementTargets, type LaunchAnnouncementOptions,
  type LaunchAnnouncements } from "./gate-launch-announcements.js";
import type { ReviewerAssignment } from "./moderation.js";
import { FileCommunityRepository, InMemoryCommunityRepository } from "./repository.js";
import type { CommunityRepository } from "./repository.js";
import { SocialConsentService } from "./social-consent.js";
import type { PromotionalConsent } from "./social-consent.js";
import { SocialModerationService } from "./social-moderation.js";
import type { SocialModerationRecord } from "./social-moderation.js";
import { SocialService } from "./social.js";
import type { SocialRecord, SocialTarget, SocialVisibility } from "./social-types.js";
import { ModerationWorkspace, type ModerationAuditEntry, type ModerationWorkspaceOptions,
  type ModerationWorkspaceTarget } from "./moderation-workspace.js";
import type { CommunityIdentity } from "./types.js";
import type { AbusePolicy } from "./abuse.js";

type ExternalTarget = Extract<ModerationWorkspaceTarget, { kind: "token" | "launch" }>;

/** Token/launch lookup is an optional, trusted metadata-only intake grant.
 * Nothing in this composition can mutate a market or token/launch state. */
export interface SocialWorkspaceOptions extends Pick<ModerationWorkspaceOptions, "synthetic" | "slaSeconds" | "reviewers"> {
  readonly externalTargets?: {
    readonly ownerOf: (target: ExternalTarget) => string | null;
    readonly canReport: (identity: CommunityIdentity, target: ExternalTarget) => boolean;
  };
}

export interface SocialBackendOptions {
  readonly allowedHosts?: readonly string[];
  readonly abuse?: AbusePolicy;
  readonly reviewers?: ReviewerAssignment;
  readonly workspace?: SocialWorkspaceOptions;
  /** Publishes and reads launch announcements under this backend's moderation. Needs the workspace,
   * since only that can tell if a creator is restricted. */
  readonly announcements?: LaunchAnnouncementOptions;
}

export interface SocialJournalPaths {
  readonly domain: string;
  readonly moderation: string;
  readonly consent: string;
  readonly workspace?: string;
}

type Repositories = {
  readonly domain: CommunityRepository<SocialRecord>;
  readonly moderation: CommunityRepository<SocialModerationRecord>;
  readonly consent: CommunityRepository<PromotionalConsent>;
  readonly workspace?: CommunityRepository<ModerationAuditEntry>;
};

/** Trusted local composition. Use the same moderator for writes and visibility
 * projection, and the same post store for consent. Cannot be accidentally split
 * by handing independent social services to the HTTP adapter. */
export class SocialBackend {
  readonly service: SocialService;
  readonly moderation: SocialModerationService;
  readonly consent: SocialConsentService;
  readonly workspace: ModerationWorkspace | undefined;
  readonly announcements: LaunchAnnouncements | undefined;

  private constructor(repositories: Repositories, clock: () => number, options: SocialBackendOptions) {
    let moderation: SocialModerationService | undefined;
    let workspace: ModerationWorkspace | undefined;
    const workspaceOptions = options.workspace;
    if ((repositories.workspace === undefined) !== (workspaceOptions === undefined)) {
      throw new Error("Moderation workspace configuration and journal must agree");
    }
    const announcementOptions = options.announcements;
    if (announcementOptions && !workspaceOptions) throw new Error("Launch announcements require a moderation workspace");
    let announced: AnnouncementTargets | undefined;
    const currentWorkspace = (): ModerationWorkspace | undefined => {
      if (workspaceOptions && !workspace) throw new Error("Moderation workspace unavailable");
      return workspace;
    };
    // Social posts and announcements ask this one projection.
    const visibility = {
      isHidden: (target: SocialTarget) => {
        if (!moderation) throw new Error("Social moderation unavailable");
        // Both journals are authoritative for their own independent hides.
        // Validate workspace state even when a legacy action already hides.
        const workspaceHidden = currentWorkspace()?.isHidden(target) ?? false;
        return moderation.isHidden(target) || workspaceHidden;
      },
      isRemovedFromListings: (target: SocialTarget) => currentWorkspace()?.isRemovedFromListings(target) ?? false,
      isPostingRestricted: (principalId: string) => currentWorkspace()?.isPostingRestricted(principalId) ?? false,
      labels: (target: SocialTarget) => currentWorkspace()?.labels(target) ?? [],
      view: () => {
        if (!moderation) throw new Error("Social moderation unavailable");
        const workspaceView = currentWorkspace()?.view(), legacyView = moderation.view();
        return {
          isHidden: (target: SocialTarget) => {
            // As above: a legacy hide never skips the workspace's own checks.
            const workspaceHidden = workspaceView?.isHidden(target) ?? false;
            return legacyView.isHidden(target) || workspaceHidden;
          },
          isRemovedFromListings: (target: SocialTarget) => workspaceView?.isRemovedFromListings(target) ?? false,
          labels: (target: SocialTarget) => workspaceView?.labels(target) ?? [],
        };
      },
    } satisfies SocialVisibility;
    this.service = new SocialService(repositories.domain, clock, {
      allowedHosts: options.allowedHosts,
      abuse: options.abuse,
      moderation: visibility,
    });
    moderation = new SocialModerationService(repositories.moderation, target => this.service.ownerOf(target), clock, options.reviewers);
    this.moderation = moderation;
    // Consent binds metadata only, including an owner's ability to revoke
    // while hidden. It cannot authorize distribution of a held revision.
    this.consent = new SocialConsentService(repositories.consent, postId => {
      const post = this.service.currentPost(postId);
      return post && { id: post.id, authorId: post.authorId, revision: post.revision };
    }, clock);
    if (repositories.workspace && workspaceOptions) {
      const external = workspaceOptions.externalTargets;
      const isSocial = (target: ModerationWorkspaceTarget): target is Extract<ModerationWorkspaceTarget, { kind: "profile" | "post" }> =>
        target.kind === "profile" || target.kind === "post";
      workspace = new ModerationWorkspace(repositories.workspace, {
        synthetic: workspaceOptions.synthetic, slaSeconds: workspaceOptions.slaSeconds,
        reviewers: workspaceOptions.reviewers, clock,
        // A post target is a social post or, when configured, a published announcement. The two
        // journals make their ids with different prefixes, so an id is never in both.
        ownerOf: target => isSocial(target)
          ? this.service.ownerOf(target) ?? (target.kind === "post" ? announced?.ownerOf(target.id) : undefined) ?? null
          : external?.ownerOf(target) ?? null,
        canReport: (identity, target) => isSocial(target)
          ? (target.kind === "profile" ? this.service.profile(identity, target.id) !== null :
            this.service.post(identity, target.id) !== null || announced?.canReport(identity, target.id) === true)
          : external?.canReport(identity, target) === true,
        contentOf: target => isSocial(target)
          ? this.service.moderationContent(target) ?? (target.kind === "post" ? announced?.contentOf(target.id) : undefined) ?? null
          : null,
      });
    }
    this.workspace = workspace;
    if (announcementOptions && workspace) {
      const { announcements, targets } = gateLaunchAnnouncements(announcementOptions, {
        clock, workspace, moderation: visibility,
        listedProfile: (viewer, principalId) => this.service.listedProfile(viewer, principalId),
      });
      announced = targets;
      this.announcements = announcements;
    } else this.announcements = undefined;
    Object.freeze(this);
  }

  static memory(clock: () => number, options: SocialBackendOptions = {}): SocialBackend {
    const repositoryClock = () => new Date(clock() * 1000).toISOString();
    return new SocialBackend({
      domain: new InMemoryCommunityRepository(repositoryClock),
      moderation: new InMemoryCommunityRepository(repositoryClock),
      consent: new InMemoryCommunityRepository(repositoryClock),
      ...(options.workspace === undefined ? {} : { workspace: new InMemoryCommunityRepository<ModerationAuditEntry>(repositoryClock) }),
    }, clock, options);
  }

  static file(paths: SocialJournalPaths, clock: () => number, options: SocialBackendOptions = {}): SocialBackend {
    if ((paths.workspace === undefined) !== (options.workspace === undefined)) {
      throw new Error("Moderation workspace configuration and journal must agree");
    }
    const journals = [paths.domain, paths.moderation, paths.consent, ...(paths.workspace === undefined ? [] : [paths.workspace])];
    if (new Set(journals.map(path => resolve(path))).size !== journals.length) {
      throw new Error("Social journals require separate paths");
    }
    const repositoryClock = () => new Date(clock() * 1000).toISOString();
    return new SocialBackend({
      domain: new FileCommunityRepository(paths.domain, repositoryClock),
      moderation: new FileCommunityRepository(paths.moderation, repositoryClock),
      consent: new FileCommunityRepository(paths.consent, repositoryClock),
      ...(paths.workspace === undefined ? {} : { workspace: new FileCommunityRepository<ModerationAuditEntry>(paths.workspace, repositoryClock) }),
    }, clock, options);
  }
}

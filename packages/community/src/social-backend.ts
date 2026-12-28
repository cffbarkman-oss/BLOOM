import { resolve } from "node:path";
import type { ReviewerAssignment } from "./moderation.js";
import { FileCommunityRepository, InMemoryCommunityRepository } from "./repository.js";
import type { CommunityRepository } from "./repository.js";
import { SocialConsentService } from "./social-consent.js";
import type { PromotionalConsent } from "./social-consent.js";
import { SocialModerationService } from "./social-moderation.js";
import type { SocialModerationRecord } from "./social-moderation.js";
import { SocialService } from "./social.js";
import type { SocialRecord } from "./social-types.js";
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

  private constructor(repositories: Repositories, clock: () => number, options: SocialBackendOptions) {
    let moderation: SocialModerationService | undefined;
    let workspace: ModerationWorkspace | undefined;
    const workspaceOptions = options.workspace;
    if ((repositories.workspace === undefined) !== (workspaceOptions === undefined)) {
      throw new Error("Moderation workspace configuration and journal must agree");
    }
    const currentWorkspace = (): ModerationWorkspace | undefined => {
      if (workspaceOptions && !workspace) throw new Error("Moderation workspace unavailable");
      return workspace;
    };
    this.service = new SocialService(repositories.domain, clock, {
      allowedHosts: options.allowedHosts,
      abuse: options.abuse,
      moderation: {
        isHidden: target => {
          if (!moderation) throw new Error("Social moderation unavailable");
          // Both journals are authoritative for their own independent hides.
          // Validate workspace state even when a legacy action already hides.
          const workspaceHidden = currentWorkspace()?.isHidden(target) ?? false;
          return moderation.isHidden(target) || workspaceHidden;
        },
        isRemovedFromListings: target => currentWorkspace()?.isRemovedFromListings(target) ?? false,
        isPostingRestricted: principalId => currentWorkspace()?.isPostingRestricted(principalId) ?? false,
        labels: target => currentWorkspace()?.labels(target) ?? [],
        view: () => {
          if (!moderation) throw new Error("Social moderation unavailable");
          const workspaceView = currentWorkspace()?.view(), legacyView = moderation.view();
          return {
            isHidden: target => {
              // As above: a legacy hide never skips the workspace's own checks.
              const workspaceHidden = workspaceView?.isHidden(target) ?? false;
              return legacyView.isHidden(target) || workspaceHidden;
            },
            isRemovedFromListings: target => workspaceView?.isRemovedFromListings(target) ?? false,
            labels: target => workspaceView?.labels(target) ?? [],
          };
        },
      },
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
        ownerOf: target => isSocial(target) ? this.service.ownerOf(target) : external?.ownerOf(target) ?? null,
        canReport: (identity, target) => isSocial(target)
          ? (target.kind === "profile" ? this.service.profile(identity, target.id) : this.service.post(identity, target.id)) !== null
          : external?.canReport(identity, target) === true,
        contentOf: target => isSocial(target) ? this.service.moderationContent(target) : null,
      });
    }
    this.workspace = workspace;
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

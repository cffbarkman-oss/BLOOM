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

export interface SocialBackendOptions {
  readonly allowedHosts?: readonly string[];
  readonly reviewers?: ReviewerAssignment;
}

export interface SocialJournalPaths {
  readonly domain: string;
  readonly moderation: string;
  readonly consent: string;
}

type Repositories = {
  readonly domain: CommunityRepository<SocialRecord>;
  readonly moderation: CommunityRepository<SocialModerationRecord>;
  readonly consent: CommunityRepository<PromotionalConsent>;
};

/** Trusted local composition. Use the same moderator for writes and visibility
 * projection, and the same post store for consent. Cannot be accidentally split
 * by handing independent social services to the HTTP adapter. */
export class SocialBackend {
  readonly service: SocialService;
  readonly moderation: SocialModerationService;
  readonly consent: SocialConsentService;

  private constructor(repositories: Repositories, clock: () => number, options: SocialBackendOptions) {
    let moderation: SocialModerationService | undefined;
    this.service = new SocialService(repositories.domain, clock, {
      allowedHosts: options.allowedHosts,
      moderation: {
        isHidden: target => {
          if (!moderation) throw new Error("Social moderation unavailable");
          return moderation.isHidden(target);
        },
      },
    });
    moderation = new SocialModerationService(repositories.moderation, target => this.service.ownerOf(target), clock, options.reviewers);
    this.moderation = moderation;
    this.consent = new SocialConsentService(repositories.consent, postId => this.service.currentPost(postId), clock);
    Object.freeze(this);
  }

  static memory(clock: () => number, options: SocialBackendOptions = {}): SocialBackend {
    const repositoryClock = () => new Date(clock() * 1000).toISOString();
    return new SocialBackend({
      domain: new InMemoryCommunityRepository(repositoryClock),
      moderation: new InMemoryCommunityRepository(repositoryClock),
      consent: new InMemoryCommunityRepository(repositoryClock),
    }, clock, options);
  }

  static file(paths: SocialJournalPaths, clock: () => number, options: SocialBackendOptions = {}): SocialBackend {
    if (new Set([resolve(paths.domain), resolve(paths.moderation), resolve(paths.consent)]).size !== 3) {
      throw new Error("Social journals require separate paths");
    }
    const repositoryClock = () => new Date(clock() * 1000).toISOString();
    return new SocialBackend({
      domain: new FileCommunityRepository(paths.domain, repositoryClock),
      moderation: new FileCommunityRepository(paths.moderation, repositoryClock),
      consent: new FileCommunityRepository(paths.consent, repositoryClock),
    }, clock, options);
  }
}

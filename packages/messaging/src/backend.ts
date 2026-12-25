import { resolve } from "node:path";
import {
  FileCommunityRepository, InMemoryCommunityRepository, SocialBackend,
  type AbusePolicy, type CommunityIdentity, type CommunityRepository, type ReviewerAssignment,
} from "@bark/community";
import { evaluateGate, validateGateConfig, type GateConfig, type GatePorts } from "./gates.js";
import { MessageModerationService, type MessageModerationRecord } from "./moderation.js";
import { MessagingService } from "./service.js";
import type { MessageModerationPort, MessagingRecord, Relationship } from "./types.js";

export interface MessagingBackendOptions extends GateConfig {
  /** TODO(Q05): explicit local retention window, not an approved legal schedule. */
  readonly retentionSeconds: number;
  readonly windowSeconds: number;
  readonly accountMax: number;
  readonly roomMax: number;
  readonly requestMax: number;
  readonly allowedHosts?: readonly string[];
  readonly abuse?: AbusePolicy;
  /** Trusted host age evidence, never a room/client DTO. */
  readonly accountCreatedAt?: (principalId: string) => number | null;
  readonly ports?: GatePorts;
  readonly reviewers?: ReviewerAssignment;
}
export interface MessagingJournalPaths {
  readonly domain: string;
  readonly moderation: string;
}
interface Repositories {
  readonly domain: CommunityRepository<MessagingRecord>;
  readonly moderation: CommunityRepository<MessageModerationRecord>;
}

/** Local, single-writer trusted composition. The same social backend supplies
 * the live friendship/block decisions, and one moderation ledger controls
 * every message projection. Callers cannot supply relationship or gate DTOs.
 * TODO(Q08): transactional persistence, reviewer assignment and deployment. */
export class MessagingBackend {
  readonly service: MessagingService;
  readonly moderation: MessageModerationService;

  private constructor(readonly social: SocialBackend, repositories: Repositories,
    clock: () => number, options: MessagingBackendOptions) {
    if (!(social instanceof SocialBackend)) throw new Error("Trusted social backend required");
    const config = Object.freeze({
      holderFreshnessSeconds: options.holderFreshnessSeconds,
      subscriptionFreshnessSeconds: options.subscriptionFreshnessSeconds,
    });
    validateGateConfig(config);
    const ports = Object.freeze({ ...options.ports });
    const relationship = (identity: CommunityIdentity, peerId: string): Relationship => {
      const relation = social.service.relationshipForMessaging(identity, peerId);
      return !relation.known ? "unknown" : relation.blocked ? "blocked" : relation.friends ? "friends" : "others";
    };
    let moderation: MessageModerationService | undefined;
    let moderationPort: MessageModerationPort | undefined;
    this.service = new MessagingService(repositories.domain, clock, {
      retentionSeconds: options.retentionSeconds, windowSeconds: options.windowSeconds,
      accountMax: options.accountMax, roomMax: options.roomMax, requestMax: options.requestMax,
      allowedHosts: options.allowedHosts,
      abuse: options.abuse,
      accountCreatedAt: options.accountCreatedAt,
      relationship,
      // Nothing writes the social journal during one synchronous list, so one
      // answer per peer holds for that list. The view is dropped with it. An
      // unavailable journal throws on every ask and is never remembered.
      relationshipSnapshot: identity => {
        const asked = new Map<string, Relationship>();
        return peerId => {
          const known = asked.get(peerId) ?? relationship(identity, peerId);
          asked.set(peerId, known);
          return known;
        };
      },
      eligibility: (room, identity, now) => evaluateGate(room, identity, now, config, ports),
      captureModerationPort: port => { moderationPort = port; },
      moderation: messageId => { if (!moderation) throw new Error("Message moderation unavailable"); return moderation.isHidden(messageId); },
      moderationSnapshot: () => {
        if (!moderation) throw new Error("Message moderation unavailable");
        return moderation.hiddenMessages(); },
    });
    if (!moderationPort) throw new Error("Message moderation port unavailable");
    moderation = new MessageModerationService(repositories.moderation, moderationPort, clock, options.reviewers);
    this.moderation = moderation;
    Object.freeze(this);
  }

  static memory(social: SocialBackend, clock: () => number, options: MessagingBackendOptions): MessagingBackend {
    const repoClock = () => new Date(clock() * 1000).toISOString();
    return new MessagingBackend(social, {
      domain: new InMemoryCommunityRepository(repoClock),
      moderation: new InMemoryCommunityRepository(repoClock),
    }, clock, options);
  }

  /** Use two separate host-owned paths, not aliases or other writers' files.
   * The social backend's journals must also be distinct from both paths. */
  static file(paths: MessagingJournalPaths, social: SocialBackend, clock: () => number, options: MessagingBackendOptions): MessagingBackend {
    if (resolve(paths.domain) === resolve(paths.moderation)) throw new Error("Messaging journals require separate paths");
    const repoClock = () => new Date(clock() * 1000).toISOString();
    return new MessagingBackend(social, {
      domain: new FileCommunityRepository(paths.domain, repoClock),
      moderation: new FileCommunityRepository(paths.moderation, repoClock),
    }, clock, options);
  }
}

/** TODO(frontier: F14) Compliance-sensitive features: legal retention/erasure,
 * hold schedules and public real-data deployment require Q05 decisions.
 * This local append-only prototype has no legal deletion or publication port. */
export function messagingReleaseStatus(): { readonly state: "unavailable"; readonly reason: "frontier-pending" } {
  return { state: "unavailable", reason: "frontier-pending" };
}

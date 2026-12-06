import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { requireReconCompliance } from "@bark/compliance";
import { assertTime, requireRead } from "./moderation.js";
import { FileCommunityRepository, InMemoryCommunityRepository } from "./repository.js";
import type { CommunityRepository } from "./repository.js";
import type { CommunityIdentity } from "./types.js";

export class SocialConsentDenied extends Error { override readonly name = "SocialConsentDenied"; }

export interface SocialConsentPost {
  readonly id: string;
  readonly authorId: string;
  /** Exact content/visibility revision, not merely a post id. */
  readonly revision: number;
}

/** A private, append-only record of the author's instruction. Not a publication permit. */
export interface PromotionalConsent {
  readonly id: string;
  readonly purpose: "promotional-reuse";
  readonly postId: string;
  readonly authorId: string;
  readonly postRevision: number;
  readonly sequence: number;
  readonly granted: boolean;
  readonly createdAt: number;
}

type PostLookup = (postId: string) => SocialConsentPost | null;

function validId(id: unknown): id is string {
  return typeof id === "string" && id.trim().length > 0 && id.length <= 256;
}

function positiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function consentRecord(post: SocialConsentPost, sequence: number, granted: boolean, createdAt: number): PromotionalConsent {
  return {
    id: "social-consent-" + createHash("sha256").update(JSON.stringify([post.id, sequence])).digest("hex"),
    purpose: "promotional-reuse",
    postId: post.id,
    authorId: post.authorId,
    postRevision: post.revision,
    sequence,
    granted,
    createdAt,
  };
}

function validPost(post: SocialConsentPost | null, id: string): post is SocialConsentPost {
  return post !== null && validId(post.id) && post.id === id && validId(post.authorId) && positiveInteger(post.revision);
}

/** Current authoritative post lookup is provided by the trusted host (not a
 * client or public profile read). A hidden post can still have consent revoked.
 * No consent instruction bypasses visibility, moderation or eligibility. */
export class SocialConsentService {
  private uncertainWrite = false;

  constructor(
    private readonly repository: CommunityRepository<PromotionalConsent>,
    private readonly currentPost: PostLookup,
    private readonly clock: () => number,
  ) {
    this.replay();
  }

  static memory(currentPost: PostLookup, clock: () => number, repositoryClock: () => string): SocialConsentService {
    return new SocialConsentService(new InMemoryCommunityRepository(repositoryClock), currentPost, clock);
  }

  static file(path: string, currentPost: PostLookup, clock: () => number, repositoryClock: () => string): SocialConsentService {
    return new SocialConsentService(new FileCommunityRepository(path, repositoryClock), currentPost, clock);
  }

  private replay(): Map<string, PromotionalConsent[]> {
    const histories = new Map<string, PromotionalConsent[]>();
    try {
      for (const record of this.repository.all()) {
        if (!record || !validId(record.postId) || typeof record.granted !== "boolean" || !positiveInteger(record.postRevision)) {
          throw new Error();
        }
        assertTime(record.createdAt);
        const post = this.currentPost(record.postId);
        const history = histories.get(record.postId) ?? [];
        const prior = history.at(-1);
        if (!validPost(post, record.postId) || record.authorId !== post.authorId ||
            record.postRevision > post.revision || record.sequence !== history.length + 1 ||
            (prior && (record.postRevision < prior.postRevision || record.createdAt < prior.createdAt ||
              (record.postRevision === prior.postRevision && record.granted === prior.granted))) ||
            !isDeepStrictEqual(record, consentRecord({ ...post, revision: record.postRevision },
              record.sequence, record.granted, record.createdAt))) {
          throw new Error();
        }
        history.push(structuredClone(record));
        histories.set(record.postId, history);
      }
    } catch {
      // Do not report stored actors, private post ids, content, or source errors.
      throw new Error("Invalid or unavailable social consent journal");
    }
    return histories;
  }

  private ownedPost(identity: CommunityIdentity, postId: string): SocialConsentPost {
    try { requireRead(identity); } catch { throw new SocialConsentDenied("Owned social post required"); }
    const post = validId(postId) ? this.currentPost(postId) : null;
    if (!validPost(post, postId) || post.authorId !== identity.principalId) {
      throw new SocialConsentDenied("Owned social post required");
    }
    return { id: post.id, authorId: post.authorId, revision: post.revision };
  }

  set(identity: CommunityIdentity, postId: string, granted: boolean): PromotionalConsent {
    const post = this.ownedPost(identity, postId);
    if (typeof granted !== "boolean") throw new Error("Explicit social consent instruction required");
    if (this.uncertainWrite) throw new Error("Social consent write outcome uncertain; reopen and validate");
    const history = this.replay().get(postId) ?? [];
    const prior = history.at(-1);
    if (prior?.postRevision === post.revision && prior.granted === granted) return prior;
    const now = this.clock();
    assertTime(now);
    if (prior && now < prior.createdAt) throw new Error("Local clock moved backwards");
    const record = consentRecord(post, history.length + 1, granted, now);
    try {
      this.repository.append(record);
    } catch {
      this.uncertainWrite = true;
      throw new Error("Social consent write outcome uncertain; reopen and validate");
    }
    return structuredClone(record);
  }

  /** Owner-only instruction history, not an implicitly public consent field. */
  history(identity: CommunityIdentity, postId: string): readonly PromotionalConsent[] {
    this.ownedPost(identity, postId);
    return this.replay().get(postId) ?? [];
  }

  /** No record for the current revision means no current permission. A
   * revocation is retained as an explicit negative instruction. */
  current(identity: CommunityIdentity, postId: string): PromotionalConsent | null {
    const post = this.ownedPost(identity, postId);
    if (this.uncertainWrite) throw new Error("Social consent write outcome uncertain; reopen and validate");
    const latest = this.replay().get(postId)?.at(-1);
    return latest?.postRevision === post.revision ? latest : null;
  }
}

/** TODO(frontier: F14) Promotional publication requires the approved audience,
 * processing, retention and revocation policy. Even an explicit consent record
 * is insufficient; this package has no publication/reuse effect port. */
export function promotionalReuseStatus(): { readonly state: "unavailable"; readonly reason: "frontier-pending" } {
  requireReconCompliance("promotion");
  return { state: "unavailable", reason: "frontier-pending" };
}

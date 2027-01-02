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

/** What the records read so far amount to. It never changes, because later records go into a copy of
 * its containers. So a refused record leaves no trace, and a read that host code interrupts keeps its own. */
interface ConsentReplay {
  /** Every record, in journal order. */
  readonly records: readonly PromotionalConsent[];
  /** The last record of each post, by post id. */
  readonly latest: ReadonlyMap<string, PromotionalConsent>;
}
const unread: ConsentReplay = { records: [], latest: new Map() };

/** The replay with the next records behind it, or a refusal. What is kept is built here from the
 * values that were checked, so no object of the journal can change it later. */
function extend(from: ConsentReplay, added: readonly PromotionalConsent[]): ConsentReplay {
  if (!Array.isArray(added)) throw new Error();
  if (added.length === 0) return from;
  const records = [...from.records], latest = new Map(from.latest);
  for (let i = 0; i < added.length; i++) {
    const record: PromotionalConsent = added[i];
    const { postId, authorId, postRevision, sequence, granted, createdAt } = record;
    if (!validId(postId) || !validId(authorId) || typeof granted !== "boolean" || !positiveInteger(postRevision)) throw new Error();
    assertTime(createdAt);
    const prior = latest.get(postId);
    const accepted = consentRecord({ id: postId, authorId, revision: postRevision }, sequence, granted, createdAt);
    if (sequence !== (prior?.sequence ?? 0) + 1 ||
        (prior && (authorId !== prior.authorId || postRevision < prior.postRevision || createdAt < prior.createdAt ||
          (postRevision === prior.postRevision && granted === prior.granted))) ||
        !isDeepStrictEqual(record, accepted)) {
      throw new Error();
    }
    records.push(accepted);
    latest.set(postId, accepted);
  }
  return { records, latest };
}

/** Current authoritative post lookup is provided by the trusted host (not a
 * client or public profile read). A hidden post can still have consent revoked.
 * No consent instruction bypasses visibility, moderation or eligibility. */
export class SocialConsentService {
  private uncertainWrite = false;
  /** The last replay that was accepted, and the reader that its records came from. It names authors
   * and private posts: a # field stays out of a logged or serialized service. */
  #kept = unread;
  #reader?: CommunityRepository<PromotionalConsent>["all"];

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

  /** What a replay of the whole journal gives now. The kept one is only a start: on every call the
   * journal must confirm that it ends where that replay ended, and name the records behind it.
   * Without that, every record is read again. Either way the host is asked about every post again.
   * It refuses a post that is unavailable, has another author or lost a revision. */
  private replay(): ConsentReplay {
    try {
      const kept = this.#kept, reader = this.repository.all; // the one used is the one vouched for
      const added = reader === this.#reader
        ? this.repository.since?.(kept.records.length, kept.records.at(-1)?.id ?? "", reader) : undefined;
      const replay = added ? extend(kept, added) : extend(unread, reader.call(this.repository));
      // Records are only ever added. If one that was read before is gone, a revocation may be gone too.
      if (!added && !isDeepStrictEqual(replay.records.slice(0, kept.records.length), kept.records)) throw new Error();
      // The last record has the highest revision of its post, and every record of a post has the same author.
      for (const [postId, last] of replay.latest) {
        const post = this.postNow(postId);
        if (!post || post.authorId !== last.authorId || post.revision < last.postRevision) throw new Error();
      }
      this.#kept = replay;
      this.#reader = reader;
      return replay;
    } catch {
      // Do not report stored actors, private post ids, content, or source errors.
      throw new Error("Invalid or unavailable social consent journal");
    }
  }

  /** The host's present answer about a post, each field read once. Null unless it is complete and about this post. */
  private postNow(postId: string): SocialConsentPost | null {
    const post = this.currentPost(postId);
    if (!post) return null;
    const { id, authorId, revision } = post;
    return id === postId && validId(authorId) && positiveInteger(revision) ? { id, authorId, revision } : null;
  }

  private ownedPost(identity: CommunityIdentity, postId: string): SocialConsentPost {
    try { requireRead(identity); } catch { throw new SocialConsentDenied("Owned social post required"); }
    const post = validId(postId) ? this.postNow(postId) : null;
    if (!post || post.authorId !== identity.principalId) throw new SocialConsentDenied("Owned social post required");
    return post;
  }

  set(identity: CommunityIdentity, postId: string, granted: boolean): PromotionalConsent {
    const post = this.ownedPost(identity, postId);
    if (typeof granted !== "boolean") throw new Error("Explicit social consent instruction required");
    if (this.uncertainWrite) throw new Error("Social consent write outcome uncertain; reopen and validate");
    const prior = this.replay().latest.get(postId);
    if (prior?.postRevision === post.revision && prior.granted === granted) return { ...prior };
    const now = this.clock();
    assertTime(now);
    if (prior && now < prior.createdAt) throw new Error("Local clock moved backwards");
    const record = consentRecord(post, (prior?.sequence ?? 0) + 1, granted, now);
    try {
      this.repository.append(record);
    } catch {
      this.uncertainWrite = true;
      throw new Error("Social consent write outcome uncertain; reopen and validate");
    }
    return { ...record };
  }

  /** Owner-only instruction history, not an implicitly public consent field. */
  history(identity: CommunityIdentity, postId: string): readonly PromotionalConsent[] {
    this.ownedPost(identity, postId);
    return this.replay().records.filter(record => record.postId === postId).map(record => ({ ...record }));
  }

  /** No record for the current revision means no current permission. A
   * revocation is retained as an explicit negative instruction. */
  current(identity: CommunityIdentity, postId: string): PromotionalConsent | null {
    const post = this.ownedPost(identity, postId);
    if (this.uncertainWrite) throw new Error("Social consent write outcome uncertain; reopen and validate");
    const latest = this.replay().latest.get(postId);
    return latest?.postRevision === post.revision ? { ...latest } : null;
  }
}

/** TODO(frontier: F14) Promotional publication requires the approved audience,
 * processing, retention and revocation policy. Even an explicit consent record
 * is insufficient; this package has no publication/reuse effect port. */
export function promotionalReuseStatus(): { readonly state: "unavailable"; readonly reason: "frontier-pending" } {
  requireReconCompliance("promotion");
  return { state: "unavailable", reason: "frontier-pending" };
}

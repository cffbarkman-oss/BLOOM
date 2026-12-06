import { createHash } from "node:crypto";
import { rollingBudget } from "@bark/api";
import { requireReconCompliance } from "@bark/compliance";
import { attribute } from "./attribution.js";
import type { AttributionInput } from "./attribution.js";
import { assertTime, canPublish, isRestricted, replayCommunity } from "./moderation.js";
import { conservativeContentPolicy, loadChatPolicy, parseChatPolicy } from "./policy.js";
import type { ChatPolicy, ContentPolicy } from "./policy.js";
import type { CommunityRepository } from "./repository.js";
import { sanitize } from "./sanitize.js";
import type { CommunityIdentity, CommunityPost, CommunityRecord, PostKind } from "./types.js";

export interface PostInput {
  readonly projectId: string;
  readonly kind: PostKind;
  readonly text: string;
  readonly source: AttributionInput;
  readonly idempotencyKey: string;
}

export class PostingDenied extends Error {
  override readonly name = "PostingDenied";
  constructor(readonly reasons: readonly string[]) { super(reasons.join("; ")); }
}

function deny(reason: string): never { throw new PostingDenied([reason]); }

function sourceReference(post: CommunityPost): AttributionInput {
  return post.attribution.origin === "x" ? { origin: "x", post: post.attribution.post } : { origin: "bark" };
}

function duplicateKey(post: CommunityPost): string {
  // Ignore flat presentation and whitespace, but preserve exact link destinations.
  const words = post.content.map(node => node.text).join("").trim().replace(/\s+/gu, " ").normalize("NFC");
  const links = post.content.flatMap(node => node.kind === "link" ? [node.href] : []);
  return JSON.stringify([words, links, sourceReference(post)]);
}

/** Offline synchronous single-writer service; no subscription, ranking or trading inputs. */
export class PostingService {
  private readonly policy: ChatPolicy;
  constructor(
    private readonly repository: CommunityRepository<CommunityRecord>,
    private readonly clock: () => number,
    policy: ChatPolicy = loadChatPolicy(),
    private readonly contentPolicy: ContentPolicy = conservativeContentPolicy,
  ) {
    this.policy = parseChatPolicy(policy);
  }

  post(identity: CommunityIdentity, input: PostInput): CommunityPost {
    if (typeof input.projectId !== "string" || !input.projectId.trim() || input.projectId.length > 256 ||
        (input.kind !== "announcement" && input.kind !== "chat") ||
        typeof input.idempotencyKey !== "string" || !/^[A-Za-z0-9._:-]{1,128}$/.test(input.idempotencyKey)) {
      deny("Invalid post input");
    }
    if (!canPublish(identity, input.kind, input.projectId)) deny("Posting grant required");
    // No approved Q05 publication scope for either project announcements or
    // chat. Local posting grants and content policy do not establish it.
    requireReconCompliance("publication");
    const attribution = attribute(identity, input.projectId, input.source);
    const id = "post-" + createHash("sha256").update(JSON.stringify([identity.principalId, input.projectId, input.idempotencyKey])).digest("hex");
    const state = replayCommunity(this.repository.all());
    const existing = this.repository.get(id);
    if (existing !== undefined) {
      if (existing.kind !== "post" || existing.post.kind !== input.kind || existing.original !== input.text ||
          existing.post.projectId !== input.projectId || existing.post.authorId !== identity.principalId ||
          JSON.stringify(sourceReference(existing.post)) !== JSON.stringify(attribution.origin === "x"
            ? { origin: "x", post: attribution.post } : { origin: "bark" })) {
        deny("Idempotency conflict");
      }
      // Replay is not a new post, does not reset limits or restore visibility.
      requireReconCompliance("publication");
      return existing.post;
    }

    if (input.kind === "chat" && isRestricted(state, input.projectId, identity.principalId)) deny("Project chat restricted");
    const limit = input.kind === "chat" ? this.policy.maxChatLength : this.policy.maxAnnouncementLength;
    if (typeof input.text !== "string" || !input.text.trim() || input.text.length > limit) deny("Post length limit");
    const content = sanitize(input.text, this.policy.allowedHosts);
    if (!content.some(node => node.text.trim())) deny("Post length limit");
    if (content.filter(node => node.kind === "link").length > this.policy.maxLinks) deny("Link limit");
    const now = this.clock(); assertTime(now);
    const common = { id, projectId: input.projectId, authorId: identity.principalId, createdAt: now, content, attribution };
    const post: CommunityPost = input.kind === "announcement"
      ? { ...common, kind: "announcement", authorRole: "creator" }
      : { ...common, kind: "chat" };

    const prior = [...state.posts.values()].filter(item => item.projectId === input.projectId &&
      item.authorId === identity.principalId && item.kind === input.kind);
    if (prior.some(item => item.createdAt > now)) deny("Local clock moved backwards");
    // Accepted journal entries return their tokens after the complete rolling
    // window; denied submissions and idempotent replays do not consume one.
    if (!rollingBudget({ max: this.policy.maxPostsPerWindow, windowSeconds: this.policy.rateWindowSeconds },
      prior.map(item => item.createdAt), now).allowed) {
      deny("Post rate limit");
    }
    if (prior.some(item => now - item.createdAt < this.policy.duplicateWindowSeconds && duplicateKey(item) === duplicateKey(post))) {
      deny("Duplicate content");
    }
    const result = this.contentPolicy.decide(structuredClone(post));
    if (!result || !Array.isArray(result.reasons) || !result.reasons.length ||
        !result.reasons.every(reason => typeof reason === "string" && reason.trim())) deny("Content policy unavailable");
    if (result.decision !== "allow") throw new PostingDenied(result.reasons);
    requireReconCompliance("publication");
    this.repository.append({ id, kind: "post", post, original: input.text });
    return post;
  }
}

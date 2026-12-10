import { createHash, randomUUID } from "node:crypto";
import { rollingBudget } from "@bark/api";
import { requireReconCompliance } from "@bark/compliance";
import { attribute } from "./attribution.js";
import type { AttributionInput } from "./attribution.js";
import { assertTime, canPublish, isRestricted, isVisible, replayCommunity } from "./moderation.js";
import { conservativeContentPolicy, loadChatPolicy, parseChatPolicy } from "./policy.js";
import type { ChatPolicy, ContentPolicy } from "./policy.js";
import type { CommunityRepository } from "./repository.js";
import { assessAbuse, parseAbusePolicy, type AbuseEvidence, type AbusePolicy } from "./abuse.js";
import type { PreferenceStore } from "./preferences.js";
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
export interface ProjectAbuseOptions {
  readonly policy: AbusePolicy;
  /** Same private preference store used by CommunityQueries. */
  readonly preferences: PreferenceStore;
  /** Trusted host account-creation evidence; missing remains unknown. */
  readonly accountCreatedAt?: (principalId: string) => number | null;
}

export class PostingService {
  private readonly policy: ChatPolicy;
  private readonly abuse: ProjectAbuseOptions | undefined;
  private writeFailed = false;
  constructor(
    private readonly repository: CommunityRepository<CommunityRecord>,
    private readonly clock: () => number,
    policy: ChatPolicy = loadChatPolicy(),
    private readonly contentPolicy: ContentPolicy = conservativeContentPolicy,
    abuse?: ProjectAbuseOptions,
  ) {
    this.policy = parseChatPolicy(policy);
    if (abuse) this.abuse = { ...abuse, policy: parseAbusePolicy(abuse.policy) };
  }

  private append(record: CommunityRecord): void {
    replayCommunity([...this.repository.all(), record]);
    try { this.repository.append(record); }
    catch (error) { this.writeFailed = true; throw error; }
  }

  post(identity: CommunityIdentity, input: PostInput): CommunityPost {
    if (this.writeFailed) deny("Community journal requires validated reopen");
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
    const records = this.repository.all();
    const state = replayCommunity(records);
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

    if (!this.abuse && records.some(record => record.kind === "abuse-denied" ||
        (record.kind === "post" && Object.hasOwn(record, "abuseAccount")))) {
      deny("Synthetic abuse configuration required");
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
    // Existing duplicate denial and content policy remain authoritative.
    // The optional detector cannot grant admission they previously refused.
    const duplicate = prior.some(item => now - item.createdAt < this.policy.duplicateWindowSeconds && duplicateKey(item) === duplicateKey(post));
    if (duplicate && !this.abuse) deny("Duplicate content");
    let accountCreatedAt: number | null = null;
    try {
      const observed = this.abuse?.accountCreatedAt?.(identity.principalId);
      if (typeof observed === "number" && Number.isSafeInteger(observed) && observed >= 0 && observed <= now) accountCreatedAt = observed;
    } catch { /* Missing or invalid host evidence remains unknown. */ }
    let evidence: AbuseEvidence | undefined;
    if (this.abuse) {
      if (records.some(record => (record.kind === "post" && record.post.createdAt > now) ||
          (record.kind === "abuse-denied" && record.abuse.at > now))) deny("Local clock moved backwards");
      const prefs = this.abuse.preferences.get(identity);
      const excluded = new Set([...prefs.muted, ...prefs.blocked]);
      const assessment = assessAbuse({
        now, authorId: identity.principalId, accountCreatedAt, content, room: input.kind === "chat",
        prior: records.flatMap(record => {
          if (record.kind !== "post" || record.post.projectId !== post.projectId || record.post.kind !== post.kind) return [];
          const p = record.post;
          if (now - p.createdAt >= Math.max(this.abuse!.policy.windowSeconds, this.abuse!.policy.duplicateWindowSeconds, this.abuse!.policy.slowModeSeconds)) return [];
          return [{ authorId: p.authorId, at: p.createdAt, accountCreatedAt: record.abuseAccount?.createdAt ?? null,
            content: isVisible(state, p) && !excluded.has(p.authorId) ? p.content : null }];
        }),
      }, this.abuse.policy);
      if (assessment.reasons.length) evidence = { synthetic: true, id, at: now, assessment, appeal: "unfiled" };
    }
    const result = this.contentPolicy.decide(structuredClone(post));
    if (!result || !Array.isArray(result.reasons) || !result.reasons.length ||
        !result.reasons.every(reason => typeof reason === "string" && reason.trim())) deny("Content policy unavailable");
    if (duplicate || result.decision !== "allow" || (evidence && evidence.assessment.retryAfterSeconds !== null)) {
      if (evidence) {
        requireReconCompliance("publication");
        // Coalesce repeated refusal observations on the private principal /
        // project pair, without extending the actual rate limit.
        const recent = records.some(record => record.kind === "abuse-denied" &&
          record.actorId === identity.principalId && record.projectId === input.projectId &&
          now - record.abuse.at < (record.abuse.assessment.retryAfterSeconds ?? this.abuse!.policy.windowSeconds));
        if (!recent) {
          const evidenceId = "abuse-denial-" + randomUUID();
          this.append({ id: evidenceId, kind: "abuse-denied", projectId: input.projectId,
            actorId: identity.principalId, abuse: { ...evidence, id: evidenceId } });
        }
      }
      if (duplicate) deny("Duplicate content");
      if (result.decision !== "allow") throw new PostingDenied(result.reasons);
      deny("Room temporarily throttled");
    }
    requireReconCompliance("publication");
    this.append({ id, kind: "post", post, original: input.text,
      ...(this.abuse ? { abuseAccount: { synthetic: true as const, createdAt: accountCreatedAt } } : {}), ...(evidence ? { abuse: evidence } : {}) });
    return post;
  }
}

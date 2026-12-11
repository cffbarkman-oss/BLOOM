/** Offline storage-parity contracts. A factory opens a fresh, isolated journal
 * on its first call; later calls address the same committed records (a new
 * handle for durable implementations). No production transport or provider. */
import assert from "node:assert/strict";
import type { CommunityRepository, JournalRecord } from "../src/repository.js";
import { PreferenceStore } from "../src/preferences.js";
import { PostingService, type PostInput } from "../src/posting.js";
import { ModerationService, isVisible, replayCommunity } from "../src/moderation.js";
import { SocialService } from "../src/social.js";
import { SocialModerationService, type SocialModerationRecord } from "../src/social-moderation.js";
import { SocialConsentService, type PromotionalConsent } from "../src/social-consent.js";
import type { CommunityIdentity, CommunityRecord } from "../src/types.js";
import type { SocialRecord } from "../src/social-types.js";
import type { ChatPolicy } from "../src/policy.js";

export type OpenJournal<T extends JournalRecord> = () => CommunityRepository<T>;
const fixture = { synthetic: true, now: 1767225600, project: "synthetic-project" } as const;
const clock = () => fixture.now;
export const repositoryClock = () => new Date(clock() * 1000).toISOString();
function actor(principalId: string): CommunityIdentity {
  return { principalId, credential: { id: "synthetic-credential-" + principalId, scopes: ["read"] },
    roles: [], chatProjects: [fixture.project] };
}
const author = actor("synthetic-author");
const viewer = actor("synthetic-viewer");
const moderator: CommunityIdentity = { ...actor("synthetic-moderator"), roles: [{ role: "bark-moderator" }] };
const policy: ChatPolicy = { status: "PREFERRED planning values, not final", maxChatLength: 200,
  maxAnnouncementLength: 400, maxLinks: 0, maxPostsPerWindow: 10, rateWindowSeconds: 60,
  duplicateWindowSeconds: 60, allowedHosts: [] };

export interface SyntheticJournalRecord extends JournalRecord {
  readonly synthetic: true;
  readonly nested: { text: string; units: bigint };
}

/** Generic create-only semantics: distinct IDs, exact opaque data, detached
 * input/output, duplicate rejection, append order and recovery. */
export function journalRepositoryContract(open: OpenJournal<SyntheticJournalRecord>): void {
  const repo = open();
  assert.deepEqual(repo.all(), []);
  assert.equal(repo.get("missing"), undefined);
  const first = { synthetic: true as const, id: "z-first", nested: { text: "initial", units: 2n ** 70n } };
  const second = { ...first, id: "a-second", nested: { text: "other", units: 0n } };
  const expected = structuredClone([first, second]);
  repo.append(first);
  repo.append(second);
  assert.deepEqual(repo.get(first.id), expected[0]);
  first.nested.text = "mutated input";
  repo.get(first.id)!.nested.units = 0n;
  repo.all()[0]!.nested.text = "mutated read";
  assert.throws(() => repo.append(expected[0]!));
  assert.throws(() => repo.append(first));
  assert.deepEqual(repo.all(), expected);
  assert.deepEqual(open().all(), expected);
}

/** Announcements/chat share one ordered stream with moderation actions.
 * PostingService's scoped idempotency key is mapped to its stored record ID. */
export function communityRepositoryContract(open: OpenJournal<CommunityRecord>): void {
  let repo = open();
  const input: PostInput = { projectId: fixture.project, kind: "chat", text: "Synthetic chat",
    source: { origin: "bark" }, idempotencyKey: "synthetic-post-key" };
  let posting = new PostingService(repo, clock, policy);
  const post = posting.post(author, input);
  const creator: CommunityIdentity = { ...author, roles: [{ role: "creator", projectId: fixture.project }] };
  const announcement = posting.post(creator, { ...input, kind: "announcement", text: "Synthetic announcement",
    idempotencyKey: "synthetic-announcement-key" });
  assert.deepEqual(posting.post(author, input), post);
  assert.throws(() => posting.post(author, { ...input, text: "Different instruction" }), /Idempotency conflict/);
  assert.equal(repo.all().length, 2);

  let moderation = new ModerationService(repo, clock);
  const action = moderation.moderate(moderator, { id: "synthetic-hide", projectId: fixture.project,
    role: "bark-moderator", action: "hide", target: { kind: "post", postId: post.id },
    reason: "Synthetic moderation", ground: "spam" });
  assert.equal(isVisible(replayCommunity(repo.all()), post), false);
  const initial = repo.all();
  repo = open();
  assert.deepEqual(repo.all(), initial);
  posting = new PostingService(repo, clock, policy);
  assert.deepEqual(posting.post(author, input), post);
  assert.deepEqual(repo.all(), initial, "replay must not add records or lift moderation");
  moderation = new ModerationService(repo, clock);
  moderation.reverse(moderator, "synthetic-reversal", action.id, "bark-moderator", "Synthetic reversal");
  const recovered = open().all();
  assert.deepEqual(recovered.slice(0, initial.length), initial);
  const state = replayCommunity(recovered);
  assert.equal(isVisible(state, post), true);
  assert.equal(isVisible(state, announcement), true);
}

/** Preference values are mutable projections of an immutable revision stream.
 * Owner-scoped reads, no-op retries, disable/re-enable, and restart behavior. */
export function preferenceRepositoryContract(open: () => Pick<PreferenceStore, "get" | "set">): void {
  let store = open();
  assert.deepEqual(store.get(author), { muted: [], blocked: [] });
  store.set(author, viewer.principalId, "mute", true);
  store.set(author, viewer.principalId, "mute", true);
  store.set(author, viewer.principalId, "block", true);
  assert.deepEqual(store.get(viewer), { muted: [], blocked: [] });
  (store.get(author).muted as string[]).splice(0);
  assert.deepEqual(store.get(author), { muted: [viewer.principalId], blocked: [viewer.principalId] });
  store = open();
  store.set(author, viewer.principalId, "mute", false);
  assert.deepEqual(open().get(author), { muted: [], blocked: [viewer.principalId] });
  assert.throws(() => store.set(author, author.principalId, "mute", true));
  store.set(author, viewer.principalId, "mute", true);
  assert.deepEqual(open().get(author), { muted: [viewer.principalId], blocked: [viewer.principalId] });
}

/** Profile changes and post edits are new events, not updates to old rows. */
export function socialRepositoryContract(open: OpenJournal<SocialRecord>): void {
  let repo = open();
  let service = new SocialService(repo, clock);
  const p = service.upsertProfile(author, { handle: "synthetic_author", displayName: "Synthetic author", bio: "First bio" });
  service.upsertProfile(viewer, { handle: "synthetic_viewer", displayName: "Synthetic viewer", bio: "Viewer bio" });
  service.follow(viewer, author.principalId, true);
  const post = service.publish(author, { kind: "ruff", text: "Synthetic original", visibility: "public",
    link: { kind: "project", id: fixture.project } });
  const prefix = repo.all();
  service.upsertProfile(author, { handle: p.handle, displayName: p.displayName, bio: "Changed bio" });
  const edit = service.edit(author, post.id, { text: "Synthetic edited", visibility: "private" });
  assert.equal(edit.revision, 2);
  assert.deepEqual(service.ownHistory(author, post.id), [post, edit]);
  (service.ownHistory(author, post.id)[0]!.content as unknown[]).splice(0);
  assert.deepEqual(repo.all().slice(0, prefix.length), prefix);
  assert.equal(repo.all().length, prefix.length + 2);
  repo = open();
  service = new SocialService(repo, clock);
  assert.deepEqual(service.ownHistory(author, post.id), [post, edit]);
  assert.equal(service.profile(author, author.principalId)?.bio[0]?.text, "Changed bio");
  assert.equal(service.post(viewer, post.id), null);
}

/** Durable moderation records retain their earlier actions through reversals. */
export function socialModerationRepositoryContract(open: OpenJournal<SocialModerationRecord>): void {
  const target = { kind: "post", id: "synthetic-post" } as const;
  let repo = open();
  const owner = () => author.principalId;
  let service = new SocialModerationService(repo, owner, clock);
  const action = service.moderate(moderator, { id: "synthetic-action", target,
    action: "hide", ground: "spam", reason: "Synthetic report" });
  assert.equal(service.isHidden(target), true);
  assert.throws(() => service.moderate(moderator, { id: action.id, target,
    action: "hide", ground: "spam", reason: "Synthetic duplicate" }));
  const prefix = repo.all();
  repo = open();
  service = new SocialModerationService(repo, owner, clock);
  assert.equal(service.isHidden(target), true);
  service.reverse(moderator, "synthetic-reversal", action.id, "Synthetic correction");
  const recovered = open();
  assert.deepEqual(recovered.all().slice(0, 1), prefix);
  assert.equal(recovered.all().length, 2);
  assert.equal(new SocialModerationService(recovered, owner, clock).isHidden(target), false);
}

/** Consent retry is scoped to the same post revision/instruction. Revocation
 * and later revision grants remain distinct, ordered audit records. */
export function socialConsentRepositoryContract(open: OpenJournal<PromotionalConsent>): void {
  let revision = 1;
  const id = "synthetic-post";
  const lookup = () => ({ id, authorId: author.principalId, revision });
  let repo = open();
  let service = new SocialConsentService(repo, lookup, clock);
  const grant = service.set(author, id, true);
  assert.deepEqual(service.set(author, id, true), grant);
  assert.equal(repo.all().length, 1);
  repo = open();
  service = new SocialConsentService(repo, lookup, clock);
  const revoke = service.set(author, id, false);
  assert.equal(revoke.granted, false);
  revision++;
  assert.equal(service.current(author, id), null);
  const secondGrant = service.set(author, id, true);
  const recovered = new SocialConsentService(open(), lookup, clock);
  assert.deepEqual(recovered.history(author, id), [grant, revoke, secondGrant]);
  assert.deepEqual(recovered.current(author, id), secondGrant);
  assert.throws(() => recovered.history(viewer, id));
}

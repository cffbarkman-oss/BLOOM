import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { MessagingBackend } from "@bark/messaging";
import {
  SocialBackend,
} from "@bark/community";
import type {
  CommunityIdentity, RoleGrant,
} from "@bark/community";

const fixture = { synthetic: true, assetId: "synthetic-asset", hiddenWallet: "synthetic-private-wallet",
  sharedWallet: "synthetic-shared-wallet" } as const;

function identity(principalId: string, roles: readonly RoleGrant[] = []): CommunityIdentity {
  return { principalId, credential: { id: principalId + "-credential", scopes: ["read"] }, chatProjects: [], roles };
}

test("social user flow replays independent durable domain, moderation and consent journals without resurfacing private data", () => {
  const dir = mkdtempSync(join(tmpdir(), "social-store.synthetic."));
  try {
    assert.equal(fixture.synthetic, true);
    const path = (kind: string) => join(dir, kind + ".synthetic.jsonl");
    let now = 100;
    const clock = () => now;
    const author = identity("synthetic-author");
    const friend = identity("synthetic-friend");
    const stranger = identity("synthetic-stranger");
    const moderator = identity("synthetic-moderator", [{ role: "bark-moderator" }]);
    const reviewer = identity("synthetic-reviewer", [{ role: "independent-reviewer" }]);

    assert.throws(() => SocialBackend.file({ domain: path("domain"), moderation: path("domain"), consent: path("consent") }, clock), /separate paths/);

    function open() {
      const backend = SocialBackend.file({ domain: path("domain"), moderation: path("moderation"), consent: path("consent") }, clock, {
        reviewers: { isAssigned: (reviewerId, scope, appealId) =>
          reviewerId === reviewer.principalId && scope === "social" && appealId === "synthetic-appeal" },
      });
      return { social: backend.service, moderation: backend.moderation, consent: backend.consent };
    }

    let { social, moderation, consent } = open();
    social.upsertProfile(author, { handle: "synthetic_author", displayName: "Synthetic author", bio: "Synthetic bio",
      privacy: { visibility: "public" } });
    social.upsertProfile(friend, { handle: "synthetic_friend", displayName: "Synthetic friend", bio: "" });
    social.setWallet(author, fixture.hiddenWallet, false);
    social.setWallet(author, fixture.sharedWallet, true);
    const wallets = JSON.stringify(social.profile(stranger, author.principalId));
    assert.ok(wallets.includes(fixture.sharedWallet));
    assert.ok(!wallets.includes(fixture.hiddenWallet));

    social.follow(friend, author.principalId, true);
    social.friendship(friend, author.principalId, "request");
    social.friendship(author, friend.principalId, "accept");
    const published = social.publish(author, { kind: "thesis", text: "Synthetic prediction", link: { kind: "asset", id: fixture.assetId },
      evidenceReferences: ["synthetic-evidence"], visibility: "friends" });
    assert.deepEqual(social.feed(friend, "home").items.map(post => post.id), [published.id]);
    assert.equal(social.post(stranger, published.id), null);
    consent.set(author, published.id, true);
    now++;
    moderation.moderate(moderator, { id: "synthetic-action", target: { kind: "profile", id: author.principalId },
      action: "hide", ground: "spam", reason: "Synthetic moderated profile" });
    assert.equal(social.profile(friend, author.principalId), null);
    assert.equal(social.post(friend, published.id), null);
    assert.deepEqual(social.feed(friend, "asset", fixture.assetId).items, []);
    moderation.appeal(author, "synthetic-appeal", "synthetic-action", "Synthetic appeal");
    consent.set(author, published.id, false);
    now++;
    ({ social, moderation, consent } = open());
    assert.equal(social.post(friend, published.id), null);
    assert.equal(consent.current(author, published.id)?.granted, false);
    assert.equal(moderation.ownAppeals(author)[0]?.state, "pending");

    moderation.decide(reviewer, "synthetic-decision", "synthetic-appeal", "overturned", "Synthetic independent decision");
    assert.equal(social.post(friend, published.id)?.id, published.id);
    social.edit(author, published.id, { text: "Synthetic private correction", visibility: "private" });
    assert.equal(consent.current(author, published.id), null);
    assert.equal(social.post(friend, published.id), null);
    assert.equal(social.ownHistory(author, published.id).length, 2);
    assert.equal(consent.history(author, published.id).length, 2);
    now++;
    ({ social, moderation, consent } = open());
    assert.equal(social.post(friend, published.id), null);
    assert.equal(social.ownHistory(author, published.id).length, 2);
    assert.equal(moderation.ownAppeals(author)[0]?.state, "decided");
    assert.equal(consent.history(author, published.id).at(-1)?.granted, false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("privacy and consent decisions survive reopening all social and messaging journals", () => {
  assert.equal(fixture.synthetic, true);
  const directory = mkdtempSync(join(tmpdir(), "social-consent-flow.synthetic."));
  try {
    const path = (name: string) => join(directory, name + ".synthetic.jsonl");
    let now = 100;
    const clock = () => now;
    const author = identity("synthetic-author");
    const friend = identity("synthetic-friend");
    function open() {
      const social = SocialBackend.file({
        domain: path("social"), moderation: path("social-mod"), consent: path("consent"),
      }, clock);
      const messages = MessagingBackend.file({
        domain: path("messages"), moderation: path("message-mod"),
      }, social, clock, {
        retentionSeconds: 120, windowSeconds: 60, accountMax: 20, roomMax: 20, requestMax: 2, inviteMax: 20,
        holderFreshnessSeconds: 10, subscriptionFreshnessSeconds: 20,
      });
      return { social, messages };
    }
    let { social, messages } = open();
    social.service.upsertProfile(author, { handle: "synthetic_author", displayName: "Synthetic author",
      bio: "Synthetic profile", privacy: { visibility: "friends", allowTranslation: true, allowTranscription: true } });
    social.service.upsertProfile(friend, { handle: "synthetic_friend", displayName: "Synthetic friend", bio: "" });
    social.service.setWallet(author, fixture.sharedWallet, true);
    social.service.friendship(author, friend.principalId, "request");
    social.service.friendship(friend, author.principalId, "accept");
    const post = social.service.publish(author, { kind: "ruff", text: "Synthetic opinion",
      link: { kind: "asset", id: fixture.assetId }, visibility: "friends" });
    social.consent.set(author, post.id, true);
    const dm = messages.service.openConversation(author, friend.principalId, "synthetic-conversation");
    const scope = { kind: "dm", id: dm.id } as const;
    messages.service.send(author, scope, "Synthetic conversation", "synthetic-message");
    assert.equal(social.service.profile(friend, author.principalId)?.id, author.principalId);
    assert.equal(messages.service.messages(friend, scope).items.length, 1);

    // Withdraw all recorded permissions before reopening the private journals.
    now++;
    social.service.upsertProfile(author, { handle: "synthetic_author", displayName: "Synthetic author",
      bio: "Synthetic profile", privacy: { visibility: "private", allowTranslation: false, allowTranscription: false } });
    social.service.setWallet(author, fixture.sharedWallet, false);
    social.consent.set(author, post.id, false);
    social.service.preference(author, friend.principalId, "block", true);

    ({ social, messages } = open());
    const profile = social.service.profile(author, author.principalId);
    assert.ok(profile);
    assert.deepEqual(profile.wallets, []);
    assert.equal(profile.privacy.allowTranslation, false);
    assert.equal(profile.privacy.allowTranscription, false);
    assert.equal(social.consent.current(author, post.id)?.granted, false);
    assert.equal(social.service.profile(friend, author.principalId), null);
    assert.equal(social.service.post(friend, post.id), null);
    assert.deepEqual(social.service.feed(friend, "asset", fixture.assetId).items, []);
    assert.throws(() => messages.service.messages(friend, scope));
    assert.throws(() => messages.service.events(friend, scope));
    assert.deepEqual(messages.service.conversations(friend), []);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

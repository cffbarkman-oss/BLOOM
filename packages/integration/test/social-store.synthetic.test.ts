import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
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

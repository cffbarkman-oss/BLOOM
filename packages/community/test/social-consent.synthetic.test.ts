import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { FileCommunityRepository, InMemoryCommunityRepository } from "../src/repository.js";
import { promotionalReuseStatus, SocialConsentService } from "../src/social-consent.js";
import type { PromotionalConsent, SocialConsentPost } from "../src/social-consent.js";
import type { CommunityIdentity } from "../src/types.js";

const synthetic = true;
const owner: CommunityIdentity = {
  principalId: "synthetic-author",
  credential: { id: "synthetic-credential-a", scopes: ["read"] },
  chatProjects: [], roles: [],
};
const other: CommunityIdentity = { ...owner, principalId: "synthetic-other" };
const id = "synthetic-ruff";
const repoClock = () => "2026-12-04T00:00:00.000Z";

function fixture() {
  assert.equal(synthetic, true);
  let post: SocialConsentPost = { id, authorId: owner.principalId, revision: 1 };
  let now = 100;
  const lookup = (postId: string) => postId === post.id ? structuredClone(post) : null;
  const clock = () => now;
  return {
    lookup, clock,
    edit() { post = { ...post, revision: post.revision + 1 }; },
    advance() { now++; },
    regress() { now--; },
  };
}

test("social reuse consent is private, explicit per post revision, revocable and never a publication permit", () => {
  const f = fixture();
  const consent = SocialConsentService.memory(f.lookup, f.clock, repoClock);
  assert.equal(consent.current(owner, id), null);
  assert.deepEqual(consent.history(owner, id), []);
  assert.throws(() => consent.set(other, id, true), /Owned social post/);
  assert.throws(() => consent.current(other, id), /Owned social post/);
  assert.throws(() => consent.history(other, id), /Owned social post/);
  assert.throws(() => consent.set(owner, id, undefined as unknown as boolean), /Explicit/);
  const granted = consent.set(owner, id, true);
  assert.deepEqual(consent.set({ ...owner, credential: { id: "synthetic-rotated", scopes: ["read"] } }, id, true), granted);
  assert.deepEqual(consent.current(owner, id), granted);
  f.advance();
  const revoked = consent.set(owner, id, false);
  assert.equal(revoked.granted, false);
  assert.deepEqual(consent.current(owner, id), revoked);
  assert.deepEqual(consent.history(owner, id), [granted, revoked]);
  f.advance();
  const renewed = consent.set(owner, id, true);
  f.edit();
  assert.equal(consent.current(owner, id), null);
  assert.deepEqual(consent.history(owner, id), [granted, revoked, renewed]);
  const edited = consent.set(owner, id, true);
  assert.equal(edited.postRevision, 2);
  assert.equal(edited.sequence, 4);
  assert.deepEqual(promotionalReuseStatus(), { state: "unavailable", reason: "frontier-pending" });
});

test("social consent revocation and audit survive file reopen; returned records are detached", () => {
  const f = fixture();
  const directory = mkdtempSync(join(tmpdir(), "social-consent.synthetic."));
  try {
    const path = join(directory, "consent.synthetic.jsonl");
    let consent = SocialConsentService.file(path, f.lookup, f.clock, repoClock);
    const grant = consent.set(owner, id, true);
    f.advance();
    const revocation = consent.set(owner, id, false);
    (revocation as { granted: boolean }).granted = true;
    consent = SocialConsentService.file(path, f.lookup, f.clock, repoClock);
    assert.equal(consent.current(owner, id)?.granted, false);
    assert.equal(consent.history(owner, id).length, 2);
    assert.deepEqual(consent.history(owner, id)[0], grant);
    const detached = consent.history(owner, id)[0]!;
    (detached as { granted: boolean }).granted = false;
    assert.deepEqual(consent.history(owner, id)[0], grant);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test("social consent rejects malformed historical data rather than silently accepting a later instruction", () => {
  const f = fixture();
  const directory = mkdtempSync(join(tmpdir(), "consent-replay.synthetic."));
  try {
    const path = join(directory, "consent.synthetic.jsonl");
    const repo = new FileCommunityRepository<PromotionalConsent>(path, repoClock);
    const valid = SocialConsentService.memory(f.lookup, f.clock, repoClock);
    const grant = valid.set(owner, id, true);
    const revoke = valid.set(owner, id, false);
    repo.append({ ...grant, authorId: other.principalId });
    repo.append(revoke);
    assert.throws(() => SocialConsentService.file(path, f.lookup, f.clock, repoClock), /Invalid or unavailable/);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test("consent does not claim successful revocation when persistence fails or clock regresses", () => {
  const f = fixture();
  const repo = new InMemoryCommunityRepository<PromotionalConsent>(repoClock);
  let writable = true;
  const adapter = {
    get: (key: string) => repo.get(key),
    all: () => repo.all(),
    append: (value: PromotionalConsent) => {
      if (!writable) throw new Error("synthetic append failure");
      repo.append(value);
    },
  };
  let consent = new SocialConsentService(adapter, f.lookup, f.clock);
  const grant = consent.set(owner, id, true);
  writable = false;
  assert.throws(() => consent.set(owner, id, false), /outcome uncertain/);
  assert.throws(() => consent.current(owner, id), /outcome uncertain/);
  assert.deepEqual(consent.history(owner, id), [grant]);
  writable = true;
  assert.throws(() => consent.set(owner, id, false), /outcome uncertain/);
  consent = new SocialConsentService(adapter, f.lookup, f.clock);
  f.regress();
  assert.throws(() => consent.set(owner, id, false), /clock moved/);
  assert.deepEqual(consent.current(owner, id), grant);
});

test.todo("TODO(frontier: F14) Compliance-sensitive features: qualified promotional reuse eligibility and managed publication revocation");

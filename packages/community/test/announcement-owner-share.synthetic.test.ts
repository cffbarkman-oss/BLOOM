import assert from "node:assert/strict";
import test from "node:test";
import { AnnouncementScheduler } from "../src/announcement-scheduler.js";
import { CreatorContent } from "../src/creator-content.js";
import { ModerationWorkspace, type ModerationAuditEntry } from "../src/moderation-workspace.js";
import { InMemoryCommunityRepository } from "../src/repository.js";
import { fixture as f } from "./fixtures/community.synthetic.js";

// The proposed share and the global limit, written out so that
// changing either constant in the source also needs a change here.
const SHARE = 64;
const GLOBAL = 512;
const REVISIONS = 32;
const owner = "synthetic-owner";
const other = "synthetic-other";
const project = f.project;
const secondProject = f.otherProject;
const thirdProject = "synthetic-third-project";
const invalid = { name: "CreatorContentError", code: "invalid" };
const denied = { name: "CreatorContentError", code: "denied" };
const conflict = { name: "CreatorContentError", code: "conflict" };
const unavailable = { name: "CreatorContentError", code: "unavailable" };
const edit = (expectedVersion = 0, text = "Synthetic announcement", publishAt: number | null = f.now) =>
  ({ expectedVersion, text, publishAt });
const name = (index: number) => "synthetic-announcement-" + index;

function setup() {
  const owners: Record<string, string> = { [project]: owner, [secondProject]: owner, [thirdProject]: owner };
  const clock = () => f.now;
  const content = new CreatorContent({
    synthetic: true, clock, ownerOf: id => owners[id] ?? null, existingTickers: () => [],
  });
  const journal = new InMemoryCommunityRepository<ModerationAuditEntry>(() => new Date(f.now * 1000).toISOString());
  const moderation = new ModerationWorkspace(journal, {
    synthetic: true, clock, ownerOf: () => null, canReport: () => false, contentOf: () => null,
    reviewers: { isAssigned: () => false }, slaSeconds: { low: 100, medium: 50, high: 10 },
  });
  const scheduler = new AnnouncementScheduler({ synthetic: true, content, clock, moderation });
  /** Saves count new announcements from index first, each under its own retry key. */
  const fill = (principal: string, projectId: string, count: number, first = 0) => {
    for (let i = first; i < first + count; i++) {
      assert.equal(scheduler.save(principal, projectId, name(i), "create-" + i, edit()).revisions.length, 1);
    }
  };
  return { scheduler, owners, fill };
}

test("one owner can hold 64 announcements and the next new one is unavailable", () => {
  const { scheduler, fill } = setup();
  fill(owner, project, SHARE);
  assert.throws(() => scheduler.save(owner, project, name(SHARE), "one-more", edit()), unavailable);
  // The refused announcement was not stored; the 64 earlier ones were.
  assert.throws(() => scheduler.read(owner, project, name(SHARE)), denied);
  for (let i = 0; i < SHARE; i++) assert.equal(scheduler.read(owner, project, name(i)).announcementId, name(i));
});

test("the share counts every project of the owner together", () => {
  const { scheduler, fill } = setup();
  fill(owner, project, SHARE - 1);
  fill(owner, secondProject, 1, SHARE);
  for (const projectId of [project, secondProject, thirdProject]) {
    assert.throws(() => scheduler.save(owner, projectId, "synthetic-extra", "extra-" + projectId, edit()), unavailable, projectId);
  }
});

test("the share counts announcements and not their revisions", () => {
  const { scheduler, fill } = setup();
  fill(owner, project, 1);
  for (let version = 1; version < REVISIONS; version++) {
    scheduler.save(owner, project, name(0), "edit-" + version, edit(version));
  }
  fill(owner, project, SHARE - 1, 1);
  assert.throws(() => scheduler.save(owner, project, name(SHARE), "one-more", edit()), unavailable);
  // The revision limit of a single announcement is unchanged.
  assert.throws(() => scheduler.save(owner, project, name(0), "edit-too-many", edit(REVISIONS)), unavailable);
  assert.equal(scheduler.read(owner, project, name(0)).revisions.length, REVISIONS);
});

test("a second owner keeps a full share while the first is at the limit", () => {
  const { scheduler, owners, fill } = setup();
  owners[secondProject] = other;
  fill(owner, project, SHARE);
  assert.throws(() => scheduler.save(owner, project, name(SHARE), "one-more", edit()), unavailable);
  fill(other, secondProject, SHARE);
  assert.throws(() => scheduler.save(other, secondProject, name(SHARE), "one-more", edit()), unavailable);
});

test("at the limit edits, exact retries, reads and publication still work", () => {
  const { scheduler, fill } = setup();
  fill(owner, project, SHARE);
  const edited = scheduler.save(owner, project, name(0), "edit", edit(1, "Updated synthetic note"));
  assert.deepEqual(edited.revisions.map(row => row.text), ["Synthetic announcement", "Updated synthetic note"]);
  // Exact retries of a creation and of the edit add no new revision.
  assert.equal(scheduler.save(owner, project, name(SHARE - 1), "create-" + (SHARE - 1), edit()).revisions.length, 1);
  assert.deepEqual(scheduler.save(owner, project, name(0), "edit", edit(1, "Updated synthetic note")), edited);
  assert.deepEqual(scheduler.read(owner, project, name(0)), edited);
  const published = scheduler.publish(owner, project, name(0), "publish", { expectedVersion: 2 });
  assert.equal(published.status, "published-local");
  assert.deepEqual(published.publication, { version: 2, publishedAt: f.now });
  assert.deepEqual(scheduler.publish(owner, project, name(0), "publish", { expectedVersion: 2 }), published);
  // Publication does not give the place back, because the record stays.
  assert.throws(() => scheduler.save(owner, project, name(SHARE), "one-more", edit()), unavailable);
});

test("a refusal leaves its retry key free for a valid edit", () => {
  const { scheduler, fill } = setup();
  fill(owner, project, SHARE);
  assert.throws(() => scheduler.save(owner, project, name(SHARE), "shared-key", edit()), unavailable);
  assert.throws(() => scheduler.save(owner, project, name(SHARE), "shared-key", edit()), unavailable);
  const edited = scheduler.save(owner, project, name(0), "shared-key", edit(1, "Updated synthetic note"));
  assert.equal(edited.revisions.length, 2);
  // Now the key belongs to that edit, so the refused creation conflicts with it.
  assert.throws(() => scheduler.save(owner, project, name(SHARE), "shared-key", edit()), conflict);
});

test("a refusal does not pin the owner of a project it never wrote to", () => {
  const { scheduler, owners, fill } = setup();
  fill(owner, project, SHARE);
  assert.throws(() => scheduler.save(owner, thirdProject, name(0), "refused", edit()), unavailable);
  owners[thirdProject] = other;
  assert.equal(scheduler.save(other, thirdProject, name(0), "create", edit()).revisions.length, 1);
  // Control: a project with a stored announcement is pinned and does not move.
  owners[project] = other;
  assert.throws(() => scheduler.save(other, project, name(SHARE), "taken-over", edit()), denied);
});

test("at the limit the earlier refusals keep their own codes", () => {
  const { scheduler, fill } = setup();
  fill(owner, project, SHARE);
  const save = (principal: string, retryKey: string, input: unknown) =>
    () => scheduler.save(principal, project, name(SHARE), retryKey, input);
  assert.throws(save(other, "key", edit()), denied);
  assert.throws(save(owner, "key", edit(0, "")), invalid);
  assert.throws(save(owner, "bad,key", edit()), invalid);
  assert.throws(save(owner, "create-0", edit()), conflict);
  assert.throws(save(owner, "key", edit(1)), conflict);
  assert.throws(save(owner, "key", edit()), unavailable);
});

test("the global limit still holds when each owner is within its share limit", () => {
  const { scheduler, owners, fill } = setup();
  const holders = GLOBAL / SHARE;
  for (let i = 0; i <= holders; i++) owners["synthetic-project-" + i] = "synthetic-owner-" + i;
  for (let i = 0; i < holders; i++) fill("synthetic-owner-" + i, "synthetic-project-" + i, SHARE);
  assert.throws(() => scheduler.save("synthetic-owner-" + holders, "synthetic-project-" + holders, name(0), "create", edit()), unavailable);
  assert.equal(scheduler.save("synthetic-owner-0", "synthetic-project-0", name(0), "edit", edit(1)).revisions.length, 2);
});

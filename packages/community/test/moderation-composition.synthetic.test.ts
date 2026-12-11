import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { SocialBackend, type SocialWorkspaceOptions } from "../src/social-backend.js";
import type { ModerationWorkspaceTarget, WorkspaceAction } from "../src/moderation-workspace.js";
import { fixture as f } from "./fixtures/community.synthetic.js";

const reporter = f.actor("synthetic-reporter");
const owner = f.actor("synthetic-author");
const moderator = f.actor("synthetic-moderator", [{ role: "bark-moderator" }]);
const reviewer = f.actor("synthetic-reviewer", [{ role: "independent-reviewer" }]);
const options: SocialWorkspaceOptions = {
  synthetic: true, slaSeconds: { low: 1000, medium: 100, high: 10 },
  reviewers: { isAssigned: (actor, scope, appeal) =>
    actor === reviewer.principalId && scope === "moderation-workspace" && appeal === "synthetic-appeal" },
};
const authorProfile = { kind: "profile", id: owner.principalId } as const;
const profile = (handle: string, visibility: "private" | "public") => ({
  handle, displayName: "Synthetic profile", bio: "", privacy: { visibility },
});
const postInput = { kind: "ruff", text: "Synthetic report target", link: { kind: "asset", id: "synthetic-asset" }, visibility: "public" } as const;

function fileSetup(t: { after: (fn: () => void) => void }) {
  const dir = mkdtempSync(join(tmpdir(), "bark-moderation-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const paths = { domain: join(dir, "domain.synthetic.jsonl"), moderation: join(dir, "legacy.synthetic.jsonl"),
    consent: join(dir, "consent.synthetic.jsonl"), workspace: join(dir, "workspace.synthetic.jsonl") };
  return { paths, open: () => SocialBackend.file(paths, () => f.now, { workspace: options }) };
}
function report(backend: SocialBackend, target: ModerationWorkspaceTarget, id: string) {
  return backend.workspace!.report(reporter, { id, target, reasonCode: "spam", policyArea: "community",
    severity: "low", evidenceRefs: ["synthetic-reference"] });
}
function act(backend: SocialBackend, target: ModerationWorkspaceTarget, id: string, action: WorkspaceAction) {
  report(backend, target, id);
  return backend.workspace!.decide(moderator, { id: id + "-decision", reportId: id, action, reason: "Synthetic reviewer reason" });
}

test("workspace replay composes hide, label and independent legacy actions", t => {
  const { open } = fileSetup(t);
  let backend = open();
  backend.service.upsertProfile(owner, profile("author", "public"));
  backend.service.upsertProfile(reporter, profile("reporter", "public"));
  const post = backend.service.publish(owner, postInput);
  const target = { kind: "post", id: post.id } as const;
  // Independent active actions remain when one is overturned.
  act(backend, target, "synthetic-label-report", "label");
  assert.deepEqual(backend.service.post(reporter, post.id)?.moderationLabels,
    [{ ground: "spam", status: "reported-not-verified" }]);
  assert.equal(backend.service.currentPost(post.id)?.moderationLabels, undefined);
  act(backend, target, "synthetic-hide-report", "hide");
  backend.moderation.moderate(moderator, { id: "synthetic-legacy-action", target, action: "hide", ground: "spam", reason: "Synthetic legacy review" });
  assert.equal(backend.service.post(reporter, post.id), null);
  backend.workspace!.appeal(owner, { id: "synthetic-appeal", reportId: "synthetic-hide-report", reason: "Synthetic correction" });
  const checkpoint = backend.workspace!.auditCheckpoint();
  backend = open();
  assert.deepEqual(backend.workspace!.auditCheckpoint(), checkpoint);
  assert.equal(backend.service.post(reporter, post.id), null);
  backend.workspace!.reviewAppeal(reviewer, { id: "synthetic-review", reportId: "synthetic-hide-report", outcome: "overturned", reason: "Synthetic review" });
  assert.equal(backend.service.post(reporter, post.id), null);
  backend.moderation.reverse(moderator, "synthetic-legacy-reversal", "synthetic-legacy-action", "Synthetic correction");
  assert.deepEqual(backend.service.post(reporter, post.id)?.moderationLabels,
    [{ ground: "spam", status: "reported-not-verified" }]);
  assert.deepEqual(open().service.post(reporter, post.id), backend.service.post(reporter, post.id));
});

test("listing removal and posting restriction persist without broader effects", t => {
  const { open } = fileSetup(t);
  let backend = open();
  backend.service.upsertProfile(owner, profile("author", "public"));
  backend.service.upsertProfile(reporter, profile("reporter", "public"));
  const post = backend.service.publish(owner, postInput);
  const target = { kind: "post", id: post.id } as const;
  assert.equal(backend.service.feed(reporter, "asset", "synthetic-asset").items.length, 1);
  act(backend, target, "synthetic-listing-report", "remove-from-listing");
  act(backend, authorProfile, "synthetic-restrict-report", "restrict-posting");
  backend = open();
  assert.ok(backend.service.post(reporter, post.id));
  assert.equal(backend.service.listedPost(reporter, post.id), null);
  assert.deepEqual(backend.service.feed(reporter, "asset", "synthetic-asset").items, []);
  assert.throws(() => backend.service.publish(owner, postInput), { name: "SocialDeniedError" });
  assert.throws(() => backend.service.edit(owner, post.id, { text: "Synthetic edit" }), { name: "SocialDeniedError" });
  assert.ok(backend.service.profile(owner, owner.principalId));
  assert.equal(backend.service.ownHistory(owner, post.id).length, 1);
});

test("report intake does not reveal private social targets", () => {
  const backend = SocialBackend.memory(() => f.now, { workspace: options });
  backend.service.upsertProfile(owner, profile("author", "private"));
  backend.service.upsertProfile(reporter, profile("reporter", "public"));
  assert.throws(() => report(backend, authorProfile, "synthetic-private-report"), { code: "denied" });
  assert.throws(() => report(backend, { kind: "profile", id: "synthetic-missing" }, "synthetic-missing-report"), { code: "denied" });
  backend.service.upsertProfile(owner, profile("author", "public"));
  assert.equal(report(backend, authorProfile, "synthetic-public-report").id, "synthetic-public-report");
  backend.service.preference(owner, reporter.principalId, "block", true);
  assert.throws(() => report(backend, authorProfile, "synthetic-public-report"), { code: "denied" });
  assert.throws(() => report(backend, authorProfile, "synthetic-blocked-report"), { code: "denied" });
  assert.equal(backend.workspace!.auditCheckpoint().count, 1);
});

test("workspace file config requires distinct journals", t => {
  const { paths } = fileSetup(t);
  assert.throws(() => SocialBackend.file(paths, () => f.now), /workspace configuration/);
  assert.throws(() => SocialBackend.file({ ...paths, workspace: undefined }, () => f.now, { workspace: options }), /workspace configuration/);
  assert.throws(() => SocialBackend.file({ ...paths, workspace: paths.domain }, () => f.now, { workspace: options }), /separate paths/);
});

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";
import fc from "fast-check";
import {
  CommunityQueries, FileCommunityRepository, InMemoryCommunityRepository, ModerationService,
  PostingService, PreferenceStore, isRestricted, isVisible, replayCommunity,
} from "../src/index.js";
import type { CommunityRecord, ModerationGround } from "../src/index.js";
import { fixture as f } from "./fixtures/community.synthetic.js";

const iso = () => new Date(f.now * 1000).toISOString();
const clock = () => f.now;
const author = f.actor("synthetic-author");
const bark = f.actor("synthetic-moderator", [{ role: "bark-moderator" }]);
const reviewer = f.actor("synthetic-reviewer", [{ role: "independent-reviewer" }]);
const reviewers = { isAssigned: () => true };

test("property: replay of moderation log matches independent active-action model", () => {
  fc.assert(fc.property(fc.array(fc.record({
    op: fc.constantFrom("hide", "remove", "restrict", "reverse", "uphold", "overturn"),
    target: fc.nat(5),
  }), { maxLength: 40 }), commands => {
    const repo = new InMemoryCommunityRepository<CommunityRecord>(iso);
    const moderation = new ModerationService(repo, clock, reviewers);
    const postIds = ["synthetic-first", "synthetic-second", "synthetic-third"];
    for (const id of postIds) repo.append(f.post("chat", id));
    const model = new Map<string, { target: string; active: boolean; appealed: boolean }>();
    for (const [index, command] of commands.entries()) {
      const id = "synthetic-action-" + index;
      if (command.op === "hide" || command.op === "remove" || command.op === "restrict") {
        const target = command.op === "restrict" ? author.principalId : postIds[command.target % postIds.length]!;
        const common = { id, projectId: f.project, role: "bark-moderator" as const,
          ground: "spam" as const, reason: "synthetic reported" };
        if (command.op === "restrict") {
          moderation.moderate(bark, { ...common, action: "restrict", target: { kind: "participant", principalId: target } });
        } else {
          moderation.moderate(bark, { ...common, action: command.op, target: { kind: "post", postId: target } });
        }
        model.set(id, { target, active: true, appealed: false });
      } else {
        const active = [...model.entries()].filter(([, item]) => item.active &&
          (command.op === "reverse" || !item.appealed));
        if (active.length) {
          const [actionId, item] = active[command.target % active.length]!;
          if (command.op === "reverse") {
            moderation.reverse(bark, id, actionId, "bark-moderator", "synthetic reversal");
            item.active = false;
          } else {
            const appeal = moderation.appeal(author, id + "-appeal", actionId, "synthetic dispute");
            moderation.decide(reviewer, id + "-decision", appeal.id,
              command.op === "uphold" ? "upheld" : "overturned", "synthetic review");
            item.appealed = true;
            if (command.op === "overturn") item.active = false;
          }
        }
      }
      const state = replayCommunity(repo.all());
      const activeTargets = [...model.values()].filter(item => item.active).map(item => item.target);
      assert.deepEqual([...state.posts.values()].filter(post => isVisible(state, post)).map(post => post.id),
        postIds.filter(postId => !activeTargets.includes(postId)));
      assert.equal(isRestricted(state, f.project, author.principalId), activeTargets.includes(author.principalId));
      for (const [actionId, item] of model) assert.equal(state.actions.get(actionId)?.state, item.active ? "active" : "reversed");
    }
    const original = repo.all();
    const replayed = replayCommunity(JSON.parse(JSON.stringify(original)) as CommunityRecord[]);
    assert.deepEqual(replayed, replayCommunity(original));
    assert.deepEqual(repo.all().slice(0, postIds.length), postIds.map(id => f.post("chat", id)));
  }), { seed: 809, numRuns: 100 });
});

test("file reopen replays posts, moderation and appeal; idempotency and audit retained", () => {
  const dir = mkdtempSync(join(tmpdir(), "community-replay-"));
  try {
    const path = join(dir, "journal.synthetic.jsonl");
    const repo = new FileCommunityRepository<CommunityRecord>(path, iso);
    const posting = new PostingService(repo, clock);
    const moderation = new ModerationService(repo, clock, reviewers);
    const prefs = PreferenceStore.memory(iso);
    const req = { kind: "chat" as const, projectId: f.project, idempotencyKey: "synthetic-key", text: "synthetic original",
      source: { origin: "bark" as const } };
    const post = posting.post(author, req);
    const action = moderation.moderate(bark, { id: "synthetic-remove", projectId: f.project, role: "bark-moderator",
      action: "remove", target: { kind: "post", postId: post.id }, ground: "spam", reason: "synthetic reported" });
    const appeal = moderation.appeal(author, "synthetic-appeal", action.id, "synthetic dispute");
    moderation.decide(reviewer, "synthetic-decision", appeal.id, "upheld", "synthetic review");
    const reopened = new FileCommunityRepository<CommunityRecord>(path, iso);
    assert.deepEqual(reopened.all(), repo.all());
    assert.deepEqual(replayCommunity(reopened.all()), replayCommunity(repo.all()));
    assert.deepEqual(new CommunityQueries(reopened, prefs).chat(author, f.project).items, []);
    assert.deepEqual(new PostingService(reopened, clock).post(author, req), post);
    assert.equal(reopened.all().length, 4);
    assert.equal(reopened.get(post.id)?.kind, "post");
    new ModerationService(reopened, clock).reverse(bark, "synthetic-withdraw", action.id, "bark-moderator", "synthetic withdrawal");
    assert.deepEqual(new CommunityQueries(reopened, prefs).chat(author, f.project).items, [post]);
    assert.deepEqual(reopened.all().slice(0, 4), repo.all());
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("unknown grounds and conflicting reviewer roles fail closed without logging actions", () => {
  const repo = new InMemoryCommunityRepository<CommunityRecord>(iso);
  repo.append(f.post());
  const moderation = new ModerationService(repo, clock, reviewers);
  const input = { id: "synthetic-action", projectId: f.project, role: "bark-moderator" as const,
    action: "hide" as const, target: { kind: "post" as const, postId: "synthetic-post" }, reason: "synthetic report" };
  assert.throws(() => moderation.moderate(bark, { ...input, ground: "other" as ModerationGround }), /ground/);
  moderation.moderate(bark, { ...input, ground: "spam" });
  moderation.appeal(author, "synthetic-appeal", input.id, "synthetic dispute");
  const conflictingReviewer = f.actor("synthetic-conflict", [{ role: "independent-reviewer" }, { role: "project-moderator", projectId: f.project }]);
  assert.throws(() => moderation.decide(conflictingReviewer, "synthetic-decision", "synthetic-appeal", "overturned", "synthetic review"), /independent/);
  assert.equal(repo.all().length, 3);
});

test("replay denies inconsistent stored markup or unsubstantiated verification", () => {
  const record = f.post();
  assert.equal(record.kind, "post");
  if (record.kind !== "post") throw new Error("Unexpected fixture kind");
  const content = [{ kind: "text" as const, text: "<script>" }];
  assert.throws(() => replayCommunity([{ ...record, post: { ...record.post, content } }]), /content mismatch/);
  assert.throws(() => replayCommunity([{ ...record, post: {
    ...record.post, attribution: { ...record.post.attribution, verification: {
      state: "observed", evidenceReference: "synthetic-unchecked-evidence", observedAt: f.now,
    } },
  } }]), /Unsubstantiated/);
});

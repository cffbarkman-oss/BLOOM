import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import fc from "fast-check";
import { FileRepository } from "@bark/project";
import {
  allowedHttpsUrl, assertId, assertReason, assertTime, attribute, canPublish, CommunityQueries,
  conservativeContentPolicy, FileCommunityRepository, hasRole, InMemoryCommunityRepository, InvalidContent,
  loadChatPolicy, ModerationService, parseChatPolicy, permitsModeration, PostingService, PreferenceStore,
  requireRead, replayCommunity, sanitize, validXPost, validateAllowedHosts,
} from "../src/index.js";
import type { CommunityPost, CommunityRecord, ModerationRole, PostInput, RoleGrant } from "../src/index.js";
import { fixture as f } from "./fixtures/community.synthetic.js";

const clock = () => f.now;
const iso = () => new Date(f.now * 1000).toISOString();
const author = f.actor("synthetic-author");
const viewer = f.actor("synthetic-viewer");
const moderator = f.actor("synthetic-moderator", [{ role: "bark-moderator" }]);
const reviewer = f.actor("synthetic-reviewer", [{ role: "independent-reviewer" }]);
const seed = (offset: number) => ({ seed: 50080 + offset, numRuns: 250 });
const word = fc.stringMatching(/^[a-z][a-z0-9]{0,14}$/);
const input = (idempotencyKey: string, text: string): PostInput =>
  ({ idempotencyKey, text, kind: "chat", projectId: f.project, source: { origin: "bark" } });

test("property: policy accepts bounded integer fields, round trips JSON, and owns its exact host list", () => {
  fc.assert(fc.property(fc.record({
    maxChatLength: fc.integer({ min: 1, max: 16_000 }),
    maxAnnouncementLength: fc.integer({ min: 1, max: 16_000 }),
    maxLinks: fc.integer({ min: 0, max: 20 }),
    maxPostsPerWindow: fc.integer({ min: 1, max: 1000 }),
    rateWindowSeconds: fc.integer({ min: 1, max: 86_400 }),
    duplicateWindowSeconds: fc.integer({ min: 1, max: 86_400 }),
    allowedHosts: fc.uniqueArray(word.map(label => label + ".example"), { maxLength: 4 }),
  }), raw => {
    const policy = { ...raw, status: "PREFERRED planning values, not final" as const };
    const expected = structuredClone(policy);
    const parsed = parseChatPolicy(policy);
    assert.deepEqual(parsed, expected);
    assert.deepEqual(parseChatPolicy(JSON.parse(JSON.stringify(policy))), parsed);
    assert.ok(Object.isFrozen(parsed) && Object.isFrozen(parsed.allowedHosts));
    policy.allowedHosts.push("new.example");
    assert.deepEqual(parsed, expected);
  }), seed(1));
});

test("property: policy rejects every out-of-bounds number field and wrong JSON primitive", () => {
  const base = loadChatPolicy();
  const ranges = [["maxChatLength", 1, 16_000], ["maxAnnouncementLength", 1, 16_000],
    ["maxLinks", 0, 20], ["maxPostsPerWindow", 1, 1000], ["rateWindowSeconds", 1, 86_400],
    ["duplicateWindowSeconds", 1, 86_400]] as const;
  fc.assert(fc.property(fc.constantFrom(...ranges), fc.oneof(fc.integer({ min: 1, max: 1000 }), fc.constant(0.5)),
    fc.boolean(), fc.jsonValue(), ([field, min, max], distance, above, arbitrary) => {
      assert.throws(() => parseChatPolicy({ ...base, [field]: above ? max + distance : min - distance }));
      if (typeof arbitrary !== "number" || !Number.isSafeInteger(arbitrary) || arbitrary < min || arbitrary > max) {
        assert.throws(() => parseChatPolicy({ ...base, [field]: arbitrary }));
      }
    }), seed(2));
  const dir = mkdtempSync(join(tmpdir(), "community-policy.synthetic."));
  try {
    const path = join(dir, "policy.synthetic.json");
    assert.throws(() => loadChatPolicy(path), /ENOENT/);
    for (const text of ["{", '{"maxChatLength":', "not json", "[]"]) {
      writeFileSync(path, text);
      assert.throws(() => loadChatPolicy(path));
      assert.equal(readFileSync(path, "utf8"), text);
    }
    writeFileSync(path, JSON.stringify(base));
    assert.deepEqual(loadChatPolicy(path), base);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("property: allowlist and markup enforce canonical ASCII authorities and keep ordinary Unicode as inert text", () => {
  fc.assert(fc.property(word, word, fc.constantFrom("α", "é", "東京", "😀", "а"), (label, path, unicode) => {
    const host = label + ".example";
    const canonical = `https://${host}/${path}`;
    validateAllowedHosts([host]);
    assert.equal(allowedHttpsUrl(`https://${host.toUpperCase()}/${path}`, [host]), canonical);
    assert.deepEqual(sanitize(`**${label}** ${unicode} [${path}](${canonical})`, [host]), [
      { kind: "strong", text: label }, { kind: "text", text: ` ${unicode} ` },
      { kind: "link", text: path, href: canonical },
    ]);
    assert.deepEqual(sanitize(`${unicode}\r\n${path}\r${label}`), [{ kind: "text", text: `${unicode}\n${path}\n${label}` }]);
    assert.throws(() => validateAllowedHosts([unicode + host]), InvalidContent);
    assert.throws(() => allowedHttpsUrl(`https://${unicode}${host}/`, [host]), InvalidContent);
  }), seed(3));
});

test("property: arbitrary JSON primitives and invalid identifier/time/reason bounds fail closed", () => {
  fc.assert(fc.property(word, fc.integer({ min: 0, max: Number.MAX_SAFE_INTEGER }), fc.jsonValue(), (suffix, seconds, unknown) => {
    assert.doesNotThrow(() => assertId("synthetic-" + suffix));
    assert.doesNotThrow(() => assertReason("Synthetic reason " + suffix));
    assert.doesNotThrow(() => assertTime(seconds));
    assert.throws(() => assertId("x".repeat(1025) + suffix));
    assert.throws(() => assertReason("x".repeat(2001) + suffix));
    if (typeof unknown !== "string") {
      assert.throws(() => assertId(unknown as unknown as string));
      assert.throws(() => assertReason(unknown as unknown as string));
      assert.throws(() => sanitize(unknown as unknown as string), InvalidContent);
    }
    if (typeof unknown !== "number" || !Number.isSafeInteger(unknown) || unknown < 0) {
      assert.throws(() => assertTime(unknown as number));
    }
  }), seed(4));
});

test("property: external references have closed numeric/ASCII fields, remain unverified and preserve distinction from role", () => {
  fc.assert(fc.property(fc.stringMatching(/^[1-9][0-9]{0,31}$/), fc.stringMatching(/^[A-Za-z0-9_]{1,15}$/), fc.boolean(),
    (postId, claimedHandle, creator) => {
      const post = { postId, claimedHandle };
      const identity = creator ? f.actor("synthetic-creator", [{ role: "creator", projectId: f.project }]) : author;
      assert.equal(validXPost(post), true);
      assert.equal(validXPost({ ...post, synthetic: true }), false);
      assert.equal(validXPost({ ...post, postId: "0" + postId }), false);
      assert.equal(validXPost({ ...post, claimedHandle: "é" + claimedHandle }), false);
      const common = { statement: creator ? "creator-statement" : "user-statement", verification: { state: "unknown" }, endorsement: "not-implied" };
      assert.deepEqual(attribute(identity, f.project, { origin: "x", post }), { ...common, origin: "x", post });
      assert.deepEqual(attribute(identity, f.project, { origin: "bark" }), { ...common, origin: "bark" });
    }), seed(5));
});

test("property: scoped role and publication grants match independent least-privilege model", () => {
  const roles: readonly ModerationRole[] = ["creator", "project-moderator", "bark-moderator", "independent-reviewer"];
  const scoped = fc.record({ role: fc.constantFrom("creator" as const, "project-moderator" as const),
    projectId: fc.constantFrom(f.project, f.otherProject) });
  const global = fc.record({ role: fc.constantFrom("bark-moderator" as const, "independent-reviewer" as const) });
  fc.assert(fc.property(fc.array(fc.oneof(scoped, global), { maxLength: 6 }), fc.boolean(),
    fc.constantFrom(...roles), fc.constantFrom("hide", "remove", "restrict"), fc.constantFrom("chat", "announcement", "participant"),
    fc.constantFrom(f.project, f.otherProject), (grants, chatGrant, role, action, target, project) => {
      const identity = f.actor("synthetic-reader", grants as RoleGrant[], chatGrant ? [project] : []);
      const inScope = (r: ModerationRole) => grants.some(grant => grant.role === r && (!("projectId" in grant) || grant.projectId === project));
      assert.equal(hasRole(identity, role, project), inScope(role));
      assert.equal(canPublish(identity, "announcement", project), inScope("creator"));
      assert.equal(canPublish(identity, "chat", project), chatGrant);
      assert.doesNotThrow(() => requireRead(identity));
      assert.throws(() => requireRead({ ...identity, credential: { id: "synthetic-id", scopes: ["trade"] } }));
      assert.equal(permitsModeration(role, action, target), role !== "independent-reviewer" &&
        (action === "restrict" ? target === "participant" :
          target === "chat" || (role === "bark-moderator" && target === "announcement")));
    }), seed(6));
});

test("property: posting matches a rate/duplicate/replay/window model and rejects clock rollback before append", () => {
  const commands = fc.array(fc.record({ key: fc.integer({ min: 0, max: 5 }), text: fc.integer({ min: 0, max: 7 }),
    advance: fc.integer({ min: -2, max: 8 }) }), { minLength: 1, maxLength: 20 });
  fc.assert(fc.property(commands, fc.integer({ min: 1, max: 5 }), (steps, limit) => {
    let now = f.now;
    const repo = new InMemoryCommunityRepository<CommunityRecord>(iso);
    const service = new PostingService(repo, () => now, { ...loadChatPolicy(), maxPostsPerWindow: limit, rateWindowSeconds: 5, duplicateWindowSeconds: 7 });
    const accepted = new Map<number, { textId: number; at: number; post: CommunityPost }>();
    for (const step of steps) {
      now += step.advance;
      const req = input("synthetic-key-" + step.key, "Synthetic text " + step.text);
      const prior = accepted.get(step.key);
      const historical = [...accepted.values()];
      if (prior) {
        if (prior.textId === step.text) assert.deepEqual(service.post(author, req), prior.post);
        else assert.throws(() => service.post(author, req), /Idempotency conflict/);
      } else if (historical.some(item => item.at > now)) {
        assert.throws(() => service.post(author, req), /clock moved backwards/);
      } else if (historical.filter(item => now - item.at < 5).length >= limit) {
        assert.throws(() => service.post(author, req), /rate limit/);
      } else if (historical.some(item => item.textId === step.text && now - item.at < 7)) {
        assert.throws(() => service.post(author, req), /Duplicate content/);
      } else {
        const post = service.post(author, req);
        assert.equal(post.createdAt, now);
        assert.deepEqual(post.content, [{ kind: "text", text: req.text }]);
        accepted.set(step.key, { textId: step.text, at: now, post });
      }
      assert.deepEqual([...replayCommunity(repo.all()).posts.values()], [...accepted.values()].map(({ post }) => post));
    }
  }), seed(7));
});

test("posting budgets refill individually after durable replay", () => {
  let now = f.now;
  const dir = mkdtempSync(join(tmpdir(), "posting-limits.synthetic."));
  const path = join(dir, "community.synthetic.jsonl");
  const policy = { ...loadChatPolicy(), maxPostsPerWindow: 2, rateWindowSeconds: 10 };
  const clock = () => new Date(now * 1000).toISOString();
  try {
    const repo = new FileCommunityRepository<CommunityRecord>(path, clock);
    const service = new PostingService(repo, () => now, policy);
    const req = input("synthetic-first", "First post");
    const first = service.post(author, req);
    now += 4;
    service.post(author, input("synthetic-second", "Second post"));
    now += 5;
    const reopenedRepo = new FileCommunityRepository<CommunityRecord>(path, clock);
    const reopened = new PostingService(reopenedRepo, () => now, policy);
    const rotated = { ...author, credential: { ...author.credential, id: "synthetic-rotation" } };
    assert.deepEqual(reopened.post(rotated, req), first);
    assert.throws(() => reopened.post(rotated, input("synthetic-third", "Third post")), /rate limit/);
    assert.equal(reopenedRepo.all().length, 2);
    now += 1;
    reopened.post(rotated, input("synthetic-third", "Third post"));
    assert.throws(() => reopened.post(rotated, input("synthetic-fourth", "Fourth post")), /rate limit/);
    now += 4;
    reopened.post(rotated, input("synthetic-fourth", "Fourth post"));
    assert.equal(reopenedRepo.all().length, 4);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("property: default content-policy holds URL data, permits only structural admission", () => {
  fc.assert(fc.property(word, fc.boolean(), (label, link) => {
    const content = link ? [{ kind: "link" as const, text: label, href: "https://example.test/" }]
      : [{ kind: "text" as const, text: label }];
    const record = f.post();
    if (record.kind !== "post") throw new Error("Unexpected fixture kind");
    const result = conservativeContentPolicy.decide({ ...record.post, content });
    assert.equal(result.decision, link ? "hold" : "allow");
    assert.ok(result.reasons.every(reason => reason.trim().length > 0));
    if (!link) assert.match(result.reasons.join(" "), /not evaluated/);
  }), seed(8));
});

test("property: current visibility, pagination and counts contain only visible posts; moderation refresh metadata has no target", () => {
  fc.assert(fc.property(fc.array(fc.record({ hidden: fc.boolean(), announcement: fc.boolean(), foreign: fc.boolean() }), { minLength: 1, maxLength: 9 }),
    fc.integer({ min: 1, max: 5 }), (rows, limit) => {
      const repo = new InMemoryCommunityRepository<CommunityRecord>(iso);
      const mod = new ModerationService(repo, clock);
      const queries = new CommunityQueries(repo, PreferenceStore.memory(iso));
      const expected = rows.flatMap(({ hidden, foreign, announcement }, i) => {
        const id = "synthetic-post-" + i + "-record";
        const projectId = foreign ? f.otherProject : f.project;
        const kind = announcement ? "announcement" : "chat";
        repo.append(f.post(kind, id, projectId));
        if (hidden) mod.moderate(moderator, { id: "synthetic-hide-" + i, projectId, role: "bark-moderator", action: "hide",
          target: { kind: "post", postId: id }, ground: "spam", reason: "synthetic moderation reason" });
        return !hidden && !foreign ? [{ id, kind }] : [];
      }).reverse();
      function collect<T>(read: (cursor?: string) => { items: readonly T[]; nextCursor?: string | null }): T[] {
        const all: T[] = [];
        let cursor: string | undefined;
        for (let n = 0; n <= rows.length * 2; n++) {
          const page = read(cursor);
          all.push(...page.items);
          if (!page.nextCursor) return all;
          cursor = page.nextCursor;
        }
        assert.fail("Pagination did not terminate");
      }
      assert.deepEqual(collect(cursor => queries.chat(viewer, f.project, { limit, cursor })).map(x => x.id),
        expected.filter(x => x.kind === "chat").map(x => x.id));
      assert.deepEqual(collect(cursor => queries.announcements(viewer, f.project, { limit, cursor })).map(x => x.id),
        expected.filter(x => x.kind === "announcement").map(x => x.id));
      const feed = collect(cursor => queries.feed(viewer, f.project, { limit, cursor }));
      assert.deepEqual(feed.flatMap(e => e.kind === "community-post" ? [e.payload.post.id] : []), expected.map(x => x.id));
      assert.deepEqual(feed.filter(e => e.kind === "community-visibility-changed").map(e => e.payload),
        rows.filter(row => row.hidden && !row.foreign).map(() => ({ refresh: "project-posts" })));
      assert.ok(!JSON.stringify(feed).includes("synthetic moderation reason"));
    }), seed(9));
});

test("property: appeal and reversal clocks, record uniqueness, and assignment independence survive replay", () => {
  fc.assert(fc.property(fc.integer({ min: 1, max: 10_000 }), fc.boolean(), (delta, overturn) => {
    let now = f.now;
    const repo = new InMemoryCommunityRepository<CommunityRecord>(iso);
    repo.append(f.post());
    const service = new ModerationService(repo, () => now, { isAssigned: () => true });
    const action = service.moderate(moderator, { id: "synthetic-action", projectId: f.project, role: "bark-moderator",
      action: "hide", target: { kind: "post", postId: "synthetic-post" }, ground: "spam", reason: "synthetic reason" });
    now -= delta;
    assert.throws(() => service.appeal(author, "synthetic-appeal", action.id, "synthetic reason"));
    assert.throws(() => service.reverse(moderator, "synthetic-reversal", action.id, "bark-moderator", "synthetic reason"));
    assert.equal(repo.all().length, 2);
    now += delta * 2;
    const appeal = service.appeal(author, "synthetic-appeal", action.id, "synthetic reason");
    const pending = repo.all();
    assert.throws(() => new ModerationService(repo, () => now).reviewCase(reviewer, appeal.id), /assigned/i);
    assert.throws(() => service.reviewCase(f.actor(author.principalId, [{ role: "independent-reviewer" }]), appeal.id), /independent/i);
    assert.deepEqual(repo.all(), pending);
    now -= delta;
    assert.throws(() => service.decide(reviewer, "synthetic-decision", appeal.id, "overturned", "synthetic reason"));
    now += delta;
    service.decide(reviewer, "synthetic-decision", appeal.id, overturn ? "overturned" : "upheld", "synthetic reason");
    const records = repo.all();
    assert.equal(replayCommunity(records).actions.get(action.id)?.state, overturn ? "reversed" : "active");
    assert.deepEqual(replayCommunity(JSON.parse(JSON.stringify(records))), replayCommunity(records));
    assert.throws(() => replayCommunity([...records, records.at(-1)!]), /Duplicate/);
    assert.throws(() => replayCommunity([records[0]!, records[2]!, records[1]!, records[3]!]));
    assert.deepEqual(repo.all(), records);
  }), seed(10));
});

type Row = { id: string; synthetic: true; data: { text: string; samples: number[] } };
const rowArb = fc.record({ id: word.map(value => "synthetic-" + value), synthetic: fc.constant(true as const),
  data: fc.record({ text: fc.string({ maxLength: 20 }), samples: fc.array(fc.integer(), { maxLength: 8 }) }, { noNullPrototype: true }) }, { noNullPrototype: true });
test("property: memory and file journal share ordered immutable snapshots and duplicate refusal", () => {
  const dir = mkdtempSync(join(tmpdir(), "community-harden.synthetic."));
  try {
    fc.assert(fc.property(fc.uniqueArray(rowArb, { selector: record => record.id, minLength: 1, maxLength: 5 }), rows => {
      const path = join(dir, "journal.synthetic.jsonl");
      rmSync(path, { force: true });
      const memory = new InMemoryCommunityRepository<Row>(iso);
      const file = new FileCommunityRepository<Row>(path, iso);
      for (const repo of [memory, file]) {
        for (const row of rows) {
          const detached = structuredClone(row);
          repo.append(detached);
          detached.data.samples.push(7);
          assert.deepEqual(repo.get(row.id), row);
          repo.get(row.id)!.data.samples.push(8);
          assert.throws(() => repo.append(row), /Version conflict/);
        }
        assert.deepEqual(repo.all(), rows);
      }
      assert.deepEqual(new FileCommunityRepository<Row>(path, iso).all(), rows);
    }), seed(11));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("property: private preference memory/file replay matches per-viewer model, independently reversible", () => {
  const dir = mkdtempSync(join(tmpdir(), "community-preference.synthetic."));
  const owners = [author, viewer];
  try {
    fc.assert(fc.property(fc.array(fc.record({ owner: fc.integer({ min: 0, max: 1 }), target: word.map(x => "synthetic-target-" + x),
      kind: fc.constantFrom("mute" as const, "block" as const), enabled: fc.boolean() }), { maxLength: 12 }), steps => {
      const path = join(dir, "preferences.synthetic.jsonl");
      rmSync(path, { force: true });
      const memory = PreferenceStore.memory(iso), file = PreferenceStore.file(path, iso);
      const model = owners.map(() => ({ mute: new Map<string, boolean>(), block: new Map<string, boolean>() }));
      for (const step of steps) {
        model[step.owner]![step.kind].set(step.target, step.enabled);
        for (const store of [memory, file]) store.set(owners[step.owner]!, step.target, step.kind, step.enabled);
      }
      for (const [index, owner] of owners.entries()) {
        const expected = { muted: [...model[index]!.mute].filter(([, enabled]) => enabled).map(([target]) => target),
          blocked: [...model[index]!.block].filter(([, enabled]) => enabled).map(([target]) => target) };
        for (const store of [memory, file, PreferenceStore.file(path, iso)]) {
          assert.deepEqual(store.get(owner), expected);
          assert.throws(() => store.set(owner, owner.principalId, "mute", true));
          assert.deepEqual(store.get(owner), expected);
        }
      }
    }), seed(12));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("file journal refuses higher revisions and all malformed/truncated tails without changing bytes", () => {
  const dir = mkdtempSync(join(tmpdir(), "community-journal.synthetic."));
  try {
    const path = join(dir, "journal.synthetic.jsonl");
    const row: Row = { id: "synthetic-record", synthetic: true, data: { text: "journal", samples: [] } };
    new FileCommunityRepository<Row>(path, iso).append(row);
    const prefix = readFileSync(path);
    for (const tail of ["{", "{\n", '{"id":"synthetic-record"}\n', "\n"]) {
      writeFileSync(path, prefix);
      appendFileSync(path, tail);
      const bytes = readFileSync(path);
      assert.throws(() => new FileCommunityRepository<Row>(path, iso));
      assert.deepEqual(readFileSync(path), bytes);
    }
    writeFileSync(path, prefix);
    new FileRepository<Row>(path, iso).append(row, 1);
    assert.throws(() => new FileCommunityRepository<Row>(path, iso), /only initial revisions/);
    writeFileSync(path, prefix);
    writeFileSync(path, prefix.subarray(0, prefix.length - 1));
    assert.throws(() => new FileCommunityRepository<Row>(path, iso), /Incomplete/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("competing requests on one local writer admit only one record at the same ID", async () => {
  const dir = mkdtempSync(join(tmpdir(), "community-writer.synthetic."));
  try {
    const path = join(dir, "one-writer.synthetic.jsonl");
    const repo = new FileCommunityRepository<Row>(path, iso);
    const row: Row = { id: "synthetic-same-id", synthetic: true, data: { text: "one writer", samples: [] } };
    const results = await Promise.allSettled(Array.from({ length: 10 }, async () => {
      await Promise.resolve();
      repo.append(row);
    }));
    assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
    assert.equal(results.filter(r => r.status === "rejected").length, 9);
    assert.deepEqual(repo.all(), [row]);
    assert.deepEqual(new FileCommunityRepository<Row>(path, iso).all(), [row]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("URL validator requires a literal string, not a JSON container", () => {
  const raw: unknown = ["https://example.test/"];
  assert.throws(() => allowedHttpsUrl(raw as string, ["example.test"]), InvalidContent);
});

test("property: raw policy loader preserves exact integer validation and refuses duplicate planning fields", () => {
  const dir = mkdtempSync(join(tmpdir(), "community-integer-policy.synthetic."));
  try {
    const path = join(dir, "policy.synthetic.json");
    const policy = loadChatPolicy();
    fc.assert(fc.property(fc.integer({ min: 1, max: 1000 }), count => {
      const valid = { ...policy, maxPostsPerWindow: count };
      const canonical = JSON.stringify(valid);
      const token = '"maxPostsPerWindow":' + count;
      // Equivalent numeric spellings are still integers.
      writeFileSync(path, canonical.replace(token, token + ".0"));
      assert.deepEqual(loadChatPolicy(path), valid);
      // Precision lost by JSON.parse does not make a noninteger count valid.
      writeFileSync(path, canonical.replace(token, token + ".000000000000000000001"));
      assert.throws(() => loadChatPolicy(path), /integer literal/);
      // A configuration with two values is ambiguous even if both are valid.
      writeFileSync(path, canonical.replace(token, token + "," + token));
      assert.throws(() => loadChatPolicy(path), /Duplicate policy field/);
    }), seed(13));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

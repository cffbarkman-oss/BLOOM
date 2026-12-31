/** Synthetic data only. ModerationWorkspace keeps one replay and adds new journal entries to it.
 * These tests hold it against (1) a service that has just replayed the whole journal, (2) a plain
 * model that reads nothing back, and (3) the entries that the journal really handed out. */
import assert from "node:assert/strict";
import crypto, { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { inspect } from "node:util";
import { FileCommunityRepository, InMemoryCommunityRepository, type CommunityRepository } from "../src/repository.js";
import {
  POLICY_PENDING, ModerationWorkspace, verifyModerationAudit,
  type ModerationAuditEntry, type ModerationWorkspaceOptions, type ModerationWorkspaceTarget, type ReportInput, type WorkspaceAction,
} from "../src/moderation-workspace.js";
import { SocialBackend } from "../src/social-backend.js";
import type { CommunityIdentity } from "../src/types.js";
import { fixture as f } from "./fixtures/community.synthetic.js";

type Journal = CommunityRepository<ModerationAuditEntry>;
type Fields = Record<string, unknown>;
const reporter = f.actor("synthetic-reporter");
const owner = f.actor("synthetic-owner");
const other = f.actor("synthetic-other");
const moderator = f.actor("synthetic-moderator", [{ role: "bark-moderator" }]);
const second = f.actor("synthetic-second", [{ role: "bark-moderator" }]);
const reviewer = f.actor("synthetic-reviewer", [{ role: "independent-reviewer" }]);
const admin: CommunityIdentity = { ...f.actor("synthetic-admin"), credential: { id: "synthetic-admin-credential", scopes: ["read", "admin"] } };
const reason = "synthetic manual review";
const slaSeconds = { low: 100, medium: 50, high: 10 } as const;
const failed = (code: string) => ({ name: "ModerationWorkspaceError", code });
const unavailable = failed("unavailable"), conflict = failed("conflict");

const posts = Array.from({ length: 5 }, (_, i) => ({ kind: "post", id: "synthetic-post-" + i }) as const);
const profiles = [owner, other].map(({ principalId }) => ({ kind: "profile", id: principalId }) as const);
const social = [...posts, ...profiles];
const targets: readonly ModerationWorkspaceTarget[] = [...social,
  { kind: "token", id: "synthetic-token" }, { kind: "launch", id: "synthetic-launch" }];
const ownerOf = (target: ModerationWorkspaceTarget): string =>
  target.kind === "profile" ? target.id : target.kind === "post" && Number(target.id.at(-1)) % 2 ? other.principalId : owner.principalId;
const post = posts[0]!;
const reported = (id: string, target: ModerationWorkspaceTarget = post, more: Partial<ReportInput> = {}): ReportInput =>
  ({ id, target, reasonCode: "spam", policyArea: "community", severity: "medium", evidenceRefs: ["synthetic-private-ref"], ...more });
const decided = (reportId: string, action: WorkspaceAction = "hide") => ({ reportId, id: reportId + "-decision", action, reason });
const appealed = (reportId: string) => ({ reportId, id: reportId + "-appeal", reason });
const reviewed = (reportId: string, outcome: "upheld" | "overturned" = "overturned") => ({ reportId, id: reportId + "-review", outcome, reason });

/** The same journal, noting which entries each read handed out. */
function watched(journal: Journal) {
  const read = { whole: 0, ids: [] as string[], entries: [] as ModerationAuditEntry[] }, written = { count: 0 };
  const note = <T extends readonly ModerationAuditEntry[] | undefined>(entries: T): T => {
    read.ids.push(...(entries ?? []).map(entry => entry.id));
    read.entries.push(...entries ?? []);
    return entries;
  };
  const port: Journal = {
    append: entry => { journal.append(entry); written.count++; }, get: id => journal.get(id),
    all: () => { read.whole++; return note(journal.all()); },
    since: (count, last, all) => all === port.all ? note(journal.since!(count, last, journal.all)) : undefined,
  };
  return { port, read, written, clear: () => { read.whole = 0; read.ids = []; read.entries = []; } };
}
function setup(more: Partial<ModerationWorkspaceOptions> = {}) {
  let at = f.now;
  const iso = () => new Date(at * 1000).toISOString();
  const options: ModerationWorkspaceOptions = { synthetic: true, clock: () => at, ownerOf, canReport: () => true,
    contentOf: () => [{ kind: "text", text: "synthetic content" }], slaSeconds, reviewers: { isAssigned: () => true }, ...more };
  const journal = new InMemoryCommunityRepository<ModerationAuditEntry>(iso), watch = watched(journal);
  return { journal, options, iso, ...watch, service: new ModerationWorkspace(watch.port, options),
    fresh: () => new ModerationWorkspace(journal, options), tick: (seconds: number) => { at += seconds; }, now: () => at };
}
/** One case per state, all read by the service already. */
function world(more: Partial<ModerationWorkspaceOptions> = {}) {
  const w = setup(more), { service } = w;
  for (const [i, action] of (["hide", "label", "remove-from-listing"] as const).entries()) {
    service.report(reporter, reported("case-" + action, posts[i]));
    service.decide(moderator, decided("case-" + action, action));
  }
  service.report(reporter, reported("case-restricted", profiles[0]));
  service.decide(moderator, decided("case-restricted", "restrict-posting"));
  service.appeal(owner, appealed("case-restricted"));
  service.report(reporter, reported("case-token", { kind: "token", id: "synthetic-token" }));
  service.report(reporter, reported("case-open", post));
  service.auditCheckpoint();
  w.clear();
  return w;
}

/** Everything that a caller can see. The staff queues hold every case in full. */
function seen(service: ModerationWorkspace) {
  const view = service.view();
  return {
    checkpoint: service.auditCheckpoint(), queues: [admin, moderator, second, reviewer].map(who => service.queue(who)),
    own: [owner, other, reporter].map(who => service.cases(who)),
    effects: targets.map(target => [service.isHidden(target), service.isRemovedFromListings(target), service.labels(target)]),
    view: social.map(target => [view.isHidden(target), view.isRemovedFromListings(target), view.labels(target)]),
    restricted: [owner, other, reporter].map(who => service.isPostingRestricted(who.principalId)),
  };
}
/** Every way to use the service, so that none of them can answer from an invalid journal. */
const uses: readonly ((service: ModerationWorkspace) => unknown)[] = [
  s => s.isHidden(post), s => s.isHidden(posts[4]!), s => s.isRemovedFromListings(post), s => s.labels(post), s => s.view(),
  s => s.isPostingRestricted(owner.principalId), s => s.queue(admin), s => s.cases(owner), s => s.auditCheckpoint(), s => s.escalateOverdue(admin),
  s => s.report(reporter, reported("case-new")), s => s.report(reporter, reported("case-open")), s => s.decide(moderator, decided("case-open")),
  s => s.decide(moderator, decided("case-hide")), s => s.appeal(owner, appealed("case-hide")), s => s.reviewAppeal(reviewer, reviewed("case-restricted")),
];
function refusesEverything(service: ModerationWorkspace, label: string): void {
  // Twice, because a refusal must not leave behind what the next call then trusts.
  for (const round of [1, 2]) for (const use of uses) assert.throws(() => use(service), unavailable, `${label}, round ${round}: ${String(use)}`);
}

function ordered(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(ordered);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : 1).map(([key, item]) => [key, ordered(item)]));
}
/** Seals events behind a journal's last entry. The digest is written here and not taken from the source. */
function sealed(behind: readonly ModerationAuditEntry[], events: readonly Fields[], change: Fields = {}): ModerationAuditEntry[] {
  let previousHash = behind.at(-1)?.hash ?? "0".repeat(64), sequence = behind.length;
  return events.map(event => {
    const fields = { synthetic: true, id: event.id, sequence: ++sequence, previousHash, event, ...change };
    previousHash = createHash("sha256").update("bark-moderation-workspace-v1\n" + JSON.stringify(ordered(fields))).digest("hex");
    return { ...fields, hash: previousHash } as unknown as ModerationAuditEntry;
  });
}
const stored = { report: (id: string, target: ModerationWorkspaceTarget = post): Fields =>
  ({ ...reported(id, target), kind: "report", reporterId: reporter.principalId, affectedId: ownerOf(target), createdAt: f.now, dueAt: f.now + 50 }),
decision: (reportId: string): Fields => ({ ...decided(reportId), kind: "decision", requestedAction: "hide", admission: "allow",
  authority: "bark-moderator", reviewerId: moderator.principalId, policyVersion: "conservative-Q04-local-v1", createdAt: f.now }),
appeal: (reportId: string): Fields => ({ ...appealed(reportId), kind: "appeal", appellantId: owner.principalId, createdAt: f.now }),
review: (reportId: string): Fields => ({ ...reviewed(reportId), kind: "appeal-review", authority: "independent-reviewer",
  reviewerId: reviewer.principalId, createdAt: f.now }) };

/** Overwrite everything reachable, as a careless caller could. A frozen part stays as it is. */
function scramble(value: unknown): void {
  if (typeof value !== "object" || value === null) return;
  for (const key of Object.keys(value)) {
    scramble((value as Fields)[key]);
    Reflect.set(value, key, "scrambled");
  }
  if (Array.isArray(value)) Reflect.set(value, "length", 0);
}

test("kept workspace equals a fresh replay after 1,000 random operations", t => {
  let x = 7919;
  const random = (n: number) => { x = (Math.imul(x, 1103515245) + 12345) >>> 0; return (x >>> 12) % n; };
  const pick = <T>(rows: readonly T[]): T => rows[random(rows.length)]!;
  const w = setup(), late = watched(w.journal), services = [w.service, new ModerationWorkspace(late.port, w.options)];
  // The model: plain rows. Whether a step is allowed is worked out here, before any service is asked.
  interface Row { id: string; target: ModerationWorkspaceTarget; by: string; dueAt: number; action?: WorkspaceAction; judge?: string;
    escalated?: true; appealed?: true; outcome?: "upheld" | "overturned" }
  const rows: Row[] = [], count = { accepted: 0, refused: 0, repeated: 0, escalated: 0, compared: 0, overturned: 0 };
  const financial = (row: Row) => row.target.kind === "token" || row.target.kind === "launch";
  const status = (row: Row) => row.outcome ? "appeal-" + (row.outcome === "upheld" ? "upheld" : "overturned") : row.appealed ? "appeal-pending" :
    row.action ? financial(row) || row.action === "escalated" ? "escalated" : "decided" : row.escalated ? "escalated" : "queued";
  const inForce = (action: WorkspaceAction, target: ModerationWorkspaceTarget) => rows.some(row => row.target === target &&
    row.action === action && row.outcome !== "overturned" && !financial(row));
  let entries = 0, lastAt = 0;

  for (let step = 0; step < 1000; step++) {
    w.tick(random(12) ? random(3) : -2);
    const service = pick(services), now = w.now(), inTime = now >= lastAt, judge = pick([moderator, second]);
    const move = rows.length ? random(12) : 0;
    // Mostly a case that is ready for this step, and otherwise any case.
    const ready = rows.filter(item => move <= 5 ? !item.action : move <= 7 ? item.action && !item.appealed : item.appealed && !item.outcome);
    const row = rows.length ? pick(ready.length && random(4) ? ready : rows) : undefined;
    let allowed = false, repeated = false, run: () => unknown = () => undefined, apply = () => {};
    if (move <= 2 || !row) {
      const by = pick([reporter, reporter, moderator, owner]), target = pick(targets), severity = pick(["low", "medium", "high"] as const);
      repeated = !!row && random(6) === 0;
      const id = repeated ? row!.id : "synthetic-case-" + step;
      allowed = inTime && !repeated;
      run = () => service.report(by, reported(id, target, { severity, evidenceRefs: ["synthetic-ref-" + step] }));
      apply = () => rows.push({ id, target, by: by.principalId, dueAt: now + slaSeconds[severity] });
    } else if (move <= 5) {
      const action = pick(["hide", "label", "remove-from-listing", "restrict-posting", "escalated"] as const);
      repeated = inTime && row.judge === judge.principalId && row.action === action;
      allowed = repeated || (inTime && !row.action && row.by !== judge.principalId &&
        (action !== "restrict-posting" || row.target.kind === "profile" || financial(row)));
      run = () => service.decide(judge, decided(row.id, action));
      apply = () => { row.action = action; row.judge = judge.principalId; };
    } else if (move <= 7) {
      const by = random(4) ? [owner, other].find(who => who.principalId === ownerOf(row.target))! : pick([owner, other]);
      repeated = !!row.appealed && by.principalId === ownerOf(row.target);
      allowed = repeated || (inTime && !!row.action && by.principalId === ownerOf(row.target));
      run = () => service.appeal(by, appealed(row.id));
      apply = () => { row.appealed = true; };
    } else if (move <= 10) {
      const outcome = pick(["upheld", "overturned"] as const);
      repeated = inTime && row.outcome === outcome;
      allowed = repeated || (inTime && !!row.appealed && !row.outcome);
      run = () => service.reviewAppeal(reviewer, reviewed(row.id, outcome));
      apply = () => { row.outcome = outcome; if (outcome === "overturned") count.overturned++; };
    } else {
      const due = rows.filter(item => !item.escalated && !item.action && item.dueAt <= now);
      allowed = inTime;
      run = () => assert.equal(service.escalateOverdue(admin), due.length);
      apply = () => { for (const item of due) item.escalated = true; entries += due.length - 1; count.escalated += due.length; };
    }
    const before = entries;
    if (allowed) {
      scramble(run());
      if (repeated) count.repeated++; else { apply(); entries++; count.accepted++; if (entries > before) lastAt = now; }
    } else {
      assert.throws(run, { name: "ModerationWorkspaceError" }, "step " + step);
      count.refused++;
    }
    assert.equal(w.written.count + late.written.count, entries, "step " + step);
    assert.deepEqual([w.read.whole, late.read.whole], [1, 1], "each service read the whole journal only when it was opened");
    const target = row?.target ?? post;
    for (const kept of services) {
      assert.deepEqual([kept.isHidden(target), kept.isRemovedFromListings(target), kept.labels(target).length > 0, kept.auditCheckpoint().count],
        [inForce("hide", target), inForce("remove-from-listing", target), inForce("label", target), entries], "step " + step);
    }
    if (step % 20 && step !== 999) continue;
    if (!inTime) w.tick(lastAt - now); // a rolled back clock refuses the case lists
    const expected = seen(w.fresh());
    assert.deepEqual(expected.queues[0]!.map(item => [item.report.id, item.status]), rows.map(item => [item.id, status(item)]), "model, step " + step);
    for (const kept of services) {
      const actual = seen(kept);
      assert.deepEqual(actual, expected, "step " + step);
      scramble(actual);
    }
    count.compared++;
  }
  assert.ok(count.accepted > 400 && count.refused > 200 && count.repeated > 10 && count.escalated > 10 && count.overturned > 10 &&
    count.compared > 50, JSON.stringify(count));

  // Since then each service was handed each entry once.
  const ids = w.journal.all().map(entry => entry.id);
  for (const { read } of [w, late]) assert.deepEqual(read.ids, ids);
  // A restart from disk replays to the same state.
  const dir = mkdtempSync(join(tmpdir(), "moderation-kept-synthetic-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "audit.synthetic.jsonl"), written = new FileCommunityRepository<ModerationAuditEntry>(path, w.iso);
  for (const entry of w.journal.all()) written.append(entry);
  assert.deepEqual(seen(new ModerationWorkspace(new FileCommunityRepository(path, w.iso), w.options)), seen(w.service));
});

test("a forged entry appended behind the service throws unavailable", () => {
  const next = (change: Fields = {}, event: Fields = {}) => (history: readonly ModerationAuditEntry[]) =>
    sealed(history, [{ ...stored.decision("case-open"), ...event }], change);
  const first = (events: readonly Fields[]) => (history: readonly ModerationAuditEntry[]) => sealed(history, events);
  const pair = first([stored.decision("case-open"), stored.appeal("case-open")]);
  const forgeries: readonly [string, (history: readonly ModerationAuditEntry[]) => readonly unknown[]][] = [
    ["changed after it was sealed", history => next()(history).map(entry => ({ ...entry, event: { ...entry.event, reason: "synthetic other words" } }))],
    ["another hash", history => next()(history).map(entry => ({ ...entry, hash: "f".repeat(64) }))],
    ["no hash", history => next()(history).map(entry => ({ ...entry, hash: "" }))],
    ["sealed on the start", next({ previousHash: "0".repeat(64) })],
    ["sealed on an older entry", history => sealed(history.slice(0, -1), [stored.decision("case-open")])],
    ["a repeated number", history => next({ sequence: history.length })(history)],
    ["a skipped number", history => next({ sequence: history.length + 2 })(history)],
    ["not synthetic", next({ synthetic: false })],
    ["another id outside", next({ id: "synthetic-outside" })],
    ["an unknown field", next({ note: "synthetic" })],
    ["an unknown event field", next({}, { note: "synthetic" })],
    ["two entries in the wrong order", history => pair(history).reverse()],
    ["the first of two left out", history => pair(history).slice(1)],
    ["a forged one behind a sound one", history => [pair(history)[0], { ...pair(history)[1], hash: "f".repeat(64) }]],
    // From here on the chain is sound, but the history is not possible.
    ["a decision on no report", next({}, { reportId: "synthetic-missing" })],
    ["a second decision", first([{ ...stored.decision("case-hide"), id: "synthetic-again" }])],
    ["a decision by the reporter", next({}, { reviewerId: reporter.principalId })],
    ["a decision by the owner", next({}, { reviewerId: owner.principalId })],
    ["another action than the one asked for", next({}, { action: "label" })],
    ["a token decision that was not escalated", first([{ ...stored.decision("case-token"), admission: "unavailable" }])],
    ["a token decision with an admission", first([{ ...stored.decision("case-token"), action: POLICY_PENDING }])],
    ["an earlier time", next({}, { createdAt: f.now - 1 })],
    ["an appeal by a stranger", first([{ ...stored.appeal("case-hide"), appellantId: other.principalId }])],
    ["an appeal before the decision", first([stored.appeal("case-open")])],
    ["a review by the first judge", first([{ ...stored.review("case-restricted"), reviewerId: moderator.principalId }])],
    ["a review without an appeal", first([stored.review("case-hide")])],
    ["an escalation before its time", first([{ kind: "sla-escalation", reportId: "case-open", createdAt: f.now, actorId: admin.principalId,
      authority: "admin", id: "sla:" + createHash("sha256").update("case-open").digest("hex") }])],
  ];
  for (const [label, forge] of forgeries) {
    const { service, journal, read, fresh, options } = world();
    assert.deepEqual([service.isHidden(post), service.isHidden(posts[4]!)], [true, false]);
    const history = journal.all(), added = forge(history) as readonly ModerationAuditEntry[];
    for (const entry of added) journal.append(entry);
    refusesEverything(service, label);
    assert.throws(fresh, unavailable, label);
    assert.equal(journal.all().length, history.length + added.length, label);
    // Nothing old was read again: the kept entries were never in doubt.
    assert.equal(read.whole, 0, label);
    assert.deepEqual([...new Set(read.ids)].sort(), added.map(entry => entry.id).sort(), label);
    // A new service on the sound part still opens, so the forged entry is what was refused.
    const sound = new InMemoryCommunityRepository<ModerationAuditEntry>(() => new Date(f.now * 1000).toISOString());
    for (const entry of history) sound.append(entry);
    assert.equal(new ModerationWorkspace(sound, options).isHidden(post), true, label);
  }
  // The same seal on a possible history is accepted. So the refusals above are not about the seal.
  const { service, journal, fresh } = world();
  for (const entry of sealed(journal.all(), [stored.decision("case-open"), stored.appeal("case-open"), stored.review("case-open"),
    stored.report("case-behind", posts[4]), stored.decision("case-behind")])) journal.append(entry);
  assert.deepEqual([service.isHidden(posts[4]!), service.queue(admin).at(-1)!.status], [true, "decided"]);
  assert.deepEqual(seen(service), seen(fresh()));
});

test("a refused decision leaves kept state unchanged", () => {
  let owned = true, broken = false;
  const w = world({ ownerOf: target => owned ? ownerOf(target) : null,
    contentOf: () => { if (broken) throw new Error("synthetic content outage"); return null; } });
  const open = decided("case-open"), judge = (who: CommunityIdentity, change: Fields = {}) => () => w.service.decide(who, { ...open, ...change } as typeof open);
  const refusals: readonly [string, () => unknown, object][] = [
    ["no role", judge(other), failed("denied")], ["the reporter", judge({ ...reporter, roles: moderator.roles }), failed("denied")],
    ["the owner", judge({ ...owner, roles: moderator.roles }), failed("denied")], ["no report", judge(moderator, { reportId: "synthetic-missing" }), failed("denied")],
    ["an unknown action", judge(moderator, { action: "other" }), failed("invalid")], ["a wrong target", judge(moderator, { action: "restrict-posting" }), failed("invalid")],
    ["a held reason", judge(moderator, { reason: "see evil.xn--p1ai" }), failed("invalid")], ["an extra field", judge(moderator, { note: "synthetic" }), failed("invalid")],
    ["an id in use", judge(moderator, { id: "case-hide" }), conflict], ["a reserved id", judge(moderator, { id: "sla:synthetic" }), failed("invalid")],
    ["a second decision", judge(moderator, { reportId: "case-hide", id: "synthetic-again" }), conflict],
    ["a changed repeat", judge(moderator, { reportId: "case-hide", id: "case-hide-decision", reason: "synthetic other words" }), conflict],
    ["a changed owner", () => { owned = false; try { judge(moderator)(); } finally { owned = true; } }, failed("denied")],
    ["a clock behind", () => { w.tick(-1); try { judge(moderator)(); } finally { w.tick(1); } }, unavailable],
    ["a failing host", () => { broken = true; try { judge(moderator)(); } finally { broken = false; } }, /synthetic content outage/],
  ];
  const before = seen(w.service), journal = w.journal.all();
  assert.deepEqual(before, seen(w.fresh()));
  for (const [label, refused, error] of refusals) {
    for (const _round of [1, 2]) assert.throws(refused, error, label);
    assert.deepEqual(seen(w.service), before, label);
    assert.deepEqual(w.journal.all(), journal, label);
  }
  assert.deepEqual([w.read.whole, w.read.ids.length], [0, 0], "no refusal made the service read an entry again");
  // The decision itself was still open all the time.
  assert.equal(w.service.decide(moderator, open).status, "decided");
  assert.deepEqual(w.read.ids, ["case-open-decision"]);
  assert.deepEqual(seen(w.service), seen(w.fresh()));
});

test("one post read under 1,000 reports replays no old entry", t => {
  const backend = SocialBackend.memory(() => f.now, { workspace: { synthetic: true, slaSeconds, reviewers: { isAssigned: () => true } } });
  for (const [i, person] of [owner, reporter, other].entries()) {
    backend.service.upsertProfile(person, { handle: "synthetic_" + i, displayName: "Synthetic", bio: "", privacy: { visibility: "public" } });
  }
  const published = ["read", "reported"].map(text => ({ kind: "post", id: backend.service.publish(owner,
    { kind: "ruff", text: "synthetic " + text, link: { kind: "asset", id: "synthetic-asset" }, visibility: "public" }).id }) as const);
  const [target, busy] = published as [typeof published[0], typeof published[0]], workspace = backend.workspace!;
  // Straight into the journal. The service has not seen any of it.
  const { repository } = workspace as unknown as { repository: Journal };
  const about = (id: string, item: typeof target): Fields => ({ ...stored.report(id, item), affectedId: owner.principalId });
  const events = Array.from({ length: 1000 }, (_, i) => about("synthetic-report-" + i, i % 2 ? target : busy));
  for (const entry of sealed([], [...events, stored.decision("synthetic-report-0")])) repository.append(entry);

  // Every replayed entry is hashed once. So the hashes begun are the entries replayed.
  const original = crypto.createHash;
  let hashes = 0;
  const hashed = (run: () => unknown): number => { hashes = 0; run(); return hashes; };
  t.after(() => { crypto.createHash = original; syncBuiltinESMExports(); });
  crypto.createHash = ((...args: Parameters<typeof original>) => { hashes++; return original(...args); }) as typeof original;
  syncBuiltinESMExports();

  const read = (id: string) => backend.service.post(other, id);
  assert.equal(hashed(() => assert.equal(read(busy.id), null)), 1001, "the first read takes in what is new");
  assert.equal(hashed(() => assert.equal(read(target.id)?.id, target.id)), 0);
  assert.equal(hashed(() => assert.equal(read(busy.id), null)), 0);
  // One more report and its decision are two new entries, and nothing else is.
  for (const entry of sealed(repository.all(), [about("synthetic-late", target), stored.decision("synthetic-late")])) repository.append(entry);
  assert.equal(hashed(() => assert.equal(read(target.id), null, "hidden on the very next read")), 2);
  assert.equal(hashed(() => read(target.id)), 0);
  assert.deepEqual(workspace.auditCheckpoint(), verifyModerationAudit(repository.all()));
  // A forged entry makes the post unavailable. It is not shown, and it is not reported as hidden.
  repository.append({ ...sealed(repository.all(), [stored.appeal("synthetic-late")])[0]!, hash: "f".repeat(64) });
  for (const _round of [1, 2]) for (const { id } of [target, busy]) assert.throws(() => read(id), unavailable);
});

test("callers, hosts and the journal cannot change kept state", () => {
  let intrude = false;
  const w = world({ ownerOf: target => { const id = ownerOf(target); if (intrude) scramble(target); return id; },
    contentOf: target => { if (intrude) scramble(target); return null; } });
  const { service, read } = w;
  const input = reported("case-late", { ...posts[3]! }, { evidenceRefs: ["synthetic-late-ref"] }), written: ModerationAuditEntry[] = [];
  const append = w.port.append;
  w.port.append = entry => { append(entry); written.push(entry); };
  service.report(reporter, input);
  scramble(input);
  const view = service.view(), earlier = social.map(target => [view.isHidden(target), view.labels(target)]);
  intrude = true;
  scramble(service.decide(moderator, decided("case-late")));
  scramble(service.appeal(owner, appealed("case-hide")));
  assert.equal(service.reviewAppeal(reviewer, reviewed("case-hide")).status, "appeal-overturned");
  intrude = false;
  assert.deepEqual(social.map(target => [view.isHidden(target), view.labels(target)]), earlier, "a view stays the read that it came from");
  const expected = seen(w.fresh());
  assert.deepEqual([expected.effects[0]![0], expected.effects[3]![0]], [false, true]);
  // What the service took from the journal, and what it gave to it.
  assert.ok(read.entries.length === 4 && written.length === 4);
  const events = [...read.entries, ...written].map(({ event }) => event);
  scramble(read.entries);
  scramble(written);
  assert.ok(events.every(event => (event.id as string) === "scrambled"), "they stay the journal's own to change");
  for (const _round of [1, 2]) {
    const actual = seen(service);
    assert.deepEqual(actual, expected);
    scramble(actual);
    scramble(service.auditCheckpoint());
  }
  assert.equal(read.whole, 0);
  // The private side of a report too: a repeat must still match it to the last field.
  const repeat = reported("case-late", posts[3]!, { evidenceRefs: ["synthetic-late-ref"] });
  assert.deepEqual(service.report(reporter, repeat), { id: "case-late" });
  assert.throws(() => service.report(reporter, { ...repeat, evidenceRefs: ["synthetic-other-ref"] }), conflict);
  assert.throws(() => service.report(other, repeat), conflict);
  assert.equal(inspect(service, { depth: null }).includes("synthetic-private-ref"), false, "a logged service names no evidence");
});

test("a write that host code overtakes must fit the journal as it is now", () => {
  let meanwhile = () => {};
  const w = world({ contentOf: () => { const run = meanwhile; meanwhile = () => {}; run(); return null; } });
  // Another service writes while the host is asked for the content of the post.
  const elsewhere = w.fresh();
  meanwhile = () => { elsewhere.report(reporter, reported("case-meanwhile", posts[4])); };
  assert.equal(w.service.decide(moderator, decided("case-open")).status, "decided");
  assert.deepEqual(w.journal.all().slice(-2).map(entry => entry.id), ["case-meanwhile", "case-open-decision"]);
  // Now the same case is decided first. Only that decision counts.
  meanwhile = () => { elsewhere.decide(second, { ...decided("case-meanwhile", "label"), id: "synthetic-first" }); };
  assert.throws(() => w.service.decide(moderator, decided("case-meanwhile")), conflict);
  assert.deepEqual([w.service.isHidden(posts[4]!), w.service.labels(posts[4]!)], [false, ["spam"]]);
  assert.equal(verifyModerationAudit(w.journal.all()).count, w.service.auditCheckpoint().count);
  assert.deepEqual(seen(w.service), seen(w.fresh()));
});

test("a decision that the journal took but does not hold is unknown, not decided", () => {
  const w = world(), { append } = w.port;
  w.port.append = () => {};
  assert.throws(() => w.service.decide(moderator, decided("case-open")), unavailable);
  w.port.append = append;
  refusesEverything(w.service, "after a lost write");
  // Reopened, it is as open as the journal says, and can be decided.
  const reopened = new ModerationWorkspace(w.port, w.options);
  assert.equal(reopened.queue(admin).at(-1)!.status, "queued");
  assert.equal(reopened.decide(moderator, decided("case-open")).status, "decided");
  assert.deepEqual(seen(reopened), seen(w.fresh()));
});

test("a journal that vouches for nothing is read in full and never goes back", () => {
  for (const vouches of [false, true]) {
    const w = world(), { port, read, journal, service } = w, { all, since } = port;
    let asked = 0;
    if (vouches) port.since = (count, last, reader) => ++asked % 3 ? since!(count, last, reader) : undefined;
    else delete port.since;
    for (const _round of [1, 2, 3]) assert.deepEqual(seen(service), seen(w.fresh()));
    assert.ok(read.whole > 3, "read in full again");
    service.appeal(owner, appealed("case-hide"));
    assert.equal(service.reviewAppeal(reviewer, reviewed("case-hide", "upheld")).status, "appeal-upheld");
    // Other answers of the reader. In each one, something that the service has read is gone or changed.
    const entries = journal.all(), swapped = [entries[1]!, entries[0]!, ...entries.slice(2)];
    const rewritten = sealed([], entries.map(({ event }) => event.id === "case-hide-decision" ? { ...event, reason: "synthetic other words" } : { ...event }));
    assert.equal(verifyModerationAudit(rewritten).count, entries.length);
    for (const [label, answer] of [["none", []], ["the first", entries.slice(0, 1)], ["all but the last", entries.slice(0, -1)], ["rewritten", rewritten],
      ["swapped", swapped], ["not a list", {} as unknown as typeof entries]] as const) {
      port.all = () => answer;
      delete port.since;
      refusesEverything(service, label);
    }
    // The whole journal is back, so the service is too, with each entry handed out once more.
    port.all = all;
    port.since = since;
    w.clear();
    assert.deepEqual(seen(service), seen(w.fresh()));
    assert.deepEqual(read.ids, entries.map(entry => entry.id));
  }
});

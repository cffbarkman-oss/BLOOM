import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";
import { AnnouncementCapacityError, AnnouncementScheduler, CreatorContent, CreatorContentError, InMemoryCommunityRepository,
  ModerationWorkspace, PreferenceStore, SocialBackend, announcementModerationTargetId } from "../src/index.js";
import type { AnnouncementPublisher, AnnouncementSnapshot, CommunityRecord, CommunityRepository, LaunchAnnouncementOptions,
  ModerationAuditEntry } from "../src/index.js";
import { fixture as f } from "./fixtures/community.synthetic.js";

// Written out, so that a changed limit in the source also needs a change here.
const PLACES = 512;
const DEFAULT_SHARE = 64;
const REVISIONS = 32;
const invalid = { name: "CreatorContentError", code: "invalid" };
const denied = { name: "CreatorContentError", code: "denied" };
const conflict = { name: "CreatorContentError", code: "conflict" };
const unavailable = { name: "CreatorContentError", code: "unavailable" };
type Reason = AnnouncementCapacityError["reason"];
const refused = (reason: Reason) => (error: unknown) => {
  // A host that knows only the base error still reads an ordinary refusal.
  assert.ok(error instanceof AnnouncementCapacityError && error instanceof CreatorContentError);
  assert.deepEqual([error.name, error.code, error.reason], ["CreatorContentError", "unavailable", reason]);
  return true;
};
const later = f.now + 100;
const text = "Synthetic announcement";
const edit = (expectedVersion = 0, publishAt: number | null = later) => ({ expectedVersion, text, publishAt });
const iso = () => new Date(f.now * 1000).toISOString();
/** Every owner has one project of the same name. */
const projectOf = (owner: string) => "project-of-" + owner;

function setup(given: { readonly ownerShare?: number; readonly publisher?: AnnouncementPublisher; readonly moderated?: boolean } = {}) {
  const host = { at: f.now, owners: new Map<string, string | null>() };
  const clock = () => host.at;
  const content = new CreatorContent({
    synthetic: true, clock, existingTickers: () => [],
    ownerOf: id => host.owners.has(id) ? host.owners.get(id)! : id.replace(/^project-of-/, ""),
  });
  const moderation = new ModerationWorkspace(new InMemoryCommunityRepository<ModerationAuditEntry>(iso), {
    synthetic: true, clock, ownerOf: () => "a", canReport: () => true, contentOf: () => [{ kind: "text", text }],
    reviewers: { isAssigned: () => false }, slaSeconds: { low: 100, medium: 50, high: 10 },
  });
  const { ownerShare, publisher, moderated = true } = given;
  const scheduler = new AnnouncementScheduler({ synthetic: true, content, clock,
    ...(moderated ? { moderation } : {}), ...(publisher ? { publisher } : {}), ...(ownerShare === undefined ? {} : { ownerShare }) });
  let keys = 0;
  const key = () => "key-" + ++keys;
  return {
    host, scheduler, moderation, key,
    save: (owner: string, id: string, input: unknown = edit(), retryKey = key()) =>
      scheduler.save(owner, projectOf(owner), id, retryKey, input),
    read: (owner: string, id: string) => scheduler.read(owner, projectOf(owner), id),
    publish: (owner: string, id: string, expectedVersion = 1, retryKey = key()) =>
      scheduler.publish(owner, projectOf(owner), id, retryKey, { expectedVersion }),
    cancel: (owner: string, id: string, expectedVersion = 1, retryKey = key()) =>
      scheduler.cancel(owner, projectOf(owner), id, retryKey, { expectedVersion }),
    fill(owner: string, count: number, prefix = "item-"): void {
      for (let i = 0; i < count; i++) assert.equal(this.save(owner, prefix + i).status, "scheduled");
    },
  };
}

test("an owner over the host's share is refused and another owner can still schedule", () => {
  const s = setup({ ownerShare: 3 });
  assert.equal(s.scheduler.ownerShare, 3);
  s.fill("a", 3);
  assert.throws(() => s.save("a", "extra"), refused("owner-share"));
  // The refused one is not stored, so nothing can show it as scheduled or publish it.
  assert.throws(() => s.read("a", "extra"), denied);
  assert.throws(() => s.publish("a", "extra"), denied);
  assert.throws(() => s.cancel("a", "extra"), denied);
  for (let i = 0; i < 3; i++) assert.equal(s.read("a", "item-" + i).status, "scheduled");

  s.fill("b", 3);
  assert.throws(() => s.save("b", "extra"), refused("owner-share"));
  // Edits need no new place.
  assert.equal(s.save("a", "item-0", edit(1, null)).status, "draft");
  assert.throws(() => s.save("a", "extra"), refused("owner-share"));
});

test("the host's share replaces the default of 64 in both directions", () => {
  const standard = setup();
  assert.equal(standard.scheduler.ownerShare, DEFAULT_SHARE);
  standard.fill("a", DEFAULT_SHARE);
  assert.throws(() => standard.save("a", "extra"), refused("owner-share"));
  const larger = setup({ ownerShare: DEFAULT_SHARE + 1 });
  larger.fill("a", DEFAULT_SHARE + 1);
  assert.throws(() => larger.save("a", "extra"), refused("owner-share"));
});

test("only a whole share from 1 to 511 is accepted", () => {
  for (const share of [1, PLACES - 1]) assert.equal(setup({ ownerShare: share }).scheduler.ownerShare, share);
  for (const share of [0, -0, -1, 1.5, PLACES, PLACES + 1, NaN, Infinity, "3", 3n, null, true, [3], { valueOf: () => 3 }]) {
    assert.throws(() => setup({ ownerShare: share as number }), unavailable, String(share));
  }
});

test("the share is read once, so a changing option cannot pass the check and then widen it", () => {
  const { scheduler } = setup();
  let reads = 0;
  const made = new AnnouncementScheduler({ synthetic: true, content: scheduler.content, clock: () => f.now,
    get ownerShare() { return ++reads === 1 ? 2 : PLACES; } });
  assert.deepEqual([made.ownerShare, reads], [2, 1]);
});

test("the largest share leaves a place for others and the global limit of 512 still holds", () => {
  const s = setup({ ownerShare: PLACES - 1 });
  s.fill("a", PLACES - 1);
  assert.throws(() => s.save("a", "extra"), refused("owner-share"));
  s.fill("b", 1);
  assert.throws(() => s.save("b", "extra"), refused("all-places"));
  assert.throws(() => s.save("c", "first"), refused("all-places"));
  assert.throws(() => s.read("c", "first"), denied);
  // At both limits the owner learns about the one that only this owner can solve.
  assert.throws(() => s.save("a", "extra"), refused("owner-share"));
  // One cancellation frees exactly one place, and any owner can take it.
  s.cancel("a", "item-0");
  s.fill("c", 1);
  assert.throws(() => s.save("c", "extra"), refused("all-places"));
  assert.throws(() => s.save("a", "extra"), refused("all-places"));
});

test("cancelling frees one place, and the receipt names the cancelled version", () => {
  const s = setup({ ownerShare: 2 });
  s.fill("a", 2);
  s.save("a", "item-0", edit(1));
  assert.throws(() => s.save("a", "next"), refused("owner-share"));
  s.host.at += 5;
  const receipt = s.cancel("a", "item-0", 2, "cancel");
  assert.deepEqual(receipt, { synthetic: true, projectId: projectOf("a"), announcementId: "item-0", status: "cancelled",
    version: 2, cancelledAt: f.now + 5 });
  assert.equal(s.save("a", "next").status, "scheduled");
  assert.throws(() => s.save("a", "another"), refused("owner-share"));
  // An exact retry returns the same receipt, later too, and frees no second place.
  s.host.at += 5;
  assert.deepEqual(s.cancel("a", "item-0", 2, "cancel"), receipt);
  assert.throws(() => s.save("a", "another"), refused("owner-share"));
  assert.equal(s.read("a", "item-1").status, "scheduled");
});

test("late requests never bring a cancelled announcement back", () => {
  const s = setup({ ownerShare: 2 });
  s.save("a", "note", edit(0, f.now), "create");
  assert.equal(s.read("a", "note").status, "due");
  s.cancel("a", "note", 1, "cancel");
  const attempts: [string, () => unknown][] = [
    ["exact retry of the creation", () => s.save("a", "note", edit(0, f.now), "create")],
    ["new creation with the same id", () => s.save("a", "note")],
    ["edit of the last version", () => s.save("a", "note", edit(1))],
    ["publication of the last version", () => s.publish("a", "note")],
    ["second cancellation", () => s.cancel("a", "note")],
    ["cancellation key for another version", () => s.cancel("a", "note", 2, "cancel")],
    ["cancellation key for an edit", () => s.save("a", "note", edit(1), "cancel")],
    ["creation key for another announcement", () => s.save("a", "other", edit(), "create")],
  ];
  for (const [name, attempt] of attempts) {
    assert.throws(attempt, conflict, name);
    assert.throws(() => s.read("a", "note"), denied, name);
  }
  // None of them took a place either.
  s.fill("a", 2);
});

test("a refused cancellation changes nothing and frees nothing", () => {
  const s = setup({ ownerShare: 2 });
  s.save("a", "note", edit(0, f.now), "create");
  s.save("a", "public", edit(0, f.now));
  const published = s.publish("a", "public");
  const before = s.read("a", "note");
  const cancel = (retryKey: string, input: unknown, owner = "a", id = "note") =>
    () => s.scheduler.cancel(owner, projectOf("a"), id, retryKey, input);
  const version = { expectedVersion: 1 };
  assert.throws(cancel("one", { expectedVersion: 2 }), conflict);
  assert.throws(cancel("create", version), conflict);
  assert.throws(cancel("bad,key", version), invalid);
  for (const input of [null, {}, { expectedVersion: 0 }, { expectedVersion: "1" }, { expectedVersion: -1 }, { ...version, text },
    { get expectedVersion() { return 1; } }]) assert.throws(cancel("one", input), invalid);
  assert.throws(cancel("one", version, "b"), denied);
  assert.throws(cancel("one", version, "a", "missing"), denied);
  // A published announcement stays published and keeps its place.
  assert.throws(cancel("one", version, "a", "public"), conflict);
  assert.deepEqual(s.read("a", "public"), published);
  assert.deepEqual(s.read("a", "note"), before);
  assert.throws(() => s.save("a", "extra"), refused("owner-share"));
  s.host.at -= 1;
  assert.throws(cancel("one", version), unavailable);
  s.host.at += 1;
  // No refusal above used up its retry key.
  assert.equal(s.cancel("a", "note", 1, "one").status, "cancelled");
});

test("a held announcement can be cancelled, with and without a moderation workspace", () => {
  const unmoderated = setup({ ownerShare: 1, moderated: false });
  assert.equal(unmoderated.save("a", "note").status, "held");
  assert.equal(unmoderated.cancel("a", "note").status, "cancelled");
  assert.equal(unmoderated.save("a", "next").status, "held");

  const s = setup({ ownerShare: 1 });
  s.save("a", "note");
  const target = { kind: "post", id: announcementModerationTargetId(projectOf("a"), "note") } as const;
  s.moderation.report(f.actor("synthetic-reporter"), { id: "report", target, reasonCode: "spam", policyArea: "community",
    severity: "low", evidenceRefs: [] });
  s.moderation.decide(f.actor("synthetic-moderator", [{ role: "bark-moderator" }]),
    { reportId: "report", id: "decision", action: "hide", reason: "Synthetic review" });
  assert.equal(s.read("a", "note").status, "held");
  assert.equal(s.cancel("a", "note").status, "cancelled");
  // The decision itself stays, and the freed place takes a new announcement.
  assert.equal(s.moderation.isHidden(target), true);
  assert.equal(s.save("a", "next").status, "scheduled");
});

test("after a transfer nobody else can read, reuse or cancel what the former owner had", () => {
  const s = setup();
  s.fill("a", 2);
  s.cancel("a", "item-0", 1, "cancel");
  s.host.owners.set(projectOf("a"), "b");
  for (const id of ["item-0", "item-1"]) {
    for (const principal of ["a", "b"]) {
      assert.throws(() => s.scheduler.read(principal, projectOf("a"), id), denied);
      assert.throws(() => s.scheduler.save(principal, projectOf("a"), id, "save", edit()), denied);
      assert.throws(() => s.scheduler.cancel(principal, projectOf("a"), id, "cancel", { expectedVersion: 1 }), denied);
    }
  }
});

test("one owner who cancels again and again stops at an own limit and blocks nobody", () => {
  const s = setup({ ownerShare: 2 });
  s.save("a", "kept");
  // Two places give room for 132 retry records. Each stored announcement reserves 33 and each
  // cancelled one keeps 2. So with one stored, 34 can come and go before the next one is refused.
  for (let i = 0; i < 34; i++) { s.save("a", "churn-" + i); s.cancel("a", "churn-" + i); }
  assert.throws(() => s.save("a", "churn-34"), refused("owner-history"));
  assert.throws(() => s.read("a", "churn-34"), denied);
  // The stored one still takes every revision and then its publication.
  for (let version = 1; version < REVISIONS; version++) s.save("a", "kept", edit(version, f.now));
  assert.equal(s.publish("a", "kept", REVISIONS).status, "published-local");
  s.fill("b", 2);
  assert.throws(() => s.save("b", "extra"), refused("owner-share"));
});

test("the largest share cannot use up the history of all, and a full history stops only new announcements", () => {
  const s = setup({ ownerShare: PLACES - 1, moderated: false });
  const spend = (owner: string, id: string) => {
    for (let version = 0; version < REVISIONS; version++) s.save(owner, id, edit(version, null));
    s.cancel(owner, id, REVISIONS);
  };
  // Each of these leaves 33 retry records. The owner has room for 511 * 66 of them, and all have 512 * 66.
  for (let i = 0; i < 1022; i++) spend("a", "churn-" + i);
  assert.throws(() => s.save("a", "extra"), refused("owner-history"));
  spend("b", "first");
  s.save("b", "second");
  assert.throws(() => s.save("c", "first"), refused("all-history"));
  assert.throws(() => s.read("c", "first"), denied);
  for (let version = 1; version < REVISIONS; version++) s.save("b", "second", edit(version));
  assert.equal(s.cancel("b", "second", REVISIONS).status, "cancelled");
});

/** A publisher whose answers the test sets. */
function port() {
  const answers = { admission: "allow", visibility: "unavailable", publish: (): number => f.now } as {
    admission: AnnouncementSnapshot["admission"]; visibility: AnnouncementSnapshot["admission"]; publish: () => number };
  const publisher: AnnouncementPublisher = { postId: (...parts) => "post:" + parts.join(":"),
    admission: () => answers.admission, visibility: () => answers.visibility, publish: () => answers.publish() };
  return { answers, publisher };
}

test("an announcement with a public post is never reported as cancelled", () => {
  for (const visibility of ["allow", "hold", "deny"] as const) {
    const { answers, publisher } = port();
    const s = setup({ ownerShare: 1, publisher });
    s.save("a", "note");
    answers.visibility = visibility;
    assert.throws(() => s.cancel("a", "note"), conflict, visibility);
    assert.throws(() => s.save("a", "next"), refused("owner-share"), visibility);
  }
});

test("after a publication with an unknown outcome, cancelling waits until the publisher can answer", () => {
  for (const error of [new CreatorContentError("unavailable"), new Error("synthetic disk failure")]) {
    const { answers, publisher } = port();
    const s = setup({ ownerShare: 1, publisher });
    s.save("a", "note", edit(0, f.now));
    answers.publish = () => { throw error; };
    assert.throws(() => s.publish("a", "note"), thrown => thrown === error);
    answers.admission = "unavailable";
    assert.throws(() => s.cancel("a", "note"), unavailable);
    // An edit does not settle what happened to the earlier text.
    s.save("a", "note", edit(1, f.now));
    assert.throws(() => s.cancel("a", "note", 2), unavailable);
    assert.throws(() => s.save("a", "next"), refused("owner-share"));
    // The post turns out to exist.
    answers.visibility = "allow";
    assert.throws(() => s.cancel("a", "note", 2), conflict);
    // Or the publisher reads its journal again and finds no post.
    Object.assign(answers, { visibility: "unavailable", admission: "allow" });
    assert.equal(s.cancel("a", "note", 2).status, "cancelled");
    assert.equal(s.save("a", "next").announcementId, "next");
  }
});

test("before the launch and after a plain refusal, cancelling works without an answer from the publisher", () => {
  const { answers, publisher } = port();
  const s = setup({ ownerShare: 1, publisher });
  answers.admission = "unavailable";
  assert.equal(s.save("a", "early").status, "held");
  assert.equal(s.cancel("a", "early").status, "cancelled");
  for (const code of ["denied", "conflict"] as const) {
    answers.admission = "allow";
    s.save("a", code, edit(0, f.now));
    answers.publish = () => { throw new CreatorContentError(code); };
    assert.throws(() => s.publish("a", code), { name: "CreatorContentError", code });
    answers.admission = "unavailable";
    assert.equal(s.cancel("a", code).status, "cancelled", code);
  }
});

test("with the real launch gate, a cancellation never covers up a post in the community journal", () => {
  type Journal = CommunityRepository<CommunityRecord>;
  const token: ReturnType<LaunchAnnouncementOptions["tokenOf"]> = { status: "observed",
    value: { chain: "synthetic-chain", address: "synthetic-mint" },
    evidence: { id: "synthetic-evidence", source: "synthetic", observedAt: "2026-01-01T00:00:00Z" } };
  const open = (journal: Journal) => {
    const clock = () => f.now;
    const content = new CreatorContent({ synthetic: true, clock, ownerOf: () => "a", existingTickers: () => [] });
    return SocialBackend.memory(clock, {
      workspace: { synthetic: true, slaSeconds: { low: 100, medium: 50, high: 10 }, reviewers: { isAssigned: () => false } },
      announcements: { synthetic: true, content, tokenOf: () => token, journal, preferences: PreferenceStore.memory(iso) },
    }).announcements!.scheduler;
  };
  const one = { expectedVersion: 1 };
  for (const landed of [true, false]) {
    const journal = new InMemoryCommunityRepository<CommunityRecord>(iso);
    const broken = open({ get: id => journal.get(id), all: () => journal.all(),
      append(record) { if (landed) journal.append(record); throw new Error("synthetic disk failure"); } });
    broken.save("a", f.project, "note", "create", edit(0, f.now));
    assert.throws(() => broken.publish("a", f.project, "note", "publish", one), unavailable);
    assert.throws(() => broken.cancel("a", f.project, "note", "cancel", one), landed ? conflict : unavailable);
    assert.equal(broken.read("a", f.project, "note").publication, null);

    // A new process knows only the journal. A post in it still refuses the cancellation.
    const reopened = open(journal);
    reopened.save("a", f.project, "note", "create", edit(0, f.now));
    const cancel = () => reopened.cancel("a", f.project, "note", "cancel", one);
    if (landed) assert.throws(cancel, conflict);
    else assert.equal(cancel().status, "cancelled");
    assert.equal(journal.all().length, landed ? 1 : 0);
  }
});

test("any order of saves, publications, cancellations and retries keeps every owner within the share", () => {
  const SHARE = 2;
  const step = fc.record({ owner: fc.constantFrom("a", "b"), id: fc.constantFrom("w", "x", "y", "z"),
    action: fc.constantFrom("save", "save", "cancel", "publish", "repeat"), pick: fc.nat(1000) });
  let refusals = 0, cancellations = 0;
  fc.assert(fc.property(fc.array(step, { minLength: 30, maxLength: 60, size: "max" }), steps => {
    const s = setup({ ownerShare: SHARE });
    const model = new Map<string, { owner: string; id: string; version: number; status: "due" | "published-local" | "cancelled" }>();
    const done: (() => unknown)[] = [];
    const held = (owner: string) => [...model.values()].filter(row => row.owner === owner && row.status !== "cancelled").length;
    for (const { owner, id, action, pick } of steps) {
      const name = owner + id, row = model.get(name), version = row?.version ?? 0, retryKey = s.key();
      if (action === "repeat") {
        // A late copy of an earlier request. The check below shows that it changed nothing.
        try { done[pick % done.length]?.(); } catch (error) { assert.equal((error as CreatorContentError).code, "conflict"); }
      } else {
        const call = action === "save" ? () => s.save(owner, id, edit(version, f.now), retryKey) :
          action === "cancel" ? () => s.cancel(owner, id, version || 1, retryKey) : () => s.publish(owner, id, version || 1, retryKey);
        if (!row && action !== "save") assert.throws(call, denied);
        else if (!row && held(owner) >= SHARE) { assert.throws(call, refused("owner-share")); refusals++; }
        else if (row && row.status !== "due") assert.throws(call, conflict);
        else {
          call();
          done.push(call);
          if (action === "cancel") cancellations++;
          model.set(name, { owner, id, version: action === "save" ? version + 1 : version,
            status: action === "save" ? "due" : action === "cancel" ? "cancelled" : "published-local" });
        }
      }
      for (const who of ["a", "b"]) {
        for (const what of ["w", "x", "y", "z"]) {
          const expected = model.get(who + what);
          if (!expected || expected.status === "cancelled") assert.throws(() => s.read(who, what), denied);
          else {
            const shown = s.read(who, what);
            assert.deepEqual([shown.status, shown.revisions.length], [expected.status, expected.version]);
          }
        }
      }
    }
  }), { seed: 6920, numRuns: 60 });
  // The run reached the limit and freed places, so it is not an empty proof.
  assert.ok(refusals > 20 && cancellations > 20, refusals + " refusals, " + cancellations + " cancellations");
});

/** Synthetic data only. SocialService looks up the owner of a handle in a map that the journal
 * replay keeps. These tests hold that map to the rule in the raw records: a handle belongs to
 * the one profile whose latest record has it. */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { CompliancePendingError } from "@bark/compliance";
import { InMemoryCommunityRepository, type CommunityRepository } from "../src/repository.js";
import { SocialConflictError, SocialService } from "../src/social.js";
import type { SocialRecord } from "../src/social-types.js";
import { fixture as f } from "./fixtures/community.synthetic.js";

const ana = f.actor("synthetic-ana"), ben = f.actor("synthetic-ben"), cleo = f.actor("synthetic-cleo");
const clock = () => f.now;
const journal = () => new InMemoryCommunityRepository<SocialRecord>(() => new Date(f.now * 1000).toISOString());
const input = (handle: string, bio = "synthetic") => ({ handle, displayName: "Synthetic", bio });
const handleOf = (service: SocialService, who: typeof ana) => service.profile(who, who.principalId)?.handle;
const record = (id: string, owner: string, handle: string): SocialRecord => ({
  id, at: f.now, kind: "profile", originalBio: "",
  profile: { id: owner, handle, displayName: "Synthetic", bio: [], links: [],
    privacy: { visibility: "private", allowTranscription: false, allowTranslation: false } },
});
/** A journal that replay refuses because of a handle conflict, and for no other reason. */
const refusedForConflict = (error: unknown) => error instanceof Error && error.message === "Invalid social journal" &&
  error.cause instanceof SocialConflictError;

/** Runs `work` and counts the entries that loops over any Map visit, by method. Past `budget` the
 * loop throws, so a quadratic scan fails at once. */
function countVisits(budget: number, work: () => void): { values: number; total: number } {
  const seen = { values: 0, total: 0 }, proto = Map.prototype;
  const original = { values: proto.values, entries: proto.entries, keys: proto.keys, forEach: proto.forEach, iterator: proto[Symbol.iterator] };
  const visit = (values: boolean) => {
    if (values) seen.values++;
    if (++seen.total > budget) throw new Error(`more than ${budget} map entries visited`);
  };
  function counted(method: (this: Map<unknown, unknown>) => Iterator<unknown>, values: boolean) {
    return function (this: Map<unknown, unknown>) {
      const inner = method.call(this);
      return { next() { const step = inner.next(); if (!step.done) visit(values); return step; }, [Symbol.iterator]() { return this; } };
    };
  }
  try {
    Object.assign(proto, {
      values: counted(original.values, true), keys: counted(original.keys, false),
      entries: counted(original.entries, false), [Symbol.iterator]: counted(original.iterator, false),
      forEach(this: Map<unknown, unknown>, each: (value: unknown, key: unknown, map: unknown) => void, self?: unknown) {
        original.forEach.call(this, (value, key, map) => { visit(false); each.call(self, value, key, map); });
      },
    });
    work();
  } finally {
    Object.assign(proto, { values: original.values, entries: original.entries, keys: original.keys,
      forEach: original.forEach, [Symbol.iterator]: original.iterator });
  }
  return seen;
}

test("two profiles cannot share a handle live, in any letter case, before or after a restart", () => {
  const records = journal();
  let reads = 0;
  const service = new SocialService(records, () => { reads++; return f.now; });
  service.upsertProfile(ana, input("Orchard"));
  const before = reads;
  for (const handle of ["Orchard", "orchard", "ORCHARD"]) {
    assert.throws(() => service.upsertProfile(ben, input(handle)), SocialConflictError);
    assert.throws(() => new SocialService(records, clock).upsertProfile(ben, input(handle)), SocialConflictError);
  }
  assert.equal(reads, before, "a taken handle is refused before a record is made");
  assert.equal(records.all().length, 1);
  assert.equal(service.profile(ben, ben.principalId), null);
  // The owner keeps the handle through other changes, also in another letter case.
  assert.equal(service.upsertProfile(ana, input("ORCHARD", "synthetic edit")).handle, "orchard");
  assert.throws(() => service.upsertProfile(ben, input("orchard")), SocialConflictError);
  // Names that every plain object already has are free handles here.
  assert.equal(service.upsertProfile(ben, input("constructor")).handle, "constructor");
  assert.equal(service.upsertProfile(cleo, input("__proto__")).handle, "__proto__");
  assert.throws(() => service.upsertProfile(ana, input("__proto__")), SocialConflictError);
});

test("replay refuses a journal in which two profiles share a handle, each time it is read", () => {
  const records = journal();
  const service = new SocialService(records, clock);
  service.upsertProfile(ana, input("orchard"));
  service.upsertProfile(ben, input("meadow"));
  // Straight to the journal, past the check of a live write.
  records.append(record("synthetic-clash", ben.principalId, "orchard"));
  for (let read = 0; read < 2; read++) {
    assert.throws(() => handleOf(service, ana), refusedForConflict, "the kept replay");
    assert.throws(() => new SocialService(records, clock), refusedForConflict, "a full replay");
  }
});

test("replay refuses a return to a handle that another profile took in the meantime", () => {
  const records = journal();
  for (const [i, [owner, handle]] of ([["a", "orchard"], ["a", "meadow"], ["b", "orchard"]] as const).entries()) {
    records.append(record("synthetic-" + i, owner, handle));
  }
  const service = new SocialService(records, clock);
  assert.equal(handleOf(service, f.actor("a")), "meadow");
  assert.equal(handleOf(service, f.actor("b")), "orchard");
  records.append(record("synthetic-return", "a", "orchard"));
  assert.throws(() => handleOf(service, ana), refusedForConflict);
  assert.throws(() => new SocialService(records, clock), refusedForConflict);
});

test("after a rename the old handle is free, the new one is taken, and a file restart agrees", () => {
  const dir = mkdtempSync(join(tmpdir(), "bark-social-handles-"));
  try {
    const path = join(dir, "social.jsonl");
    const service = SocialService.file(path, clock);
    service.upsertProfile(ana, input("orchard"));
    service.upsertProfile(ana, input("meadow"));
    const check = (now: SocialService) => {
      assert.equal(handleOf(now, ana), "meadow");
      assert.throws(() => now.upsertProfile(ben, input("meadow")), SocialConflictError);
    };
    check(service);
    const reopened = SocialService.file(path, clock);
    check(reopened);
    // Today's rule: a freed handle can be used again at once, by anyone.
    assert.equal(reopened.upsertProfile(ben, input("orchard")).handle, "orchard");
    const last = SocialService.file(path, clock);
    check(last);
    assert.equal(handleOf(last, ben), "orchard");
    assert.throws(() => last.upsertProfile(ana, input("orchard")), SocialConflictError);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("a rename that the journal did not store changes no owner", () => {
  const stored = journal();
  let broken = false;
  const records: CommunityRepository<SocialRecord> = {
    all: () => stored.all(), get: id => stored.get(id), since: (count, last) => stored.since(count, last, stored.all),
    append: item => { if (broken) throw new Error("synthetic disk failure"); stored.append(item); },
  };
  const other = new SocialService(records, clock), service = new SocialService(records, clock);
  service.upsertProfile(ana, input("orchard"));
  broken = true;
  assert.throws(() => service.upsertProfile(ana, input("meadow")), /synthetic disk failure/);
  broken = false;
  assert.throws(() => handleOf(service, ana), /write failed/);
  for (const now of [other, new SocialService(records, clock)]) {
    assert.equal(handleOf(now, ana), "orchard");
    assert.throws(() => now.upsertProfile(ben, input("orchard")), SocialConflictError);
  }
  assert.equal(other.upsertProfile(ben, input("meadow")).handle, "meadow");
});

test("a rename that policy refuses just before the write changes no owner", () => {
  const records = journal(), prior = process.env.BARK_FRONTIER_PROFILE;
  let refuse = false;
  // The clock runs after the first policy check and before the last one.
  const service = new SocialService(records, () => { if (refuse) process.env.BARK_FRONTIER_PROFILE = "localnet"; return f.now; });
  service.upsertProfile(ana, input("orchard"));
  try {
    refuse = true;
    assert.throws(() => service.upsertProfile(ana, { ...input("meadow"), privacy: { visibility: "public" } }), CompliancePendingError);
  } finally {
    refuse = false;
    if (prior === undefined) delete process.env.BARK_FRONTIER_PROFILE; else process.env.BARK_FRONTIER_PROFILE = prior;
  }
  assert.equal(records.all().length, 1);
  assert.equal(handleOf(service, ana), "orchard");
  assert.throws(() => service.upsertProfile(ben, input("orchard")), SocialConflictError);
  assert.equal(service.upsertProfile(ben, input("meadow")).handle, "meadow");
});

test("random renames through two services and restarts follow the raw records", () => {
  const people = [ana, ben, cleo, f.actor("synthetic-dora")], handles = ["orchard", "meadow", "Meadow", "river", "stone", "fern", "moss", "reed"];
  let taken = 0, renamed = 0, reused = 0;
  for (let seed = 1; seed <= 5; seed++) {
    let x = seed * 7919;
    const random = (n: number) => { x = (Math.imul(x, 1103515245) + 12345) >>> 0; return (x >>> 12) % n; };
    const records = journal(), services = [new SocialService(records, clock), new SocialService(records, clock)];
    const freed = new Set<string>();
    for (let step = 0; step < 120; step++) {
      if (random(10) === 0) services[random(2)] = new SocialService(records, clock);
      const service = services[random(2)]!, who = people[random(people.length)]!, handle = handles[random(handles.length)]!;
      // Naive reference: the latest record of each owner, straight from the journal.
      const latest: Record<string, string> = {};
      for (const row of records.all()) if (row.kind === "profile") latest[row.profile.id] = row.profile.handle;
      const wanted = handle.toLowerCase(), old = latest[who.principalId];
      const where = `seed ${seed} step ${step}`;
      if (Object.entries(latest).some(([id, used]) => id !== who.principalId && used === wanted)) {
        taken++;
        assert.throws(() => service.upsertProfile(who, input(handle)), SocialConflictError, where);
      } else {
        assert.equal(service.upsertProfile(who, input(handle)).handle, wanted, where);
        if (old !== undefined && old !== wanted) { renamed++; freed.add(old); }
        if (old !== wanted && freed.has(wanted)) reused++;
        latest[who.principalId] = wanted;
      }
      for (const now of services) for (const person of people) assert.equal(handleOf(now, person), latest[person.principalId], where);
    }
  }
  assert.ok(taken > 50 && renamed > 50 && reused > 50, `taken ${taken}, renamed ${renamed}, reused ${reused}`);
});

test("neither the startup nor a rename scans all of 16,000 profiles to check a handle", () => {
  const count = 16_000, records = journal();
  for (let i = 0; i < count; i++) records.append(record("synthetic-record-" + i, "synthetic-owner-" + i, "synthetic_" + i));
  let service: SocialService | undefined;
  // A scan per profile would visit about 128 million entries. Reading the journal takes one pass or two.
  const startup = countVisits(4 * count, () => { service = new SocialService(records, clock); });
  assert.ok(startup.total <= 4 * count);
  const owner = f.actor("synthetic-owner-7");
  // A write copies the kept maps, which reads their entries. Only a search would walk their values.
  const write = countVisits(Infinity, () => { service!.upsertProfile(owner, input("synthetic_new")); });
  assert.equal(write.values, 0);
  assert.ok(write.total >= count, "the counter sees the copies");
  assert.equal(handleOf(service!, owner), "synthetic_new");
  assert.throws(() => service!.upsertProfile(ana, input("synthetic_15999")), SocialConflictError);
  assert.equal(service!.upsertProfile(ana, input("synthetic_7")).handle, "synthetic_7");
});

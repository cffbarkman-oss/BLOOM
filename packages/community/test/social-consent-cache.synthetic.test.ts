/** Synthetic data only. SocialConsentService keeps one replay and adds new journal records to it.
 * These tests hold it against (1) a service that has just replayed the whole journal, (2) a plain
 * model that reads nothing back, and (3) the records that the journal really handed out. */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { inspect } from "node:util";
import { FileCommunityRepository, InMemoryCommunityRepository, type CommunityRepository } from "../src/repository.js";
import { SocialBackend } from "../src/social-backend.js";
import { SocialConsentService, type PromotionalConsent, type SocialConsentPost } from "../src/social-consent.js";
import { fixture as f } from "./fixtures/community.synthetic.js";

type Journal = CommunityRepository<PromotionalConsent>;
type Label = "granted" | "revoked" | "unknown";
const ann = f.actor("synthetic-ann"), ben = f.actor("synthetic-ben"), people = [ann, ben];
const iso = () => new Date(f.now * 1000).toISOString();
const invalid = { name: "Error", message: "Invalid or unavailable social consent journal" };
const uncertain = /outcome uncertain/, denied = { name: "SocialConsentDenied" };

// Even posts are Ann's and odd ones are Ben's. Nobody gives an instruction for the last two in world().
const posts = ["ruff-0", "ruff-1", "ruff-2", "ruff-3", "ruff-4", "ruff-5"] as const;
type PostId = typeof posts[number];
const authorOf = (id: PostId) => people[posts.indexOf(id) % 2]!;

/** The same journal, noting what each read handed out. */
function watched(journal: Journal) {
  const note = (rows: readonly PromotionalConsent[]) => { port.handedOut.push(...rows); return rows; };
  const all = (): readonly PromotionalConsent[] => { port.whole++; return note(journal.all()); };
  const port = {
    whole: 0, handedOut: [] as PromotionalConsent[], all,
    append: (record: PromotionalConsent): void => { journal.append(record); },
    get: (id: string) => journal.get(id),
    since: (count: number, last: string, reader: () => readonly PromotionalConsent[]): readonly PromotionalConsent[] | undefined => {
      const rows = reader === all ? journal.since!(count, last, journal.all) : undefined;
      return rows && note(rows);
    },
    forget(): void { port.whole = 0; port.handedOut = []; },
  };
  return port;
}
function setup(journal: Journal = new InMemoryCommunityRepository<PromotionalConsent>(iso)) {
  const revisions = new Map<string, number>(posts.map(id => [id, 1]));
  const rightful = (id: string): SocialConsentPost | null => revisions.has(id)
    ? { id, authorId: authorOf(id as PostId).principalId, revision: revisions.get(id)! } : null;
  const host = { now: f.now, asked: [] as string[], lookup: rightful, rightful,
    edit: (id: PostId) => { revisions.set(id, revisions.get(id)! + 1); } };
  const open = (port: Journal = journal) => new SocialConsentService(port,
    id => { host.asked.push(id); return host.lookup(id); }, () => host.now);
  const port = watched(journal);
  return { journal, host, open, port, service: open(port) };
}
/** ruff-0 is granted and ruff-1 revoked. ruff-2 was edited after its grant. ruff-3 was edited before it. */
function world() {
  const w = setup(), { service, host } = w;
  service.set(ann, "ruff-0", true);
  service.set(ben, "ruff-1", true);
  service.set(ben, "ruff-1", false);
  service.set(ann, "ruff-2", true);
  host.edit("ruff-2");
  service.set(ben, "ruff-3", false);
  host.edit("ruff-3");
  service.set(ben, "ruff-3", true);
  assert.deepEqual(labels(service), ["granted", "revoked", "unknown", "granted", "unknown", "unknown"]);
  w.port.forget();
  host.asked = [];
  return w;
}

const labelOf = (record: PromotionalConsent | null): Label => record === null ? "unknown" : record.granted ? "granted" : "revoked";
const label = (service: SocialConsentService, id: PostId): Label => labelOf(service.current(authorOf(id), id));
const labels = (service: SocialConsentService): Label[] => posts.map(id => label(service, id));

/** The value or the refusal of a call, to compare two services by. */
function outcome(call: () => unknown): unknown {
  try { return { value: call() }; } catch (error) { return { refused: String(error) }; }
}
/** All that the authors, and everybody else, can read. */
const seen = (service: SocialConsentService) => people.flatMap(who => posts.flatMap(id =>
  [outcome(() => service.current(who, id)), outcome(() => service.history(who, id))]));
/** Every way to use the service, so that none of them can answer from a journal that is not valid. */
const uses: readonly ((service: SocialConsentService) => unknown)[] = [
  s => s.current(ann, "ruff-0"), s => s.current(ben, "ruff-1"), s => s.current(ann, "ruff-4"), s => s.history(ann, "ruff-0"),
  s => s.history(ben, "ruff-5"), s => s.set(ann, "ruff-0", true), s => s.set(ann, "ruff-0", false), s => s.set(ben, "ruff-5", true),
];
function refusesEverything(service: SocialConsentService, why: string): void {
  // Twice, because a refusal must not leave behind what the next call then trusts.
  for (const round of [1, 2]) for (const use of uses) assert.throws(() => use(service), invalid, `${why}, round ${round}: ${String(use)}`);
}
/** Overwrites everything reachable, as a careless caller could. */
function scramble(value: unknown): void {
  if (typeof value !== "object" || value === null) return;
  for (const key of Object.keys(value)) {
    scramble((value as Record<string, unknown>)[key]);
    Reflect.set(value, key, "scrambled");
  }
  if (Array.isArray(value)) Reflect.set(value, "length", 0);
}
/** A sound record, and with `more` a forged one. The id always fits the post and the sequence, unless `more` names it. */
function entry(postId: string, sequence: number, granted: boolean, more: Record<string, unknown> = {}): PromotionalConsent {
  const base = { purpose: "promotional-reuse", postId, authorId: (posts as readonly string[]).includes(postId) ? authorOf(postId as PostId).principalId : ann.principalId,
    postRevision: 1, sequence, granted, createdAt: f.now, ...more };
  const id = "social-consent-" + crypto.createHash("sha256").update(JSON.stringify([base.postId, base.sequence])).digest("hex");
  return { id, ...base } as PromotionalConsent;
}

test("grant then revoke: the next read is revoked", () => {
  const { service, open, journal, port, host } = setup(), otherPort = watched(journal), other = open(otherPort);
  const granted = service.set(ann, "ruff-0", true);
  for (const reader of [service, other]) assert.deepEqual(reader.current(ann, "ruff-0"), granted);
  port.forget(); otherPort.forget();

  const revoked = service.set(ann, "ruff-0", false);
  assert.equal(revoked.granted, false);
  for (const reader of [service, other, open()]) {
    assert.deepEqual(reader.current(ann, "ruff-0"), revoked);
    assert.deepEqual(reader.history(ann, "ruff-0"), [granted, revoked]);
  }
  // The revocation alone was read, once by each of the two.
  assert.deepEqual([port.whole, port.handedOut, otherPort.whole, otherPort.handedOut], [0, [revoked], 0, [revoked]]);

  // Another holder of the journal withdraws: the kept grant is not used once more.
  const again = service.set(ann, "ruff-0", true);
  assert.equal(label(service, "ruff-0"), "granted");
  const last = other.set(ann, "ruff-0", false);
  assert.equal(label(service, "ruff-0"), "revoked");
  // The same instruction again gives the same record. An edited post has none.
  assert.deepEqual(service.set(ann, "ruff-0", false), last);
  assert.deepEqual(journal.all(), [granted, revoked, again, last]);
  host.edit("ruff-0");
  for (const reader of [service, other]) assert.equal(label(reader, "ruff-0"), "unknown");
  assert.deepEqual([port.whole, otherPort.whole], [0, 0]);
});

test("repeated reads replay no old entries", () => {
  const { service, port, host, journal } = world(), expected = seen(service), { createHash } = crypto;
  const withRecords = posts.slice(0, 4);
  let hashes = 0;
  crypto.createHash = (...args) => { hashes++; return createHash(...args); };
  syncBuiltinESMExports();
  try {
    for (let round = 0; round < 25; round++) assert.deepEqual(seen(service), expected);
    // To judge an entry costs one hash, so none was judged again either.
    assert.deepEqual({ whole: port.whole, handedOut: port.handedOut.length, hashes }, { whole: 0, handedOut: 0, hashes: 0 });
    // The host is asked about the post of the call, then once about each post with records.
    for (const read of [() => service.current(ann, "ruff-0"), () => service.history(ann, "ruff-0")]) {
      host.asked = [];
      read();
      assert.deepEqual(host.asked, ["ruff-0", ...withRecords]);
    }
    // A new entry is read and judged once. The write makes the other hash.
    const late = service.set(ann, "ruff-4", true);
    for (let round = 0; round < 5; round++) assert.deepEqual(service.current(ann, "ruff-4"), late);
    assert.deepEqual([port.whole, port.handedOut, hashes], [0, [late], 2]);
  } finally { crypto.createHash = createHash; syncBuiltinESMExports(); }
  assert.equal(journal.all().length, 7);
});

test("a forged record is refused", () => {
  const forgeries: readonly [string, readonly PromotionalConsent[]][] = [
    ["a grant after the revocation with another id", [entry("ruff-1", 3, true, { id: "social-consent-forged" })]],
    ["the id of another post", [entry("ruff-1", 3, true, { id: entry("ruff-0", 2, true).id })]],
    ["another purpose", [entry("ruff-1", 3, true, { purpose: "any-reuse" })]],
    ["another author", [entry("ruff-1", 3, true, { authorId: ann.principalId })]],
    ["another author before the right one", [entry("ruff-1", 3, true, { authorId: ann.principalId }), entry("ruff-1", 4, false)]],
    ["another author on a new post", [entry("ruff-4", 1, true, { authorId: ben.principalId })]],
    ["no author", [entry("ruff-4", 1, true, { authorId: "" })]],
    ["a post that the host does not know", [entry("ruff-9", 1, true)]],
    ["an instruction as text", [entry("ruff-1", 3, true, { granted: "true" })]],
    ["the same instruction again", [entry("ruff-1", 3, false)]],
    ["a skipped sequence", [entry("ruff-1", 4, true)]],
    ["a first sequence of zero", [entry("ruff-4", 0, true)]],
    ["a sequence as text", [entry("ruff-1", 3, true, { sequence: "3" })]],
    ["a revision that does not exist yet", [entry("ruff-1", 3, true, { postRevision: 2 })]],
    ["an earlier revision", [entry("ruff-3", 3, false, { postRevision: 1 })]],
    ["a revision of zero", [entry("ruff-4", 1, true, { postRevision: 0 })]],
    ["half a revision", [entry("ruff-3", 3, false, { postRevision: 2.5 })]],
    ["an earlier time", [entry("ruff-1", 3, true, { createdAt: f.now - 1 })]],
    ["a time before zero", [entry("ruff-4", 1, true, { createdAt: -1 })]],
    ["a time as text", [entry("ruff-4", 1, true, { createdAt: String(f.now) })]],
    ["an unknown field", [entry("ruff-1", 3, true, { note: "approved" })]],
    ["a forged one behind a sound one", [entry("ruff-4", 1, true), entry("ruff-4", 3, false)]],
    ["a sound one behind a forged one", [entry("ruff-1", 4, true), entry("ruff-4", 1, true)]],
  ];
  for (const [why, records] of forgeries) {
    const { journal, port, service, open } = world(), history = journal.all();
    for (const record of records) journal.append(record);
    refusesEverything(service, why);
    assert.throws(() => open(), invalid, why);
    // Nothing is written behind it. Nothing old was read again, since nothing kept was in doubt.
    assert.deepEqual(journal.all().slice(0, history.length), history, why);
    assert.equal(journal.all().length, history.length + records.length, why);
    assert.equal(port.whole, 0, why);
    assert.deepEqual([...new Set(port.handedOut.map(record => record.id))], records.map(record => record.id), why);
  }

  // An id that no post can have is refused even if the host answers for it.
  for (const [id, accepted] of [["ruff-9", true], [" ", false], ["x".repeat(256), true], ["x".repeat(257), false]] as const) {
    const { journal, host, service } = world();
    host.lookup = asked => asked === id ? { id, authorId: ann.principalId, revision: 1 } : host.rightful(asked);
    journal.append(entry(id, 1, true));
    if (accepted) assert.equal(service.current(ann, id)?.granted, true); else refusesEverything(service, `the id "${id}"`);
  }

  // What this journal would not store, or is no list. Later the journal is sound again, and the answer too.
  const sound = entry("ruff-4", 1, true);
  let looks = 0;
  const flipping = Object.defineProperty({ ...sound }, "granted", { enumerable: true, get: () => looks++ % 2 === 0 });
  const raw: readonly [string, unknown][] = [
    ["a repeated sequence", [entry("ruff-1", 2, true)]], ["no instruction", [entry("ruff-1", 3, true, { granted: undefined })]],
    ["nothing", [null]], ["a hole", new Array<unknown>(1)], ["text", ["ruff-4"]], ["an answer that changes", [flipping]],
    ["a class", [Object.assign(new (class Forged {})(), sound)]], ["a symbol field", [{ ...sound, [Symbol("note")]: 1 }]],
    ["an object as a list", { length: 1, 0: sound }], ["an empty object as a list", { length: 0 }], ["a set", new Set([sound])],
  ];
  for (const [why, answer] of raw) {
    const { port, service } = world(), before = seen(service), { since } = port;
    port.since = () => answer as readonly PromotionalConsent[];
    refusesEverything(service, why);
    port.since = since;
    assert.deepEqual(seen(service), before, why);
    port.since = () => [sound];
    assert.equal(label(service, "ruff-4"), "granted", why);
  }

  // Such records without a flaw are accepted. So the refusals are about the flaws.
  const { journal, port, service, open } = world();
  for (const record of [entry("ruff-1", 3, true), entry("ruff-3", 3, false, { postRevision: 2 }), sound]) journal.append(record);
  assert.deepEqual(labels(service), ["granted", "granted", "unknown", "revoked", "granted", "unknown"]);
  assert.deepEqual(seen(service), seen(open()));
  assert.equal(port.whole, 0);
});

test("another account's consent is unchanged", () => {
  const { service, open, port, host, journal } = world(), other = open();
  const of = (who: typeof ann) => posts.filter(id => authorOf(id) === who).map(id => [service.current(who, id), service.history(who, id)]);
  const bens = of(ben), anns = of(ann), length = journal.all().length;
  // Ann withdraws, grants anew and edits, here and through another service.
  const withdrawn = service.set(ann, "ruff-0", false);
  assert.deepEqual(of(ben), bens);
  const renewed = other.set(ann, "ruff-0", true), first = other.set(ann, "ruff-4", true);
  host.edit("ruff-4");
  assert.deepEqual(of(ben), bens);
  assert.notDeepEqual(of(ann), anns);
  // Nobody reads or changes the consent of another account. A missing post is refused as well.
  const annsNow = of(ann);
  for (const [who, id] of [[ben, "ruff-0"], [ben, "ruff-4"], [ann, "ruff-1"], [ann, "ruff-5"], [ann, "ruff-9"], [ann, ""]] as const) {
    for (const use of [() => service.current(who, id), () => service.history(who, id), () => service.set(who, id, false), () => service.set(who, id, true)]) {
      assert.throws(use, denied);
    }
  }
  assert.deepEqual([of(ann), of(ben)], [annsNow, bens]);
  assert.equal(journal.all().length, length + 3);
  // Only Ann's three records were new, and each was read once.
  assert.deepEqual([port.whole, port.handedOut], [0, [withdrawn, renewed, first]]);
});

test("1,200 random steps match a fresh service", () => {
  const count: Record<string, number> = {};
  const tally = (name: string) => { count[name] = (count[name] ?? 0) + 1; };
  for (let seed = 1; seed <= 8; seed++) {
    let x = seed * 7919;
    const random = (n: number) => { x = (Math.imul(x, 1103515245) + 12345) >>> 0; return (x >>> 12) % n; };
    const pick = <T>(rows: readonly T[]): T => rows[random(rows.length)]!;
    const { journal, host, open } = setup(), ports = [watched(journal), watched(journal)], services = ports.map(port => open(port)), openings = [1, 1];
    // The model: plain rows. What a step does is worked out here, before any service is asked.
    const rows: { readonly id: PostId; readonly revision: number; readonly granted: boolean; readonly at: number }[] = [];
    const lastOf = (id: PostId) => rows.filter(row => row.id === id).at(-1);
    const expectedLabel = (id: PostId): Label => {
      const last = lastOf(id);
      return last?.revision !== host.rightful(id)!.revision ? "unknown" : last.granted ? "granted" : "revoked";
    };
    for (let step = 0; step < 150; step++) {
      const at = `seed ${seed}, step ${step}`, which = random(2), service = services[which]!, port = ports[which]!;
      host.now += random(8) ? random(3) : -2;
      const id = pick(posts), who = random(6) ? authorOf(id) : pick(people), granted = random(2) === 0;
      if (random(6) === 0) { host.edit(id); tally("edited"); }
      const last = lastOf(id), revision = host.rightful(id)!.revision, run = () => service.set(who, id, granted);
      if (who !== authorOf(id)) { assert.throws(run, denied, at); tally("denied"); }
      else if (last?.revision === revision && last.granted === granted) {
        assert.equal(run().sequence, rows.filter(row => row.id === id).length, at);
        tally("repeated");
      } else if (last && host.now < last.at) { assert.throws(run, /clock moved/, at); tally("late"); }
      else {
        // Now and then the disk fails, before or after it took the record. Then the host opens the service again.
        const fails = random(8) === 0, landed = fails && random(2) === 0, { append } = port;
        if (fails) {
          port.append = record => { if (landed) append(record); throw new Error("synthetic disk failure"); };
          assert.throws(run, uncertain, at);
          assert.throws(() => service.current(who, id), uncertain, at);
          port.append = append;
          services[which] = open(port);
          openings[which]!++;
          tally("failed");
        } else { scramble(run()); tally(granted ? "granted" : "revoked"); }
        if (!fails || landed) rows.push({ id, revision, granted, at: host.now });
      }

      // Sometimes the host does not know a post, or gives another answer about it, while everybody reads.
      const trouble = random(6) ? undefined : pick(posts), answer = pick(["missing", "other author", "older revision"] as const);
      if (trouble) host.lookup = asked => {
        const post = host.rightful(asked);
        return asked !== trouble || !post ? post : answer === "missing" ? null :
          answer === "other author" ? { ...post, authorId: "synthetic-other" } : { ...post, revision: post.revision - 1 || 1 };
      };
      // A service that cannot open refuses what it is asked about. Only a call without a right to ask differs.
      const fresh = outcome(() => open()) as { value?: SocialConsentService };
      for (const kept of services) {
        if (fresh.value) assert.deepEqual(seen(kept), seen(fresh.value), at);
        else for (const id of posts) if (id !== trouble) assert.throws(() => kept.current(authorOf(id), id), invalid, at);
      }
      tally(fresh.value ? "answered" : "stopped");
      host.lookup = host.rightful;
      for (const kept of services) assert.deepEqual(labels(kept), posts.map(expectedLabel), at);
      assert.deepEqual(ports.map(item => item.whole), openings, at + ": the whole journal is read only to open a service");
    }
    assert.deepEqual(journal.all().map(({ postId, postRevision, granted, createdAt }) => ({ id: postId, revision: postRevision, granted, at: createdAt })), rows);
  }
  // Every kind of step really happened.
  for (const name of ["edited", "denied", "repeated", "late", "failed", "granted", "revoked", "stopped", "answered"]) {
    assert.ok(count[name]! >= 20, `${name} happened ${count[name]} times`);
  }
});

test("the host's present answer about every post counts, as in a full replay", () => {
  const { journal, host, port, service, open } = world(), expected = seen(service);
  const answers: readonly [string, (post: SocialConsentPost) => unknown][] = [
    ["missing", () => null], ["no answer", () => undefined], ["another author", post => ({ ...post, authorId: "synthetic-other" })],
    ["no author", post => ({ ...post, authorId: "" })], ["another post", post => ({ ...post, id: "ruff-5" })],
    ["no revision", post => ({ ...post, revision: undefined })], ["a revision as text", post => ({ ...post, revision: "2" })],
    ["an outage", () => { throw new Error("synthetic outage of ruff-0"); }],
  ];
  const ask = (id: string, answer: (post: SocialConsentPost) => unknown) => {
    host.lookup = asked => asked === id ? answer(host.rightful(asked)!) as SocialConsentPost : host.rightful(asked);
  };
  for (const id of posts.slice(0, 4)) {
    // ruff-2 has records for its first revision only, so an answer with that revision is still possible.
    const older = id === "ruff-3" ? [["an older revision", (post: SocialConsentPost) => ({ ...post, revision: 1 })] as const] : [];
    for (const [why, answer] of [...answers, ...older]) {
      ask(id, answer);
      // Also for the post of another account, and for one without any record.
      for (const use of [() => service.current(ben, "ruff-5"), () => service.history(ann, "ruff-4"), () => service.set(ann, "ruff-4", true)]) {
        assert.throws(use, invalid, `${why}: ${id}`);
      }
      assert.throws(() => open(), invalid, `${why}: ${id}`);
      host.lookup = host.rightful;
      assert.deepEqual(seen(service), expected, "the same answers once the post is known again");
    }
  }
  // A post without any record is nobody else's concern.
  ask("ruff-5", () => null);
  assert.equal(label(service, "ruff-0"), "granted");
  assert.throws(() => service.current(ben, "ruff-5"), denied);
  // Each field of an answer is read once, so a second look cannot give another owner.
  let looks = 0;
  ask("ruff-4", post => Object.defineProperty({ ...post }, "authorId", { enumerable: true, get: () => looks++ ? ben.principalId : ann.principalId }));
  assert.equal(service.current(ann, "ruff-4"), null);
  assert.equal(looks, 1);
  assert.deepEqual([port.whole, port.handedOut.length, journal.all().length], [0, 0, 6]);
});

test("changing a returned object does not change later reads", () => {
  const { journal, host, port, service, open } = world();
  const given: unknown[] = [service.set(ann, "ruff-4", true), service.set(ann, "ruff-4", true), service.set(ben, "ruff-1", true)];
  service.current(ann, "ruff-4");
  assert.equal(port.handedOut.length, 2);
  given.push(port.handedOut);
  const expected = seen(open());
  for (const item of given) { scramble(item); assert.deepEqual(seen(service), expected); }
  // The post in the host's answer is its own object. It is not trusted later either.
  const answered: SocialConsentPost[] = [];
  host.lookup = id => { const post = host.rightful(id); if (post) answered.push(post); return post; };
  for (const round of [1, 2]) {
    const actual = seen(service);
    assert.deepEqual(actual, expected, "round " + round);
    scramble(actual); scramble(answered.splice(0));
  }
  assert.deepEqual([port.whole, journal.all().length], [0, 8]);
  // A logged or serialized service names no author and no post.
  const silent = open({ all: () => journal.all(), get: () => undefined, append: () => {} });
  assert.equal(label(silent, "ruff-0"), "granted");
  const printed = inspect(silent, { depth: null }) + JSON.stringify(silent);
  assert.equal(/synthetic-ann|synthetic-ben|ruff-|social-consent-/.test(printed), false);
});

test("a read that host code interrupts neither fails nor goes back", () => {
  const { host, service, open } = world(), other = open(), during: Label[] = [];
  let armed = true;
  host.lookup = id => {
    // The last post with records is asked about after the journal was read.
    if (armed && id === "ruff-3") {
      armed = false;
      other.set(ann, "ruff-0", false);
      during.push(label(service, "ruff-0"));
    }
    return host.rightful(id);
  };
  assert.equal(label(service, "ruff-0"), "granted", "this read answers for the journal as it began");
  assert.deepEqual(during, ["revoked"]);
  assert.equal(label(service, "ruff-0"), "revoked");
  assert.deepEqual(seen(service), seen(open()));
});

test("a failed or lost revocation is never shown as done", () => {
  for (const landed of [true, false]) {
    const { port, service, open, journal } = world(), { append } = port, before = service.history(ann, "ruff-0");
    port.append = record => { if (landed) append(record); throw new Error("synthetic disk failure"); };
    assert.throws(() => service.set(ann, "ruff-0", false), uncertain);
    port.append = append;
    for (const use of [() => service.current(ann, "ruff-0"), () => service.current(ben, "ruff-1"), () => service.set(ann, "ruff-0", false)]) {
      assert.throws(use, uncertain, "no grant is shown while the revocation is in doubt");
    }
    // The history names what the journal has, and nothing else.
    assert.deepEqual(service.history(ann, "ruff-0").map(record => record.granted), landed ? [true, false] : [true]);
    assert.deepEqual(service.history(ann, "ruff-0")[0], before[0]);
    assert.equal(label(open(port), "ruff-0"), landed ? "revoked" : "granted");
    assert.equal(journal.all().length, landed ? 7 : 6);
  }
  // A record counts only once the journal names it, so a write that leaves nothing changes nothing.
  const { port, service, open } = world(), { append } = port, before = seen(service);
  port.append = () => {};
  service.set(ann, "ruff-0", false);
  assert.deepEqual(seen(service), before);
  port.append = record => { assert.deepEqual(seen(service), before); append(record); };
  service.set(ann, "ruff-0", false);
  assert.equal(label(service, "ruff-0"), "revoked");
  assert.deepEqual(seen(service), seen(open()));
  assert.equal(port.whole, 0);
});

test("a journal that vouches for nothing is read in full and may not lose a record", () => {
  for (const [why, since] of [["no since", undefined], ["never vouches", () => undefined]] as const) {
    const w = setup(), rows: { current: readonly PromotionalConsent[] } = { current: [] };
    let whole = 0;
    const port: Journal = { all: () => { whole++; return rows.current; }, get: () => undefined,
      append: record => { rows.current = [...rows.current, record]; }, ...(since ? { since } : {}) };
    const service = w.open(port);
    service.set(ann, "ruff-0", true);
    service.set(ben, "ruff-1", true);
    service.set(ann, "ruff-0", false);
    assert.equal(label(service, "ruff-0"), "revoked");
    assert.equal(whole, 5, why + ": one read of the whole journal for each call");
    assert.deepEqual(seen(service), seen(w.open(port)), why);
    // Each is a possible history, but not of a journal that only grows.
    const entries = rows.current;
    for (const [change, answer] of [["none", []], ["without the revocation", entries.slice(0, 2)], ["the other account only", entries.slice(1, 2)],
      ["another time", entries.map(record => ({ ...record, createdAt: record.createdAt + 1 }))]] as const) {
      rows.current = answer;
      assert.doesNotThrow(() => w.open(port), change);
      refusesEverything(service, why + ", " + change);
      assert.equal(rows.current, answer);
    }
    // The whole journal is back in other objects, with one record on top.
    rows.current = [...structuredClone(entries), entry("ruff-4", 1, true)];
    assert.deepEqual(labels(service), ["revoked", "granted", "unknown", "unknown", "granted", "unknown"], why);
  }
});

test("a replaced reader is read in full, and may not take a revocation back", () => {
  const { journal, port, service } = world(), { all } = port;
  // The last record of this reader has the same id as in the journal, but another instruction.
  const changed = [...journal.all(), entry("ruff-4", 1, true)];
  journal.append(entry("ruff-4", 1, false));
  port.all = () => changed;
  assert.equal(label(service, "ruff-4"), "granted");
  port.all = all;
  port.forget();
  // Its own reader is back. It would vouch for the last id, but the kept record is from elsewhere.
  refusesEverything(service, "another instruction under the same id");
  assert.equal(port.whole, 2 * uses.length);

  const w = world();
  w.port.all = () => w.journal.all().filter(record => record.sequence === 1);
  refusesEverything(w.service, "a reader without the revocation");
  w.port.all = () => w.journal.all();
  assert.equal(label(w.service, "ruff-1"), "revoked");
});

test("after a restart the file gives the same consent, and then only new records are read", () => {
  const directory = mkdtempSync(join(tmpdir(), "social-consent-cache.synthetic."));
  try {
    const path = join(directory, "consent.synthetic.jsonl"), file = () => new FileCommunityRepository<PromotionalConsent>(path, iso);
    const before = setup(file());
    before.service.set(ann, "ruff-0", true);
    before.service.set(ben, "ruff-1", true);
    before.service.set(ann, "ruff-0", false);
    const expected = seen(before.service), after = setup(file());
    assert.deepEqual(seen(after.service), expected);
    assert.deepEqual(labels(after.service).slice(0, 2), ["revoked", "granted"]);
    after.port.forget();
    const revoked = after.service.set(ben, "ruff-1", false);
    assert.equal(label(after.service, "ruff-1"), "revoked");
    assert.deepEqual([after.port.whole, after.port.handedOut], [0, [revoked]]);
    assert.deepEqual(seen(setup(file()).service), seen(after.service));
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test("in the social backend an edit ends a grant, a hidden post can be revoked, and a corrupt post journal stops consent", () => {
  const { service, consent, moderation } = SocialBackend.memory(() => f.now);
  const ids = people.map((person, i) => {
    service.upsertProfile(person, { handle: "synthetic_" + i, displayName: "Synthetic", bio: "", privacy: { visibility: "public" } });
    return service.publish(person, { kind: "ruff", text: "synthetic text", link: { kind: "asset", id: "synthetic-asset" }, visibility: "public" }).id;
  }) as [string, string];
  const state = (i: 0 | 1) => labelOf(consent.current(people[i]!, ids[i]));
  for (const i of [0, 1] as const) { consent.set(people[i]!, ids[i], true); assert.equal(state(i), "granted"); }
  service.edit(ann, ids[0], { text: "synthetic edit", visibility: "public" });
  assert.deepEqual([state(0), state(1)], ["unknown", "granted"]);
  moderation.moderate(f.actor("synthetic-moderator", [{ role: "bark-moderator" }]),
    { id: "hide", target: { kind: "post", id: ids[1] }, action: "hide", ground: "spam", reason: "synthetic review" });
  assert.equal(service.post(ann, ids[1]), null);
  consent.set(ben, ids[1], false);
  assert.deepEqual([state(0), state(1)], ["unknown", "revoked"]);
  const { repository } = service as unknown as { repository: CommunityRepository<{ id: string }> };
  repository.append({ id: "synthetic-corrupt" });
  for (const i of [0, 1] as const) assert.throws(() => state(i), /Invalid social journal/);
});

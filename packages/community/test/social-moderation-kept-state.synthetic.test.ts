/** Synthetic data only. SocialModerationService keeps one replay and adds new journal records to it.
 * These tests hold it against (1) a service that has just replayed the whole journal, (2) a plain
 * model that reads nothing back, and (3) the records that the journal really handed out. */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { inspect } from "node:util";
import { FileCommunityRepository, InMemoryCommunityRepository, type CommunityRepository } from "../src/repository.js";
import { SocialBackend } from "../src/social-backend.js";
import {
  SocialModerationService, replaySocialModeration, type SocialModerationInput, type SocialModerationRecord,
} from "../src/social-moderation.js";
import type { SocialTarget } from "../src/social-types.js";
import { fixture as f } from "./fixtures/community.synthetic.js";

type Journal = CommunityRepository<SocialModerationRecord>;
type Fields = Record<string, unknown>;
const ann = f.actor("synthetic-ann"), ben = f.actor("synthetic-ben"), people = [ann, ben];
const moderator = f.actor("synthetic-moderator", [{ role: "bark-moderator" }]);
const reviewer = f.actor("synthetic-reviewer", [{ role: "independent-reviewer" }]);
const denied = { name: "SocialModerationDenied" }, why = "synthetic review";
const iso = () => new Date(f.now * 1000).toISOString();

// The last post has the id of a profile. Even posts are Ann's and odd ones are Ben's.
const posts = ["post-0", "post-1", "post-2", "post-3", ben.principalId].map(id => ({ kind: "post", id }) as const);
const profiles = people.map(({ principalId }) => ({ kind: "profile", id: principalId }) as const);
const targets: readonly SocialTarget[] = [...posts, ...profiles];
const [post, second, third, untouched] = posts as unknown as [SocialTarget, SocialTarget, SocialTarget, SocialTarget];
const rightful = ({ kind, id }: SocialTarget): string | null => kind === "profile" ? id :
  posts.some(item => item.id === id) ? posts.findIndex(item => item.id === id) % 2 ? ben.principalId : ann.principalId : null;
const action = (id: string, target: SocialTarget, more: Partial<SocialModerationInput> = {}): SocialModerationInput =>
  ({ id, target, action: "hide", ground: "spam", reason: why, ...more });

/** The same journal, noting what each read handed out. */
function watched(journal: Journal) {
  const all = (): readonly SocialModerationRecord[] => { port.whole++; return note(journal.all()); };
  const note = (rows: readonly SocialModerationRecord[]) => { port.handedOut.push(...rows); return rows; };
  const port = {
    whole: 0, handedOut: [] as SocialModerationRecord[], all,
    append: (record: SocialModerationRecord): void => { journal.append(record); },
    get: (id: string) => journal.get(id),
    since: (count: number, last: string, reader: () => readonly SocialModerationRecord[]): readonly SocialModerationRecord[] | undefined => {
      const rows = reader === all ? journal.since!(count, last, journal.all) : undefined;
      return rows && note(rows);
    },
  };
  return port;
}
function setup(journal: Journal = new InMemoryCommunityRepository<SocialModerationRecord>(iso)) {
  const host = { now: f.now, asked: [] as SocialTarget[], ownerOf: rightful };
  const open = (port: Journal = journal) => new SocialModerationService(port,
    target => { host.asked.push(target); return host.ownerOf(target); }, () => host.now, { isAssigned: () => true });
  const port = watched(journal);
  return { journal, host, open, port, service: open(port) };
}
/** One target for each state: hidden, reversed, hidden under appeal, and overturned on appeal. */
function world() {
  const w = setup(), { service } = w;
  service.moderate(moderator, action("hide-post", post));
  service.moderate(moderator, action("hide-second", second, { action: "remove" }));
  service.reverse(moderator, "reverse-second", "hide-second", why);
  service.moderate(moderator, action("hide-third", third));
  service.appeal(ann, "appeal-third", "hide-third", why);
  service.moderate(moderator, action("hide-profile", profiles[1]!));
  service.appeal(ben, "appeal-profile", "hide-profile", why);
  service.decide(reviewer, "decide-profile", "appeal-profile", "overturned", why);
  service.view();
  assert.equal(w.port.handedOut.length, 8, "each record was handed out once");
  w.port.whole = 0; w.port.handedOut = []; w.host.asked = [];
  return w;
}

/** The value or the refusal of a call, to compare two services by. */
function outcome(call: () => unknown): unknown {
  try { return { value: call() }; } catch (error) { return { refused: String(error) }; }
}
/** All that a caller can read. */
function seen(service: SocialModerationService, appeals: readonly string[] = ["appeal-third", "appeal-profile"]) {
  return [
    ...targets.map(target => outcome(() => service.isHidden(target))),
    outcome(() => { const view = service.view(); return targets.map(target => view.isHidden(target)); }),
    ...people.flatMap(who => [outcome(() => service.ownActions(who)), outcome(() => service.ownAppeals(who))]),
    ...appeals.map(id => outcome(() => service.reviewCase(reviewer, id))),
  ];
}
/** What a service shows that is opened now. One that cannot open refuses every question. */
function opened(open: () => SocialModerationService, appeals: readonly string[]) {
  const answer = outcome(open);
  const { value } = answer as { value?: SocialModerationService };
  return value ? seen(value, appeals) : Array.from({ length: targets.length + 1 + 2 * people.length + appeals.length }, () => answer);
}
/** Every way to use the service, so that none of them can answer from a journal that is not valid. */
const uses: readonly ((service: SocialModerationService) => unknown)[] = [
  s => s.isHidden(post), s => s.isHidden(untouched), s => s.view(), s => s.ownActions(ann), s => s.ownActions(moderator), s => s.ownAppeals(ann),
  s => s.reviewCase(reviewer, "appeal-third"), s => s.moderate(moderator, action("new", untouched)),
  s => s.reverse(moderator, "new", "hide-post", why), s => s.appeal(ann, "new", "hide-post", why),
  s => s.decide(reviewer, "new", "appeal-third", "overturned", why),
];
function refusesEverything(service: SocialModerationService, reason: RegExp, label: string): void {
  // Twice, because a refusal must not leave behind what the next call then trusts.
  for (const round of [1, 2]) for (const use of uses) assert.throws(() => use(service), reason, `${label}, round ${round}: ${String(use)}`);
}
/** Overwrites everything reachable, as a careless caller could. */
function scramble(value: unknown): void {
  if (typeof value !== "object" || value === null) return;
  for (const key of Object.keys(value)) {
    scramble((value as Fields)[key]);
    Reflect.set(value, key, "scrambled");
  }
  if (Array.isArray(value)) Reflect.set(value, "length", 0);
}

test("1,800 random operations match a fresh service", () => {
  const count: Record<string, number> = {};
  for (let seed = 1; seed <= 12; seed++) {
    let x = seed * 7919;
    const random = (n: number) => { x = (Math.imul(x, 1103515245) + 12345) >>> 0; return (x >>> 12) % n; };
    const pick = <T>(rows: readonly T[]): T => rows[random(rows.length)]!;
    const { journal, host, open } = setup(), ports = [watched(journal), watched(journal)], services = ports.map(port => open(port)), openings = [1, 1];
    /** With this, a service replays the whole journal on each call. */
    const unvouched: Journal = { all: () => journal.all(), get: () => undefined, append: () => assert.fail("only read") };
    // The model: plain rows. Whether a step is allowed is worked out here, before any service is asked.
    interface Row { readonly id: string; readonly target: SocialTarget; reversed: boolean; appeal?: { readonly id: string; decided: boolean } }
    const rows: Row[] = [], used: string[] = [];
    let lastAt = 0;
    for (let step = 0; step < 150; step++) {
      host.now += random(10) ? random(3) : -2;
      const at = `seed ${seed}, step ${step}`, which = random(2), service = services[which]!, port = ports[which]!, inTime = host.now >= lastAt;
      const repeated = used.length > 0 && random(12) === 0, id = repeated ? pick(used) : "step-" + step, fresh = inTime && !repeated;
      const move = rows.length ? random(11) : 0;
      // Mostly an action that is ready for this step, and otherwise any action.
      const ready = rows.filter(item => move <= 5 ? !item.reversed : move <= 7 ? !item.reversed && !item.appeal : item.appeal && !item.appeal.decided);
      const row = pick(ready.length && random(4) ? ready : rows), target = pick(targets);
      let name = "hide", allowed = fresh, run = (): unknown => service.moderate(moderator, action(id, target, { action: pick(["hide", "remove"]) })),
        apply = () => { rows.push({ id, target, reversed: false }); };
      if (move === 4 || move === 5) {
        name = "reverse"; allowed &&= !row.reversed && (!row.appeal || row.appeal.decided);
        run = () => service.reverse(moderator, id, row.id, why);
        apply = () => { row.reversed = true; };
      } else if (move === 6 || move === 7) {
        const who = random(5) ? people.find(person => person.principalId === rightful(row.target))! : pick(people);
        name = "appeal"; allowed &&= !row.reversed && !row.appeal && who.principalId === rightful(row.target);
        run = () => service.appeal(who, id, row.id, why);
        apply = () => { row.appeal = { id, decided: false }; };
      } else if (move >= 8) {
        const { appeal } = row, result = pick(["upheld", "overturned"] as const);
        name = result; allowed &&= !!appeal && !appeal.decided;
        run = () => service.decide(reviewer, id, appeal?.id ?? "missing", result, why);
        apply = () => { appeal!.decided = true; row.reversed = result === "overturned"; };
      }
      // Now and then the disk fails, before or after it took the record. Then the host opens the service again.
      const fails = allowed && random(15) === 0, landed = fails && random(2) === 0, { append } = port;
      if (fails) port.append = record => { if (landed) append(record); throw new Error("synthetic disk failure"); };
      if (allowed && !fails) scramble(run());
      else assert.throws(run, fails ? /synthetic disk failure/ : denied, at);
      if (fails) {
        assert.throws(() => service.isHidden(target), /outcome unknown/, at);
        port.append = append;
        port.handedOut = [];
        services[which] = open(port);
        openings[which]!++;
        name = "failed";
      }
      if (allowed && (!fails || landed)) { apply(); used.push(id); lastAt = host.now; }
      count[allowed ? name : "refused"] = (count[allowed ? name : "refused"] ?? 0) + 1;
      // The journal says that it holds as many records as the model, and the same last one.
      assert.deepEqual(journal.since!(used.length, used.at(-1) ?? "", journal.all), [], at);

      // Sometimes the owner of a target is another one or unknown while everybody reads.
      const trouble = random(8) ? undefined : pick(targets), answer = pick([null, "synthetic-other"]);
      // A refused read keeps nothing, so its new records are handed out again. Odd seeds read them before that.
      if (seed % 2) for (const kept of services) kept.view();
      if (trouble) host.ownerOf = item => item.kind === trouble.kind && item.id === trouble.id ? answer : rightful(item);
      const cases = rows.flatMap(item => item.appeal ? [item.appeal.id] : []).slice(-3), expected = opened(() => open(step % 25 ? journal : unvouched), cases);
      for (const kept of services) assert.deepEqual(seen(kept, cases), expected, at);
      const stopped = rows.some(item => item.target === trouble);
      if (stopped) count.stopped = (count.stopped ?? 0) + 1;
      // Both services equal the fresh one, so the model checks one of them.
      for (const kept of stopped ? [] : [services[step % 2]!]) {
        assert.deepEqual(targets.map(item => kept.isHidden(item)), targets.map(item => rows.some(other => other.target === item && !other.reversed)), at);
        assert.deepEqual(people.map(who => kept.ownActions(who).map(item => [item.action.id, item.state])), people.map(who =>
          rows.filter(item => rightful(item.target) === who.principalId).map(item => [item.id, item.reversed ? "reversed" : "active"])), at);
        assert.deepEqual(people.flatMap(who => kept.ownAppeals(who).map(item => [item.appeal.id, item.state])).sort(),
          rows.flatMap(({ appeal }) => appeal ? [[appeal.id, appeal.decided ? "decided" : "pending"]] : []).sort(), at);
      }
      host.ownerOf = rightful;
      assert.deepEqual(ports.map(item => item.whole), openings, at + ": the whole journal is read only when a service is opened");
    }
    if (seed % 2) for (const { handedOut } of ports) assert.deepEqual(handedOut, journal.all(), "each record was handed out once, in order");
  }
  // Every kind of step really happened.
  for (const name of ["hide", "reverse", "appeal", "upheld", "overturned", "failed", "stopped"]) assert.ok(count[name]! >= 30, name + " happened " + count[name] + " times");
  assert.ok(count.refused! >= 300, "refused " + count.refused);
});

test("a forged record stops every read", () => {
  const moderation = (id: string, target: SocialTarget, more: Fields = {}): Fields => ({ id, kind: "moderation", action: {
    ...action(id, target), actorId: moderator.principalId, affectedId: rightful(target), role: "bark-moderator", createdAt: f.now, ...more } });
  const reversal = (actionId: string, more: Fields = {}): Fields => ({ id: "forged", kind: "reversal", actionId,
    reversal: { actorId: moderator.principalId, role: "bark-moderator", reason: why, createdAt: f.now, ...more } });
  const appeal = (actionId: string, more: Fields = {}): Fields => ({ id: "forged", kind: "appeal",
    appeal: { id: "forged", actionId, appellantId: ann.principalId, reason: why, createdAt: f.now, ...more } });
  const decision = (appealId: string, more: Fields = {}): Fields => ({ id: "forged", kind: "appeal-decision", appealId,
    decision: { reviewerId: reviewer.principalId, outcome: "overturned", reason: why, createdAt: f.now, ...more } });
  const forgeries: readonly [string, readonly Fields[], RegExp][] = [
    ["an unknown kind", [{ id: "forged", kind: "lift" }], /Unknown social moderation journal record/],
    ["no kind", [{ id: "forged" }], /Invalid social moderation record/],
    ["an unknown field", [{ ...reversal("hide-post"), note: why }], /Invalid social moderation shape/],
    ["an unknown action field", [moderation("forged", post, { note: why })], /Invalid social moderation shape/],
    ["another id outside", [{ ...moderation("other", post), id: "forged" }], /id mismatch/],
    ["another owner", [moderation("forged", post, { affectedId: ben.principalId })], /Invalid social moderation target owner/],
    ["a target that nobody owns", [moderation("forged", { kind: "post", id: "missing" }, { affectedId: ann.principalId })], /Invalid social moderation target owner/],
    ["a profile of another person", [moderation("forged", profiles[0]!, { affectedId: ben.principalId })], /actor or target owner/],
    ["another role", [moderation("forged", post, { role: "creator" })], /actor or target owner/],
    ["an unknown target kind", [moderation("forged", { kind: "token" as "post", id: "post-0" }, { affectedId: ann.principalId })], /Unknown social moderation target/],
    ["an unknown ground", [moderation("forged", post, { ground: "other" })], /action or ground/],
    ["an earlier time", [moderation("forged", post, { createdAt: f.now - 1 })], /clock moved backwards/],
    ["a reversal of nothing", [reversal("missing")], /Active moderation action required/],
    ["a second reversal", [reversal("hide-second")], /Active moderation action required/],
    ["a reversal during an appeal", [reversal("hide-third")], /Appeal pending/],
    ["a reversal by a reviewer", [reversal("hide-post", { role: "independent-reviewer" })], /Invalid social reversal role/],
    ["an appeal by a stranger", [appeal("hide-post", { appellantId: ben.principalId })], /Only affected participant/],
    ["a second appeal", [appeal("hide-third")], /Invalid or duplicate appeal/],
    ["a decision by the moderator", [decision("appeal-third", { reviewerId: moderator.principalId })], /Independent reviewer required/],
    ["a decision by the owner", [decision("appeal-third", { reviewerId: ann.principalId })], /Independent reviewer required/],
    ["a second decision", [decision("appeal-profile")], /Pending appeal required/],
    ["an unknown outcome", [decision("appeal-third", { outcome: "lifted" })], /Invalid appeal decision/],
    ["a forged one behind a sound one", [moderation("sound", untouched), { ...reversal("missing") }], /Active moderation action required/],
    ["a sound one behind a forged one", [reversal("missing"), moderation("sound", untouched)], /Active moderation action required/],
  ];
  for (const [label, records, reason] of forgeries) {
    const { journal, port, service, open } = world(), history = journal.all();
    for (const record of records) journal.append(record as unknown as SocialModerationRecord);
    refusesEverything(service, reason, label);
    assert.throws(() => open(), reason, label);
    assert.deepEqual(journal.all().slice(0, history.length), history, label);
    assert.equal(journal.all().length, history.length + records.length, label + ": nothing is written behind it");
    // Nothing old was read again: the kept records were never in doubt.
    assert.equal(port.whole, 0, label);
    assert.deepEqual([...new Set(port.handedOut.map(record => record.id))], records.map(record => record.id), label);
  }
  // The same records without a flaw are accepted. So the refusals above are about the flaws.
  const { journal, port, service, open } = world();
  for (const record of [moderation("sound", untouched), { ...reversal("hide-post"), id: "sound-reversal" }, decision("appeal-third")]) {
    journal.append(record as unknown as SocialModerationRecord);
  }
  assert.deepEqual([post, second, third, untouched].map(target => service.isHidden(target)), [false, false, false, true]);
  assert.deepEqual(seen(service), seen(open()));
  assert.equal(port.whole, 0);
});

test("a record that is not plain data stops every read", () => {
  const sound = { id: "raw", kind: "moderation", action: { ...action("raw", untouched), actorId: moderator.principalId, affectedId: ben.principalId,
    role: "bark-moderator", createdAt: f.now } } as const;
  let looks = 0;
  const flipping = Object.defineProperty({ ...sound }, "action", { enumerable: true, get: () => looks++ ? { ...sound.action, target: post } : sound.action });
  const raw: readonly [string, unknown][] = [
    ["nothing", null], ["text", "raw"], ["an accessor", flipping], ["a class", Object.assign(Object.create({ lifted: true }) as object, sound)],
    ["a symbol field", { ...sound, [Symbol("note")]: why }], ["a hidden field", Object.defineProperty({ ...sound }, "note", { value: why })],
    ["a proxy", new Proxy({ ...sound }, {})], ["a proxy inside", { ...sound, action: new Proxy({ ...sound.action }, {}) }],
  ];
  const answers: readonly (readonly [string, unknown])[] = [...raw.map(([label, record]) => [label, [record]] as const), ["no list", { length: 1, 0: sound }]];
  for (const [label, answer] of answers) {
    const { port, service } = world();
    port.since = () => answer as readonly SocialModerationRecord[];
    refusesEverything(service, /Invalid social moderation|could not be cloned/, label);
    port.since = () => [sound];
    assert.equal(service.isHidden(untouched), true, label);
  }
  assert.equal(looks, 0, "no accessor of a record is ever run");
});

test("a target whose owner changed or is unavailable is refused", () => {
  const { journal, host, port, service, open } = world(), expected = seen(service), mismatch = /Invalid social moderation target owner/;
  const actedOn = [post, second, third, profiles[1]!];
  // The targets of reversed actions too: a full replay asks for them as well.
  for (const target of actedOn) {
    for (const [label, answer, reason] of [
      ["changed", () => "synthetic-other", mismatch], ["nobody", () => null, mismatch], ["no answer", () => undefined as unknown as null, mismatch],
      ["an outage", () => { throw new Error("synthetic owner outage"); }, /synthetic owner outage/],
    ] as const) {
      host.ownerOf = item => item.kind === target.kind && item.id === target.id ? answer() : rightful(item);
      refusesEverything(service, reason, `${label}: ${target.kind} ${target.id}`);
      assert.throws(() => open(), reason);
      host.ownerOf = rightful;
      assert.deepEqual(seen(service), expected, "the same answers once the owner is known again");
    }
  }
  assert.equal(journal.all().length, 8, "no refused write reached the journal");
  // Each read asks for every owner again, and reads no old record for it.
  for (const read of uses.slice(0, 7)) {
    host.asked = [];
    read(service);
    assert.deepEqual(host.asked, actedOn, String(read));
  }
  assert.deepEqual([port.whole, port.handedOut.length], [0, 0]);
  // A target without any action has no owner to check, and cannot be acted on without one.
  host.ownerOf = item => item.id === untouched.id ? null : rightful(item);
  assert.deepEqual(seen(service), expected);
  assert.throws(() => service.moderate(moderator, action("new", untouched)), denied);

  // With an invalid record behind it as well, the reason is still the one that a full replay meets first.
  for (const [target, reason] of [[second, mismatch], [profiles[0]!, /Active moderation action required/]] as const) {
    const w = world();
    w.journal.append({ id: "forged", kind: "reversal", actionId: "missing",
      reversal: { actorId: moderator.principalId, role: "bark-moderator", reason: why, createdAt: f.now } });
    w.host.ownerOf = item => item.id === target.id ? null : rightful(item);
    refusesEverything(w.service, reason, target.id);
    assert.throws(() => w.open(), reason);
  }

  // The composition: the owners come from the social journal. Without it, nothing is known to be shown.
  const backend = SocialBackend.memory(() => f.now), { moderation } = backend;
  for (const [i, person] of people.entries()) {
    backend.service.upsertProfile(person, { handle: "synthetic_" + i, displayName: "Synthetic", bio: "", privacy: { visibility: "public" } });
  }
  const shown = backend.service.publish(ann, { kind: "ruff", text: "synthetic text", link: { kind: "asset", id: "synthetic-asset" }, visibility: "public" });
  moderation.moderate(moderator, action("hide-shown", { kind: "post", id: shown.id }));
  assert.equal(moderation.isHidden({ kind: "post", id: shown.id }), true);
  const { repository } = backend.service as unknown as { repository: CommunityRepository<{ id: string }> };
  repository.append({ id: "synthetic-corrupt" });
  assert.throws(() => moderation.isHidden(untouched), /Invalid social journal/);
  assert.throws(() => moderation.ownActions(ann), /Invalid social journal/);
});

test("changing a returned object does not change later reads", () => {
  const { journal, host, port, service, open } = world(), early = service.view(), before = targets.map(target => early.isHidden(target));
  const own = (who: typeof ann) => [service.ownActions(who), service.ownAppeals(who)];
  const input = { ...action("late", { ...untouched }) };
  // What the service gives out on each way, and what it takes in.
  const moderated = service.moderate(moderator, input);
  assert.equal(moderated.affectedId, ben.principalId);
  const given: unknown[] = [input, moderated, service.appeal(ben, "late-appeal", "late", why), service.reviewCase(reviewer, "late-appeal"),
    service.decide(reviewer, "late-decision", "late-appeal", "upheld", why), service.reviewCase(reviewer, "appeal-third"), ...people.map(own)];
  // What the journal handed out, and the targets that the host was asked about.
  service.view();
  assert.deepEqual(port.handedOut.map(record => record.id), ["late", "late-appeal", "late-decision"]);
  given.push(port.handedOut, host.asked);
  const expected = seen(open());
  for (const item of given) {
    scramble(item);
    assert.deepEqual(seen(service), expected);
  }
  host.ownerOf = target => { const owner = rightful(target); scramble(target); return owner; };
  for (const round of [1, 2]) {
    const actual = seen(service);
    assert.deepEqual(actual, expected, "round " + round);
    scramble(actual);
  }
  // A view stays the read that it came from.
  assert.deepEqual(targets.map(target => early.isHidden(target)), before);
  assert.deepEqual([before[3], service.view().isHidden(untouched)], [false, true]);
  assert.equal(port.whole, 0);
  assert.equal(journal.all().length, 11);
  // A logged or serialized service names no appeal.
  const silent = open({ all: () => journal.all(), get: () => undefined, append: () => {} });
  assert.equal(silent.isHidden(post), true);
  assert.equal(inspect(silent, { depth: null }).includes("appeal-third") || JSON.stringify(silent).includes("appeal-third"), false);
  // A pure replay belongs to its caller.
  const replayed = replaySocialModeration([], rightful);
  (replayed.actions as Map<string, unknown>).set("forged", {});
  assert.equal(replaySocialModeration([], rightful).actions.size, 0);
  assert.deepEqual(new SocialModerationService(new InMemoryCommunityRepository<SocialModerationRecord>(iso), rightful, () => f.now).ownActions(ann), []);
});

test("a hide and a reversal from another service apply on the very next read", () => {
  const { service, open, port } = world(), other = open();
  other.moderate(moderator, action("outside", untouched));
  assert.equal(service.isHidden(untouched), true);
  assert.throws(() => service.moderate(moderator, action("outside", untouched)), denied);
  other.reverse(moderator, "outside-reversal", "outside", why);
  assert.equal(service.isHidden(untouched), false);
  other.decide(reviewer, "outside-decision", "appeal-third", "overturned", why);
  assert.throws(() => service.decide(reviewer, "late-decision", "appeal-third", "upheld", why), denied);
  assert.equal(service.isHidden(third), false);
  assert.deepEqual(seen(service), seen(open()));
  assert.deepEqual([port.whole, port.handedOut.length], [0, 3]);
});

test("a read that host code interrupts neither fails nor goes back", () => {
  const { journal, host, service, open } = world(), other = open();
  const during: boolean[] = [];
  let pending: readonly (() => void)[] = [];
  host.ownerOf = target => { const [run, ...rest] = pending; pending = rest; run?.(); return rightful(target); };
  // While the first new record is taken in, the host reads the same service and then another one writes.
  other.moderate(moderator, action("first", untouched));
  const asked = new Set(journal.all().flatMap(record => record.kind === "moderation" ? [record.id] : [])).size;
  const nothing = Array.from({ length: asked - 1 }, () => () => {});
  pending = [...nothing, () => { during.push(service.isHidden(untouched)); other.reverse(moderator, "meanwhile", "first", why); during.push(service.isHidden(untouched)); }];
  const answer = service.isHidden(untouched);
  assert.deepEqual([during, answer], [[true, false], true], "the first read answers for the journal as it was then");
  assert.equal(service.isHidden(untouched), false);
  assert.deepEqual(seen(service), seen(open()));
});

test("a failed or lost write is never shown as done", () => {
  for (const landed of [true, false]) {
    const { port, service, open } = world(), { append } = port;
    port.append = record => { if (landed) append(record); throw new Error("synthetic disk failure"); };
    assert.throws(() => service.moderate(moderator, action("unsure", untouched)), /synthetic disk failure/);
    port.append = append;
    refusesEverything(service, /outcome unknown/, landed ? "landed" : "lost");
    assert.equal(open(port).isHidden(untouched), landed, "a service that is opened again shows what the journal has");
  }
  // A journal that takes a record and does not name it leaves no trace, and no record counts before it is stored.
  const { port, service, open } = world(), { append } = port, before = seen(service);
  port.append = () => {};
  service.moderate(moderator, action("unsure", untouched));
  assert.deepEqual(seen(service), before);
  port.append = record => { assert.deepEqual(seen(service), before); append(record); };
  service.moderate(moderator, action("unsure", untouched));
  assert.equal(service.isHidden(untouched), true);
  assert.deepEqual(seen(service), seen(open()));
  assert.equal(port.whole, 0);
});

test("a journal that vouches for nothing is read in full and may not lose a record", () => {
  for (const [label, since] of [["no since", undefined], ["never vouches", () => undefined]] as const) {
    const w = setup(), rows: { current: readonly SocialModerationRecord[] } = { current: world().journal.all() };
    let whole = 0;
    const port: Journal = { all: () => { whole++; return rows.current; }, get: () => undefined,
      append: record => { rows.current = [...rows.current, record]; }, ...(since ? { since } : {}) };
    const service = w.open(port), entries = rows.current;
    for (const _round of [1, 2, 3]) service.isHidden(post);
    assert.equal(whole, 4, label + ": one read of the whole journal for each call");
    assert.deepEqual(seen(service), seen(w.open(port)), label);
    const moved = structuredClone(entries.slice()) as unknown as { action: { target: { id: string }; affectedId: string } }[];
    moved[0]!.action.target.id = third.id;
    for (const [change, answer] of [["none", []], ["the first", entries.slice(0, 1)], ["all but the last", entries.slice(0, -1)],
      ["without the hide", entries.slice(1)], ["the hide moved", moved as unknown as typeof entries]] as const) {
      assert.doesNotThrow(() => replaySocialModeration(answer, rightful), change + " is a possible history of its own");
      rows.current = answer;
      refusesEverything(service, /lost or changed a record/, label + ", " + change);
      assert.equal(rows.current, answer);
    }
    // The whole journal is back, in other objects, with one more hide on top.
    rows.current = structuredClone(entries);
    service.moderate(moderator, action("late", untouched));
    assert.deepEqual([post, untouched].map(target => service.isHidden(target)), [true, true], label);
  }
});

test("a replaced reader decides what the journal holds, and nothing that it said stays", () => {
  const { journal, port, service, open } = world(), { all } = port, expected = seen(service);
  const moved = journal.all().map(record => record.id === "hide-post" && record.kind === "moderation" ?
    { ...record, action: { ...record.action, target: posts[2] } } : record);
  port.all = () => moved;
  assert.deepEqual([post, third].map(target => service.isHidden(target)), [false, true]);
  assert.deepEqual(seen(service), seen(new SocialModerationService({ ...port, all: () => moved }, rightful, () => f.now, { isAssigned: () => true })));
  port.all = all;
  port.whole = 0;
  assert.equal(service.isHidden(post), true);
  assert.deepEqual(seen(service), expected);
  assert.deepEqual(expected, seen(open()));
  assert.equal(port.whole, 1, "one full read, and then the replay is kept again");
});

test("a failed read gives no older answer, and the next good read is complete", () => {
  const { journal, port, service, open } = world(), { since, all } = port;
  open().reverse(moderator, "outside", "hide-post", why);
  for (const part of ["since", "all"] as const) {
    if (part === "all") port.since = () => undefined;
    port[part] = () => { throw new Error("synthetic read failure"); };
    for (const use of uses) assert.throws(() => use(service), /synthetic read failure/, part);
    Object.assign(port, { since, all });
  }
  assert.equal(service.isHidden(post), false);
  assert.deepEqual(seen(service), seen(open()));
  assert.equal(journal.all().length, 9);
});

test("a feed page under 1,000 old actions replays none of them", t => {
  const backend = SocialBackend.memory(() => f.now), { service, moderation } = backend;
  for (const [i, person] of people.entries()) {
    service.upsertProfile(person, { handle: "synthetic_" + i, displayName: "Synthetic", bio: "", privacy: { visibility: "public" } });
  }
  const [kept, hidden] = ["kept", "hidden"].map(text => service.publish(ann,
    { kind: "ruff", text: "synthetic " + text, link: { kind: "asset", id: "synthetic-asset" }, visibility: "public" }).id) as [string, string];
  // Straight into the journal. The service has not seen any of it.
  const { repository } = moderation as unknown as { repository: Journal };
  for (let i = 0; i < 500; i++) {
    const id = "old-" + i;
    repository.append({ id, kind: "moderation", action: { ...action(id, { kind: "post", id: kept }), actorId: moderator.principalId,
      affectedId: ann.principalId, role: "bark-moderator", createdAt: f.now } });
    repository.append({ id: id + "-reversal", kind: "reversal", actionId: id,
      reversal: { actorId: moderator.principalId, role: "bark-moderator", reason: why, createdAt: f.now } });
  }
  // The reader of every journal in this package. So a journal still vouches for it while it is counted.
  const whole = t.mock.method(Object.getPrototypeOf(InMemoryCommunityRepository.prototype) as Journal, "all");
  const since = t.mock.method(repository as Required<Journal>, "since");
  const page = () => service.feed(ben, "asset", "synthetic-asset").items.map(item => item.id);
  page();
  whole.mock.resetCalls(); since.mock.resetCalls();
  assert.deepEqual(page(), [hidden, kept]);
  moderation.moderate(moderator, action("new", { kind: "post", id: hidden }));
  assert.deepEqual([page(), page()], [[kept], [kept]], "hidden on the very next page");
  assert.equal(whole.mock.callCount(), 0);
  assert.deepEqual(since.mock.calls.map(call => call.result?.length), [0, 0, 1, 0]);
});

test("a journal reopened from its file gives the same answers and goes on", t => {
  const dir = mkdtempSync(join(tmpdir(), "social-moderation-kept-synthetic-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const openFile = () => new FileCommunityRepository<SocialModerationRecord>(join(dir, "moderation.synthetic.jsonl"), iso);
  const { journal, service } = world(), written = openFile();
  for (const record of journal.all()) written.append(record);
  const again = setup(openFile());
  assert.deepEqual(seen(again.service), seen(service));
  again.service.decide(reviewer, "after-reopen", "appeal-third", "overturned", why);
  assert.equal(again.service.isHidden(third), false);
  assert.deepEqual(seen(setup(openFile()).service), seen(again.service));
  assert.equal(again.port.whole, 1);
});

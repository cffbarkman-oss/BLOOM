/**
 * Anchored replay of the private-alpha event log (T-W22). A log is the recorded one only when its last
 * sequence number and its head equal the two values saved apart from it.
 *
 * Offline and deterministic: an injected integer clock, a counting random source and in-memory ports.
 * The digests and the saved ends are worked out here, not by the module. Every id below is fictitious.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import {
  AlphaAccessStore, type AlphaAccessEvent, type AlphaAccessOptions, type AlphaLogAnchor, type AlphaRole, type ReplayResult,
} from "../src/alpha-access.js";

const T0 = 1_766_000_000;
const NOTICE = "notice-v1";
const GENESIS = "0".repeat(64);
const OWNER = Object.freeze({ kind: "account", accountId: "acct-owner" } as const);
const EVIDENCE = ["evidence-1", "evidence-2"];

interface Alpha {
  readonly store: AlphaAccessStore;
  readonly options: AlphaAccessOptions;
  readonly clock: { now: number };
  /** Issues and redeems one invitation, and gives the active person's id. */
  join(role: AlphaRole): string;
}

function alpha(): Alpha {
  const clock = { now: T0 };
  const sent: string[] = [];
  let drawn = 0;
  const options: AlphaAccessOptions = {
    roster: { ownerAccountId: "acct-owner", namedIssuers: [{ accountId: "acct-issuer-1", decisionRef: "synthetic row" }] },
    eligibility: { check: () => ({ state: "allow" }) },
    notice: { currentVersion: () => NOTICE },
    delivery: { sendConfirmation: message => { sent.push(message.secret); } },
    limits: { consume: () => ({ allowed: true, retryAfterSeconds: 0 }) },
    now: () => clock.now,
    random: size => createHash("sha256").update("replay:" + drawn++).digest().subarray(0, size),
  };
  const store = new AlphaAccessStore(options);
  const join = (role: AlphaRole): string => {
    const issued = store.issue(OWNER, { role, waveId: 1, source: "direct" });
    if (!issued.ok) return assert.fail("issue refused: " + issued.reason);
    assert.equal(store.requestConfirmation({ code: issued.code }).ok, true);
    const requestId = "request-" + String(sent.length).padStart(8, "0");
    assert.equal(store.redeem({ code: issued.code, requestId, confirmation: sent.at(-1), agreedNoticeVersion: NOTICE }).ok, true);
    return issued.invitation.personId;
  };
  assert.equal(store.openWave(OWNER, { waveId: 1, seatTarget: 15, reason: "synthetic opening" }).ok, true);
  return { store, options, clock, join };
}

/** Two people join, one is paused and cleared, and the last event removes the other one. */
function removedLast(): Alpha & { readonly removed: string; readonly other: string } {
  const a = alpha();
  const removed = a.join("creator");
  const other = a.join("beginner");
  a.clock.now += 10;
  assert.equal(a.store.pause(OWNER, { personId: other, scope: "alpha", evidenceRefs: ["evidence-3"], reason: "synthetic pause" }).ok, true);
  assert.equal(a.store.unpause(OWNER, { personId: other, reason: "synthetic fix reviewed" }).ok, true);
  assert.equal(a.store.remove(OWNER, { personId: removed, evidenceRefs: EVIDENCE, reason: "synthetic finding" }).ok, true);
  return { ...a, removed, other };
}

/** What a host saves apart from the log, read from the recorded events and not from `anchor()`. */
function endOf(events: readonly AlphaAccessEvent[]): AlphaLogAnchor {
  return { seq: events.length, head: events.at(-1)?.hash ?? GENESIS };
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  return "{" + Object.entries(value).sort(([a], [b]) => a < b ? -1 : 1).map(([key, inner]) => JSON.stringify(key) + ":" + canonical(inner)).join(",") + "}";
}

/** A forger's tool: gives one event any place and link, with a hash that fits them. */
function seal({ at, kind, actor, data }: AlphaAccessEvent, seq: number, prevHash: string): AlphaAccessEvent {
  const body = { seq, at, kind, actor, data, prevHash };
  return { ...body, hash: createHash("sha256").update("bark-alpha-access-v1\n" + canonical(body)).digest("hex") } as AlphaAccessEvent;
}

/** Numbers, links and hashes a whole changed log again, so that its chain holds. */
function rechain(events: readonly unknown[]): AlphaAccessEvent[] {
  let head = GENESIS;
  return events.map((event, index) => {
    const sealed = seal(event as AlphaAccessEvent, index + 1, head);
    head = sealed.hash;
    return sealed;
  });
}

const broken = (seq: number) => ({ ok: false, reason: "chain-broken", seq });

/** The short part of a result, because a whole store makes an unreadable failure. */
function verdictOf(result: ReplayResult): string {
  return JSON.stringify(result.ok ? { ok: true, history: result.history } : result);
}

function storeOf(result: ReplayResult): AlphaAccessStore {
  if (!result.ok || result.history !== "anchored") return assert.fail("not an anchored replay: " + verdictOf(result));
  return result.store;
}

/** The marked snapshot, after a check that the result holds nothing that could act. */
function unanchoredOf(result: ReplayResult) {
  if (!result.ok || result.history !== "unanchored") return assert.fail("not an unanchored replay: " + verdictOf(result));
  assert.deepEqual(Object.keys(result).sort(), ["history", "ok", "snapshot"]);
  assert.equal(result.snapshot.history, "unanchored", "the mark stays on the snapshot itself");
  return result.snapshot;
}

function accessIn(snapshot: ReturnType<AlphaAccessStore["snapshot"]>, personId: string) {
  return snapshot.people.find(person => person.personId === personId)?.access;
}

// ------------------------------------------------------------------------------------------
// The four acceptance cases

test("a full log with the right head is accepted as anchored", () => {
  const { store, options, clock, removed, other } = removedLast();
  const events = store.eventLog();
  assert.deepEqual(rechain(events), events, "the digest rule written here gives every recorded hash");
  const replayed = storeOf(AlphaAccessStore.fromEvents(JSON.parse(JSON.stringify(events)) as unknown[], options, endOf(events)));
  assert.equal(replayed.snapshot().history, "anchored");
  assert.deepEqual(replayed.snapshot(), store.snapshot());
  assert.deepEqual(replayed.eventLog(), events);
  for (const personId of [removed, other]) {
    assert.deepEqual(replayed.status(personId), store.status(personId));
    assert.deepEqual(replayed.session(personId), store.session(personId));
  }

  // the replayed store carries on, and its longer log needs its new end
  clock.now += 1;
  assert.equal(replayed.restore(OWNER, { personId: removed, reason: "synthetic appeal upheld" }).ok, true);
  const longer = replayed.eventLog();
  assert.deepEqual(longer.slice(0, -1), events);
  assert.equal(storeOf(AlphaAccessStore.fromEvents(longer, options, endOf(longer))).session(removed).ok, true);
  assert.deepEqual(AlphaAccessStore.fromEvents(longer, options, endOf(events)), broken(events.length + 1));
});

test("a log without its last three events is chain-broken", () => {
  const { store, options, removed } = removedLast();
  const events = store.eventLog();
  const end = endOf(events);
  const cut = events.slice(0, -3);
  assert.deepEqual(AlphaAccessStore.fromEvents(cut, options, end), broken(events.length - 2));
  // so is every other cut, down to an empty log
  for (let kept = 0; kept < events.length; kept++) {
    assert.deepEqual(AlphaAccessStore.fromEvents(events.slice(0, kept), options, end), broken(kept + 1), kept + " events kept");
  }
  // the removal was in the missing part, so an unanchored replay shows that person as active under its mark
  assert.equal(events.at(-1)?.kind, "removed");
  assert.equal(accessIn(store.snapshot(), removed), "removed:issuer-decision");
  assert.equal(accessIn(unanchoredOf(AlphaAccessStore.fromEvents(cut, options, "unanchored")), removed), "active");
});

test("an event deleted and the chain hashed again is chain-broken, whichever event it was", () => {
  const { store, options, removed } = removedLast();
  const events = store.eventLog();
  const end = endOf(events);
  let hidden = 0;
  for (let gone = 0; gone < events.length; gone++) {
    const forged = rechain(events.filter((_event, index) => index !== gone));
    // the new chain holds all the way, so the first thing that does not fit is the missing last event
    assert.deepEqual(AlphaAccessStore.fromEvents(forged, options, end), broken(events.length), "deleted " + events[gone]!.kind);
    if (AlphaAccessStore.fromEvents(forged, options, "unanchored").ok) hidden++;
  }
  assert.ok(hidden > 0, "some deletions break no rule, so only the anchor shows them");
  const withoutRemoval = rechain(events.filter(event => event.kind !== "removed"));
  assert.equal(accessIn(unanchoredOf(AlphaAccessStore.fromEvents(withoutRemoval, options, "unanchored")), removed), "active");
});

test("a replay with no expected head and no explicit unanchored mode is refused", () => {
  const { store, options } = removedLast();
  const events = store.eventLog();
  const { seq, head } = endOf(events);
  const refused = { ok: false, reason: "anchor-required", seq: 0 };
  const replay = AlphaAccessStore.fromEvents as (...args: unknown[]) => ReplayResult;
  assert.deepEqual(replay.call(AlphaAccessStore, events, options), refused);
  assert.deepEqual(replay.call(AlphaAccessStore, [], options), refused, "an empty log needs an anchor too");
  const unclear: unknown[] = [
    undefined, null, true, false, "", "anchored", "Unanchored", " unanchored", new String("unanchored"), ["unanchored"], { mode: "unanchored" },
    seq, head, [seq, head], {}, { seq }, { head }, { seq, head, extra: 1 }, { seq: undefined, head }, { seq, head: undefined },
    { seq: String(seq), head }, { seq: BigInt(seq), head }, { seq: seq + 0.5, head }, { seq: -1, head }, { seq: Number.NaN, head },
    { seq: Number.POSITIVE_INFINITY, head }, { seq, head: "" }, { seq, head: head.slice(1) }, { seq, head: head + "0" }, { seq, head: head + "\n" },
    { seq, head: "A".repeat(64) }, { seq, head: Buffer.from(head, "hex") }, Object.create({ seq, head }), () => ({ seq, head }),
    { seq, get head(): string { throw new Error("anchor store down"); } }, new Proxy({ seq, head }, {}),
  ];
  for (const [index, anchor] of unclear.entries()) assert.deepEqual(replay.call(AlphaAccessStore, events, options, anchor), refused, "anchor " + index);
});

// ------------------------------------------------------------------------------------------
// Rewritten logs, wrong anchors and the state label

test("a rewrite of any event with new hashes is chain-broken, also when it breaks a rule", () => {
  const { store, options } = removedLast();
  const events = store.eventLog();
  const end = endOf(events);
  for (const [index, event] of events.entries()) {
    const later = rechain(events.map((other, at) => at < index ? other : { ...other, at: other.at + 1 }));
    assert.deepEqual(AlphaAccessStore.fromEvents(later, options, end), broken(events.length), "moved " + event.kind);
    const stranger = rechain(events.map((other, at) => at === index ? { ...other, actor: { role: "owner", id: "acct-stranger" } } : other));
    assert.deepEqual(AlphaAccessStore.fromEvents(stranger, options, end), broken(events.length), "actor of " + event.kind);
    // without the anchor only the rule stops it, at the event that changed
    assert.deepEqual(AlphaAccessStore.fromEvents(stranger, options, "unanchored"), { ok: false, reason: "invalid-event", seq: index + 1 });
  }
});

test("the anchor must name the last event and its head", () => {
  const { store, options } = removedLast();
  const events = store.eventLog();
  const n = events.length;
  const { head } = endOf(events);
  const wrong: [AlphaLogAnchor, number][] = [
    [{ seq: n - 1, head }, n], [{ seq: n + 1, head }, n + 1], [{ seq: 0, head }, 1], [{ seq: 0, head: GENESIS }, 1],
    [{ seq: Number.MAX_SAFE_INTEGER, head }, n + 1],
    [{ seq: n, head: events[n - 2]!.hash }, n], [{ seq: n, head: GENESIS }, n], [{ seq: n, head: (head.startsWith("0") ? "1" : "0") + head.slice(1) }, n],
  ];
  for (const [anchor, seq] of wrong) assert.deepEqual(AlphaAccessStore.fromEvents(events, options, anchor), broken(seq), JSON.stringify(anchor));
  // a broken link is reported where it is, before any word about the end
  const gap = events.filter((_event, index) => index !== 3);
  assert.deepEqual(AlphaAccessStore.fromEvents(gap, options, endOf(events)), broken(4));
  // an empty log has an end as well
  assert.deepEqual(storeOf(AlphaAccessStore.fromEvents([], options, { seq: 0, head: GENESIS })).eventLog(), []);
  assert.deepEqual(AlphaAccessStore.fromEvents([], options, { seq: 0, head }), broken(0));
  for (const events of [null, undefined, "", {}, { length: 0 }]) {
    for (const anchor of [{ seq: 0, head: GENESIS }, "unanchored"] as const) {
      assert.deepEqual(AlphaAccessStore.fromEvents(events as never, options, anchor), broken(0));
    }
  }
});

test("a removed person is active again only after a recorded restore", () => {
  const { store, options, removed } = removedLast();
  const before = store.eventLog();
  const saved = endOf(before);
  const removal = { line: "removed", reason: "synthetic finding", appealable: true };
  const first = storeOf(AlphaAccessStore.fromEvents(before, options, saved));
  assert.deepEqual(first.status(removed), removal);
  assert.deepEqual(first.session(removed), { ok: false, reason: "no-access" });

  // a restore that follows every rule, added to the log but never recorded
  const restore = { at: before.at(-1)!.at, kind: "restored", actor: { role: "owner", id: "acct-owner" }, data: { personId: removed, reason: "forged appeal" } };
  const added = rechain([...before, restore]);
  assert.equal(accessIn(unanchoredOf(AlphaAccessStore.fromEvents(added, options, "unanchored")), removed), "active", "the rules alone allow it");
  assert.deepEqual(AlphaAccessStore.fromEvents(added, options, saved), broken(saved.seq + 1));
  assert.deepEqual(AlphaAccessStore.fromEvents(rechain([...before.slice(0, -1), restore]), options, saved), broken(saved.seq));
  // and a recorded one that breaks a rule is refused although its anchor fits
  const byIssuer = rechain([...before, { ...restore, actor: { role: "named-issuer", id: "acct-issuer-1" } }]);
  assert.deepEqual(AlphaAccessStore.fromEvents(byIssuer, options, endOf(byIssuer)), { ok: false, reason: "invalid-event", seq: byIssuer.length });

  assert.equal(store.restore(OWNER, { personId: removed, reason: "synthetic appeal upheld" }).ok, true);
  const after = storeOf(AlphaAccessStore.fromEvents(store.eventLog(), options, endOf(store.eventLog())));
  assert.deepEqual(after.status(removed), { line: "active", noticeAgreed: true });
  assert.equal(after.session(removed).ok, true);
});

test("an unanchored replay of the full log is still marked and gives no store", () => {
  const { store, options } = removedLast();
  const snapshot = unanchoredOf(AlphaAccessStore.fromEvents(store.eventLog(), options, "unanchored"));
  assert.deepEqual(snapshot, { ...store.snapshot(), history: "unanchored" });
  assert.ok(Object.isFrozen(snapshot) && Object.isFrozen(snapshot.people));
  assert.equal(unanchoredOf(AlphaAccessStore.fromEvents([], options, "unanchored")).head, GENESIS);
  // numbers, links and hashes are checked in this mode too
  const events = store.eventLog();
  const third = events[2]!, fourth = events[3]!;
  const misfits = [
    { ...fourth, seq: 5 }, seal(fourth, 5, third.hash), seal(fourth, 4, GENESIS), seal(fourth, 4, events[1]!.hash),
    { ...fourth, prevHash: GENESIS }, { ...fourth, at: fourth.at + 1 }, { ...fourth, hash: third.hash },
  ];
  for (const [index, misfit] of misfits.entries()) {
    assert.deepEqual(AlphaAccessStore.fromEvents([...events.slice(0, 3), misfit], options, "unanchored"), broken(4), "misfit " + index);
  }
  assert.equal(AlphaAccessStore.fromEvents([...events.slice(0, 3), seal(fourth, 4, third.hash)], options, "unanchored").ok, true);
});

test("anchor() names the end of the log after every write, a read that records an expiry included", () => {
  const { store, options, clock } = alpha();
  assert.deepEqual(new AlphaAccessStore(options).anchor(), { seq: 0, head: GENESIS });
  const check = (seq: number): void => {
    const anchor = store.anchor();
    assert.ok(Object.isFrozen(anchor));
    assert.deepEqual(anchor, { seq, head: store.eventLog().at(-1)!.hash });
    assert.deepEqual(storeOf(AlphaAccessStore.fromEvents(store.eventLog(), options, anchor)).anchor(), anchor);
  };
  check(1);
  const issued = store.issue(OWNER, { role: "creator", waveId: 1, source: "direct", expiresAt: T0 + 60 });
  assert.ok(issued.ok);
  check(2);
  assert.equal(store.issue(OWNER, { role: "creator", waveId: 9, source: "direct" }).ok, false);
  check(2);
  clock.now = T0 + 60;
  assert.deepEqual(store.status(issued.invitation.personId), { line: "not-on-the-list" });
  check(3);
});

// ------------------------------------------------------------------------------------------
// The log and the anchor belong to the caller

test("every value of the log and the anchor is read once and then kept", () => {
  const { store, options, removed } = removedLast();
  const events = store.eventLog();
  const end = endOf(events);
  const reads = new Map<string, number>();
  /** Gives the true value once only, on the first read, at every depth of the value. */
  const once = (value: unknown, path: string): unknown => {
    if (value === null || typeof value !== "object") return value;
    const out: object = Array.isArray(value) ? [] : {};
    for (const [key, inner] of Object.entries(value)) {
      const name = path + "." + key;
      Object.defineProperty(out, key, {
        enumerable: true,
        get() {
          reads.set(name, (reads.get(name) ?? 0) + 1);
          return reads.get(name) === 1 ? once(inner, name) : "changed";
        },
      });
    }
    return out;
  };
  const replayed = storeOf(AlphaAccessStore.fromEvents(once(events, "log") as unknown[], options, once(end, "anchor") as AlphaLogAnchor));
  assert.deepEqual(replayed.eventLog(), events);
  assert.ok(reads.has("anchor.head") && reads.has("log.0.data.roleTargets.creator"));
  assert.deepEqual([...reads].filter(([, count]) => count !== 1), []);

  // a later change of the caller's copy never reaches the replayed store itself
  const mine = JSON.parse(JSON.stringify(events)) as { data: { personId?: string; reason?: string } }[];
  const kept = storeOf(AlphaAccessStore.fromEvents(mine, options, end));
  for (const event of mine) event.data.reason = "changed";
  mine.length = 0;
  assert.deepEqual(kept.eventLog(), events);
  assert.deepEqual(kept.status(removed), { line: "removed", reason: "synthetic finding", appealable: true });
});

test("a log entry that cannot be copied or hashed is chain-broken where it stands", () => {
  const { store, options } = removedLast();
  const events = store.eventLog();
  const third = events[2]!;
  const cyclic: Record<string, unknown> = { ...third.data };
  cyclic.self = cyclic;
  const entries: unknown[] = [
    undefined, null, 3, "event", [], {}, { ...third, data: { ...third.data, inviteId: 1n } }, { ...third, data: cyclic },
    { ...third, data: () => third.data }, { ...third, seq: "3" }, { ...third, hash: undefined }, { ...third, hash: third.hash.toUpperCase() + " " },
    { ...third, get data(): never { throw new Error("log store down"); } }, new Proxy({ ...third }, {}),
  ];
  for (const [index, entry] of entries.entries()) {
    const log = events.map((event, at) => at === 2 ? entry : event);
    for (const anchor of [endOf(events), "unanchored"] as const) assert.deepEqual(AlphaAccessStore.fromEvents(log, options, anchor), broken(3), "entry " + index);
  }
  const holed = [...events];
  delete holed[2];
  assert.deepEqual(AlphaAccessStore.fromEvents(holed, options, endOf(events)), broken(3));
  // a log that gives another length than it has is measured against the anchor
  const claims = (length: number) => new Proxy([...events], { get: (target, key) => key === "length" ? length : Reflect.get(target, key) as unknown });
  assert.deepEqual(AlphaAccessStore.fromEvents(claims(2), options, endOf(events)), broken(3));
  assert.deepEqual(AlphaAccessStore.fromEvents(claims(Number.POSITIVE_INFINITY), options, endOf(events)), broken(events.length + 1));
});

test("a log that fits its anchor must still follow the rules of this roster", () => {
  const { store, options } = removedLast();
  const events = store.eventLog();
  const roster = { ownerAccountId: "acct-other-owner", namedIssuers: [] };
  assert.deepEqual(AlphaAccessStore.fromEvents(events, { ...options, roster }, endOf(events)), { ok: false, reason: "invalid-event", seq: 1 });
});

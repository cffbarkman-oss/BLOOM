import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CompliancePendingError, PRIVACY_STORES, PrivacyRequests, PrivacyTombstones, SyntheticPrivacyStore,
} from "../src/index.js";
import type {
  PrivacyDisposalSummary, PrivacyExportRow, PrivacyRequestRecord, PrivacyRetentionFacts, PrivacyStoreId,
} from "../src/index.js";

// Every subject, row, fact, clock and window here is fictitious.
// Disposal removes entries of an in-memory reference. Nothing here approves a policy.

const ALICE = "synthetic-alice";
const BOB = "synthetic-bob";
// Two of these names would hit a prototype in a plain object index. One extends another name.
const SUBJECTS = [ALICE, BOB, `${ALICE}-2`, "__proto__", "constructor"];
/** The window of every store. A bundle made at 20 expires at 29. */
const WINDOW = 9n;
const FREE: PrivacyRetentionFacts = Object.freeze({ triggerAt: 1n, hold: false });
const rewound = { name: "RangeError", message: "privacy clock unavailable" };

function row(label: string, ...subjects: string[]): PrivacyExportRow {
  return { fields: subjects.map((subject, i) => (
    { name: `f${i}`, subject, disclosure: "subject-only" as const, value: `${label}-${i}` })) };
}

/** Seeded generator: every run makes the same choices. */
function lcg(seed: number): (below: number) => number {
  let state = seed >>> 0;
  return below => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor(state / 2 ** 32 * below);
  };
}

function adapters(): SyntheticPrivacyStore[] {
  return PRIVACY_STORES.filter(def => def.id !== "privacy-requests").map(def => {
    const store = new SyntheticPrivacyStore(def.id);
    for (const subject of SUBJECTS) store.setFacts(subject, FREE);
    return store;
  });
}

function options(window: bigint | "unresolved" = WINDOW) {
  return { synthetic: true, adapters: adapters(),
    retention: { ...Object.fromEntries(PRIVACY_STORES.map(def => [def.retentionKey, WINDOW])),
      "retention.privacy-requests.seconds": window } } as const;
}

function exported(jobs: PrivacyRequests, subject: string, now: bigint): PrivacyRequestRecord {
  const done = jobs.run(jobs.create(subject, "export", now).id, now);
  assert.equal(done?.status, "complete");
  return done!;
}

function summary(disposed: number, reasons: PrivacyDisposalSummary["reasons"] = {}): PrivacyDisposalSummary {
  return { synthetic: true, disposed, retained: Object.values(reasons).reduce((sum, count) => sum + count, 0), reasons };
}

/** The step must refuse or keep everything: each record is still the same object. */
function removesNothing(jobs: PrivacyRequests, records: readonly PrivacyRequestRecord[], step: () => void, label?: string): void {
  step();
  for (const record of records) assert.equal(jobs.getAdmin(record.id), record, label);
}

/** Makes one object and collects its private Maps, so a test can see what is still stored. */
function opened<T>(make: () => T): { made: T; maps: readonly Map<unknown, unknown>[] } {
  const maps: Map<unknown, unknown>[] = [];
  const Original = globalThis.Map;
  globalThis.Map = class<K, V> extends Original<K, V> {
    constructor(entries?: Iterable<readonly [K, V]> | null) {
      super(entries);
      maps.push(this);
    }
  } as MapConstructor;
  try {
    return { made: make(), maps };
  } finally {
    globalThis.Map = Original;
  }
}

/** How many entries of these Maps hold the text, in a key or in a value. */
function mentions(maps: readonly Map<unknown, unknown>[], text: string): number {
  return maps.flatMap(map => [...map]).filter(entry => JSON.stringify(entry,
    (_key, value: unknown) => typeof value === "bigint" ? String(value) : value).includes(text)).length;
}

// ---- The row index of the reference store ----

/** An index whose tombstones can be lifted, to see what is still stored. */
class LiftableTombstones extends PrivacyTombstones {
  lifted = false;
  override has(subject: string): boolean {
    return !this.lifted && super.has(subject);
  }
}

test("row index: every subject reads what a full scan finds, through any history", () => {
  for (const id of ["search", "ledger"] as const satisfies readonly PrivacyStoreId[]) {
    const tombstones = new LiftableTombstones();
    const store = new SyntheticPrivacyStore(id, tombstones);
    // The rule before the index: one list of rows, scanned and rebuilt in full.
    let model: PrivacyExportRow[] = [];
    const gone = new Set<string>();
    const next = lcg(11);
    const seen = { shared: 0, repeated: 0, trimmed: 0, dropped: 0, late: 0 };
    for (let step = 0; step < 600; step++) {
      const subject = SUBJECTS[next(SUBJECTS.length)]!;
      // Erasures come late, so every subject first collects rows. Two subjects are never erased.
      if (step >= 200 && next(30) === 0 && (gone.has(subject) || gone.size < 3)) {
        store.tombstone(subject);
        gone.add(subject);
        if (id === "search") store.purge(subject);
        else store.pseudonymize(subject, "synthetic-receipt");
        const before = model.filter(each => each.fields.some(field => field.subject === subject)).length;
        const rows = model.length;
        model = model.map(each => ({ fields: each.fields.filter(field => field.subject !== subject) }))
          .filter(each => each.fields.length > 0);
        seen.dropped += rows - model.length;
        seen.trimmed += before - (rows - model.length);
      } else {
        const named = Array.from({ length: 1 + next(4) }, () => SUBJECTS[next(SUBJECTS.length)]!);
        const given = row(`step-${step}`, ...named);
        store.append(given);
        const fields = given.fields.filter(field => !gone.has(field.subject));
        if (fields.length > 0) model.push({ fields });
        if (new Set(named).size > 1) seen.shared++;
        if (new Set(named).size < named.length) seen.repeated++;
        if (fields.length < named.length) seen.late++;
      }
      for (const each of SUBJECTS) {
        const wanted = model.filter(stored => stored.fields.some(field => field.subject === each));
        assert.deepEqual(store.exportRows(each), wanted, `${id} step ${step} ${each}`);
        // Lifted, a tombstone cannot hide a row that the erasure missed.
        tombstones.lifted = true;
        assert.deepEqual(store.exportRows(each), wanted, `${id} step ${step} ${each} lifted`);
        tombstones.lifted = false;
      }
    }
    assert.equal(gone.size, 3);
    for (const [what, count] of Object.entries(seen)) assert.ok(count > 5, `${id} ${what} ${count}`);
  }
});

/** Counts the stored rows that do not name `subject` but that any array or Map hands out during `work`. */
function foreignRowReads(subject: string, work: () => void): number {
  let reads = 0;
  let counting = true;
  const see = (values: Iterable<unknown>) => {
    if (!counting) return;
    counting = false;
    for (const value of values) {
      const fields = (value as Partial<PrivacyExportRow> | null | undefined)?.fields;
      if (Array.isArray(fields) && !fields.some(field => field.subject === subject)) reads++;
    }
    counting = true;
  };
  const patched: [object, PropertyKey, unknown][] = [];
  const patch = (proto: object, name: PropertyKey, look: (self: never, result: unknown) => void) => {
    const original = Reflect.get(proto, name) as (...args: unknown[]) => unknown;
    patched.push([proto, name, original]);
    Reflect.set(proto, name, function (this: never, ...args: unknown[]) {
      const result = Reflect.apply(original, this, args);
      look(this, result);
      return result;
    });
  };
  for (const name of ["every", "filter", "find", "flatMap", "forEach", "map", "reduce", "some", Symbol.iterator]) {
    patch(Array.prototype, name, (self: readonly unknown[]) => see(self));
  }
  for (const name of ["values", "entries", "forEach", Symbol.iterator]) {
    patch(Map.prototype, name, (self: ReadonlyMap<unknown, unknown>) => {
      const values: unknown[] = [];
      const step = mapValues.call(self);
      for (let item = step.next(); !item.done; item = step.next()) values.push(item.value);
      see(values);
    });
  }
  patch(Map.prototype, "get", (_self, result) => see([result]));
  try {
    work();
  } finally {
    for (const [proto, name, original] of patched) Reflect.set(proto, name, original);
  }
  return reads;
}
const mapValues = Map.prototype.values;

test("row index: reading or erasing a subject touches no other row", () => {
  for (const id of ["search", "ledger"] as const) {
    const store = new SyntheticPrivacyStore(id);
    store.append(row("own", ALICE));
    for (let i = 0; i < 40; i++) store.append(row(`other-${i}`, `synthetic-other-${i}`));
    store.append(row("shared", BOB, ALICE));
    const others = Array.from({ length: 40 }, (_, i) => store.exportRows(`synthetic-other-${i}`)[0]);

    // The counter does see a full scan, over an array and over a Map.
    const list = others.map(each => each!);
    const map = new Map(list.map((each, i) => [i, each]));
    assert.equal(foreignRowReads(ALICE, () => { list.filter(() => true); }), 40);
    assert.equal(foreignRowReads(ALICE, () => { for (const each of list) void each; }), 40);
    assert.equal(foreignRowReads(ALICE, () => { for (const each of map.values()) void each; }), 40);
    assert.equal(foreignRowReads(ALICE, () => { map.get(0); }), 1);

    let rows: readonly PrivacyExportRow[] = [];
    assert.equal(foreignRowReads(ALICE, () => { rows = store.exportRows(ALICE); }), 0, id);
    assert.deepEqual(rows, [row("own", ALICE), row("shared", BOB, ALICE)]);
    assert.equal(foreignRowReads(ALICE, () => {
      store.tombstone(ALICE);
      if (id === "search") store.purge(ALICE);
      else store.pseudonymize(ALICE, "synthetic-receipt");
    }), 0, id);
    // An untouched row is even the same object. Bob keeps only his part of the shared one.
    others.forEach((each, i) => assert.equal(store.exportRows(`synthetic-other-${i}`)[0], each));
    assert.deepEqual(store.exportRows(BOB), [{ fields: [row("shared", BOB).fields[0]] }]);
  }
});

test("row index: an erased row leaves the store itself, not only the index", () => {
  for (const id of ["search", "ledger"] as const) {
    const { made: store, maps } = opened(() => new SyntheticPrivacyStore(id));
    const rows = [row("own", ALICE), row("own", ALICE, ALICE), row("shared", ALICE, BOB), row("last", BOB)];
    for (const each of rows) store.append(each);
    // Three rows and the index entry, plus the opaque reference that only a history store keeps.
    const extra = id === "ledger" ? 1 : 0;
    assert.equal(mentions(maps, ALICE), 4 + extra);
    assert.equal(mentions(maps, BOB), 3 + extra);
    assert.equal(mentions(maps, "own-"), 2);
    store.tombstone(ALICE);
    if (id === "search") store.purge(ALICE);
    else store.pseudonymize(ALICE, "synthetic-receipt");
    assert.deepEqual([ALICE, "own-", "shared-0"].map(text => mentions(maps, text)), [0, 0, 0], id);
    assert.equal(mentions(maps, BOB), 3 + extra);
  }
});

// ---- Disposal of expired requests ----

test("disposal: an expired request leaves with its record and every index entry at once", () => {
  const given = options();
  const { made: jobs, maps } = opened(() => new PrivacyRequests(given));
  const [first, second] = [exported(jobs, ALICE, 20n).id, exported(jobs, ALICE, 20n).id];
  const kept = [exported(jobs, BOB, 20n), exported(jobs, BOB, 20n)];
  // Both have a record, an index entry and a bundle. The second bundle also
  // lists the first request, and the second request is the active one.
  assert.deepEqual([first, second].map(id => mentions(maps, id)), [4, 4]);
  // Each subject has two records, one index entry and one active entry too.
  assert.deepEqual([ALICE, BOB].map(subject => mentions(maps, subject)), [4, 4]);

  removesNothing(jobs, kept, () => {
    assert.deepEqual(jobs.disposeExpired(ALICE, FREE, 20n + WINDOW), summary(2));
  });
  assert.deepEqual([first, second, ALICE].map(text => mentions(maps, text)), [0, 0, 0]);
  // Bob's bundles expired at the same second. His requests need their own disposal.
  assert.equal(mentions(maps, BOB), 4);
  assert.deepEqual(kept.map(({ id }) => mentions(maps, id)), [2, 3]);

  // A disposed id now reads like one that was never issued.
  for (const id of [first, second, "missing-request"]) {
    assert.equal(jobs.get(ALICE, id), null);
    assert.equal(jobs.getAdmin(id), null);
    assert.equal(jobs.run(id, 900n), null);
    assert.equal(jobs.bundle(ALICE, id, 900n), null);
  }
  assert.deepEqual(jobs.disposeExpired(ALICE, FREE, 29n), summary(0));

  // The next export starts afresh and lists only itself.
  const fresh = exported(jobs, ALICE, 29n);
  assert.ok(![first, second].includes(fresh.id));
  const own = jobs.bundle(ALICE, fresh.id, 29n)!.stores.find(each => each.storeId === "privacy-requests")!.rows;
  assert.deepEqual([...new Set(own.map(each => each.requestId))], [fresh.id]);
});

test("disposal: the window ends at one exact second, for each request on its own", () => {
  const jobs = new PrivacyRequests(options());
  const early = exported(jobs, ALICE, 20n);
  const late = exported(jobs, ALICE, 24n);
  const read = (now: bigint) => jobs.bundle(ALICE, late.id, now) !== null;
  removesNothing(jobs, [early, late], () => {
    assert.deepEqual(jobs.disposeExpired(ALICE, FREE, 28n), summary(0, { "retention-window": 2 }));
  });
  removesNothing(jobs, [late], () => {
    assert.deepEqual(jobs.disposeExpired(ALICE, FREE, 29n), summary(1, { "retention-window": 1 }));
    assert.equal(jobs.getAdmin(early.id), null);
  });
  // The kept request serves its bundle until its own last second.
  assert.equal(read(32n), true);
  assert.deepEqual(jobs.disposeExpired(ALICE, FREE, 32n), summary(0, { "retention-window": 1 }));
  assert.equal(read(32n), true);
  assert.deepEqual(jobs.disposeExpired(ALICE, FREE, 33n), summary(1));
  assert.equal(jobs.getAdmin(late.id), null);

  // A trigger after completion moves the window. One before completion cannot shorten it.
  for (const [triggerAt, due] of [[25n, 34n], [20n, 29n], [19n, 29n], [0n, 29n]] as const) {
    const other = new PrivacyRequests(options());
    exported(other, ALICE, 20n);
    const facts = { triggerAt, hold: false };
    assert.deepEqual(other.disposeExpired(ALICE, facts, due - 1n), summary(0, { "retention-window": 1 }), String(triggerAt));
    assert.deepEqual(other.disposeExpired(ALICE, facts, due), summary(1), String(triggerAt));
  }
});

test("disposal: unknown or blocking facts keep every request", () => {
  const cases: [string, unknown, keyof PrivacyDisposalSummary["reasons"]][] = [
    ["held", { triggerAt: 1n, hold: true }, "legal-hold"],
    ["unknown hold", { triggerAt: 1n, hold: "unknown" }, "hold-unknown"],
    ["no hold fact", { triggerAt: 1n }, "hold-unknown"],
    ["falsy hold", { triggerAt: 1n, hold: 0 }, "hold-unknown"],
    ["no facts at all", {}, "hold-unknown"],
    ["the answer for a stranger", new SyntheticPrivacyStore("search").retentionFacts(ALICE), "hold-unknown"],
    ["held without a trigger", { triggerAt: null, hold: true }, "legal-hold"],
    ["no trigger", { triggerAt: null, hold: false }, "trigger-unknown"],
    ["missing trigger", { hold: false }, "trigger-unknown"],
    ["future trigger", { triggerAt: 1001n, hold: false }, "trigger-unknown"],
    ["negative trigger", { triggerAt: -1n, hold: false }, "trigger-unknown"],
    ["number trigger", { triggerAt: 1, hold: false }, "trigger-unknown"],
    ["text trigger", { triggerAt: "1", hold: false }, "trigger-unknown"],
    ["trigger at this second", { triggerAt: 1000n, hold: false }, "retention-window"],
  ];
  const jobs = new PrivacyRequests(options());
  const records = [exported(jobs, ALICE, 20n), exported(jobs, ALICE, 21n), exported(jobs, BOB, 22n)];
  for (const [label, facts, reason] of cases) {
    Object.freeze(facts);
    removesNothing(jobs, records, () => {
      assert.deepEqual(jobs.disposeExpired(ALICE, facts as PrivacyRetentionFacts, 1000n), summary(0, { [reason]: 2 }), label);
    }, label);
  }
  // The same requests go as soon as the facts are known.
  assert.deepEqual(jobs.disposeExpired(ALICE, FREE, 1000n), summary(2));

  // Without a usable window no request completes, so none can expire.
  for (const window of ["unresolved", -1n, 0n] as const) {
    const unset = new PrivacyRequests(options(window));
    const { id } = unset.create(ALICE, "export", 20n);
    const record = unset.run(id, 20n)!;
    removesNothing(unset, [record], () => {
      assert.deepEqual(unset.disposeExpired(ALICE, FREE, 1000n), summary(0, { "request-open": 1 }), String(window));
    });
  }
});

test("disposal: open requests stay untouched and a deletion keeps its interlock", () => {
  const given = options();
  const jobs = new PrivacyRequests(given);
  const done = exported(jobs, ALICE, 20n);
  const pending = jobs.create(ALICE, "export", 21n);
  const deletion = jobs.create(ALICE, "delete", 21n);
  let reads = 0;
  for (const store of given.adapters) store.retentionFacts = () => { reads++; return FREE; };
  removesNothing(jobs, [pending, deletion], () => {
    assert.deepEqual(jobs.disposeExpired(ALICE, FREE, 900n), summary(1, { "request-open": 2 }));
  });
  assert.equal(jobs.getAdmin(done.id), null);
  // Disposal is no worker run. It asked no adapter and wrote no tombstone.
  assert.equal(reads, 0);
  assert.ok(given.adapters.every(store => store.tombstoneSnapshot().length === 0));

  // A deletion that finished every other store is still open here, so it stays.
  const run = jobs.run(deletion.id, 900n)!;
  assert.equal(run.status, "review-required");
  assert.ok(reads > 0);
  removesNothing(jobs, [pending, run], () => {
    assert.deepEqual(jobs.disposeExpired(ALICE, FREE, 5000n), summary(0, { "request-open": 2 }));
  });
  assert.equal(jobs.create(ALICE, "delete", 5000n), run);
  assert.equal(jobs.create(ALICE, "export", 5000n), pending);
  assert.ok(jobs.run(pending.id, 5000n)!.stores.every(store => store.reason === "deletion-requested"));
});

/** Runs one step in another deployment profile and then restores the old one. */
function inProfile<T>(profile: string, step: () => T): T {
  const before = process.env.BARK_FRONTIER_PROFILE;
  Object.assign(process.env, { BARK_FRONTIER_PROFILE: profile });
  try {
    return step();
  } finally {
    if (before === undefined) Reflect.deleteProperty(process.env, "BARK_FRONTIER_PROFILE");
    else Object.assign(process.env, { BARK_FRONTIER_PROFILE: before });
  }
}

test("disposal: outside the test profile it is refused and removes nothing", () => {
  const jobs = new PrivacyRequests(options());
  const records = [exported(jobs, ALICE, 20n), exported(jobs, ALICE, 20n), exported(jobs, BOB, 20n)];
  for (const profile of ["localnet", "devnet", "production", "", "unknown"]) {
    removesNothing(jobs, records, () => {
      assert.throws(() => inProfile(profile, () => jobs.disposeExpired(ALICE, FREE, 900n)),
        { code: "compliance-pending", question: "Q05" });
    }, profile);
  }
  // An open request is only counted there, as its status can still be read.
  const open = new PrivacyRequests(options());
  const pending = open.create(ALICE, "export", 20n);
  assert.deepEqual(inProfile("devnet", () => open.disposeExpired(ALICE, FREE, 900n)), summary(0, { "request-open": 1 }));
  assert.equal(inProfile("devnet", () => open.get(ALICE, pending.id)), pending);
  // The refusals did not move the clock, so the bundles are still served.
  for (const record of records) assert.ok(jobs.bundle(record.subject, record.id, 28n));
  assert.deepEqual(jobs.disposeExpired(ALICE, FREE, 29n), summary(2));
});

test("disposal: a stricter worker guards it with its own run check, all or nothing", () => {
  const asked: string[] = [];
  let answer: (id: string) => "pass" | "refuse" | "hide" = () => "pass";
  const jobs = new class extends PrivacyRequests {
    override run(id: string, now: bigint) {
      asked.push(id);
      if (answer(id) === "refuse") throw new CompliancePendingError("privacy");
      return answer(id) === "hide" ? null : super.run(id, now);
    }
  }(options());
  const records = [exported(jobs, ALICE, 20n), exported(jobs, ALICE, 20n), exported(jobs, ALICE, 20n)];
  const ids = records.map(record => record.id);
  asked.length = 0;
  // The first request has passed when the last one is refused, and still stays.
  answer = id => id === ids[2] ? "refuse" : "pass";
  removesNothing(jobs, records, () => {
    assert.throws(() => jobs.disposeExpired(ALICE, FREE, 900n), { code: "compliance-pending" });
  });
  assert.deepEqual(asked, ids);
  // A worker that hides a finished request has not agreed to its disposal.
  answer = id => id === ids[1] ? "hide" : "pass";
  removesNothing(jobs, [records[1]!], () => {
    assert.deepEqual(jobs.disposeExpired(ALICE, FREE, 900n), summary(2, { "request-open": 1 }));
  });
  answer = () => "pass";
  assert.deepEqual(jobs.disposeExpired(ALICE, FREE, 900n), summary(1));

  // This worker answers a replay itself and drops no expired bundle. Disposal still takes it along.
  const given = options();
  const { made: lazy, maps } = opened(() => new class extends PrivacyRequests {
    override run(id: string, now: bigint) {
      const record = this.getAdmin(id);
      return record?.status === "complete" ? record : super.run(id, now);
    }
  }(given));
  const { id } = exported(lazy, ALICE, 20n);
  assert.equal(mentions(maps, id), 4);
  assert.deepEqual(lazy.disposeExpired(ALICE, FREE, 900n), summary(1));
  assert.equal(mentions(maps, id), 0);
});

test("disposal: invalid input is refused and a stranger moves no clock", () => {
  const jobs = new PrivacyRequests(options());
  const record = exported(jobs, ALICE, 20n);
  removesNothing(jobs, [record], () => {
    for (const subject of ["", "synthetic alice", `${ALICE}\n`, "s".repeat(257), undefined, null, 7, [ALICE]]) {
      assert.throws(() => jobs.disposeExpired(subject as string, FREE, 900n),
        { name: "TypeError", message: "invalid privacy subject" }, String(subject));
    }
    for (const now of [-1n, 0n, 19n, 900, "900", NaN, undefined, null]) {
      for (const subject of [ALICE, BOB]) {
        assert.throws(() => jobs.disposeExpired(subject, FREE, now as bigint), rewound, String(now));
      }
    }
    for (const stranger of [BOB, "synthetic-alic", "synthetic-alice2", "__proto__", record.id]) {
      assert.deepEqual(jobs.disposeExpired(stranger, FREE, 900n), summary(0), stranger);
    }
  });
  assert.ok(jobs.bundle(ALICE, record.id, 20n));

  // Each fact is read once, so a second answer cannot replace the one that was checked.
  const reads = { triggerAt: 0, hold: 0 };
  const shifting: PrivacyRetentionFacts = {
    get triggerAt() { return reads.triggerAt++ === 0 ? null : 1n; },
    get hold() { return reads.hold++ === 0 ? false : "unknown" as const; },
  };
  removesNothing(jobs, [record], () => {
    assert.deepEqual(jobs.disposeExpired(ALICE, shifting, 900n), summary(0, { "trigger-unknown": 1 }));
  });
  assert.deepEqual(reads, { triggerAt: 1, hold: 1 });
});

test("disposal: the summary holds frozen counts and names nobody", () => {
  const jobs = new PrivacyRequests(options());
  exported(jobs, ALICE, 20n);
  exported(jobs, ALICE, 30n);
  jobs.create(ALICE, "delete", 31n);
  const result = jobs.disposeExpired(ALICE, FREE, 35n);
  assert.equal(JSON.stringify(result),
    '{"synthetic":true,"disposed":1,"retained":2,"reasons":{"retention-window":1,"request-open":1}}');
  assert.ok(Object.isFrozen(result) && Object.isFrozen(result.reasons));
});

test("disposal: a long history matches a plain list of records", () => {
  const given = options();
  const { made: jobs, maps } = opened(() => new PrivacyRequests(given));
  let model: PrivacyRequestRecord[] = [];
  const removed: PrivacyRequestRecord[] = [];
  const next = lcg(23);
  const seen = { all: 0, some: 0, none: 0, open: 0, held: 0 };
  let now = 20n;
  let deletions = 0;
  for (let step = 0; step < 500; step++) {
    now += BigInt(next(3));
    const subject = SUBJECTS[next(SUBJECTS.length)]!;
    const action = next(4);
    if (action === 0) {
      const hold = next(4) === 0;
      const own = model.filter(record => record.subject === subject);
      const goes = hold ? [] : own.filter(record => record.status === "complete" && now >= record.updatedAt + WINDOW);
      const open = own.filter(record => record.status !== "complete").length;
      const result = jobs.disposeExpired(subject, { triggerAt: 1n, hold }, now);
      const rest = own.length - goes.length - open;
      assert.deepEqual(result, summary(goes.length, { ...(open ? { "request-open": open } : {}),
        ...(rest ? { [hold ? "legal-hold" : "retention-window"]: rest } : {}) }), `step ${step}`);
      model = model.filter(record => !goes.includes(record));
      removed.push(...goes);
      if (goes.length > 0) seen[goes.length === own.length ? "all" : "some"]++;
      else if (own.length > 0) seen[hold ? "held" : "none"]++;
      if (open > 0) seen.open++;
    } else {
      // Two late deletion requests, so most subjects keep exporting.
      const kind = step > 300 && deletions < 2 && next(20) === 0 ? "delete" : "export";
      if (kind === "delete") deletions++;
      const request = jobs.create(subject, kind, now);
      const result = action === 1 ? request : jobs.run(request.id, now)!;
      model = [...model.filter(record => record.id !== request.id), result];
    }
    for (const record of model) assert.equal(jobs.getAdmin(record.id), record, `step ${step}`);
  }
  assert.equal(deletions, 2);
  for (const [what, count] of Object.entries(seen)) assert.ok(count > 5, `${what} ${count}`);
  assert.ok(removed.length > 50, String(removed.length));
  // Once the older bundles expire, a new export reads just the remaining requests.
  now += WINDOW;
  for (const subject of SUBJECTS) {
    const request = jobs.create(subject, "export", now);
    const result = jobs.run(request.id, now)!;
    if (result.status !== "complete") continue;
    const ids = new Set(model.filter(record => record.subject === subject).map(record => record.id)).add(request.id);
    const own = jobs.bundle(subject, request.id, now)!.stores.find(each => each.storeId === "privacy-requests")!.rows;
    assert.deepEqual(new Set(own.map(each => each.requestId)), ids, subject);
  }
  for (const { id } of removed) assert.deepEqual([jobs.getAdmin(id), mentions(maps, id)], [null, 0]);
});

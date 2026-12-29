import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { PRIVACY_STORES, PrivacyRequests, SyntheticPrivacyStore } from "../src/index.js";
import type { PrivacyRequestKind } from "../src/index.js";
import { exactRecord } from "../src/policy.js";

// Every subject, clock and retention window here is fictitious. Nothing in this file approves a policy.

const ALICE = "synthetic-alice";
const BOB = "synthetic-bob";
/** One export stays readable for this many seconds. */
const LIFETIME = 9n;
const MISSING = "missing-request";
const NEVER_ISSUED: readonly unknown[] = [MISSING, "", ALICE, "__proto__", undefined, null, 7];
const BAD_TIMES: readonly unknown[] = [-1n, 21, "21", 21.5, NaN, true, undefined, null, [21n], { valueOf: () => 21n }];
const rewound = { name: "RangeError", message: "privacy clock unavailable" };

function service(): PrivacyRequests {
  const adapters = PRIVACY_STORES.filter(def => def.id !== "privacy-requests").map(def => {
    const store = new SyntheticPrivacyStore(def.id);
    for (const subject of [ALICE, BOB]) store.setFacts(subject, { triggerAt: 1n, hold: false });
    return store;
  });
  return new PrivacyRequests({ synthetic: true, adapters,
    retention: Object.fromEntries(PRIVACY_STORES.map(def => [def.retentionKey, LIFETIME])) });
}

// ---- exactRecord ----

test("exactRecord: for every short key list the answer is plain set equality", () => {
  const names = ["a", "b", "c"];
  const lists: string[][] = [[]];
  for (let from = 0, length = 1; length <= 4; length += 1) {
    const to = lists.length;
    for (; from < to; from += 1) for (const name of names) lists.push([...lists[from]!, name]);
  }
  assert.equal(lists.length, 1 + 3 + 9 + 27 + 81);
  // The record may also hold "d", which no list ever names.
  const records = Array.from({ length: 16 }, (_unused, mask) => [...names, "d"].filter((_name, i) => (mask >> i) & 1));
  const asSet = (keys: readonly string[]) => [...new Set(keys)].sort().join();
  let accepted = 0;
  let masked = 0;
  for (const list of lists) {
    for (const own of records) {
      const same = asSet(list) === asSet(own);
      const value = Object.fromEntries(own.map(key => [key, 1]));
      assert.equal(exactRecord(value, Object.freeze([...list])), same, `${own.join()} against ${list.join()}`);
      if (same) accepted += 1;
      // Here the counts agree and every listed name is present, so only the unlisted field tells.
      else if (own.length === list.length && list.every(name => own.includes(name))) masked += 1;
    }
  }
  // Each list names one set of fields, so exactly one record fits it.
  assert.equal(accepted, lists.length);
  assert.equal(masked, 9 + 9 + 36 + 81);
});

test("exactRecord: a repeated name covers for no kind of unlisted own field", () => {
  let reads = 0;
  const unlisted: [string, unknown][] = [
    ["plain", { a: 1, c: 3 }],
    ["undefined value", { a: 1, c: undefined }],
    ["symbol", { a: 1, [Symbol("a")]: 3 }],
    ["hidden", Object.defineProperty({ a: 1 }, "c", { value: 3 })],
    ["accessor", { a: 1, get c() { reads += 1; return 3; } }],
    ["parsed __proto__", JSON.parse('{"a":1,"__proto__":{"admin":true}}')],
    ["no prototype", Object.assign(Object.create(null) as object, { a: 1, c: 3 })],
    ["other case", { a: 1, A: 1 }],
  ];
  for (const [label, value] of unlisted) {
    assert.equal(Reflect.ownKeys(value as object).length, 2, label);
    assert.equal(exactRecord(value, ["a", "a"]), false, label);
  }
  // The listed field itself keeps every rule it has when it is named once.
  const listed: [string, unknown, boolean][] = [
    ["data", { a: 1 }, true], ["missing", {}, false], ["renamed", { c: 3 }, false],
    ["hidden", Object.defineProperty({}, "a", { value: 1 }), false],
    ["accessor", { get a() { reads += 1; return 1; } }, false],
    ["inherited", Object.create({ a: 1 }), false], ["proxy", new Proxy({ a: 1 }, {}), false],
  ];
  for (const [label, value, expected] of listed) {
    for (const keys of [["a"], ["a", "a"], ["a", "a", "a"]]) {
      assert.equal(exactRecord(value, keys), expected, `${label}: ${keys.join()}`);
    }
  }
  assert.equal(reads, 0);
});

// ---- Privacy clock ----

test("clock: an unknown id answers null at any later time and blocks no earlier call", () => {
  const jobs = service();
  // This holds before the first request exists too.
  assert.equal(jobs.run(MISSING, 10n ** 30n), null);
  assert.equal(jobs.bundle(ALICE, MISSING, 10n ** 30n), null);
  const request = jobs.create(ALICE, "export", 20n);
  for (const id of NEVER_ISSUED as readonly string[]) {
    assert.equal(jobs.run(id, 500n), null);
    assert.equal(jobs.bundle(ALICE, id, 500n), null);
  }
  const done = jobs.run(request.id, 20n)!;
  assert.deepEqual([done.status, done.updatedAt], ["complete", 20n]);
  assert.equal(jobs.create(BOB, "delete", 20n).createdAt, 20n);
  assert.equal(jobs.bundle(ALICE, request.id, 20n)?.manifest.createdAt, "20");
});

test("clock: an unknown id drops no bundle that is still readable", () => {
  const jobs = service();
  const request = jobs.create(ALICE, "export", 20n);
  jobs.run(request.id, 20n);
  const bundle = jobs.bundle(ALICE, request.id, 20n);
  assert.equal(bundle?.manifest.expiresAt, "29");
  assert.equal(jobs.run(MISSING, 29n), null);
  assert.equal(jobs.bundle(ALICE, MISSING, 1000n), null);
  assert.equal(jobs.bundle(ALICE, request.id, 28n), bundle);
  // The real read at the expiry second still ends it.
  assert.equal(jobs.bundle(ALICE, request.id, 29n), null);
  assert.equal(jobs.bundle(ALICE, request.id, 28n), null);
});

test("clock: the id of another subject reads exactly like one that was never issued", () => {
  const jobs = service();
  const own = jobs.create(ALICE, "export", 20n);
  const erasure = jobs.create(BOB, "delete", 20n);
  jobs.run(own.id, 20n);
  const bundle = jobs.bundle(ALICE, own.id, 20n);
  assert.ok(bundle);
  // A clock that moved for only one of them would tell the reader which id exists.
  for (const [reader, id] of [[BOB, own.id], [ALICE, erasure.id], [ALICE, MISSING], ["", own.id]] as const) {
    assert.equal(jobs.bundle(reader, id, 900n), null);
    assert.equal(jobs.bundle(ALICE, own.id, 20n), bundle);
  }
  assert.equal(jobs.run(erasure.id, 21n)?.updatedAt, 21n);
});

test("clock: an unknown id still refuses an invalid or earlier time", () => {
  const jobs = service();
  const request = jobs.create(ALICE, "export", 20n);
  for (const now of [...BAD_TIMES, 0n, 19n] as readonly bigint[]) {
    for (const id of [MISSING, request.id]) {
      assert.throws(() => jobs.run(id, now), rewound);
      assert.equal(jobs.bundle(ALICE, id, now), null);
    }
  }
  // Neither the refusals nor the answers at the exact current second changed the request.
  assert.equal(jobs.run(MISSING, 20n), null);
  assert.equal(jobs.getAdmin(request.id), request);
  assert.equal(jobs.run(request.id, 20n)?.status, "complete");
});

test("clock: every call that finds its request still moves the clock", () => {
  type Opened = { jobs: PrivacyRequests; done: string; open: string };
  const calls: [string, (opened: Opened) => unknown][] = [
    ["run of a finished export", ({ jobs, done }) => assert.equal(jobs.run(done, 25n)?.updatedAt, 20n)],
    ["run of an open deletion", ({ jobs, open }) => assert.equal(jobs.run(open, 25n)?.updatedAt, 25n)],
    ["read of a finished export", ({ jobs, done }) => assert.ok(jobs.bundle(ALICE, done, 25n))],
    ["read of a deletion", ({ jobs, open }) => assert.equal(jobs.bundle(BOB, open, 25n), null)],
    ["repeated create", ({ jobs, open }) => assert.equal(jobs.create(BOB, "delete", 25n).id, open)],
  ];
  for (const [label, call] of calls) {
    const jobs = service();
    const done = jobs.create(ALICE, "export", 20n).id;
    const open = jobs.create(BOB, "delete", 20n).id;
    jobs.run(done, 20n);
    call({ jobs, done, open });
    for (const id of [done, open, MISSING]) assert.throws(() => jobs.run(id, 24n), rewound, label);
    assert.throws(() => jobs.create(ALICE, "export", 24n), rewound, label);
    assert.equal(jobs.bundle(ALICE, done, 24n), null, label);
    assert.ok(jobs.bundle(ALICE, done, 25n), label);
  }
});

test("clock: a long history reads the same with and without unknown ids in between", () => {
  // A fixed generator, so each run replays the same history.
  let seed = 20261228;
  const pick = (bound: number) => {
    seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
    return (seed >>> 12) % bound;
  };
  const noisy = { jobs: service(), ids: [] as string[] };
  const quiet = { jobs: service(), ids: [] as string[] };
  type Side = typeof noisy;
  const owners: string[] = [];
  const seen = new Map<string, number>();
  /** Request ids are random, so an answer names a request by its position instead. */
  const answer = (side: Side, call: (jobs: PrivacyRequests) => ReturnType<PrivacyRequests["run" | "bundle"]>) => {
    try {
      const result = call(side.jobs);
      if (result === null) return { kind: "null" };
      if ("manifest" in result) {
        return { kind: "bundle", request: side.ids.indexOf(result.manifest.requestId), expiresAt: result.manifest.expiresAt };
      }
      if (!side.ids.includes(result.id)) side.ids.push(result.id);
      return { kind: "record", request: side.ids.indexOf(result.id), status: result.status,
        updatedAt: result.updatedAt, stores: result.stores };
    } catch (error) {
      assert.ok(error instanceof RangeError);
      return { kind: error.message };
    }
  };
  let base = 20n;
  let unknownCalls = 0;
  for (let step = 0; step < 500; step += 1) {
    // Only this side is asked about ids it cannot find, mostly far ahead of the shared time.
    const ahead = base + BigInt(pick(200));
    const foreign = owners.findIndex(owner => owner !== BOB);
    assert.equal(noisy.jobs.run(MISSING, ahead), null);
    assert.equal(noisy.jobs.bundle(ALICE, MISSING, ahead), null);
    if (foreign >= 0) assert.equal(noisy.jobs.bundle(BOB, noisy.ids[foreign]!, ahead), null);
    unknownCalls += foreign >= 0 ? 3 : 2;

    // One call in five comes in with a time before the last one.
    const now = pick(5) === 0 ? base - 1n - BigInt(pick(3)) : base += BigInt(pick(4));
    const subject = pick(2) === 0 ? ALICE : BOB;
    const kind: PrivacyRequestKind = step > 400 && pick(20) === 0 ? "delete" : "export";
    // Recent requests only, because an older bundle has always expired.
    const target = owners.length - 1 - pick(Math.min(Math.max(owners.length, 1), 3));
    const action = owners.length === 0 ? 0 : pick(3);
    const act = (side: Side) => answer(side, jobs => action === 0 ? jobs.create(subject, kind, now)
      : action === 1 ? jobs.run(side.ids[target]!, now) : jobs.bundle(owners[target]!, side.ids[target]!, now));
    const expected = act(quiet);
    assert.deepEqual(act(noisy), expected, `step ${step}`);
    if (quiet.ids.length > owners.length) owners.push(subject);
    seen.set(expected.kind, (seen.get(expected.kind) ?? 0) + 1);
  }
  assert.ok(unknownCalls > 1000);
  // The history covers served bundles, expired or absent ones, records and refused times.
  assert.deepEqual([...seen.keys()].sort(), ["bundle", "null", "privacy clock unavailable", "record"]);
  for (const [kind, count] of seen) assert.ok(count >= 20, `${kind}: ${count}`);
});

test("clock: outside the test profile an unknown id is refused before it is looked up", () => {
  const source = `
    import { PrivacyRequests } from ${JSON.stringify(new URL("../src/index.js", import.meta.url).href)};
    const jobs = new PrivacyRequests({ synthetic: true, adapters: [], retention: {} });
    const codes = [];
    for (const now of [10n, -1n]) {
      for (const call of [() => jobs.run("missing-request", now), () => jobs.bundle("synthetic-alice", "missing-request", now)]) {
        try { codes.push({ answer: call() }); } catch (error) { codes.push(error.code); }
      }
    }
    process.stdout.write(JSON.stringify(codes));`;
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", source],
    { env: { BARK_FRONTIER_PROFILE: "devnet" }, encoding: "utf8" });
  assert.equal(child.status, 0, child.stderr);
  assert.deepEqual(JSON.parse(child.stdout), Array(4).fill("compliance-pending"));
});

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, test } from "node:test";
import {
  PRIVACY_STORES, PrivacyRequests, PrivacyTombstones, SyntheticPrivacyStore,
} from "../src/index.js";
import type {
  PrivacyExportRow, PrivacyJsonScalar, PrivacyRequestRecord, PrivacyStoreId, PrivacyStorePort,
} from "../src/index.js";

// All subjects, data, stores, clocks and configured windows in these tests are
// fictitious; they exercise a synthetic reference, not a legal schedule.
const alice = "synthetic-alice";
const bob = "synthetic-bob";

function config(seconds = 5n): Record<string, bigint | "unresolved"> {
  return Object.fromEntries(PRIVACY_STORES.map(def => [def.retentionKey, seconds]));
}
function fixtureRow(): PrivacyExportRow {
  return { fields: [
    { name: "id", subject: alice, disclosure: "subject-only", value: "alice-fixture" },
    { name: "id", subject: bob, disclosure: "subject-only", value: "bob-fixture" },
    { name: "memo", subject: alice, disclosure: "withhold", value: "shared-memo-fixture" },
    { name: "unitCount", subject: alice, disclosure: "subject-only", value: 9007199254741001n },
    { name: "verified", subject: alice, disclosure: "subject-only", value: null },
    { name: "sample", subject: alice, disclosure: "subject-only", value: false },
  ] };
}
function store(id: PrivacyStoreId): SyntheticPrivacyStore {
  const data = new SyntheticPrivacyStore(id);
  data.setFacts(alice, { triggerAt: 10n, hold: false });
  data.setFacts(bob, { triggerAt: 10n, hold: false });
  data.append(fixtureRow());
  return data;
}
function allStores(): SyntheticPrivacyStore[] {
  return PRIVACY_STORES.filter(def => def.id !== "privacy-requests").map(def => store(def.id));
}
function service(adapters: readonly PrivacyStorePort[], retention = config()): PrivacyRequests {
  return new PrivacyRequests({ synthetic: true, adapters, retention });
}
function digest(data: unknown): string {
  return createHash("sha256").update(JSON.stringify(data), "utf8").digest("hex");
}

test("incomplete inventory never publishes a partial export", () => {
  const jobs = service([store("search")]);
  const requested = jobs.create(alice, "export", 20n);
  assert.equal(requested.status, "pending");
  const result = jobs.run(requested.id, 21n)!;
  assert.equal(result.status, "review-required");
  assert.equal(result.stores.length, PRIVACY_STORES.length);
  assert.equal(result.stores.find(s => s.storeId === "search")!.status, "exported");
  assert.deepEqual(result.stores.find(s => s.storeId === "ledger"), {
    storeId: "ledger", status: "unavailable", reason: "store-unavailable",
  });
  assert.equal(jobs.bundle(alice, requested.id, 21n), null);
});

test("full synthetic export has scoped rows and recomputable hashes", () => {
  const adapters = allStores();
  const jobs = service(adapters);
  const foreign = jobs.create(bob, "export", 20n);
  const request = jobs.create(alice, "export", 20n);
  const result = jobs.run(request.id, 21n)!;
  assert.equal(result.status, "complete");
  assert.equal(result.stores.length, PRIVACY_STORES.length);
  assert.ok(result.stores.every(s => s.status === "exported"));
  const bundle = jobs.bundle(alice, request.id, 22n)!;
  assert.equal(bundle.synthetic, true);
  assert.equal(bundle.schemaVersion, 1);
  assert.equal(bundle.manifest.requestId, request.id);
  assert.equal(bundle.manifest.createdAt, "21");
  assert.equal(bundle.manifest.expiresAt, "26");
  assert.equal(bundle.manifestSha256, digest(bundle.manifest));
  assert.equal(bundle.stores.length, PRIVACY_STORES.length);
  for (const entry of bundle.manifest.stores) {
    const data = bundle.stores.find(s => s.storeId === entry.storeId)!;
    assert.equal(entry.sha256, digest(data.rows));
    assert.equal(entry.rowCount, data.rows.length);
    if (entry.storeId !== "privacy-requests") {
      assert.deepEqual(data.rows, [{
        id: "alice-fixture", sample: false, unitCount: "9007199254741001", verified: null,
      }]);
    }
  }
  const json = JSON.stringify(bundle);
  assert.ok(!json.includes("bob-fixture"));
  assert.ok(!json.includes("shared-memo-fixture"));
  assert.ok(!json.includes(bob));
  assert.ok(!json.includes(foreign.id));
  assert.ok(json.includes(request.id));
  assert.deepEqual(JSON.parse(json), bundle);
  assert.ok(Object.isFrozen(bundle));
  assert.ok(Object.isFrozen(bundle.manifest.stores));
  assert.ok(Object.isFrozen(bundle.stores[0].rows[0]));
});

test("wrong subject cannot read record or bundle", () => {
  const jobs = service(allStores());
  const own = jobs.create(alice, "export", 20n);
  assert.equal(jobs.create(alice, "export", 20n).id, own.id);
  assert.notEqual(jobs.create(bob, "export", 20n).id, own.id);
  assert.equal(jobs.get(bob, own.id), null);
  assert.equal(jobs.getAdmin(own.id)?.id, own.id);
  assert.equal(jobs.run("missing-request", 20n), null);
  assert.equal(jobs.run(own.id, 21n)!.status, "complete");
  assert.equal(jobs.bundle(bob, own.id, 21n), null);
  assert.ok(jobs.bundle(alice, own.id, 21n));
  assert.notEqual(jobs.create(alice, "export", 21n).id, own.id);
  assert.equal(jobs.get(alice, own.id)?.status, "complete");
});

test("export retention expiry is exclusive and cannot roll back", () => {
  const jobs = service(allStores(), config(9n));
  const request = jobs.create(alice, "export", 20n);
  jobs.run(request.id, 20n);
  assert.ok(jobs.bundle(alice, request.id, 28n));
  assert.equal(jobs.bundle(alice, request.id, 29n), null);
  assert.equal(jobs.bundle(alice, request.id, 28n), null);
  assert.throws(() => jobs.run(request.id, 28n), /clock unavailable/);
  assert.equal(jobs.bundle(alice, request.id, 30n), null);
});

test("unknown or zero export lifetime cannot report a ready bundle", () => {
  for (const duration of ["unresolved", 0n, -1n] as const) {
    const retention = { ...config(), "retention.privacy-requests.seconds": duration };
    const jobs = service(allStores(), retention);
    const req = jobs.create(alice, "export", 20n);
    assert.equal(jobs.run(req.id, 20n)?.status, "review-required");
    assert.equal(jobs.bundle(alice, req.id, 20n), null);
  }
});

test("invalid scoped fields deny the entire bundle", () => {
  for (const row of [
    { fields: [{ name: "nested", subject: alice, disclosure: "subject-only",
      value: { arbitrary: "payload" } }] },
    { fields: [{ name: "duplicate", subject: alice, disclosure: "subject-only", value: 1 },
      { name: "duplicate", subject: alice, disclosure: "subject-only", value: 2 }] },
    { fields: [{ name: "_invalid", subject: alice, disclosure: "subject-only", value: 1 }] },
    { fields: [{ name: "unsafeNumeric", subject: alice, disclosure: "subject-only", value: Infinity }] },
  ] as unknown as PrivacyExportRow[]) {
    const data = allStores();
    const adapter = data.find(s => s.id === "search")!;
    adapter.exportRows = () => [row];
    const jobs = service(data);
    const req = jobs.create(alice, "export", 20n);
    const result = jobs.run(req.id, 20n)!;
    assert.equal(result.status, "review-required");
    assert.deepEqual(result.stores.find(s => s.storeId === "search"), {
      storeId: "search", status: "unavailable", reason: "adapter-failed",
    });
    assert.equal(jobs.bundle(alice, req.id, 20n), null);
  }
});

test("all configured retention still preserves review-only stores", () => {
  const data = allStores();
  const jobs = service(data);
  const req = jobs.create(alice, "delete", 20n);
  const result = jobs.run(req.id, 20n)!;
  assert.equal(result.status, "review-required");
  for (const def of PRIVACY_STORES) {
    const state = result.stores.find(s => s.storeId === def.id)!;
    const adapter = data.find(s => s.id === def.id);
    if (def.disposition === "review-required") {
      assert.equal(state.status, "review-required");
      if (adapter) {
        assert.deepEqual(adapter.tombstoneSnapshot(), []);
        assert.ok(adapter.exportRows(alice).length > 0);
      }
    } else {
      assert.equal(state.status, def.disposition === "purge" ? "purged" : "retained-pseudonymous");
      assert.deepEqual(adapter!.tombstoneSnapshot(), [alice]);
      assert.deepEqual(adapter!.exportRows(alice), []);
      assert.ok(adapter!.exportRows(bob).length > 0);
    }
  }
  assert.equal(jobs.create(alice, "delete", 20n).id, req.id);
  assert.equal(jobs.get(alice, req.id)?.subject, alice);
});

test("missing duration or trigger does not tombstone", () => {
  for (const [duration, triggerAt, hold, expected] of [
    ["unresolved", 10n, false, "retention-unresolved"],
    [-1n, 10n, false, "retention-unresolved"],
    [5n, null, false, "trigger-unknown"],
    [5n, 21n, false, "trigger-unknown"],
    [5n, 10n, "unknown", "hold-unknown"],
    [5n, 10n, true, "legal-hold"],
    [11n, 10n, false, "retention-window"],
  ] as const) {
    const data = store("search");
    data.setFacts(alice, { triggerAt, hold });
    const jobs = service([data], { "retention.search.seconds": duration });
    const req = jobs.create(alice, "delete", 20n);
    const state = jobs.run(req.id, 20n)!.stores.find(s => s.storeId === "search")!;
    assert.deepEqual(state, { storeId: "search", status: "review-required", reason: expected });
    assert.deepEqual(data.tombstoneSnapshot(), []);
    assert.ok(data.exportRows(alice).length > 0);
  }
});

test("retention boundary and hold release use fresh facts", () => {
  const data = store("search");
  const jobs = service([data], { "retention.search.seconds": 5n });
  const req = jobs.create(alice, "delete", 10n);
  const stateAt = (now: bigint) => jobs.run(req.id, now)!.stores.find(s => s.storeId === "search");
  assert.equal(stateAt(14n)?.reason, "retention-window");
  data.setFacts(alice, { triggerAt: 10n, hold: true });
  assert.equal(stateAt(15n)?.reason, "legal-hold");
  assert.deepEqual(data.tombstoneSnapshot(), []);
  data.setFacts(alice, { triggerAt: 10n, hold: false });
  assert.equal(stateAt(15n)?.status, "purged");
  assert.deepEqual(data.tombstoneSnapshot(), [alice]);
  assert.deepEqual(data.exportRows(alice), []);
  assert.equal(stateAt(16n)?.status, "purged");
});

test("append-only history is not rewritten when the sidecar is detached", () => {
  for (const id of ["ledger", "social-moderation", "telemetry", "server-idempotency"] as const) {
    const data = store(id);
    const previous = data.retainedHistory();
    assert.equal(previous.length, 1);
    assert.equal(previous[0].kind, "record");
    const priorJson = JSON.stringify(previous);
    assert.ok(!priorJson.includes(alice) && !priorJson.includes(bob));
    const jobs = service([data]);
    const req = jobs.create(alice, "delete", 20n);
    const deleted = jobs.run(req.id, 20n)!;
    assert.deepEqual(deleted.stores.find(s => s.storeId === id), {
      storeId: id, status: "retained-pseudonymous", reason: "history-required",
    });
    const history = data.retainedHistory();
    assert.deepEqual(history.slice(0, previous.length), previous);
    assert.equal(history.length, 2);
    assert.equal(history[1].kind, "retained");
    if (history[0].kind !== "record" || history[1].kind !== "retained") assert.fail();
    assert.ok(history[0].subjectRefs.includes(history[1].subjectRef));
    assert.equal(history[1].reason, "history-required");
    assert.ok(!JSON.stringify(history).includes(alice));
    assert.deepEqual(data.exportRows(alice), []);
    assert.ok(data.exportRows(bob).length > 0);
    assert.deepEqual(jobs.run(req.id, 21n)?.stores, deleted.stores);
    assert.deepEqual(data.retainedHistory(), history);
  }
});

test("failed purge remains tombstoned, retry preserves prior receipts", () => {
  const data = store("search");
  const other = store("alerts");
  let purges = 0;
  let otherPurges = 0;
  const purge = data.purge.bind(data);
  const otherPurge = other.purge.bind(other);
  data.purge = subject => {
    purges++;
    assert.ok(data.tombstoneSnapshot().includes(subject));
    if (purges === 1) throw new Error("synthetic private exception");
    purge(subject);
  };
  other.purge = subject => { otherPurges++; otherPurge(subject); };
  const jobs = service([data, other]);
  const req = jobs.create(alice, "delete", 20n);
  const result1 = jobs.run(req.id, 20n)!;
  assert.deepEqual(result1.stores.find(s => s.storeId === "search"), {
    storeId: "search", status: "tombstoned", reason: "adapter-failed",
  });
  assert.ok(!JSON.stringify(result1.stores).includes("synthetic private exception"));
  assert.deepEqual(data.exportRows(alice), []);
  data.setFacts(alice, { triggerAt: 10n, hold: true });
  const result2 = jobs.run(req.id, 21n)!;
  assert.deepEqual(result2.stores.find(s => s.storeId === "search"), {
    storeId: "search", status: "tombstoned", reason: "legal-hold",
  });
  assert.equal(purges, 1);
  data.setFacts(alice, { triggerAt: 10n, hold: false });
  assert.equal(jobs.run(req.id, 22n)?.stores.find(s => s.storeId === "search")?.status, "purged");
  assert.equal(purges, 2);
  assert.equal(otherPurges, 1);
});

test("delete request withdraws exports and prevents re-export", () => {
  const adapters = allStores();
  const jobs = service(adapters);
  const own = jobs.create(alice, "export", 20n);
  const foreign = jobs.create(bob, "export", 20n);
  jobs.run(own.id, 20n);
  jobs.run(foreign.id, 20n);
  assert.ok(jobs.bundle(alice, own.id, 20n));
  assert.ok(jobs.bundle(bob, foreign.id, 20n));
  const deletion = jobs.create(alice, "delete", 20n);
  assert.equal(jobs.bundle(alice, own.id, 20n), null);
  const fresh = jobs.create(alice, "export", 20n);
  assert.equal(jobs.run(fresh.id, 20n)?.status, "review-required");
  assert.ok(jobs.get(alice, fresh.id)?.stores.every(s => s.reason === "deletion-requested"));
  assert.equal(jobs.bundle(alice, fresh.id, 20n), null);
  jobs.run(deletion.id, 20n);
  assert.equal(jobs.run(fresh.id, 21n)?.status, "review-required");
  assert.equal(jobs.bundle(alice, fresh.id, 21n), null);
  assert.ok(jobs.bundle(bob, foreign.id, 21n));
});

test("tombstone replay suppresses late synthetic rows", () => {
  const data = store("search");
  data.tombstone(alice);
  data.purge(alice);
  const snapshot = data.tombstoneSnapshot();
  const restored = new SyntheticPrivacyStore("search", new PrivacyTombstones(snapshot));
  restored.append(fixtureRow());
  assert.deepEqual(restored.exportRows(alice), []);
  assert.ok(restored.exportRows(bob).length > 0);
  assert.ok(restored.exportRows(bob)[0].fields.every(field => field.subject === bob));
});

test("adapter inventory and config cannot redefine the denominator", () => {
  const data = store("search");
  assert.throws(() => service([data, data]), /invalid privacy adapter inventory/);
  assert.throws(() => service([{ ...data, id: "not-registered" } as PrivacyStorePort]),
    /invalid privacy adapter inventory/);
  assert.throws(() => service([{ ...data, synthetic: false } as unknown as PrivacyStorePort]),
    /invalid privacy adapter inventory/);
  const retention = { "retention.search.seconds": "unresolved" as bigint | "unresolved" };
  const jobs = service([data], retention);
  retention["retention.search.seconds"] = 0n;
  const req = jobs.create(alice, "delete", 20n);
  assert.equal(jobs.run(req.id, 20n)?.stores.find(s => s.storeId === "search")?.reason,
    "retention-unresolved");
  assert.deepEqual(data.tombstoneSnapshot(), []);
});

test("non-synthetic service and unavailable clock deny", () => {
  assert.throws(() => new PrivacyRequests({
    synthetic: false as unknown as true, adapters: [], retention: {},
  }), /synthetic privacy service only/);
  const data = store("search");
  const jobs = service([data]);
  assert.throws(() => jobs.create(alice, "delete", -1n), /clock unavailable/);
  assert.throws(() => jobs.create(alice, "delete", 20 as unknown as bigint), /clock unavailable/);
  const req = jobs.create(alice, "delete", 20n);
  assert.throws(() => jobs.run(req.id, 19n), /clock unavailable/);
  assert.deepEqual(data.tombstoneSnapshot(), []);
});

/** One subject-only row for alice. */
function aliceRow(values: Readonly<Record<string, PrivacyJsonScalar>>): PrivacyExportRow {
  return { fields: Object.entries(values).map(([name, value]) =>
    ({ name, value, subject: alice, disclosure: "subject-only" as const })) };
}

/** Exports alice's search rows through the whole service. */
function searchExport(rows: readonly PrivacyExportRow[]) {
  const adapters = allStores();
  adapters.find(s => s.id === "search")!.exportRows = () => rows;
  const jobs = service(adapters);
  const request = jobs.create(alice, "export", 20n);
  assert.equal(jobs.run(request.id, 20n)?.status, "complete");
  const bundle = jobs.bundle(alice, request.id, 20n)!;
  return {
    rows: bundle.stores.find(s => s.storeId === "search")!.rows,
    sha256: bundle.manifest.stores.find(s => s.storeId === "search")!.sha256,
  };
}

/** Seeded generator: every run makes the same choices. */
function lcg(seed: number): (below: number) => number {
  let state = seed >>> 0;
  return below => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor(state / 2 ** 32 * below);
  };
}

describe("export row order", () => {
  // Rows sort by their serialized text, by UTF-16 code unit. The comments name
  // the neighbours that another plausible order would swap.
  const ordered: readonly (readonly [Readonly<Record<string, PrivacyJsonScalar>>, string])[] = [
    [{ a: "\u{1f415}" }, '{"a":"\u{1f415}"}'], // a surrogate pair: last of these two by code point
    [{ a: "\uff5e" }, '{"a":"\uff5e"}'],
    [{ a: 10 }, '{"a":10}'], // numbers compare as text
    [{ a: 9 }, '{"a":9}'],
    [{ a: null }, '{"a":null}'],
    [{ b: "Z" }, '{"b":"Z"}'],
    [{ b: "\n" }, '{"b":"\\n"}'], // compared as its escape, so between "Z" and "a"
    [{ b: "a" }, '{"b":"a"}'],
    [{ id: "a!" }, '{"id":"a!"}'], // "!" sorts before the quote that closes "a"
    [{ id: "a", kind: 1 }, '{"id":"a","kind":1}'],
    [{ id: "a", kind: 1 }, '{"id":"a","kind":1}'], // an exact duplicate is kept
    [{ id: "a" }, '{"id":"a"}'], // the comma of a longer row sorts before "}"
    [{ id: "z" }, '{"id":"z"}'],
    [{ id: "\u00e9" }, '{"id":"\u00e9"}'], // a locale order puts this before "z"
  ];
  const texts = ordered.map(([, text]) => text);

  test("rows come out in one exact order for any store order", () => {
    const next = lcg(1);
    const rows = ordered.map(([row]) => row);
    const inputs = [rows, [...rows].reverse()];
    for (let round = 0; round < 20; round++) {
      const shuffled = [...rows];
      for (let i = shuffled.length - 1; i > 0; i--) {
        const j = next(i + 1);
        [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
      }
      inputs.push(shuffled);
    }
    for (const input of inputs) {
      const result = searchExport(input.map(aliceRow));
      assert.deepEqual(result.rows.map(row => JSON.stringify(row)), texts);
      assert.equal(result.sha256, createHash("sha256").update(`[${texts.join(",")}]`, "utf8").digest("hex"));
      assert.ok(Object.isFrozen(result.rows) && result.rows.every(row => Object.isFrozen(row)));
    }
  });

  test("no rows and one row need no comparison", () => {
    assert.deepEqual(searchExport([]).rows, []);
    assert.deepEqual(searchExport([aliceRow({ id: "only" })]).rows, [{ id: "only" }]);
  });

  test("each row is serialized once for sorting", t => {
    const size = 200;
    const input = Array.from({ length: size }, (_, i) => aliceRow({ id: String(size - i).padStart(3, "0") }));
    const spy = t.mock.method(JSON, "stringify");
    const { rows } = searchExport(input);
    const calls = spy.mock.calls.map(call => call.arguments[0] as unknown);
    spy.mock.restore();
    assert.equal(rows.length, size);
    const counts = new Map<unknown, number>(rows.map(row => [row, 0]));
    for (const value of calls) {
      const count = counts.get(value);
      if (count !== undefined) counts.set(value, count + 1);
    }
    assert.deepEqual([...new Set(counts.values())], [1]);
  });
});

describe("request index by subject", () => {
  /** The rule before the index: scan every record and keep the subject's own. */
  function scannedRows(records: Iterable<PrivacyRequestRecord>, subject: string) {
    const rows = [...records].filter(record => record.subject === subject).flatMap(record => [
      { createdAt: String(record.createdAt), kind: record.kind, requestId: record.id,
        status: record.status, updatedAt: String(record.updatedAt) },
      ...record.stores.map(s => ({ ...(s.reason === undefined ? {} : { reason: s.reason }),
        requestId: record.id, status: s.status, storeId: s.storeId })),
    ]);
    return rows.map(row => JSON.stringify(row)).sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
  }

  test("own rows match a full scan after inserts, updates and deletions", () => {
    // Names that would hit a prototype if the index were a plain object, and
    // one that is a prefix of another.
    const subjects = [alice, `${alice}-2`, bob, "__proto__", "constructor"];
    const adapters = allStores();
    const search = adapters.find(s => s.id === "search")!;
    let searchFails = false;
    search.exportRows = () => {
      if (searchFails) throw new Error("synthetic outage");
      return [];
    };
    const jobs = service(adapters, config(1000n));
    const model = new Map<string, PrivacyRequestRecord>();
    const deleted = new Set<string>();
    const live = new Map<string, string>(); // bundle id -> subject
    const next = lcg(7);
    let compared = 0;
    let withUpdates = 0;
    let withdrawn = 0;
    for (let step = 0; step < 400; step++) {
      const now = BigInt(20 + step);
      const subject = subjects[next(subjects.length)];
      // Late and rare, so every subject first collects a history.
      if (step >= 200 && deleted.size < 3 && next(20) === 0) {
        const request = jobs.create(subject, "delete", now);
        model.set(request.id, request);
        deleted.add(subject);
        for (const [id, owner] of live) {
          assert.equal(jobs.bundle(owner, id, now) === null, owner === subject);
          if (owner === subject) { live.delete(id); withdrawn++; }
        }
        model.set(request.id, jobs.run(request.id, now)!);
        continue;
      }
      searchFails = next(3) === 0;
      const request = jobs.create(subject, "export", now);
      model.set(request.id, request);
      const wanted = scannedRows(model.values(), subject);
      const result = jobs.run(request.id, now)!;
      model.set(request.id, result);
      const bundle = jobs.bundle(subject, request.id, now);
      assert.equal(result.status, searchFails || deleted.has(subject) ? "review-required" : "complete");
      assert.equal(bundle !== null, result.status === "complete");
      if (bundle === null) continue;
      live.set(request.id, subject);
      const own = bundle.stores.find(s => s.storeId === "privacy-requests")!.rows;
      assert.deepEqual(own.map(row => JSON.stringify(row)), wanted);
      compared++;
      if (wanted.some(row => row.includes("adapter-failed"))) withUpdates++;
    }
    assert.equal(deleted.size, 3);
    assert.ok(compared > 100, `compared ${compared}`);
    assert.ok(withUpdates > 10, `withUpdates ${withUpdates}`);
    assert.ok(withdrawn > 3, `withdrawn ${withdrawn}`);
    // Every subject, deleted or not, still reads only its own records.
    for (const record of model.values()) {
      for (const subject of subjects) {
        assert.deepEqual(jobs.get(subject, record.id), subject === record.subject ? record : null);
      }
    }
  });

  test("a deletion request withdraws all live bundles of that subject alone", () => {
    const jobs = service(allStores());
    const exported = (subject: string) => {
      const request = jobs.create(subject, "export", 20n);
      assert.equal(jobs.run(request.id, 20n)?.status, "complete");
      return request.id;
    };
    const own = [exported(alice), exported(alice), exported(alice)];
    const foreign = [exported(bob), exported(bob)];
    assert.equal(new Set([...own, ...foreign]).size, 5);
    assert.ok(own.every(id => jobs.bundle(alice, id, 20n) !== null));
    jobs.create(alice, "delete", 20n);
    assert.ok(own.every(id => jobs.bundle(alice, id, 20n) === null));
    assert.ok(foreign.every(id => jobs.bundle(bob, id, 20n) !== null));
  });

  /** Counts the records of other subjects that any Map hands out during `work`. */
  function foreignReads(subject: string, work: () => void): number {
    let reads = 0;
    const see = (value: unknown) => {
      const record = value as Partial<PrivacyRequestRecord> | null | undefined;
      if (typeof record === "object" && typeof record?.subject === "string" &&
          record.kind !== undefined && record.subject !== subject) reads++;
    };
    const proto = Map.prototype;
    const { get, values, entries, forEach } = proto;
    const iterator = proto[Symbol.iterator];
    function* seen<T>(items: Iterable<T>, pick: (item: T) => unknown) {
      for (const item of items) { see(pick(item)); yield item; }
    }
    proto.get = function (key) { const value: unknown = get.call(this, key); see(value); return value; };
    proto.values = function (this: Map<unknown, unknown>) { return seen(values.call(this), v => v); } as typeof values;
    proto.entries = function (this: Map<unknown, unknown>) { return seen(entries.call(this), e => e[1]); } as typeof entries;
    proto[Symbol.iterator] = function (this: Map<unknown, unknown>) {
      return seen(iterator.call(this) as Iterable<[unknown, unknown]>, e => e[1]);
    } as typeof iterator;
    proto.forEach = function (visit, self) {
      forEach.call(this, (value, key, map) => { see(value); visit.call(self, value, key, map); });
    };
    try {
      work();
    } finally {
      Object.assign(proto, { get, values, entries, forEach });
      proto[Symbol.iterator] = iterator;
    }
    return reads;
  }

  test("export and deletion never read the records of other subjects", () => {
    const jobs = service(allStores());
    const others = Array.from({ length: 50 }, (_, i) => jobs.create(`synthetic-other-${i}`, "export", 20n));
    for (const { id } of others) assert.equal(jobs.run(id, 20n)?.status, "complete");
    // The counter does see a scan, through every way to read a Map.
    const control = new Map(others.map(record => [record.id, record]));
    assert.equal(foreignReads(alice, () => {
      control.get(others[0].id);
      control.forEach(() => {});
      for (const scan of [control, control.values(), control.entries()]) {
        for (const item of scan) assert.ok(item);
      }
    }), 201);

    let bundle: unknown;
    assert.equal(foreignReads(alice, () => {
      const request = jobs.create(alice, "export", 20n);
      jobs.run(request.id, 20n);
      bundle = jobs.bundle(alice, request.id, 20n);
    }), 0);
    assert.ok(bundle);
    let deletion: PrivacyRequestRecord | null = null;
    assert.equal(foreignReads(alice, () => {
      deletion = jobs.run(jobs.create(alice, "delete", 20n).id, 20n);
    }), 0);
    assert.ok(deletion!.stores.some(s => s.status === "purged"));
    assert.ok(others.every(({ id, subject }) => jobs.bundle(subject, id, 20n) !== null));
  });
});

test.todo("TODO(frontier: F14): approve and qualify real retention, rights and erasure adapters (Q05/Q08)");

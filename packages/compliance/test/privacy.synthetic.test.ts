import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import {
  PRIVACY_STORES, PrivacyRequests, PrivacyTombstones, SyntheticPrivacyStore,
} from "../src/index.js";
import type {
  PrivacyExportRow, PrivacyStoreId, PrivacyStorePort,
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

test.todo("TODO(frontier: F14): approve and qualify real retention, rights and erasure adapters (Q05/Q08)");

import assert from "node:assert/strict";
import { test } from "node:test";
import { CompliancePendingError, PRIVACY_STORES, PrivacyRequests } from "../src/index.js";
import type {
  PrivacyExportRow, PrivacyRequestRecord, PrivacyStoreDefinition, PrivacyStoreId,
  PrivacyStoreOutcome, PrivacyStorePort,
} from "../src/index.js";

// Every subject, adapter, clock and retention window here is fictitious.
// The adapters only count calls. None of them shows that data was erased.

const ALICE = "synthetic-alice";
const BOB = "synthetic-bob";

type Step = "retentionFacts" | "tombstone" | "purge" | "pseudonymize";

/** An adapter that logs each call, then runs whatever `on` holds for it. */
interface Probe extends PrivacyStorePort {
  readonly id: PrivacyStoreId;
  hold: boolean;
  /** Every step that was entered, including one that then threw. */
  readonly calls: Step[];
  /** Every reference that was sent, including one whose call then threw. */
  readonly refs: string[];
  readonly on: Partial<Record<Step, () => void>>;
}

function probe(id: PrivacyStoreId): Probe {
  const enter = (step: Step) => {
    made.calls.push(step);
    made.on[step]?.();
  };
  const made: Probe = {
    id, synthetic: true, hold: false, calls: [], refs: [], on: {},
    exportRows(subject): readonly PrivacyExportRow[] {
      return [{ fields: [{ name: "id", subject, disclosure: "subject-only", value: "row-of-" + subject }] }];
    },
    retentionFacts() { enter("retentionFacts"); return { triggerAt: 10n, hold: made.hold }; },
    tombstone() { enter("tombstone"); },
    purge() { enter("purge"); },
    pseudonymize(_subject, receiptRef) { made.refs.push(receiptRef); enter("pseudonymize"); },
  };
  return made;
}

function probes(): Probe[] {
  return PRIVACY_STORES.filter(def => def.id !== "privacy-requests").map(def => probe(def.id));
}

function pick(adapters: readonly Probe[], id: PrivacyStoreId): Probe {
  const found = adapters.find(adapter => adapter.id === id);
  assert.ok(found, id);
  return found;
}

function service(adapters: readonly PrivacyStorePort[]): PrivacyRequests {
  return new PrivacyRequests({ synthetic: true, adapters,
    retention: Object.fromEntries(PRIVACY_STORES.map(def => [def.retentionKey, 5n])) });
}

/** The stores a deletion changes, in the order it reaches them. */
const CHANGED = PRIVACY_STORES.filter(def => def.disposition !== "review-required");

function lastStep(def: PrivacyStoreDefinition): "purge" | "pseudonymize" {
  return def.disposition === "purge" ? "purge" : "pseudonymize";
}

/** What a run that passed this store reports when its adapter was ready. */
function settled(def: PrivacyStoreDefinition): PrivacyStoreOutcome {
  if (def.disposition === "purge") return { storeId: def.id, status: "purged" };
  if (def.disposition === "retain-history") {
    return { storeId: def.id, status: "retained-pseudonymous", reason: "history-required" };
  }
  return { storeId: def.id, status: "review-required",
    reason: def.id === "auth-keys" || def.id === "auth-bindings" ? "protected-store" : "retention-unresolved" };
}

function storesBefore(id: PrivacyStoreId): readonly PrivacyStoreDefinition[] {
  return PRIVACY_STORES.slice(0, PRIVACY_STORES.findIndex(def => def.id === id));
}

function outcomeOf(record: PrivacyRequestRecord | null, id: PrivacyStoreId): PrivacyStoreOutcome | undefined {
  assert.ok(record);
  return record.stores.find(store => store.storeId === id);
}

function savedAfterRefusal(jobs: PrivacyRequests, id: string, now: bigint): PrivacyRequestRecord {
  const saved = jobs.getAdmin(id);
  assert.ok(saved);
  assert.deepEqual([saved.status, saved.updatedAt], ["review-required", now]);
  assert.ok(Object.isFrozen(saved) && Object.isFrozen(saved.stores));
  return saved;
}

/** One run in which `store` refuses at `step`. That same error object must come back out. */
function interrupt(jobs: PrivacyRequests, id: string, now: bigint, store: Probe, step: Step): PrivacyRequestRecord {
  const refusal = new CompliancePendingError("privacy");
  store.on[step] = () => { throw refusal; };
  try {
    assert.throws(() => jobs.run(id, now), error => error === refusal);
  } finally {
    delete store.on[step];
  }
  return savedAfterRefusal(jobs, id, now);
}

/** One run in which `store` leaves the test profile at `step`. The worker's next check then refuses. */
function leaveProfileAt(jobs: PrivacyRequests, id: string, now: bigint, store: Probe,
  step: Step): PrivacyRequestRecord {
  const overrides = { BARK_FRONTIER_PROFILE: "devnet" };
  const before = Object.keys(overrides).map(name => [name, process.env[name]] as const);
  store.on[step] = () => { Object.assign(process.env, overrides); };
  try {
    assert.throws(() => jobs.run(id, now), { code: "compliance-pending", question: "Q05" });
  } finally {
    delete store.on[step];
    for (const [name, value] of before) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
  return savedAfterRefusal(jobs, id, now);
}

test("interrupted deletion: a finished history store is called once and sent one reference", () => {
  for (const step of ["retentionFacts", "tombstone", "purge"] as const) {
    const ledger = probe("ledger");
    const search = probe("search");
    const jobs = service([ledger, search]);
    const { id } = jobs.create(ALICE, "delete", 20n);
    const saved = interrupt(jobs, id, 20n, search, step);
    const receipt = { storeId: "ledger", status: "retained-pseudonymous", reason: "history-required" };
    assert.deepEqual(outcomeOf(saved, "ledger"), receipt, step);

    const retried = jobs.run(id, 21n);
    assert.deepEqual(outcomeOf(retried, "ledger"), receipt, step);
    assert.deepEqual(outcomeOf(retried, "search"), { storeId: "search", status: "purged" }, step);
    assert.deepEqual(ledger.calls, ["retentionFacts", "tombstone", "pseudonymize"], step);
    assert.equal(ledger.refs.length, 1, step);
  }
});

test("interrupted deletion: a purged store is purged once", () => {
  for (const step of ["retentionFacts", "tombstone", "pseudonymize"] as const) {
    const alerts = probe("alerts");
    const ledger = probe("ledger");
    const jobs = service([alerts, ledger]);
    const { id } = jobs.create(ALICE, "delete", 20n);
    const saved = interrupt(jobs, id, 20n, ledger, step);
    assert.deepEqual(outcomeOf(saved, "alerts"), { storeId: "alerts", status: "purged" }, step);
    const retried = jobs.run(id, 21n);
    assert.deepEqual(outcomeOf(retried, "alerts"), { storeId: "alerts", status: "purged" }, step);
    assert.equal(outcomeOf(retried, "ledger")?.status, "retained-pseudonymous", step);
    assert.deepEqual(alerts.calls, ["retentionFacts", "tombstone", "purge"], step);
  }
});

test("interrupted deletion: the request shows finished outcomes and no unreached store", () => {
  const adapters = probes();
  const jobs = service(adapters);
  const request = jobs.create(ALICE, "delete", 20n);
  assert.deepEqual([request.status, request.stores], ["pending", []]);
  const saved = interrupt(jobs, request.id, 22n, pick(adapters, "search"), "purge");

  assert.deepEqual(jobs.get(ALICE, request.id), {
    synthetic: true, id: request.id, subject: ALICE, kind: "delete", status: "review-required",
    createdAt: 20n, updatedAt: 22n,
    stores: [...storesBefore("search").map(settled), { storeId: "search", status: "tombstoned" }],
  });
  assert.equal(jobs.get(BOB, request.id), null);
  // Asking again returns the same request, with its progress.
  assert.equal(jobs.create(ALICE, "delete", 22n), saved);
  // The adapters after the interruption were not called at all.
  const reached = new Set(saved.stores.map(store => store.storeId));
  const unreached = adapters.filter(adapter => !reached.has(adapter.id));
  assert.ok(unreached.length > 0);
  assert.deepEqual(unreached.flatMap(adapter => adapter.calls), []);
});

test("interrupted deletion: a receipt interrupted twice keeps its reference and shows a tombstone", () => {
  const ledger = probe("ledger");
  const jobs = service([ledger]);
  const { id } = jobs.create(ALICE, "delete", 20n);
  for (const now of [20n, 21n]) {
    // No reason is given, because none of the known ones fits an interruption.
    assert.deepEqual(outcomeOf(interrupt(jobs, id, now, ledger, "pseudonymize"), "ledger"),
      { storeId: "ledger", status: "tombstoned" });
  }
  assert.equal(outcomeOf(jobs.run(id, 22n), "ledger")?.status, "retained-pseudonymous");
  jobs.run(id, 23n);
  assert.equal(ledger.refs.length, 3);
  assert.equal(new Set(ledger.refs).size, 1);
  assert.equal(ledger.calls.filter(step => step === "pseudonymize").length, 3);
});

test("interrupted deletion: a refusal right after the tombstone is saved as a tombstone", () => {
  for (const id of ["alerts", "ledger"] as const) {
    const store = probe(id);
    const jobs = service([store]);
    const request = jobs.create(ALICE, "delete", 20n);
    const saved = leaveProfileAt(jobs, request.id, 20n, store, "tombstone");
    assert.deepEqual(saved.stores.at(-1), { storeId: id, status: "tombstoned" });
    assert.deepEqual(store.calls, ["retentionFacts", "tombstone"]);
    assert.deepEqual(store.refs, []);
    jobs.run(request.id, 21n);
    assert.equal(store.calls.filter(step => step === "purge" || step === "pseudonymize").length, 1);
  }
});

test("interrupted deletion: without a written tombstone the store gets no outcome", () => {
  const cases = [
    { refuse: interrupt, step: "retentionFacts", calls: ["retentionFacts"] },
    // The effect threw, so nothing says that the tombstone was written.
    { refuse: interrupt, step: "tombstone", calls: ["retentionFacts", "tombstone"] },
    // The worker's own check refuses before it asks for a tombstone.
    { refuse: leaveProfileAt, step: "retentionFacts", calls: ["retentionFacts"] },
  ] as const;
  for (const { refuse, step, calls } of cases) {
    for (const storeId of ["search", "support"] as const) {
      const adapters = probes();
      const jobs = service(adapters);
      const { id } = jobs.create(ALICE, "delete", 20n);
      const store = pick(adapters, storeId);
      const saved = refuse(jobs, id, 20n, store, step);
      assert.equal(outcomeOf(saved, storeId), undefined, storeId);
      assert.deepEqual(saved.stores, storesBefore(storeId).map(settled), storeId);
      assert.deepEqual(store.calls, calls, storeId);
      assert.deepEqual(jobs.run(id, 21n)?.stores, PRIVACY_STORES.map(settled), storeId);
    }
  }
});

test("interrupted deletion: a tombstone from an earlier run stays, without its old reason", () => {
  for (const earlier of ["interrupted", "failed"] as const) {
    const search = probe("search");
    const jobs = service([search]);
    const { id } = jobs.create(ALICE, "delete", 20n);
    if (earlier === "interrupted") interrupt(jobs, id, 20n, search, "purge");
    else {
      search.on.purge = () => { throw new Error("synthetic adapter fault"); };
      assert.deepEqual(outcomeOf(jobs.run(id, 20n), "search"),
        { storeId: "search", status: "tombstoned", reason: "adapter-failed" });
      delete search.on.purge;
    }
    for (const step of ["retentionFacts", "tombstone"] as const) {
      assert.deepEqual(outcomeOf(interrupt(jobs, id, 21n, search, step), "search"),
        { storeId: "search", status: "tombstoned" }, earlier);
    }
    // A later hold is an ordinary answer again and brings its own reason.
    search.hold = true;
    assert.deepEqual(outcomeOf(jobs.run(id, 22n), "search"),
      { storeId: "search", status: "tombstoned", reason: "legal-hold" }, earlier);
    search.hold = false;
    assert.deepEqual(outcomeOf(jobs.run(id, 23n), "search"), { storeId: "search", status: "purged" }, earlier);
  }
});

test("interrupted deletion: a refused final check keeps every finished outcome", () => {
  const adapters = probes();
  const jobs = service(adapters);
  const { id } = jobs.create(ALICE, "delete", 20n);
  // No store after this one has an effect, so only the final check is left to refuse.
  const last = CHANGED.at(-1)!;
  const saved = leaveProfileAt(jobs, id, 20n, pick(adapters, last.id), lastStep(last));
  assert.deepEqual(saved.stores, PRIVACY_STORES.map(settled));

  const retried = jobs.run(id, 21n)!;
  assert.deepEqual([retried.status, retried.updatedAt], ["review-required", 21n]);
  assert.deepEqual(retried.stores, saved.stores);
  for (const def of CHANGED) {
    assert.deepEqual(pick(adapters, def.id).calls, ["retentionFacts", "tombstone", lastStep(def)], def.id);
  }
});

test("interrupted deletion: a receipt sent right before the final check is sent once", () => {
  const ledger = probe("ledger");
  const jobs = service([ledger]);
  const { id } = jobs.create(ALICE, "delete", 20n);
  const saved = leaveProfileAt(jobs, id, 20n, ledger, "pseudonymize");
  assert.equal(outcomeOf(saved, "ledger")?.status, "retained-pseudonymous");
  assert.equal(saved.stores.length, PRIVACY_STORES.length);
  assert.deepEqual(jobs.run(id, 21n)?.stores, saved.stores);
  assert.deepEqual(ledger.calls, ["retentionFacts", "tombstone", "pseudonymize"]);
  assert.equal(ledger.refs.length, 1);
});

test("interrupted deletion: earlier outcomes of unreached stores survive", () => {
  for (const [step, alertsAfter] of [
    ["purge", { storeId: "alerts", status: "tombstoned" }],
    // Without a tombstone, the interrupted store keeps its earlier outcome.
    ["tombstone", { storeId: "alerts", status: "review-required", reason: "legal-hold" }],
  ] as const) {
    const [alerts, ledger, search] = [probe("alerts"), probe("ledger"), probe("search")];
    const jobs = service([alerts, ledger, search]);
    const { id } = jobs.create(ALICE, "delete", 20n);
    alerts.hold = true;
    ledger.on.pseudonymize = () => { throw new Error("synthetic adapter fault"); };
    const first = jobs.run(id, 20n)!;
    assert.deepEqual(outcomeOf(first, "ledger"), { storeId: "ledger", status: "tombstoned", reason: "adapter-failed" });
    assert.deepEqual(outcomeOf(first, "search"), { storeId: "search", status: "purged" });

    alerts.hold = false;
    delete ledger.on.pseudonymize;
    const saved = interrupt(jobs, id, 21n, alerts, step);
    assert.deepEqual(saved.stores, first.stores.map(store => store.storeId === "alerts" ? alertsAfter : store));

    const finished = jobs.run(id, 22n);
    assert.equal(outcomeOf(finished, "alerts")?.status, "purged");
    assert.equal(outcomeOf(finished, "ledger")?.status, "retained-pseudonymous");
    assert.equal(search.calls.filter(name => name === "purge").length, 1);
    // The failed attempt and the one after the interruption send the same reference.
    assert.equal(ledger.refs.length, 2);
    assert.equal(new Set(ledger.refs).size, 1);
  }
});

test("interrupted deletion: two subjects interrupted in turn keep separate references", () => {
  const ledger = probe("ledger");
  const support = probe("support");
  const jobs = service([ledger, support]);
  const alice = jobs.create(ALICE, "delete", 20n).id;
  const bob = jobs.create(BOB, "delete", 20n).id;
  let now = 20n;
  for (const store of [ledger, ledger, support, support]) {
    for (const id of [alice, bob]) interrupt(jobs, id, now, store, "pseudonymize");
    now += 1n;
  }
  for (const id of [alice, bob]) {
    const finished = jobs.run(id, now);
    for (const store of [ledger, support]) {
      assert.equal(outcomeOf(finished, store.id)?.status, "retained-pseudonymous", store.id);
    }
  }
  assert.equal(new Set([...ledger.refs, ...support.refs]).size, 4);
  // The calls alternate, and each subject keeps its own reference.
  for (const { refs } of [ledger, support]) {
    const [a, b] = refs;
    assert.deepEqual(refs, [a, b, a, b, a, b]);
  }
});

test("interrupted deletion: exports opened before the deletion stay withdrawn", () => {
  const adapters = probes();
  const jobs = service(adapters);
  const built = jobs.create(ALICE, "export", 20n).id;
  const foreign = jobs.create(BOB, "export", 20n).id;
  for (const id of [built, foreign]) assert.equal(jobs.run(id, 20n)?.status, "complete");
  assert.ok(jobs.bundle(ALICE, built, 20n));
  const opened = jobs.create(ALICE, "export", 20n).id;
  assert.notEqual(opened, built);

  const deletion = jobs.create(ALICE, "delete", 21n).id;
  const withdrawn = (now: bigint) => {
    assert.equal(jobs.bundle(ALICE, built, now), null);
    assert.equal(jobs.run(built, now)?.status, "complete");
    assert.equal(jobs.bundle(ALICE, built, now), null);
    const refused = jobs.run(opened, now)!;
    assert.equal(refused.status, "review-required");
    assert.ok(refused.stores.every(store => store.reason === "deletion-requested"));
    assert.equal(jobs.bundle(ALICE, opened, now), null);
    // The other subject's export is untouched.
    assert.ok(jobs.bundle(BOB, foreign, now));
  };
  interrupt(jobs, deletion, 21n, pick(adapters, "search"), "purge");
  withdrawn(21n);
  leaveProfileAt(jobs, deletion, 22n, pick(adapters, "stream"), "purge");
  withdrawn(22n);
  jobs.run(deletion, 23n);
  withdrawn(23n);
});

test("interrupted deletion: at every store and step the retry repeats no finished effect", () => {
  for (const stopped of CHANGED) {
    for (const step of ["retentionFacts", "tombstone", lastStep(stopped)] as const) {
      const label = stopped.id + " " + step;
      const adapters = probes();
      const jobs = service(adapters);
      const { id } = jobs.create(ALICE, "delete", 20n);
      const written = step === lastStep(stopped);
      assert.deepEqual(interrupt(jobs, id, 20n, pick(adapters, stopped.id), step).stores, [
        ...storesBefore(stopped.id).map(settled),
        ...(written ? [{ storeId: stopped.id, status: "tombstoned" }] : []),
      ], label);
      assert.deepEqual(jobs.run(id, 21n)?.stores, PRIVACY_STORES.map(settled), label);
      for (const def of CHANGED) {
        const { calls, refs } = pick(adapters, def.id);
        const twice = written && def.id === stopped.id;
        assert.equal(calls.filter(name => name === lastStep(def)).length, twice ? 2 : 1, label + " " + def.id);
        assert.equal(new Set(refs).size, def.disposition === "retain-history" ? 1 : 0, label + " " + def.id);
      }
    }
  }
});

test("interrupted deletion: one request interrupted at each store still finishes", () => {
  const adapters = probes();
  const jobs = service(adapters);
  const { id } = jobs.create(ALICE, "delete", 20n);
  let now = 20n;
  for (const def of CHANGED) {
    const saved = interrupt(jobs, id, now++, pick(adapters, def.id), lastStep(def));
    assert.deepEqual(saved.stores,
      [...storesBefore(def.id).map(settled), { storeId: def.id, status: "tombstoned" }], def.id);
  }
  assert.deepEqual(jobs.run(id, now)?.stores, PRIVACY_STORES.map(settled));
  const refs = new Set<string>();
  for (const def of CHANGED) {
    const store = pick(adapters, def.id);
    // One pass from the interrupted run, one from the next.
    assert.deepEqual(store.calls, ["retentionFacts", "tombstone", lastStep(def),
      "retentionFacts", "tombstone", lastStep(def)], def.id);
    assert.equal(new Set(store.refs).size, def.disposition === "retain-history" ? 1 : 0, def.id);
    for (const ref of store.refs) refs.add(ref);
  }
  assert.equal(refs.size, CHANGED.filter(def => def.disposition === "retain-history").length);
});

test("interrupted deletion: a reference is dropped only after the matching outcome is saved", t => {
  const [ledger, support] = [probe("ledger"), probe("support")];
  const jobs = service([ledger, support]);
  const alice = jobs.create(ALICE, "delete", 20n).id;
  const bob = jobs.create(BOB, "delete", 20n).id;

  // During a run only the reference map stores text values, which is how it is recognized here.
  let kept: Map<unknown, unknown> | undefined;
  let current = alice;
  const drops: [PrivacyStoreId | undefined, string | undefined][] = [];
  const { set, delete: remove } = Map.prototype;
  t.mock.method(Map.prototype, "set", function (this: Map<unknown, unknown>, key: unknown, value: unknown) {
    if (typeof value === "string") kept = this;
    return set.call(this, key, value);
  });
  t.mock.method(Map.prototype, "delete", function (this: Map<unknown, unknown>, key: unknown) {
    if (this === kept && this.has(key)) {
      const ref = this.get(key) as string;
      const store = [ledger, support].find(adapter => adapter.refs.includes(ref));
      drops.push([store?.id, jobs.getAdmin(current)?.stores.find(saved => saved.storeId === store?.id)?.status]);
    }
    return remove.call(this, key);
  });

  // An interrupted store: the finished receipt goes, the interrupted one stays for the retry.
  interrupt(jobs, alice, 20n, support, "pseudonymize");
  assert.deepEqual(drops, [["ledger", "retained-pseudonymous"]]);
  assert.deepEqual([...kept!.values()], support.refs);
  // The final check.
  leaveProfileAt(jobs, alice, 21n, support, "pseudonymize");
  assert.deepEqual(drops.splice(0), [["ledger", "retained-pseudonymous"], ["support", "retained-pseudonymous"]]);
  assert.equal(kept!.size, 0);
  // A run that is not interrupted.
  current = bob;
  jobs.run(bob, 22n);
  assert.deepEqual(drops, [["ledger", "retained-pseudonymous"], ["support", "retained-pseudonymous"]]);
  assert.equal(kept!.size, 0);
  assert.equal(new Set([...ledger.refs, ...support.refs]).size, 4);
});

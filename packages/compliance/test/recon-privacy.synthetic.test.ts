import assert from "node:assert/strict";
import { test } from "node:test";
import { PrivacyRequests, PRIVACY_STORES, SyntheticPrivacyStore } from "../src/index.js";

test("Q05: direct worker refuses create, completed replay, run and bundle outside test", () => {
  const saved = process.env.BARK_FRONTIER_PROFILE;
  try {
    process.env.BARK_FRONTIER_PROFILE = "test";
    const adapters = PRIVACY_STORES.filter(store => store.id !== "privacy-requests")
      .map(store => new SyntheticPrivacyStore(store.id));
    const jobs = new PrivacyRequests({ synthetic: true, adapters,
      retention: Object.fromEntries(PRIVACY_STORES.map(store => [store.retentionKey, 100n])) });
    const subject = "synthetic-subject";
    const done = jobs.create(subject, "export", 10n);
    assert.equal(jobs.run(done.id, 11n)?.status, "complete");
    assert.ok(jobs.bundle(subject, done.id, 11n));
    const pending = jobs.create(subject, "delete", 12n);
    // Create a second retained bundle to test that even an already built bundle is refused.
    const other = jobs.create("synthetic-other", "export", 12n);
    assert.equal(jobs.run(other.id, 12n)?.status, "complete");
    for (const profile of ["localnet", "devnet", "production", "", "unknown"]) {
      process.env.BARK_FRONTIER_PROFILE = profile;
      const denied = { code: "compliance-pending", question: "Q05" };
      for (const kind of ["export", "delete"] as const) assert.throws(() => jobs.create(subject, kind, 13n), denied);
      assert.throws(() => jobs.disposeExpired(subject, { triggerAt: 1n, hold: false }, 900n), denied);
      assert.throws(() => jobs.run(done.id, 13n), denied);
      assert.throws(() => jobs.run(pending.id, 13n), denied);
      assert.throws(() => jobs.bundle("synthetic-other", other.id, 13n), denied);
      assert.equal(jobs.getAdmin(pending.id)?.status, "pending");
      assert.equal(jobs.get(subject, done.id)?.status, "complete");
    }
  } finally {
    if (saved === undefined) delete process.env.BARK_FRONTIER_PROFILE;
    else process.env.BARK_FRONTIER_PROFILE = saved;
  }
});

test("Q05: worker rechecks before purge after tombstone callback and preserves refusal", () => {
  const saved = process.env.BARK_FRONTIER_PROFILE;
  try {
    process.env.BARK_FRONTIER_PROFILE = "test";
    const subject = "synthetic-subject";
    const store = new SyntheticPrivacyStore("alerts");
    store.setFacts(subject, { triggerAt: 1n, hold: false });
    let purgeCalls = 0;
    const adapter = {
      synthetic: true as const,
      id: store.id,
      exportRows: store.exportRows.bind(store),
      retentionFacts: store.retentionFacts.bind(store),
      tombstone(id: string) { store.tombstone(id); process.env.BARK_FRONTIER_PROFILE = "devnet"; },
      purge(id: string) { purgeCalls++; store.purge(id); },
      pseudonymize: store.pseudonymize.bind(store),
    };
    const jobs = new PrivacyRequests({ synthetic: true, adapters: [adapter],
      retention: { "retention.alerts.seconds": 1n } });
    const job = jobs.create(subject, "delete", 10n);
    assert.throws(() => jobs.run(job.id, 11n), { code: "compliance-pending", question: "Q05" });
    assert.equal(purgeCalls, 0);
    assert.deepEqual(store.tombstoneSnapshot(), [subject]);
    assert.notEqual(jobs.getAdmin(job.id)?.status, "complete");
  } finally {
    if (saved === undefined) delete process.env.BARK_FRONTIER_PROFILE;
    else process.env.BARK_FRONTIER_PROFILE = saved;
  }
});

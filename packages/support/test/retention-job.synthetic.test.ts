import assert from "node:assert/strict";
import test from "node:test";
import { FrontierPendingError } from "@bark/frontier";
import { SyntheticRetentionWorkspace } from "../src/retention-job.js";

const socialPolicy = {
  store: "social-domain", fields: ["content", "authorId"], basis: "decision-needed: Q05",
  retain: "placeholder", periodSeconds: 30,
} as const;
const ledgerPolicy = {
  store: "ledger", fields: ["account"], basis: "decision-needed: Q05",
  retain: "decision-needed", periodSeconds: null,
} as const;
const config = { synthetic: true, version: 1, policies: [socialPolicy, ledgerPolicy] } as const;

function record(id: string, override: Readonly<Record<string, unknown>> = {}) {
  return { synthetic: true, id: "synthetic-" + id, store: "social-domain",
    triggerAt: 0, hold: false, scope: "exclusive", fields: { content: "fictional-" + id }, ...override };
}
function fixture() {
  const workspace = new SyntheticRetentionWorkspace(config, () => 30, ["social-domain", "ledger"]);
  const expired = record("expired");
  const fresh = record("fresh", { triggerAt: 1 });
  assert.equal(workspace.admit(expired), true);
  assert.equal(workspace.admit(fresh), true);
  workspace.makeExport("synthetic-mixed-export", [expired.id, fresh.id]);
  workspace.makeExport("synthetic-fresh-export", [fresh.id]);
  return { workspace, expired, fresh };
}

test("retention dry-run predicts cascade counts without mutating any synthetic read route", () => {
  const { workspace, expired, fresh } = fixture();
  const before = workspace.viewCounts();
  const report = workspace.run("dry-run");
  assert.equal(report.synthetic, true);
  assert.equal(report.mode, "dry-run");
  assert.equal(report.at, 30);
  assert.equal(report.counts.eligible, 1);
  assert.equal(report.counts.purged, 0);
  assert.equal(report.counts.examined, 2);
  assert.equal(report.counts.retained, 1); // would be retained after apply
  assert.deepEqual(report.cascade, { primary: 1, search: 1, notifications: 1, cache: 1, exportBundles: 1 });
  assert.deepEqual(workspace.viewCounts(), before);
  assert.deepEqual(workspace.read(expired.id), expired);
  assert.deepEqual(workspace.search("fictional-expired"), [expired]);
  assert.deepEqual(workspace.notifications(), [expired, fresh]);
  assert.deepEqual(workspace.readCache(expired.id), expired);
  assert.deepEqual(workspace.readExport("synthetic-mixed-export")?.records, [expired, fresh]);
  assert.deepEqual(workspace.auditLog(), [report]);
  assert.ok(Object.isFrozen(report));
  assert.ok(Object.isFrozen(report.stores));
  assert.ok(Object.isFrozen(report.stores[0].reasons));
  assert.ok(!JSON.stringify(workspace.auditLog()).includes("fictional-"));
  assert.ok(!JSON.stringify(workspace.auditLog()).includes("synthetic-expired"));
  assert.ok(!JSON.stringify(workspace.auditLog()).includes("synthetic-mixed-export"));
});

test("retention apply purges at inclusive deadline from independent primary, search, queue, cache and exports", () => {
  const { workspace, expired, fresh } = fixture();
  const dry = workspace.run("dry-run");
  const run = workspace.run("apply");
  assert.equal(run.counts.purged, 1);
  assert.deepEqual(run.cascade, dry.cascade);
  assert.equal(workspace.read(expired.id), undefined);
  assert.deepEqual(workspace.search("fictional-expired"), []);
  assert.deepEqual(workspace.notifications(), [fresh]);
  assert.equal(workspace.readCache(expired.id), undefined);
  assert.equal(workspace.readExport("synthetic-mixed-export"), undefined);
  assert.deepEqual(workspace.readExport("synthetic-fresh-export")?.records, [fresh]);
  assert.deepEqual(workspace.read(fresh.id), fresh);
  assert.deepEqual(workspace.readCache(fresh.id), fresh);
  assert.deepEqual(workspace.search("fictional"), [fresh]);
  assert.deepEqual(workspace.viewCounts(), { primary: 1, search: 1, notifications: 1, cache: 1, exportBundles: 1 });
  const again = workspace.run("apply");
  assert.equal(again.counts.eligible, 0);
  assert.equal(again.counts.purged, 0);
  assert.deepEqual(again.cascade, { primary: 0, search: 0, notifications: 0, cache: 0, exportBundles: 0 });
  assert.deepEqual(workspace.auditLog(), [dry, run, again]);
});

test("retention tombstones prevent old record replay and stale mixed export reconstruction", () => {
  const { workspace, expired, fresh } = fixture();
  workspace.run("apply");
  assert.equal(workspace.admit(expired), false);
  assert.equal(workspace.admit({ ...expired, triggerAt: 29 }), false);
  assert.throws(() => workspace.makeExport("synthetic-late-export", [expired.id]), /unavailable/);
  assert.throws(() => workspace.makeExport("synthetic-mixed-export", [fresh.id]), /unavailable/);
  assert.equal(workspace.read(expired.id), undefined);
  assert.deepEqual(workspace.search("fictional-expired"), []);
  assert.equal(workspace.readCache(expired.id), undefined);
  assert.deepEqual(workspace.notifications(), [fresh]);
  assert.equal(workspace.readExport("synthetic-late-export"), undefined);
  assert.deepEqual(workspace.viewCounts(), { primary: 1, search: 1, notifications: 1, cache: 1, exportBundles: 1 });
});

test("retention unknown timing, holds, scope and unclassified fields stay retained", () => {
  const ws = new SyntheticRetentionWorkspace(config, () => 30, ["social-domain"]);
  const rows = [
    record("unknown-trigger", { triggerAt: null }),
    record("future-trigger", { triggerAt: 31 }),
    record("held", { hold: true }),
    record("unknown-hold", { hold: "unknown" }),
    record("shared", { scope: "shared" }),
    record("unknown-scope", { scope: "unknown" }),
    record("unclassified", { fields: { content: "fictional", mystery: "fixture" } }),
    record("fresh", { triggerAt: 1 }),
  ];
  for (const row of rows) ws.admit(row);
  ws.admit(record("due"));
  const run = ws.run("apply");
  assert.equal(run.counts.examined, 9);
  assert.equal(run.counts.purged, 1);
  assert.equal(run.counts.retained, 8);
  assert.deepEqual(run.stores.find(s => s.store === "social-domain")?.reasons, {
    policyDecision: 0, triggerUnknown: 1, triggerFuture: 1, hold: 1, holdUnknown: 1,
    scopeUnresolved: 2, fieldsUncovered: 1, notDue: 1,
  });
  for (const row of rows) assert.deepEqual(ws.read(row.id), row);
});

test("retention uses each store's own period and honors an explicit decision-needed policy", () => {
  const ws = new SyntheticRetentionWorkspace({ ...config, policies: [
    { ...socialPolicy, periodSeconds: 31 },
    { ...socialPolicy, store: "alerts", fields: ["ruleId"], periodSeconds: 30 },
    { ...ledgerPolicy, store: "notifications", fields: ["recipientId"] },
  ] }, () => 30, ["social-domain", "alerts", "notifications"]);
  const social = record("social");
  const alert = record("alert", { store: "alerts", fields: { ruleId: "fictional-rule" } });
  const notification = record("notification", { store: "notifications", fields: { recipientId: "fictional-recipient" } });
  for (const row of [social, alert, notification]) ws.admit(row);
  const result = ws.run("apply");
  assert.equal(result.counts.eligible, 1);
  assert.equal(result.counts.purged, 1);
  assert.equal(result.stores.find(s => s.store === "social-domain")?.reasons?.notDue, 1);
  assert.equal(result.stores.find(s => s.store === "alerts")?.purged, 1);
  assert.equal(result.stores.find(s => s.store === "notifications")?.status, "decision-needed");
  assert.equal(ws.read(alert.id), undefined);
  assert.deepEqual(ws.read(social.id), social);
  assert.deepEqual(ws.read(notification.id), notification);
});

test("retention missing or unavailable policy coverage is unknown, never a zero count or inferred permission", () => {
  const ws = new SyntheticRetentionWorkspace({ ...config, policies: [ledgerPolicy] }, () => 30, ["social-domain", "ledger"]);
  const row = record("expired");
  const historical = record("history", { store: "ledger", fields: { account: "fictional-history" } });
  ws.admit(row);
  ws.admit(historical);
  const run = ws.run("apply");
  for (const store of ["social-domain", "alerts"]) {
    const result = run.stores.find(s => s.store === store);
    assert.ok(result);
    assert.equal(result.status, "unavailable");
    assert.equal(result.examined, null);
    assert.equal(result.eligible, null);
    assert.equal(result.purged, null);
    assert.equal(result.retained, null);
  }
  const result = run.stores.find(s => s.store === "ledger");
  assert.equal(result?.status, "decision-needed");
  assert.equal(result?.retained, 1);
  assert.equal(result?.reasons?.policyDecision, 1);
  assert.ok(run.counts.unavailableStores > 0);
  assert.ok(run.counts.decisionNeededStores > 0);
  assert.equal(ws.read(row.id)?.id, row.id);
  assert.equal(ws.read(historical.id)?.id, historical.id);
  assert.throws(() => new SyntheticRetentionWorkspace({ ...config, policies: [
    { ...ledgerPolicy, retain: "placeholder", periodSeconds: 1 },
  ] }, () => 30, ["ledger"]), /policy/);
  assert.throws(() => new SyntheticRetentionWorkspace(config, () => 30, ["not-in-map"]), /invalid/);
});

test("retention rejects invalid clocks, modes and malformed fixture rows before mutation", () => {
  let now = 30;
  const ws = new SyntheticRetentionWorkspace(config, () => now, ["social-domain"]);
  const row = record("expired");
  for (const malformed of [
    { ...row, synthetic: false }, { ...row, id: "unlabelled" }, { ...row, triggerAt: -1 },
    { ...row, hold: undefined }, { ...row, scope: undefined }, { ...row, fields: { content: {} } },
    { ...row, fields: { content: Infinity } }, { ...row, store: "ledger" },
  ]) assert.throws(() => ws.admit(malformed), /invalid/);
  assert.deepEqual(ws.viewCounts(), { primary: 0, search: 0, notifications: 0, cache: 0, exportBundles: 0 });
  ws.admit(row);
  assert.throws(() => ws.run("invalid" as "apply"), /invalid/);
  for (const invalid of [NaN, -1, 30.5, Number.MAX_SAFE_INTEGER + 1]) {
    now = invalid;
    assert.throws(() => ws.run("apply"), /clock/);
  }
  assert.deepEqual(ws.auditLog(), []);
  now = 30;
  ws.run("dry-run");
  now = 29;
  assert.throws(() => ws.run("apply"), /clock/);
  assert.deepEqual(ws.read(row.id), row);
  assert.equal(ws.auditLog().length, 1);
});

test("retention snapshots are owned by the model, not mutable aliases to fixture records", () => {
  const ws = new SyntheticRetentionWorkspace(config, () => 30, ["social-domain"]);
  const fields = { content: "fictional-original" };
  const row = record("expired", { fields });
  ws.admit(row);
  ws.makeExport("synthetic-copy", [row.id]);
  fields.content = "fictional-mutated";
  assert.equal(ws.read(row.id)?.fields.content, "fictional-original");
  assert.deepEqual(ws.search("fictional-mutated"), []);
  assert.equal(ws.readExport("synthetic-copy")?.records[0].fields.content, "fictional-original");
  assert.ok(Object.isFrozen(ws.read(row.id)?.fields));
  assert.ok(Object.isFrozen(ws.readExport("synthetic-copy")?.records));
});

test("retention rejects every non-test profile including read, replay and apply on existing instances", () => {
  const { workspace, expired } = fixture();
  const previous = process.env.BARK_FRONTIER_PROFILE;
  try {
    for (const profile of ["production", "devnet", "localnet", "unknown", ""]) {
      process.env.BARK_FRONTIER_PROFILE = profile;
      for (const attempt of [
        () => new SyntheticRetentionWorkspace(config, () => 30, ["social-domain"]),
        () => workspace.admit(expired),
        () => workspace.makeExport("synthetic-new-export", [expired.id]),
        () => workspace.read(expired.id), () => workspace.search("fictional"), () => workspace.notifications(),
        () => workspace.readCache(expired.id), () => workspace.readExport("synthetic-mixed-export"),
        () => workspace.viewCounts(), () => workspace.auditLog(), () => workspace.run("dry-run"), () => workspace.run("apply"),
      ]) {
        assert.throws(attempt, err => err instanceof FrontierPendingError && err.question === "Q05");
      }
    }
  } finally {
    if (previous === undefined) delete process.env.BARK_FRONTIER_PROFILE;
    else process.env.BARK_FRONTIER_PROFILE = previous;
  }
  assert.deepEqual(workspace.read(expired.id), expired);
  assert.deepEqual(workspace.auditLog(), []);
});

test.todo("TODO(frontier: F14): Q05 approved real-data retention authority and Q08 qualified store, replay and backup purge adapters");

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { inMemoryCaseRepository, SupportWorkspace, SupportWorkspaceError } from "../src/index.js";
import type { SupportPrincipal, SupportWorkspaceConfig } from "../src/index.js";
import { baseEntry, clock, opening } from "./fixtures/case.synthetic.js";

const owner: SupportPrincipal = { principalId: opening.actorId, role: "requester" };
const other: SupportPrincipal = { principalId: "other-requester", role: "requester" };
const admin: SupportPrincipal = { principalId: "admin-demo", role: "admin" };
function setup() {
  const repo = inMemoryCaseRepository(clock);
  repo.append(opening, 0);
  let now = baseEntry.at as string;
  const config = JSON.parse(readFileSync(new URL("../../../../config/support.synthetic.json", import.meta.url), "utf8")) as SupportWorkspaceConfig;
  const workspace = new SupportWorkspace(repo, config, () => now);
  return { repo, workspace, config, setNow: (at: string) => { now = at; } };
}
const denied = (code: SupportWorkspaceError["code"]) => (error: unknown) =>
  error instanceof SupportWorkspaceError && error.code === code;

test("workspace scopes routing to synthetic cases and host admins", () => {
  const { repo, workspace, config } = setup();
  const route = { kind: "route", category: "account", language: "sv", expectedVersion: 0 };
  assert.throws(() => workspace.assign(owner, opening.caseId, route), denied("denied"));
  assert.throws(() => workspace.assign(admin, "missing-case", route), denied("denied"));
  const row = workspace.assign(admin, opening.caseId, route);
  assert.deepEqual(row.assignment, { state: "assigned", queueId: "language-review" });
  assert.equal(row.version, 1);
  assert.throws(() => workspace.assign(admin, opening.caseId, route), denied("conflict"));
  assert.throws(() => workspace.assign(admin, opening.caseId, { kind: "reassign", queueId: "account-review", expectedVersion: 0 }), denied("conflict"));
  const changed = workspace.assign(admin, opening.caseId, { kind: "reassign", queueId: "account-review", expectedVersion: 1 });
  assert.equal(changed.history.length, 2);
  assert.deepEqual(changed.history[1].previous, row.assignment);
  assert.throws(() => workspace.queues(owner), denied("denied"));
  const queues = workspace.queues(admin);
  assert.equal(queues.queues.length, config.routing.queues.length);
  assert.deepEqual(queues.queues.find(queue => queue.queueId === "account-review")?.cases, [changed]);
  assert.equal(queues.queues.find(queue => queue.queueId === "language-review")?.cases.length, 0);
  assert.deepEqual(repo.history(opening.caseId), [opening]);
});

test("workspace attachment metadata is private and rejected input writes nothing", () => {
  const { workspace } = setup();
  const content = "Synthetic receipt note.";
  const payload = { mimeType: "text/plain", content, expectedVersion: 0 };
  assert.throws(() => workspace.attach(other, opening.caseId, payload), denied("denied"));
  assert.throws(() => workspace.attach(admin, opening.caseId, payload), denied("denied"));
  assert.throws(() => workspace.attach(owner, opening.caseId, { ...payload, content: "password: fabricated-demo" }), denied("invalid"));
  assert.equal(workspace.exportCase(owner, opening.caseId).attachments.length, 0);
  const attached = workspace.attach(owner, opening.caseId, payload);
  assert.equal(attached.sizeBytes, Buffer.byteLength(content));
  assert.equal(attached.version, 1);
  assert.throws(() => workspace.attach(owner, opening.caseId, payload), denied("conflict"));
  assert.throws(() => workspace.attach(owner, opening.caseId, { ...payload, expectedVersion: 1 }), denied("conflict"));
  const exported = workspace.exportCase(owner, opening.caseId);
  assert.equal(exported.attachments.length, 1);
  assert.equal(exported.attachments[0].sha256, attached.sha256);
  assert.equal(exported.status, "unresolved: frontier-pending (F10/F15)");
  assert.equal(JSON.stringify(exported).includes(content), false);
  assert.throws(() => workspace.exportCase(other, opening.caseId), denied("denied"));
  assert.equal(workspace.exportCase(admin, opening.caseId).audience, "admin");
});

test("workspace rejects stale clocks and non-synthetic histories", () => {
  const { repo, workspace, setNow } = setup();
  const route = { kind: "route", category: "wallet", language: "en", expectedVersion: 0 };
  const { synthetic: _synthetic, ...realShape } = opening;
  repo.append({ ...realShape, caseId: "non-synthetic" }, 0);
  assert.throws(() => workspace.assign(admin, "non-synthetic", route), denied("denied"));
  assert.throws(() => workspace.exportCase(owner, "non-synthetic"), denied("denied"));
  assert.throws(() => workspace.sla(admin), denied("unavailable"));
  setNow("2025-12-31T23:59:59Z");
  assert.throws(() => workspace.assign(admin, opening.caseId, route), denied("unavailable"));
  assert.throws(() => workspace.exportCase(owner, opening.caseId), denied("unavailable"));
});

test("workspace reports all five groups and unrouted input with cloned policy", () => {
  const { workspace, config, repo } = setup();
  repo.append({ ...opening, caseId: "other-case", actorId: other.principalId }, 0);
  workspace.assign(admin, opening.caseId, { kind: "route", category: "fees", language: "en", expectedVersion: 0 });
  (config.sla.responseTargetsMs as Record<string, number>).fees = 1;
  assert.throws(() => workspace.sla(owner), denied("denied"));
  const report = workspace.sla(admin);
  assert.equal(report.categories.length, 6);
  const fees = report.categories.find(row => row.category === "fees")!;
  assert.equal(fees.caseCount, 1);
  assert.equal(fees.firstResponse.targetMs, 86_400_000);
  assert.equal(fees.firstResponse.pendingCount, 1);
  assert.equal(fees.firstResponse.meanElapsedMs, null);
  const unrouted = report.categories.find(row => row.category === "unrouted")!;
  assert.equal(unrouted.caseCount, 1);
  assert.equal(unrouted.resolution.unavailableCount, 1);
  assert.equal(unrouted.resolution.targetMs, null);
  assert.equal(workspace.queues(admin).queues.find(row => row.queueId === "fees-review")?.cases.length, 1);
});

test("workspace validates configuration and input without accepting extra fields", () => {
  const { config, repo, workspace } = setup();
  assert.throws(() => new SupportWorkspace(repo, { ...config, retention: { ...config.retention, retentionMs: -1 } }, clock), denied("invalid"));
  assert.throws(() => workspace.assign(admin, opening.caseId, {
    kind: "route", category: "fees", language: "en", expectedVersion: 0, actorId: "fake",
  }), denied("invalid"));
  assert.throws(() => workspace.attach(owner, opening.caseId, {
    mimeType: "text/plain", content: "Synthetic note.", expectedVersion: -0,
  }), denied("invalid"));
  assert.equal(workspace.queues(admin).queues.every(row => !row.cases.length), true);
  assert.deepEqual(workspace.exportCase(owner, opening.caseId).attachments, []);
});

test("workspace refuses sidecars if the opening identity changes", () => {
  const { config } = setup();
  const initial = inMemoryCaseRepository(clock);
  const replacement = inMemoryCaseRepository(clock);
  initial.append(opening, 0);
  replacement.append({ ...opening, actorId: other.principalId }, 0);
  let store = initial;
  const workspace = new SupportWorkspace({
    history: id => store.history(id), get: id => store.get(id), all: () => store.all(),
    append: (entry, expected) => store.append(entry, expected),
  }, config, () => baseEntry.at);
  workspace.attach(owner, opening.caseId, { mimeType: "text/plain", content: "Synthetic attachment.", expectedVersion: 0 });
  workspace.assign(admin, opening.caseId, { kind: "route", category: "wallet", language: "en", expectedVersion: 0 });
  store = replacement;
  assert.throws(() => workspace.exportCase(other, opening.caseId), denied("unavailable"));
  assert.throws(() => workspace.queues(admin), denied("unavailable"));
  assert.throws(() => workspace.sla(admin), denied("unavailable"));
});

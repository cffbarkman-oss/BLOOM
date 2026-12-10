import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { test, type TestContext } from "node:test";
import { createProgramRegistry, type FixtureEvent } from "@bark/projection";
import { PUMP_PROGRAM_ID } from "@bark/pumpfun";
import { type SearchDocument } from "@bark/search";
import type { InboxItem, OutboxMessage, Preference } from "@bark/notify";
import { readLiveProjection, rebuildModel, type ModelResult, type RebuildOptions } from "../src/replay-models.js";

const mark = 1_700_000_000;
const observedAt = new Date(mark * 1000).toISOString();
const projectId = "synthetic-project";
const chain = "solana-localnet";
const tokenAddress = "synthetic-token";
function fixture(index: number, payload: FixtureEvent["payload"], commitment: FixtureEvent["commitment"] = "finalized"): FixtureEvent {
  const signature = "synthetic-" + index;
  const kind = payload.type === "trade" ? "trade" : "launch";
  return { synthetic: true, id: signature + ":pumpfun:" + kind + ":0", signature, index: 0,
    slot: index, kind, source: "pumpfun", blockTime: mark + index, transactionIndex: 0,
    mint: tokenAddress, projectId, chain, programId: PUMP_PROGRAM_ID.toString(),
    commitment, observedAt, payload };
}
const launch = fixture(1, {type: "launch", creatorAddress: "synthetic-creator-address"});
const stage = fixture(2, {type: "stage", stage: "curve-trading"});
const trade = fixture(3, {type: "trade", baseSize: 9_007_199_254_740_993n, quoteSize: 7n}, "confirmed");
const fixtures = [launch, stage, trade];
function options(t: TestContext, context?: unknown): RebuildOptions {
  const scratchDir = mkdtempSync(join(tmpdir(), "bark-models-"));
  t.after(() => rmSync(scratchDir, {recursive: true, force: true}));
  return {from: 1, to: 3, sourceId: "synthetic-journal", registry: createProgramRegistry(), scratchDir, context};
}
function rows(model: ModelResult, ...partition: string[]): readonly unknown[] {
  return model.partitions.find(p => p.key === JSON.stringify(partition))!.rows;
}

test("projection replay matches native snapshot and retains exact quantities", t => {
  const opts = options(t);
  const model = rebuildModel("projection", fixtures, opts);
  assert.deepEqual(model.issues, []);
  const before = readFileSync(join(opts.scratchDir, "pipeline-state.bin"));
  assert.deepEqual(readLiveProjection(opts.scratchDir, opts), model);
  assert.deepEqual(readFileSync(join(opts.scratchDir, "pipeline-state.bin")), before);
  const projected = rows(model, "record", opts.sourceId, chain, trade.programId, "confirmed");
  assert.deepEqual(projected, [{sourceId: opts.sourceId, event: trade, status: "decoded"}]);
  assert.throws(() => readLiveProjection(opts.scratchDir, {...opts, to: opts.to + 1}), /different source or checkpoint range/);
  assert.throws(() => readLiveProjection(opts.scratchDir, {...opts, sourceId: "other"}), /different source or checkpoint range/);
  assert.throws(() => rebuildModel("projection", fixtures, opts), /Fresh scratch/);
  assert.deepEqual(readFileSync(join(opts.scratchDir, "pipeline-state.bin")), before);
});

test("missing projection snapshot is unknown, not empty", t => {
  const opts = options(t);
  assert.throws(() => readLiveProjection(opts.scratchDir, opts));
});
test("projection quarantine and unknown program remain visible", t => {
  const bad = {...stage, payload: {type: "stage", stage: "unsupported"}};
  const unknown = {...trade, programId: "synthetic-unknown"};
  const model = rebuildModel("projection", [launch, bad, unknown], options(t));
  assert.deepEqual(model.issues, ["pipeline-quarantined", "pipeline-unknown-program"]);
  const result = rows(model, "record", "synthetic-journal", chain, launch.programId, "finalized");
  assert.equal(result.length, 2);
  assert.equal((result[1] as {status: string}).status, "quarantined");
});
test("discovery read models preserve separated tracks and partial status", t => {
  const model = rebuildModel("views", [launch, stage], options(t));
  const confirmed = rows(model, "R1-01", "confirmed")[0] as {synthetic: true; state: string; data: {projects: {evidence: {state: string; value: unknown}}}};
  const finalized = rows(model, "R1-01", "finalized")[0] as {action: string; state: string; data: {pricesAndVolume: {status: string}; projects: {evidence: {state: string; coverage: string; value: {items: [{facts: {stage: {value: string}}}]}}}}};
  assert.equal(confirmed.synthetic, true);
  assert.equal(confirmed.state, "partial");
  assert.equal(confirmed.data.projects.evidence.state, "unknown");
  assert.equal(confirmed.data.projects.evidence.value, null);
  assert.equal(finalized.state, "partial");
  assert.equal(finalized.action, "blocked");
  assert.equal(finalized.data.projects.evidence.coverage, "partial");
  assert.equal(finalized.data.projects.evidence.value.items[0].facts.stage.value, "curve-trading");
  assert.equal(finalized.data.pricesAndVolume.status, "frontier-pending");
});

test("F13 replay view: page and detached rows retain provenance", t => {
  const model = rebuildModel("views", [launch, stage], options(t));
  const replay = rows(model, "R1-01", "finalized")[0] as {
    synthetic: true; data: { projects: { synthetic: true; evidence: {
      state: string; value: { synthetic: true; items: readonly { synthetic: true }[] };
    } } };
  };
  assert.equal(replay.synthetic, true);
  assert.equal(replay.data.projects.synthetic, true);
  const page = replay.data.projects.evidence.value;
  assert.equal(replay.data.projects.evidence.state, "observed");
  assert.equal(page.items.length, 1);
  assert.equal(page.synthetic, true);
  assert.equal(page.items[0]?.synthetic, true);
});

const meta = {
  projectId, chain, tokenAddress, creatorId: "synthetic-creator", projectPublic: true, tokenPublic: true,
  identity: {name: "Synthetic Cedar", symbol: "CED", description: "Public metadata"},
};
test("search rebuild indexes public finalized project and token documents", t => {
  const model = rebuildModel("search", fixtures, options(t, {synthetic: true, projects: [meta]}));
  assert.deepEqual(model.issues, []);
  for (const kind of ["project", "token"]) {
    const docs = rows(model, "search", kind) as readonly SearchDocument[];
    assert.equal(docs.length, 1);
    const doc = docs[0]!;
    assert.equal(doc.title, meta.identity.name);
    assert.equal(doc.address, meta.tokenAddress);
    assert.equal(doc.kind, kind);
    assert.equal(doc.verifiedProject, null);
    assert.equal(doc.barkLaunched, null);
    assert.equal(doc.visibility, "public");
    assert.equal(doc.state, "visible");
  }
});
test("search denies hidden projects and confirmed-only observations", t => {
  const hidden = rebuildModel("search", fixtures, options(t, {synthetic: true, projects: [{...meta, projectPublic: false}]}));
  assert.deepEqual(hidden.issues, []);
  assert.deepEqual(rows(hidden, "search", "token"), []);
  assert.deepEqual(rows(hidden, "search", "project"), []);
  const confirmed = rebuildModel("search", [trade], options(t, {synthetic: true, projects: [meta]}));
  assert.deepEqual(rows(confirmed, "search", "project"), []);
});
test("search refuses absent metadata and a mismatched token association", t => {
  const missing = rebuildModel("search", fixtures, options(t, {synthetic: true, projects: []}));
  assert.deepEqual(missing.issues, ["search-project-context-missing"]);
  const mismatch = rebuildModel("search", fixtures, options(t, {synthetic: true, projects: [{...meta, tokenAddress: "other"}]}));
  assert.deepEqual(mismatch.issues, ["search-project-context-mismatch"]);
  assert.deepEqual(rows(mismatch, "search", "project"), []);
  assert.deepEqual(rows(mismatch, "search", "token"), []);
  assert.throws(() => rebuildModel("search", fixtures, options(t)), /Invalid replay context/);
  assert.throws(() => rebuildModel("search", fixtures, options(t, {synthetic: false, projects: [meta]})), /Synthetic replay context required/);
});

const recipient = "synthetic-recipient";
const preference = (channel: Preference["channel"], category: Preference["category"] = "launch") =>
  ({userId: recipient, preference: {category, channel, enabled: true}});
const audience = (event: FixtureEvent) => ({
  sourceEventId: event.id, chain, projectId, recipientIds: [recipient], ingestedAt: event.blockTime + 10,
});
function notificationContext() {
  return {synthetic: true, asOf: mark + 25, config: {synthetic: true, retentionSeconds: 60,
    dedupeWindowSeconds: 10, maxEntries: 100}, preferences: [preference("in-app"), preference("email")],
    audiences: [audience(launch), audience(stage)]};
}
test("notification replay binds recipients and records disabled intents", t => {
  const model = rebuildModel("notifications", fixtures, options(t, notificationContext()));
  assert.deepEqual(model.issues, []);
  const inbox = rows(model, "notification-inbox", recipient) as readonly InboxItem[];
  const outbox = rows(model, "notification-outbox-disabled") as readonly OutboxMessage[];
  assert.equal(inbox.length, 1);
  assert.equal(inbox[0]?.createdAt, launch.blockTime + 10);
  assert.equal(inbox[0]?.acknowledgedAt, null);
  assert.equal(outbox.length, 1);
  assert.equal(outbox[0]?.state, "disabled");
  assert.equal(outbox[0]?.userId, recipient);
  const reordered = rebuildModel("notifications", [trade, stage, launch], options(t, notificationContext()));
  assert.deepEqual(reordered, model);
});
test("notification missing or mismatched audience reports incomplete without a notice", t => {
  const context = notificationContext();
  context.audiences = [];
  const absent = rebuildModel("notifications", fixtures, options(t, context));
  assert.deepEqual(absent.issues, ["notification-audience-missing"]);
  assert.deepEqual(rows(absent, "notification-outbox-disabled"), []);
  context.audiences = [ {...audience(launch), projectId: "other"}, {...audience(stage), recipientIds: []} ];
  const mismatch = rebuildModel("notifications", fixtures, options(t, context));
  assert.deepEqual(mismatch.issues, ["notification-audience-mismatch"]);
  assert.deepEqual(rows(mismatch, "notification-outbox-disabled"), []);
});
test("notification context rejects duplicate decisions and invalid clocks", t => {
  const context = notificationContext();
  assert.throws(() => rebuildModel("notifications", fixtures, options(t, {...context,
    audiences: [audience(launch), audience(launch)]})), /Duplicate replay notification audience/);
  assert.throws(() => rebuildModel("notifications", fixtures, options(t, {...context,
    asOf: mark - 1})), /Invalid replay notification audience/);
  assert.throws(() => rebuildModel("notifications", fixtures, options(t, {...context,
    preferences: [preference("in-app"), preference("in-app")]})), /Duplicate replay notification preference/);
  assert.throws(() => rebuildModel("notifications", fixtures, options(t, {...context, synthetic: false})), /Synthetic replay context required/);
});

test.todo("frontier F14: approved real-data replay purpose and current audience");

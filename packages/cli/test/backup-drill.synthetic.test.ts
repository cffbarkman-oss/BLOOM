import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { FilePipelineStore, createProgramRegistry, runPipeline, type FixtureEvent } from "@bark/projection";
import { PUMP_PROGRAM_ID } from "@bark/pumpfun";
import { FileRepository } from "@bark/project";
import { FileEventStore } from "@bark/runner";
import { eventId } from "@bark/stream";
import { SyntheticRetentionWorkspace, type SyntheticRetentionRecord } from "@bark/support";
import { canonicalReplayHash, scanReplayJournal } from "../src/replay-journal.js";
import { readLiveProjection, rebuildModel } from "../src/replay-models.js";
import { createBackup, verifyBackup, restoreBackup } from "../src/backup.js";

const journalPath = "events.synthetic.jsonl";
const projectsPath = "projects.synthetic.jsonl";
const projectId = "synthetic-project-a";
const clock = () => "2026-11-19T15:00:00.000Z";
interface SyntheticProject { readonly id: string; readonly synthetic: true; readonly title: string; readonly sequence: bigint }
const checkpointId = "synthetic-cp-1";
const sourceId = "synthetic-journal";
const retentionPath = "retention-records.synthetic.json";

function fixture(slot: number): FixtureEvent {
  const signature = "synthetic-sig-" + slot;
  return {
    synthetic: true, id: eventId(signature, 0, "pumpfun", "launch"), signature, index: 0,
    slot, blockTime: 1_795_000_000 + slot, transactionIndex: 0, kind: "launch", source: "pumpfun",
    projectId: "synthetic-project-" + slot, mint: "synthetic-mint-" + slot, chain: "solana-localnet",
    programId: PUMP_PROGRAM_ID.toString(), commitment: "finalized", observedAt: "2026-11-19T15:00:00.000Z",
    payload: { type: "launch", creatorAddress: "synthetic-creator" },
  };
}

function setup(t: TestContext, records?: readonly SyntheticRetentionRecord[]) {
  const root = mkdtempSync(join(tmpdir(), "bark-backup-drill-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const source = join(root, "source"), backup = join(root, "backup"), restored = join(root, "restored"), rebuilt = join(root, "rebuilt");
  mkdirSync(source);
  mkdirSync(restored);
  mkdirSync(rebuilt);
  const projectionDir = join(root, "projection");
  const journal = new FileEventStore(join(source, journalPath));
  const projection = new FilePipelineStore(projectionDir);
  const projects = new FileRepository<SyntheticProject>(join(source, projectsPath), clock);
  projects.append({ synthetic: true, id: projectId, title: "fictional-original", sequence: 9_007_199_254_740_993n }, 0);
  projects.append({ synthetic: true, id: projectId, title: "fictional-revised", sequence: 9_007_199_254_740_994n }, 1);
  projects.append({ synthetic: true, id: "synthetic-project-b", title: "fictional-other", sequence: 1n }, 0);
  const events = [fixture(1), fixture(2)];
  const registry = createProgramRegistry();
  assert.deepEqual(journal.append(events), { added: 2, duplicates: 0 });
  runPipeline({ synthetic: true, read: () => events }, projection, registry, { sourceId, from: 1, to: 2 });
  const files = [
    { path: journalPath, kind: "journal", schemaVersion: 1 },
    { path: projectsPath, kind: "repository", schemaVersion: 1 },
  ];
  if (records !== undefined) {
    writeFileSync(join(source, retentionPath), JSON.stringify({ synthetic: true, records }));
    files.push({ path: retentionPath, kind: "store", schemaVersion: 1 });
  }
  writeFileSync(join(source, "checkpoint.synthetic.json"), JSON.stringify({
    synthetic: true, schemaVersion: 1, checkpointId, files: files.map(file => ({ ...file,
      sha256: createHash("sha256").update(readFileSync(join(source, file.path))).digest("hex"),
    })),
  }));
  return { source, backup, restored, rebuilt, journal, projection, projectionDir, projects, events, registry };
}

test("backup drill restores quiesced journal and versioned file repository, then rebuilds identical state hashes", async t => {
  const { source, backup, restored, rebuilt, journal, projection, projectionDir, projects, events, registry } = setup(t);
  const scope = { sourceId, from: 1, to: 2, registry };
  const originalJournal = canonicalReplayHash(journal.all());
  const originalProjection = canonicalReplayHash(projection.load());
  const originalModel = canonicalReplayHash(readLiveProjection(projectionDir, scope));
  const originalProjects = canonicalReplayHash(projects.all());
  const originalProjectHistory = canonicalReplayHash(projects.history(projectId));
  assert.equal(projects.all().length, 2);
  assert.equal(projects.history(projectId).length, 2);
  assert.equal(journal.all().length, 2);
  assert.equal(projection.load().checkpoints[0]?.lastFinalizedSlot, 2);

  await createBackup(source, backup, checkpointId);
  await verifyBackup(backup, checkpointId);

  // Writer resumed after checkpoint: neither active image is the backed-up state.
  const later = fixture(3);
  assert.deepEqual(journal.append([later]), { added: 1, duplicates: 0 });
  runPipeline({ synthetic: true, read: () => [later] }, projection, registry, { sourceId, from: 3, to: 3 });
  const mutatedJournal = canonicalReplayHash(journal.all());
  const mutatedProjection = canonicalReplayHash(projection.load());
  projects.append({ synthetic: true, id: projectId, title: "fictional-later", sequence: 9_007_199_254_740_995n }, 2);
  const mutatedProjects = canonicalReplayHash(projects.all());
  assert.equal(journal.all().length, 3);
  assert.equal(projection.load().checkpoints[0]?.lastFinalizedSlot, 3);
  assert.notEqual(mutatedJournal, originalJournal);
  assert.notEqual(mutatedProjection, originalProjection);
  assert.notEqual(mutatedProjects, originalProjects);

  await restoreBackup(backup, restored, checkpointId);
  const restoredJournal = new FileEventStore(join(restored, journalPath));
  const restoredProjects = new FileRepository<SyntheticProject>(join(restored, projectsPath), clock);
  assert.equal(canonicalReplayHash(restoredJournal.all()), originalJournal);
  assert.equal(canonicalReplayHash(restoredProjects.all()), originalProjects);
  assert.equal(canonicalReplayHash(restoredProjects.history(projectId)), originalProjectHistory);
  assert.equal(restoredProjects.get(projectId)?.version, 2);
  assert.equal(restoredProjects.get(projectId)?.value.synthetic, true);
  assert.equal(restoredProjects.get(projectId)?.value.sequence, 9_007_199_254_740_994n);
  assert.equal(restoredJournal.all().length, 2);

  // Rebuild from restored journal bytes, not from a captured in-memory fixture.
  const scan = scanReplayJournal(join(restored, journalPath), 1, 2);
  assert.equal(scan.counts.accepted, 2);
  assert.equal(scan.counts.malformed, 0);
  assert.equal(scan.counts.conflicts, 0);
  assert.deepEqual(scan.events, events);
  const reconstructed = rebuildModel("projection", scan.events, { ...scope, scratchDir: rebuilt });
  assert.deepEqual(reconstructed.issues, []);
  assert.equal(canonicalReplayHash(reconstructed), originalModel);
  assert.equal(canonicalReplayHash(new FilePipelineStore(rebuilt).load()), originalProjection);
  assert.equal(canonicalReplayHash(readLiveProjection(rebuilt, scope)), originalModel);

  // The original workspace remains at the mutated head.
  assert.equal(canonicalReplayHash(journal.all()), mutatedJournal);
  assert.equal(canonicalReplayHash(projection.load()), mutatedProjection);
  assert.equal(canonicalReplayHash(projects.all()), mutatedProjects);
  assert.equal(projects.get(projectId)?.version, 3);
});

test("restore-retention drill: original age determines expiry on the next modeled job", async t => {
  const config = {
    synthetic: true, version: 1, policies: [{
      store: "social-domain", fields: ["content"], basis: "decision-needed: Q05", retain: "placeholder", periodSeconds: 30,
    }],
  } as const;
  const row = (id: string, triggerAt: number, hold = false): SyntheticRetentionRecord => ({
    synthetic: true, id: "synthetic-" + id, store: "social-domain", triggerAt, hold,
    scope: "exclusive", fields: { content: "fictional-" + id },
  });
  const expired = row("expired", 0), fresh = row("fresh", 20), held = row("held", 0, true);
  const records = [expired, fresh, held];
  let now = 29;
  const before = new SyntheticRetentionWorkspace(config, () => now, ["social-domain"]);
  for (const record of records) assert.equal(before.admit(record), true);
  assert.equal(before.run("apply").counts.purged, 0);
  const { source, backup, restored } = setup(t, records);
  await createBackup(source, backup, checkpointId);

  now = 30;
  assert.equal(before.run("apply").counts.purged, 1);
  // Model the source input after an apply; S113 has no persisted-store purge adapter.
  writeFileSync(join(source, retentionPath), JSON.stringify({ synthetic: true, records: [fresh, held] }));
  await restoreBackup(backup, restored, checkpointId);

  const restoredInput = JSON.parse(readFileSync(join(restored, retentionPath), "utf8"));
  assert.equal(restoredInput.synthetic, true);
  assert.deepEqual(restoredInput.records, records);
  // Recovery is isolated until the next job. Do not reset triggerAt to restore time.
  const workspace = new SyntheticRetentionWorkspace(config, () => now, ["social-domain"]);
  for (const record of restoredInput.records) assert.equal(workspace.admit(record), true);
  workspace.makeExport("synthetic-mixed-export", [expired.id, fresh.id]);
  workspace.makeExport("synthetic-fresh-export", [fresh.id]);
  assert.deepEqual(workspace.read(expired.id), expired);
  const apply = workspace.run("apply");
  assert.equal(apply.synthetic, true);
  assert.equal(apply.at, 30);
  assert.equal(apply.counts.eligible, 1);
  assert.equal(apply.counts.purged, 1);
  assert.deepEqual(apply.cascade, { primary: 1, search: 1, notifications: 1, cache: 1, exportBundles: 1 });
  assert.equal(workspace.read(expired.id), undefined);
  assert.deepEqual(workspace.search("fictional-expired"), []);
  assert.deepEqual(workspace.notifications(), [fresh, held]);
  assert.equal(workspace.readCache(expired.id), undefined);
  assert.equal(workspace.readExport("synthetic-mixed-export"), undefined);
  assert.deepEqual(workspace.readExport("synthetic-fresh-export")?.records, [fresh]);
  assert.deepEqual(workspace.read(fresh.id), fresh);
  assert.deepEqual(workspace.read(held.id), held);
  assert.equal(workspace.admit(expired), false);
  assert.equal(workspace.run("apply").counts.purged, 0);
  assert.deepEqual(workspace.viewCounts(), { primary: 2, search: 2, notifications: 2, cache: 2, exportBundles: 1 });
  // S113 withdrawal fences are process-local: this test is not evidence of
  // secure disposal or durable tombstones in backup/restore directories.
  assert.deepEqual(JSON.parse(readFileSync(join(restored, retentionPath), "utf8")).records, records);
  assert.deepEqual(JSON.parse(readFileSync(join(source, retentionPath), "utf8")).records, [fresh, held]);
});

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync,
  statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { FilePipelineStore, createProgramRegistry, runPipeline, type FixtureEvent } from "@bark/projection";
import { PUMP_PROGRAM_ID } from "@bark/pumpfun";
import { eventId } from "@bark/stream";
import { replay, type ReplayOptions } from "../src/replay.js";

function fixture(slot: number, creatorAddress = "synthetic-creator"): FixtureEvent {
  const signature = "synthetic-sig-" + slot;
  return { synthetic: true, id: eventId(signature, 0, "pumpfun", "launch"), signature, index: 0,
    slot, blockTime: 1795000000 + slot, transactionIndex: 0, kind: "launch", source: "pumpfun",
    projectId: "synthetic-project-" + slot, mint: "synthetic-mint-" + slot, chain: "solana-localnet",
    programId: PUMP_PROGRAM_ID.toString(), commitment: "finalized", observedAt: "2026-11-19T15:00:00.000Z",
    payload: {type: "launch", creatorAddress} };
}
function setup(t: TestContext, events: FixtureEvent[] = [fixture(1), fixture(2)], from = 1, to = 2) {
  const root = mkdtempSync(join(tmpdir(), "bark-replay-test-"));
  t.after(() => rmSync(root, {recursive: true, force: true}));
  const liveDir = join(root, "live"), scratchParent = join(root, "scratch");
  mkdirSync(scratchParent);
  const journal = join(root, "events.synthetic.jsonl");
  const data = events.map(event => JSON.stringify(event)).join("\n") + "\n";
  writeFileSync(journal, data);
  const options: ReplayOptions = {from, to, sourceId: "synthetic-source", target: "projection", liveDir, scratchParent, journal};
  const baseline = (input: readonly FixtureEvent[] = events) =>
    runPipeline({synthetic: true, read: () => input}, new FilePipelineStore(liveDir),
      createProgramRegistry(), {sourceId: options.sourceId, from, to});
  return {root, liveDir, scratchParent, journal, data, options, baseline};
}

test("native projection comparison is deterministic and read-only", t => {
  const {options, journal, data, liveDir, baseline} = setup(t);
  baseline();
  const path = join(liveDir, "pipeline-state.bin");
  const old = readFileSync(path), mtime = statSync(path).mtimeMs;
  const a = replay(options), b = replay(options);
  assert.equal(a.status, "match");
  assert.equal(b.status, "match");
  assert.equal(a.rebuiltCount, a.liveCount);
  assert.deepEqual(a.partitions, b.partitions);
  assert.ok(a.partitions.length > 1);
  assert.ok(a.partitions.every(p => p.status === "equal" && p.rebuilt?.hash.length === 64));
  assert.notEqual(a.scratchDir, b.scratchDir);
  assert.equal(a.coverage, "unknown");
  assert.deepEqual(readFileSync(path), old);
  assert.equal(statSync(path).mtimeMs, mtime);
  assert.equal(readFileSync(journal, "utf8"), data);
  assert.equal(a.liveModified, false);
  assert.equal(a.networkReads, 0);
  assert.deepEqual(JSON.parse(readFileSync(join(a.scratchDir, "report.json"), "utf8")), a);
  assert.equal(statSync(a.scratchDir).mode & 0o777, 0o700);
  assert.equal(statSync(join(a.scratchDir, "replay-projection.json")).mode & 0o777, 0o600);
});

test("changed and missing model baselines stay distinct", t => {
  const {options, baseline, liveDir} = setup(t);
  const unavailable = replay(options);
  assert.equal(unavailable.status, "incomplete");
  assert.equal(unavailable.liveCount, null);
  assert.equal(existsSync(liveDir), false);
  baseline([fixture(1, "other-synthetic-creator"), fixture(2)]);
  const difference = replay(options);
  assert.equal(difference.status, "different");
  assert.ok(difference.partitions.some(p => p.status === "changed"));
  // Exact scope matters even if the input slice would yield the same records.
  const other = replay({...options, sourceId: "different-source"});
  assert.equal(other.status, "incomplete");
  assert.equal(other.liveCount, null);
});

test("corrupt journal row is reported even if good rows match live", t => {
  const {options, journal, data, baseline} = setup(t);
  baseline();
  writeFileSync(journal, data.replace("\n", "\n{bad-line\n"));
  const report = replay(options);
  assert.equal(report.status, "incomplete");
  assert.ok(report.journal!.counts.malformed > 0);
  assert.ok(report.issues.includes("journal-malformed-or-unknown-extent"));
  assert.ok(report.partitions.every(p => p.status === "equal"));
});

test("duplicate batch is counted without changing the rebuild", t => {
  const {options, journal, data, baseline} = setup(t);
  baseline();
  writeFileSync(journal, data + data);
  const report = replay(options);
  assert.equal(report.status, "match");
  assert.equal(report.journal?.counts.duplicates, 2);
  assert.equal(report.journal?.counts.rows, 4);
  assert.equal(report.journal?.counts.accepted, 2);
  assert.ok(report.partitions.every(p => p.status === "equal"));
});

test("conflicting batch preserves accepted occurrence and reports plan", t => {
  const {options, journal, data, baseline} = setup(t);
  baseline();
  writeFileSync(journal, data + JSON.stringify(fixture(1, "other-creator")) + "\n");
  const report = replay(options);
  assert.equal(report.status, "incomplete");
  assert.equal(report.journal?.conflicts.length, 1);
  assert.deepEqual(report.journal?.conflicts[0]?.fields, ["/payload/creatorAddress"]);
  assert.deepEqual(report.journal?.backfill, [{from: 1, to: 1, slots: 1}]);
  assert.ok(report.partitions.every(p => p.status === "equal"));
});

test("projection reports gaps despite matching a sparse native snapshot", t => {
  const {options, baseline} = setup(t, [fixture(2)], 1, 4);
  baseline();
  const report = replay(options);
  assert.equal(report.status, "incomplete");
  assert.deepEqual(report.journal?.gaps, [{from: 1, to: 1}, {from: 3, to: 4}]);
  assert.deepEqual(report.journal?.backfill, [{from: 1, to: 1, slots: 1}, {from: 3, to: 4, slots: 2}]);
  assert.equal(report.networkReads, 0);
});

test("view snapshot comparison checks rows and scope", t => {
  const {options, liveDir} = setup(t);
  const viewOpts: ReplayOptions = {...options, target: "views"};
  const prior = replay(viewOpts);
  assert.equal(prior.status, "incomplete");
  mkdirSync(liveDir);
  const filename = "replay-views.json";
  const path = join(liveDir, filename);
  const raw = readFileSync(join(prior.scratchDir, filename), "utf8");
  writeFileSync(path, raw);
  const same = replay(viewOpts);
  assert.equal(same.status, "match");
  assert.equal(readFileSync(path, "utf8"), raw);
  const baseline = JSON.parse(raw);
  baseline.partitions[0].rows = [];
  writeFileSync(path, JSON.stringify(baseline));
  const changed = replay(viewOpts);
  assert.equal(changed.status, "different");
  assert.ok(changed.partitions.some(p => p.status === "changed"));
  baseline.to++;
  writeFileSync(path, JSON.stringify(baseline));
  assert.equal(replay(viewOpts).liveCount, null);
});

test("scratch path cannot alias live directory", t => {
  const {options, root, liveDir, baseline} = setup(t);
  baseline();
  const alias = join(root, "live-alias");
  symlinkSync(liveDir, alias);
  const saved = readdirSync(liveDir);
  assert.throws(() => replay({...options, scratchParent: alias}), /outside the live directory/);
  assert.throws(() => replay({...options, liveDir: alias, scratchParent: liveDir}), /outside the live directory/);
  assert.deepEqual(readdirSync(liveDir), saved);
});

test("killed rebuild leaves no completion marker and live bytes intact", {timeout: 20_000}, async t => {
  const {options, liveDir, scratchParent, journal, data, baseline} = setup(t);
  baseline();
  const livePath = join(liveDir, "pipeline-state.bin");
  const original = readFileSync(livePath);
  // Pause the child after its first actual scratch snapshot rename. This is a
  // filesystem fault-injection harness, not a runtime option or timing race.
  const childCode = `
    import fs from "node:fs";
    import {syncBuiltinESMExports} from "node:module";
    const rename = fs.renameSync;
    fs.renameSync = function(from, to) {
      rename(from, to);
      if (String(to).endsWith("/pipeline-state.bin")) {
        fs.writeSync(1, "PAUSE\\n");
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
      }
    };
    syncBuiltinESMExports();
    const {replay} = await import(${JSON.stringify(new URL("../src/replay.js", import.meta.url).href)});
    replay(${JSON.stringify(options)});
  `;
  const child = spawn(process.execPath, ["--input-type=module", "-e", childCode], {stdio: ["ignore", "pipe", "pipe"]});
  t.after(() => { if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL"); });
  const closed = once(child, "close");
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", chunk => { stderr += chunk; });
  const paused = new Promise<void>((resolve, reject) => {
    let output = "";
    child.stdout.setEncoding("utf8").on("data", chunk => {
      output += chunk;
      if (output.includes("PAUSE\n")) resolve();
    });
    child.once("close", () => reject(new Error("Child exited before pause: " + stderr)));
  });
  await paused;
  assert.equal(child.kill("SIGKILL"), true);
  assert.deepEqual(await closed, [null, "SIGKILL"]);
  const candidates = readdirSync(scratchParent!);
  assert.equal(candidates.length, 1);
  const orphan = join(scratchParent!, candidates[0]!);
  assert.equal(existsSync(join(orphan, "pipeline-state.bin")), true);
  assert.equal(existsSync(join(orphan, "report.json")), false);
  assert.deepEqual(readFileSync(livePath), original);
  assert.equal(readFileSync(journal, "utf8"), data);
  const repaired = replay(options);
  assert.equal(repaired.status, "match");
  assert.notEqual(repaired.scratchDir, orphan);
  assert.equal(existsSync(join(orphan, "report.json")), false);
  assert.deepEqual(readFileSync(livePath), original);
});

test("decode quarantine contributes a separate review plan", t => {
  const {options, journal} = setup(t, [fixture(1)], 1, 1);
  const invalid = {...fixture(1), payload: {type: "stage", stage: "unsupported"}};
  writeFileSync(journal, JSON.stringify(invalid) + "\n");
  const report = replay(options);
  assert.equal(report.status, "incomplete");
  assert.deepEqual(report.journal?.gaps, []);
  assert.equal(report.pipelineProblems?.length, 1);
  assert.equal(report.pipelineProblems?.[0]?.reason, "invalid-fixture-payload");
  assert.deepEqual(report.pipelineBackfill, [{from: 1, to: 1, slots: 1}]);
});

test("search and notification exports are context bound", t => {
  const {options, root, liveDir} = setup(t, [fixture(1)], 1, 1);
  mkdirSync(liveDir);
  const search = {
    synthetic: true, projects: [{projectId: "synthetic-project-1", chain: "solana-localnet",
      tokenAddress: "synthetic-mint-1", creatorId: "synthetic-creator", projectPublic: true, tokenPublic: true,
      identity: {name: "Synthetic project", symbol: "SYN", description: "Synthetic metadata"}}],
  };
  const notification = {
    synthetic: true, asOf: 1795000005,
    config: {synthetic: true, retentionSeconds: 60, dedupeWindowSeconds: 5, maxEntries: 100},
    preferences: [{userId: "synthetic-recipient", preference: {category: "launch", channel: "in-app", enabled: true}}],
    audiences: [{sourceEventId: fixture(1).id, chain: "solana-localnet", projectId: "synthetic-project-1",
      recipientIds: ["synthetic-recipient"], ingestedAt: 1795000002}],
  };
  for (const [target, context] of [["search", search], ["notifications", notification]] as const) {
    const path = join(root, target + ".synthetic.json");
    writeFileSync(path, JSON.stringify(context));
    const opts: ReplayOptions = {...options, target, context: path};
    const result = replay(opts);
    assert.equal(result.status, "incomplete");
    assert.ok(result.rebuiltCount !== null && result.rebuiltCount > 0);
    const file = "replay-" + target + ".json";
    const baseline = readFileSync(join(result.scratchDir, file));
    writeFileSync(join(liveDir, file), baseline);
    assert.equal(replay(opts).status, "match");
    // Context scope cannot silently change while retaining the old model.
    const changed = target === "search" ? {...search, projects: [{...search.projects[0], projectPublic: false}]} :
      {...notification, asOf: notification.asOf + 1};
    writeFileSync(path, JSON.stringify(changed));
    const mismatch = replay(opts);
    assert.equal(mismatch.status, "incomplete");
    assert.equal(mismatch.liveCount, null);
    assert.deepEqual(readFileSync(join(liveDir, file)), baseline);
  }
});

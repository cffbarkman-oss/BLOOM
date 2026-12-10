import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { PUMP_PROGRAM_ID } from "@bark/pumpfun";
import { eventId } from "@bark/stream";

const CLI = fileURLToPath(new URL("../src/entry.js", import.meta.url));
const DATA_PATH = "pipeline-state.bin";

function directory(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), "bark-project-cli-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function cli(dir: string, ...args: string[]) {
  return spawnSync(process.execPath, [CLI, ...args], { cwd: dir, timeout: 10_000, encoding: "utf8",
    env: { ...process.env, BARK_RPC_URL: "not-a-provider", BARK_RPC_ALLOW_MAINNET: "0", BARK_RPC_ALLOW_CONFIRMED: "0" } });
}

function successfulJson(result: ReturnType<typeof cli>) {
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

function fixtureEvent(signature: string, slot: number, payload: object, kind: "launch" | "trade") {
  return {
    synthetic: true, id: eventId(signature, 0, "pumpfun", kind), signature, slot, index: 0,
    blockTime: 1800000000 + slot, kind, source: "pumpfun", mint: "synthetic-cli-mint", projectId: "cli-project",
    chain: "solana-localnet", programId: PUMP_PROGRAM_ID.toString(), commitment: "finalized",
    observedAt: "2027-01-15T08:00:00.000Z", payload,
  };
}

function fixtureEvents() {
  return [
    fixtureEvent("synthetic-trade", 12, { type: "trade", baseSize: "9007199254740993", quoteSize: "100" }, "trade"),
    fixtureEvent("synthetic-stage", 10, { type: "stage", stage: "curve-trading" }, "launch"),
  ];
}

function indexArgs(dataDir: string) {
  return ["project-index", "--source", "fixtures", "--from", "10", "--to", "12", "--data-dir", dataDir];
}

test("project CLI resumes the fixture model and prints decimal bigint facts with Evidence coverage", t => {
  const dir = directory(t);
  const dataDir = join(dir, "data");
  mkdirSync(dataDir);
  const events = fixtureEvents();
  writeFileSync(join(dataDir, "events.synthetic.json"), JSON.stringify({ synthetic: true, events: [...events, events[0]] }));
  const initial = successfulJson(cli(dir, ...indexArgs(dataDir), "--json"));
  assert.equal(initial.synthetic, true);
  assert.equal(initial.coverage[0].projectId, "cli-project");
  assert.ok(initial.coverage[0].evidence);
  const restarted = successfulJson(cli(dir, ...indexArgs(dataDir)));
  assert.deepEqual(restarted.checkpoints, initial.checkpoints);
  const before = readFileSync(join(dataDir, DATA_PATH));
  const status = successfulJson(cli(dir, "project-status", "cli-project", "--data-dir", dataDir));
  assert.equal(status.projectId, "cli-project");
  assert.ok(status.coverage);
  const track = status.finalized.facts;
  assert.equal(track.stage.value, "curve-trading");
  assert.equal(track.tradeHistory.value.length, 1);
  assert.equal(track.tradeHistory.value[0].value.baseSize, "9007199254740993");
  assert.equal(track.tradeHistory.value[0].value.price.status, "unknown");
  assert.deepEqual(readFileSync(join(dataDir, DATA_PATH)), before, "project-status must not mutate durable state");
});

test("project-index rejects incomplete ranges, non-canonical slots and unrecognised options before writing", t => {
  const dir = directory(t);
  const dataDir = join(dir, "data");
  for (const args of [
    ["--source", "fixtures", "--from", "10", "--to", "9"],
    ["--source", "fixtures", "--from", "1.5", "--to", "12"],
    ["--source", "fixtures", "--from", "9007199254740992", "--to", "12"],
    ["--source", "fixtures", "--to", "12"],
    ["--source", "fixtures", "--from", "10", "--to", "12", "--from", "10"],
    ["--source", "fixtures", "--from", "10", "--to", "12", "--typo"],
    ["--source", "other", "--from", "10", "--to", "12"],
  ]) {
    const result = cli(dir, "project-index", ...args, "--data-dir", dataDir);
    assert.equal(result.status, 2, result.stderr);
    assert.equal(existsSync(dataDir), false);
  }
});

test("project CLI only admits explicitly synthetic fixtures and exact bigint encodings", t => {
  const dir = directory(t);
  const badName = join(dir, "events.json");
  const marked = join(dir, "events.synthetic.json");
  const dataDir = join(dir, "data");
  const events = fixtureEvents();
  writeFileSync(badName, JSON.stringify({ synthetic: true, events }));
  assert.equal(cli(dir, ...indexArgs(dataDir), "--fixture", badName).status, 2);
  writeFileSync(marked, JSON.stringify({ synthetic: true, events: [...events, { ...events[0], synthetic: false }] }));
  assert.equal(cli(dir, ...indexArgs(dataDir), "--fixture", marked).status, 2);
  assert.equal(existsSync(dataDir), false);
  // Unsafe JSON numbers must not be coerced to BigInt: let the pipeline quarantine the decoder failure.
  const unsafe = fixtureEvent("synthetic-unsafe-trade", 11, { type: "trade", baseSize: 9007199254740992, quoteSize: "1" }, "trade");
  writeFileSync(marked, JSON.stringify({ synthetic: true, events: [events[1], unsafe, events[0]] }));
  successfulJson(cli(dir, ...indexArgs(dataDir), "--fixture", marked));
  const status = successfulJson(cli(dir, "project-status", "cli-project", "--data-dir", dataDir));
  assert.equal(status.finalized.facts.tradeHistory.value.length, 1);
  assert.equal(status.finalized.facts.tradeHistory.value[0].value.baseSize, "9007199254740993");
});

test("project-status distinguishes missing evidence from an observed project without creating a store", t => {
  const dir = directory(t);
  const dataDir = join(dir, "absent");
  const result = cli(dir, "project-status", "not-observed", "--data-dir", dataDir);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /status unknown/);
  assert.equal(existsSync(dataDir), false);
  assert.equal(cli(dir, "project-status", "not-observed", "--source", "rpc").status, 2);
});

test("RPC project indexing fails closed before provider I/O or a checkpoint", t => {
  const dir = directory(t);
  const dataDir = join(dir, "data");
  const result = cli(dir, "project-index", "--source", "rpc", "--from", "10", "--to", "12", "--data-dir", dataDir);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /RPC project projection unavailable.*no RPC read or checkpoint attempted/);
  assert.equal(existsSync(dataDir), false);
});

test.todo("TODO(frontier: F4): Reconciliation and lifecycle guards — qualified RPC evidence admission and authoritative finality");

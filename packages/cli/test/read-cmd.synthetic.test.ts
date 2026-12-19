import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, test } from "node:test";
import { buildDataset, loadHarnessConfig, serializeDataset } from "@bark/harness";
import { assertReadJson } from "./read-schema.js";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const cli = join(root, "packages/cli/dist/src/entry.js");
const parent = mkdtempSync(join(realpathSync(tmpdir()), "bark-read-cli-"));
const dir = join(parent, "seed");
const file = "dataset.synthetic.json";
const id = (kind: string, suffix: string) => "SYNTHETIC-seed-13-" + kind + "-" + suffix;
const project = id("project", "curve-trading");
const mint = id("token", "curve-trading");
const creator = id("address", "developer");
const beneficiary = id("beneficiary", "launch");
const caseId = id("case", "launch");
let original: Buffer;

async function invoke(args: string[], dataDir: string | null = dir, readOnlyCwd?: string) {
  const env = { ...process.env, BARK_ENV: "synthetic" };
  delete (env as NodeJS.ProcessEnv).BARK_DATA_DIR;
  // Node >=20.11 provides the experimental permission flag; newer
  // supported releases also expose its stable spelling. Neither permits
  // filesystem writes unless an allow-fs-write grant is supplied.
  const flags = readOnlyCwd === undefined ? [] : [
    process.allowedNodeEnvironmentFlags.has("--permission") ? "--permission" : "--experimental-permission",
    "--allow-fs-read=*", "--no-warnings",
  ];
  const result = await spawnAsync(process.execPath, [...flags, cli, ...args, ...(dataDir === null ? [] : ["--data-dir", dataDir])],
    { cwd: readOnlyCwd ?? root, encoding: "utf8", env, timeout: 20_000 });
  assert.ifError(result.error);
  assert.equal(result.signal, null);
  return result;
}
async function output(args: string[], code = 0, dataDir: string | null = dir) {
  const result = await invoke([...args, "--json"], dataDir);
  assert.equal(result.status, code, result.stderr + result.stdout);
  assert.equal(result.stderr, "");
  const payload = JSON.parse(result.stdout);
  assertReadJson(args, payload);
  return payload;
}
function keys(value: object, expected: string[]) {
  assert.deepEqual(Object.keys(value).sort(), [...expected].sort());
}
async function deny(args: string[], code: number, dataDir: string | null = dir) {
  const result = await invoke(args, dataDir);
  assert.equal(result.status, code, result.stdout + result.stderr);
  assert.equal(result.stdout, "");
  assert.ok(result.stderr);
  return result.stderr;
}
const base = ["synthetic", "asOf", "coverage"];
const projectKeys = ["id", "name", "creatorId", "chain", "stageLabel", "actualStage", "finality", "tokenId",
  "fixedSupply", "supplyBasis", "fundingBalances", "evidence", "coverage"];
const unknown = { status: "unknown" };

before(() => {
  const result = spawnSync(process.execPath, [join(root, "scripts/seed.mjs")], {
    cwd: root, env: { ...process.env, BARK_ENV: "synthetic", BARK_DATA_DIR: dir }, encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
  original = readFileSync(join(dir, file));
});
after(() => {
  try {
    assert.deepEqual(readdirSync(dir), [file]);
    assert.deepEqual(readFileSync(join(dir, file)), original);
  } finally { rmSync(parent, { recursive: true, force: true }); }
});

// Every CLI run is still its own process. A test starts its independent runs together and then
// checks the results in its old order, so it reports the same first failure as before. At most
// `slots` processes run at a time, one per spare CPU and no more than eight.
const slots = Math.max(1, Math.min(8, availableParallelism() - 1));
const waiting: (() => void)[] = [];
let running = 0;

interface Run { status: number | null; signal: NodeJS.Signals | null; stdout: string; stderr: string; error?: Error }

// Gives spawnSync's result for one process without blocking the other runs. The process gets
// the same command, arguments, working directory and environment, plus an empty and closed stdin.
// The timeout counts from the start of the process, not from its wait for a slot. When the
// timeout ends, the process gets SIGTERM and the result an ETIMEDOUT error, as with spawnSync.
// A process that cannot start gives status null and its spawn error, like spawnSync.
async function spawnAsync(command: string, args: string[],
  options: { cwd: string; encoding: "utf8"; env: NodeJS.ProcessEnv; timeout: number }): Promise<Run> {
  if (running < slots) running += 1;
  else await new Promise<void>(resolve => waiting.push(resolve));
  try {
    return await new Promise<Run>(resolve => {
      const child = spawn(command, args, { cwd: options.cwd, env: options.env });
      const stdout: Buffer[] = [];
      const stderr: Buffer[] = [];
      let timedOut: Error | undefined;
      const timer = setTimeout(() => {
        timedOut = Object.assign(new Error("spawnSync " + command + " ETIMEDOUT"), { code: "ETIMEDOUT" });
        child.kill("SIGTERM");
      }, options.timeout);
      child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk));
      child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
      child.on("error", error => {
        clearTimeout(timer);
        resolve({ status: null, signal: null, stdout: "", stderr: "", error });
      });
      child.on("close", (status, signal) => {
        clearTimeout(timer);
        resolve({ status, signal, stdout: Buffer.concat(stdout).toString(options.encoding),
          stderr: Buffer.concat(stderr).toString(options.encoding), error: timedOut });
      });
      child.stdin.on("error", () => {});
      child.stdin.end();
    });
  } finally {
    const next = waiting.shift();
    if (next) next();
    else running -= 1;
  }
}

// Lets a test start a run now and await it later, where the old call was. If the test has
// already failed by then, nothing awaits the run, so its own failure is dropped here.
function early<T>(run: Promise<T>): Promise<T> {
  run.catch(() => {});
  return run;
}

// Awaits runs that are already going, in list order. The first failure in that order is the one
// where the old loop stopped.
async function inOrder(runs: Promise<unknown>[]): Promise<void> {
  for (const run of runs) early(run);
  for (const run of runs) await run;
}

test("read project list snapshot preserves supplied units and unknown mint, stage and finality", async () => {
  const listed = early(output(["project", "list"]));
  const limited = early(output(["project", "list", "--limit", "2"]));
  const result = await listed;
  keys(result, [...base, "total", "rows"]);
  assert.equal(result.synthetic, true);
  assert.equal(result.total, 13);
  assert.equal(result.rows.length, 13);
  keys(result.rows[0], projectKeys);
  assert.deepEqual(result.rows[0].fixedSupply, {
    units: "1000000000", mint: null, decimals: 0,
    asset: { kind: "projectToken", projectId: id("project", "draft"), chain: "simulation", decimals: 0 },
  });
  assert.deepEqual(result.rows[0].actualStage, unknown);
  assert.deepEqual(result.rows[0].finality, unknown);
  assert.deepEqual(result.rows[0].coverage, unknown);
  assert.equal((await limited).rows.length, 2);
});

test("read project show snapshot includes observation and requested configuration separately", async () => {
  const result = await output(["project", "show", project]);
  keys(result, [...base, "project"]);
  keys(result.project, [...projectKeys, "identity", "templateVersion", "warnings", "authority", "fees", "path",
    "beneficiaryInstruction", "claimReceiptReference"]);
  assert.equal(result.project.fixedSupply.mint, mint);
  assert.equal(result.project.fixedSupply.units, "1000000000");
  assert.equal(result.project.tokenId.status, "observed");
  assert.deepEqual(result.project.actualStage, unknown);
  assert.deepEqual(result.project.authority.observedMintAuthority, unknown);
  assert.deepEqual(result.project.fundingBalances, unknown);
});

test("discovery snapshot groups fixture labels without implying commitment or near-graduation thresholds", async () => {
  const groups = [
    ["new", ["published", "curve-trading"]],
    ["near-graduation", ["graduation-pending", "migrating"]],
    ["graduated", ["graduated"]],
  ] as const;
  const runs = groups.map(([group]) => early(output(["discovery", "list", "--group", group])));
  for (const [index, [group, stages]] of groups.entries()) {
    const result = await runs[index]!;
    keys(result, [...base, "group", "basis", "total", "rows"]);
    assert.equal(result.group, group);
    assert.equal(result.basis, "synthetic stage label only");
    assert.deepEqual(result.rows.map((row: { stageLabel: string }) => row.stageLabel), stages);
    for (const row of result.rows) {
      assert.deepEqual(row.actualStage, unknown);
      assert.deepEqual(row.finality, unknown);
      assert.deepEqual(row.coverage, unknown);
    }
  }
});

test("token evidence snapshot retains observed, unknown, unavailable values and coverage", async () => {
  const result = await output(["evidence", "token", mint]);
  keys(result, [...base, "subject", "status", "bundles"]);
  assert.deepEqual(result.subject, { kind: "token", mint });
  assert.equal(result.bundles.length, 3);
  keys(result.bundles[0], ["id", "projectId", "subject", "asOf", "entries", "grade", "synthetic", "name"]);
  const entries = result.bundles.flatMap((b: { entries: unknown[] }) => b.entries);
  assert.deepEqual(entries.map((e: { state: string }) => e.state), ["observed", "unknown", "unavailable"]);
  assert.deepEqual(entries[0].coverage, { examined: 1, total: null });
  for (const entry of entries.slice(1)) {
    assert.equal(entry.value, null);
    assert.deepEqual(entry.coverage, { examined: null, total: null });
  }
});

test("creator evidence snapshot uses the developer subject without inferring wallet association", async () => {
  const found = early(output(["evidence", "creator", creator]));
  const absent = early(output(["evidence", "creator", id("creator", "curve-trading")], 3));
  const result = await found;
  keys(result, [...base, "subject", "status", "bundles"]);
  assert.deepEqual(result.subject, { kind: "developer", wallet: creator });
  assert.equal(result.bundles[0].entries[0].state, "observed");
  assert.deepEqual(result.bundles[0].entries[0].coverage, { examined: 1, total: null });
  const missing = await absent;
  assert.equal(missing.status, "unknown");
  assert.deepEqual(missing.bundles, []);
});

test("ledger status snapshot is supplied record presence only, with exact asset units", async () => {
  const found = early(output(["ledger", "status", project, beneficiary]));
  const absent = early(output(["ledger", "status", project, id("beneficiary", "other")]));
  const result = await found;
  keys(result, [...base, "projectId", "beneficiary", "basis", "status", "facts"]);
  assert.equal(result.basis, "supplied record presence only");
  assert.equal(result.status, "observed");
  assert.equal(result.facts.length, 1);
  const fact = result.facts[0];
  assert.equal(fact.kind, "claimReceipt");
  assert.deepEqual(fact.evidence, unknown);
  assert.deepEqual(fact.amount, { units: "53", mint, decimals: 0,
    asset: { kind: "projectToken", projectId: project, chain: "simulation", decimals: 0 } });
  assert.equal("claimable" in result, false);
  const missing = await absent;
  assert.equal(missing.status, "unknown");
  assert.deepEqual(missing.facts, []);
});

test("support case snapshot retains open audit entries and unknown financial impact", async () => {
  const result = await output(["support", "case", caseId]);
  keys(result, [...base, "case"]);
  assert.equal(result.case.id, caseId);
  assert.equal(result.case.status, "open");
  assert.equal(result.case.financialImpact, "unknown");
  assert.deepEqual(result.case.entries.map((entry: { type: string }) => entry.type), ["opened", "note"]);
});

test("harness run snapshot selects a network-free scenario using seed config", async () => {
  const result = await output(["harness", "run", "--scenario", "missing-evidence"]);
  keys(result, ["synthetic", "label", "config", "scenarioCount", "passes", "checkedAssertions", "results", "notCovered"]);
  assert.equal(result.label, "synthetic harness result, not provider qualification");
  assert.equal(result.config.seed, 13);
  assert.equal(result.scenarioCount, 1);
  assert.equal(result.results[0].id, "missing-evidence");
  assert.equal(result.results[0].status, "passed");
  assert.ok(result.checkedAssertions > 0);
});

test("seed inspect snapshot counts stored samples, not real population", async () => {
  const result = await output(["seed", "inspect"]);
  keys(result, [...base, "schemaVersion", "name", "seed", "counts"]);
  assert.equal(result.schemaVersion, 2);
  assert.deepEqual(result.counts, { projects: 13, holders: 4, trades: 2, announcements: 2, supportCases: 1,
    evidenceBundles: 3, creatorEvidenceBundles: 1, ledgerRecords: 1 });
  assert.deepEqual(result.coverage, unknown);
});

test("frontier todos snapshot reads the generated registry including open F5 and F14", async () => {
  const result = await output(["frontier", "todos"], 0, null);
  keys(result, ["count", "rows"]);
  assert.equal(result.count, result.rows.length);
  keys(result.rows[0], ["site", "item", "title", "questions", "design"]);
  for (const item of ["F5", "F14"]) assert.ok(result.rows.some((r: { item: string }) => r.item === item));
  // The registry has no total (owner G3): count its table rows instead.
  const registry = readFileSync(join(root, "docs/frontier-todos.md"), "utf8");
  assert.equal(result.count, registry.split("\n").filter(line => line.startsWith("| [")).length);
  // Sites are file > symbol, never file:line.
  for (const row of result.rows as { site: string }[]) assert.match(row.site, /^(?:packages|scripts)\/\S+ > \S/);
  assert.ok(result.rows.every((row: { site: string }) => !/:\d+$/.test(row.site)));
  const sites = result.rows.map((row: { site: string }) => row.site);
  assert.equal(new Set(sites).size, sites.length, "each site names one marker");
});

const commands = [
  ["project", "list"], ["project", "show", project],
  ["discovery", "list", "--group", "graduated"], ["evidence", "token", mint], ["evidence", "creator", creator],
  ["ledger", "status", project, beneficiary], ["support", "case", caseId],
  ["harness", "run", "--scenario", "missing-evidence"], ["seed", "inspect"],
];

test("all ten read commands run with filesystem writes denied and reject --out", async () => {
  const cwd = join(parent, "readonly");
  mkdirSync(cwd);
  const out = join(cwd, "output.synthetic.json");
  const runs = [...commands, ["frontier", "todos"]].map(args => {
    const dataDir = args[0] === "frontier" ? null : dir;
    return { args, read: early(invoke([...args, "--json"], dataDir, cwd)),
      denied: early(invoke([...args, "--json", "--out", out], dataDir, cwd)) };
  });
  // An explicitly unimplemented scenario still emits its schema-conforming
  // result; frontier actions must not be executed to obtain that result.
  const args = ["harness", "run", "--scenario", "provider-qualification", "--json"];
  const scenario = early(invoke(args, null, cwd));
  for (const run of runs) {
    const result = await run.read;
    assert.equal(result.status, 0, run.args.join(" ") + ": " + result.stderr);
    assert.equal(result.stderr, "");
    assertReadJson(run.args, JSON.parse(result.stdout));
    const denied = await run.denied;
    assert.equal(denied.status, 2, denied.stderr);
    assert.equal(denied.stdout, "");
    assert.match(denied.stderr, /Invalid or unknown option/);
    assert.deepEqual(readdirSync(cwd), []);
  }
  const result = await scenario;
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assertReadJson(args, report);
  assert.equal(report.results[0].status, "not-covered");
  assert.equal(report.checkedAssertions, 0);
  assert.ok(report.notCovered[0].steps.length > 0);
  assert.deepEqual(readdirSync(cwd), []);
  assert.deepEqual(readFileSync(join(dir, file)), original);
});

test("published read schemas reject renamed fields, additional fields and rounded amount types", async () => {
  const runs = [...commands, ["frontier", "todos"]].map(args => [args, early(output(args, 0, args[0] === "frontier" ? null : dir))] as const);
  const args = ["project", "list"];
  const evidenceArgs = ["evidence", "token", mint];
  const harnessArgs = ["harness", "run", "--scenario", "missing-evidence"];
  const seedArgs = ["seed", "inspect"];
  const [listed, evidenceRun, harnessRun, directRun, seedRun] = [output(args), output(evidenceArgs), output(harnessArgs),
    output(["project", "show", id("project", "direct-pool-created")]), output(seedArgs)].map(early);
  for (const [args, run] of runs) {
    const payload = await run;
    const originalKey = Object.keys(payload)[0]!;
    const { [originalKey]: renamed, ...rest } = payload;
    assert.throws(() => assertReadJson(args, { ...rest, renamed }), /does not match/);
    assert.throws(() => assertReadJson(args, { ...payload, extra: true }), /does not match/);
  }
  const payload = await listed;
  payload.rows[0].fixedSupply.units = Number(payload.rows[0].fixedSupply.units);
  assert.throws(() => assertReadJson(args, payload), /does not match/);
  const evidence = await evidenceRun;
  evidence.bundles[1].entries[0].value = "not observed";
  assert.throws(() => assertReadJson(evidenceArgs, evidence), /does not match/);
  const report = await harnessRun;
  report.results[0].status = "not-covered";
  assert.throws(() => assertReadJson(harnessArgs, report), /does not match/);
  report.results[0].status = "passed";
  report.results[0].assertions[0].observed = null;
  assert.throws(() => assertReadJson(harnessArgs, report), /does not match/);
  const direct = await directRun;
  assert.equal(direct.project.path.kind, "directPool");
  const seed = await seedRun;
  seed.schemaVersion = 1;
  assert.throws(() => assertReadJson(seedArgs, seed), /does not match/);
  seed.schemaVersion = 2;
  seed.counts.ledgerRecords = null;
  assert.throws(() => assertReadJson(seedArgs, seed), /does not match/);
});

test("default table output is explicit about absence and never uses assurance terms", () => {
  const runs = [...commands, ["frontier", "todos"]].map(args => [args, early(invoke(args, args[0] === "frontier" ? null : dir))] as const);
  // The secret-scan allowlist pins the test line above byte for byte, so this callback stays
  // synchronous and returns the promise of its checks.
  return (async () => {
    for (const [args, run] of runs) {
      const result = await run;
      assert.equal(result.status, 0, result.stderr);
      assert.ok(result.stdout.trim());
      assert.doesNotMatch(result.stdout.replace(/\b(?:not|never|non|no)[\s_-]*(?:safe|verified)\b|\p{L}+(?:safe|verified)\b/giu, ""), /safe|verified/i); if (args.includes("missing-evidence")) assert.match(result.stdout, /\bnot-verified\b/);
      if (!["frontier", "harness"].includes(args[0]!)) assert.match(result.stdout, /unknown/);
    }
  })();
});

test("strict parser rejects command-specific unknown flags, duplicates and positional arity", async () => {
  await inOrder([
    ...commands.map(args => deny([...args, "--not-an-option"], 2)),
    deny(["frontier", "todos", "--not-an-option"], 2, null),
    deny(["project", "list", "--json", "--json"], 2),
    deny(["project", "list", "--scenario", "missing-evidence"], 2),
    deny(["project", "show"], 2),
    deny(["project", "list", "extra"], 2),
    deny(["ledger", "status", project], 2),
    deny(["discovery", "list"], 2),
    deny(["discovery", "list", "--group", "unknown"], 2),
    deny(["harness", "run", "--scenario", "nonexistent"], 2),
    deny(["seed", "unknown"], 2),
  ]);
});

test("numeric list limits are strict finite decimal integers", async () => {
  const runs: Promise<string>[] = [];
  for (const value of ["NaN", "Infinity", "-1", "0", "2.3", "1e2", "0x10", "1001", "9007199254740993", " "]) {
    runs.push(deny(["project", "list", "--limit=" + value], 2));
    runs.push(deny(["discovery", "list", "--group", "new", "--limit=" + value], 2));
  }
  runs.push(deny(["project", "list", "--limit"], 2, null));
  await inOrder(runs);
});

test("missing data cannot become empty records or zero balances", async () => {
  const runs: Promise<unknown>[] = commands.map(args => deny(args, 3, join(parent, "missing")));
  runs.push(deny(["project", "list"], 3, null));
  runs.push(deny(["support", "case", id("case", "other")], 3));
  runs.push(deny(["project", "show", id("project", "other")], 3));
  const token = output(["evidence", "token", id("token", "other")], 3);
  await inOrder([...runs, token]);
  assert.equal((await token).status, "unknown");
});

test("every data command refuses an unmarked directory before displaying data", async () => {
  const unmarked = join(parent, "unmarked");
  mkdirSync(unmarked);
  const path = join(unmarked, file);
  // An otherwise synthetic test fixture deliberately omits the root marker.
  const data = JSON.parse(original.toString("utf8"));
  delete data.synthetic;
  const bytes = JSON.stringify(data);
  writeFileSync(path, bytes);
  await inOrder(commands.map(async args => assert.match(await deny(args, 4, unmarked), /synthetic marker/)));
  assert.equal(readFileSync(path, "utf8"), bytes);
});

test("malformed, modified and linked seed snapshots are integrity failures with no data leakage", async () => {
  const invalid = join(parent, "invalid");
  mkdirSync(invalid);
  const path = join(invalid, file);
  writeFileSync(path, "{");
  await deny(["seed", "inspect"], 4, invalid);
  const data = JSON.parse(original.toString("utf8"));
  data.projects[0].synthetic = false;
  writeFileSync(path, JSON.stringify(data, null, 2) + "\n");
  await deny(["project", "list"], 4, invalid);
  rmSync(path);
  symlinkSync(join(dir, file), path);
  await deny(["project", "list"], 4, invalid);
});

test("version-one seed snapshots remain readable with explicit absent creator and ledger data", async () => {
  const old = join(parent, "old");
  mkdirSync(old);
  writeFileSync(join(old, file), serializeDataset(buildDataset(loadHarnessConfig(), 1)));
  const inspected = early(output(["seed", "inspect"], 0, old));
  const creatorRun = early(output(["evidence", "creator", creator], 3, old));
  const ledgerRun = early(output(["ledger", "status", project, beneficiary], 3, old));
  const data = await inspected;
  assert.equal(data.schemaVersion, 1);
  assert.equal(data.counts.creatorEvidenceBundles, null);
  assert.equal(data.counts.ledgerRecords, null);
  assert.equal((await creatorRun).status, "unknown");
  assert.equal((await ledgerRun).status, "unavailable");
});

test("ledger journal inspection uses the package codec, rejects unmarked records, and never sums entitlements", async () => {
  const journalDir = join(parent, "journal");
  mkdirSync(journalDir);
  writeFileSync(join(journalDir, file), original);
  const path = join(journalDir, "ledger.synthetic.jsonl");
  const common = { synthetic: true, projectId: project, recordedAt: "2023-11-14T22:13:33.000Z", evidence: unknown,
    asset: { kind: "chainAsset", chain: "simulation", assetId: "SYNTHETIC-asset", decimals: 6 }, amount: "9007199254740993" };
  const receipt = { ...common, id: "SYNTHETIC-receipt", kind: "claimReceipt", claimRequestId: "SYNTHETIC-request",
    beneficiaryId: beneficiary, idempotencyKey: "SYNTHETIC-key" };
  const entitlement = { ...common, kind: "entitlement", id: "SYNTHETIC-entitlement",
    beneficiaryId: beneficiary, accrualPeriodId: "SYNTHETIC-period", carriedFraction: { millionthsOfBaseUnit: "0" } };
  const bytes = [receipt, entitlement].map(record => JSON.stringify(record)).join("\n") + "\n";
  writeFileSync(path, bytes);
  const result = await output(["ledger", "status", project, beneficiary], 0, journalDir);
  assert.equal(result.facts.length, 1);
  assert.equal(result.facts[0].amount.units, "9007199254740993");
  assert.equal(result.facts[0].amount.decimals, 6);
  assert.equal(result.facts[0].amount.mint, null);
  assert.equal(result.facts[0].amount.asset.assetId, "SYNTHETIC-asset");
  assert.equal(readFileSync(path, "utf8"), bytes);
  writeFileSync(path, JSON.stringify({ ...receipt, synthetic: undefined }) + "\n");
  await deny(["ledger", "status", project, beneficiary], 4, journalDir);
  writeFileSync(path, "{");
  await deny(["ledger", "status", project, beneficiary], 4, journalDir);
});

test("read-only ledger query validates journal entry output with exact supplied denomination", async () => {
  const journalDir = join(parent, "readonly-ledger");
  mkdirSync(journalDir);
  writeFileSync(join(journalDir, file), original);
  const evidence = { id: id("reference", "journal"), source: "SYNTHETIC fixture", observedAt: "2023-11-14T22:13:33.000Z" };
  const record = {
    synthetic: true, kind: "journalEntry", id: id("journal", "entry"), projectId: project,
    recordedAt: evidence.observedAt, evidence: { status: "observed", reference: evidence },
    debitAccount: { id: id("account", "debit"), fundClass: "user-funds" },
    creditAccount: { id: id("account", "credit"), fundClass: "user-funds" },
    asset: { kind: "chainAsset", chain: "simulation", assetId: id("asset", "opaque"), decimals: 6 },
    amount: "9007199254740993", idempotencyKey: id("record", "journal"),
    beneficiary: { status: "observed", value: beneficiary, evidence },
  };
  const journal = join(journalDir, "ledger.synthetic.jsonl");
  const bytes = JSON.stringify(record) + "\n";
  writeFileSync(journal, bytes);
  const cwd = join(parent, "ledger-cwd");
  mkdirSync(cwd);
  const args = ["ledger", "status", project, beneficiary, "--json"];
  const result = await invoke(args, journalDir, cwd);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, "");
  const payload = JSON.parse(result.stdout);
  assertReadJson(args, payload);
  assert.equal(payload.status, "observed");
  assert.equal(payload.facts.length, 1);
  assert.deepEqual(payload.facts[0], { ...record, amount: { units: record.amount, mint: null, decimals: 6, asset: record.asset } });
  assert.equal(readFileSync(journal, "utf8"), bytes);
  assert.deepEqual(readFileSync(join(journalDir, file)), original);
  assert.deepEqual(readdirSync(journalDir).sort(), [file, "ledger.synthetic.jsonl"].sort());
  assert.deepEqual(readdirSync(cwd), []);
});

test.todo("TODO(frontier: F14): FRONTIER-WORK compliance-sensitive real-data read format, access and retention require owner decisions");

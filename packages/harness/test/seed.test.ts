import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync,
  realpathSync, rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { LIFECYCLE_STATES } from "@bark/lifecycle";
import { loadHarnessConfig, type HarnessConfig } from "../src/config.js";
import { buildDataset, serializeDataset } from "../src/seed.js";

const seedScript = fileURLToPath(new URL("../../../../scripts/seed.mjs", import.meta.url));
const alternatePath = fileURLToPath(new URL("../../config/alternate.synthetic.json", import.meta.url));
const filename = "dataset.synthetic.json";
const disclaimer = "synthetic harness result, not provider qualification";

function temporary(t: TestContext): string {
  const parent = mkdtempSync(join(realpathSync(tmpdir()), "bark-seed-test-"));
  t.after(() => rmSync(parent, { recursive: true, force: true }));
  return parent;
}

type RunSeed = (io: {
  argv: string[];
  env: NodeJS.ProcessEnv;
  stdout: { write(chunk: string): unknown };
  stderr: { write(chunk: string): unknown };
}) => number;
const { runSeed } = await import(new URL("../../../../scripts/seed.mjs", import.meta.url).href) as { runSeed: RunSeed };

// The exporter in this process, with exactly the environment a child would get (process.env is
// swapped for the call, since some modules read it directly) and captured output.
function seedInProcess(argv: string[], env: NodeJS.ProcessEnv) {
  const previous = { ...process.env };
  for (const key of Object.keys(process.env)) delete process.env[key];
  Object.assign(process.env, env);
  let stdout = "";
  let stderr = "";
  try {
    const status = runSeed({ argv, env, stdout: { write(chunk) { stdout += chunk; } }, stderr: { write(chunk) { stderr += chunk; } } });
    return { status, stdout, stderr, signal: null };
  } finally {
    for (const key of Object.keys(process.env)) delete process.env[key];
    Object.assign(process.env, previous);
  }
}

// `spawn: true` keeps a real `node scripts/seed.mjs` smoke: entry point, exit code and streams.
function seed(target: string | undefined, options: { production?: boolean; config?: string; spawn?: boolean } = {}) {
  const env: NodeJS.ProcessEnv = { ...process.env, BARK_ENV: options.production ? "production" : "synthetic" };
  // Ensure tests can never use the calling shell's target store.
  delete env.BARK_DATA_DIR;
  if (target !== undefined) env.BARK_DATA_DIR = target;
  const argv = options.config ? ["--config", options.config] : [];
  if (!options.spawn) return seedInProcess(argv, env);
  const result = spawnSync(process.execPath, [seedScript, ...argv], {
    env, encoding: "utf8", timeout: 15_000,
  });
  if (result.error) throw result.error;
  assert.equal(result.signal, null);
  return result;
}

function successful(target: string, config?: string, spawn = false) {
  const result = seed(target, { config, spawn });
  assert.equal(result.status, 0, result.stderr);
  assert.ok(result.stdout.includes(disclaimer));
  assert.deepEqual(readdirSync(target), [filename]);
  const raw = readFileSync(join(target, filename));
  const calculated = createHash("sha256").update(raw).digest("hex");
  assert.ok(result.stdout.includes("sha256: " + calculated));
  return { raw, calculated };
}

function denied(target: string | undefined, match: RegExp, production = false, spawn = false) {
  const result = seed(target, { production, spawn });
  assert.equal(result.status, 1, result.stdout + "\n" + result.stderr);
  assert.match(result.stderr, match);
  assert.equal(result.stdout, "");
}

interface SeedRecord {
  readonly synthetic: true;
  readonly name: string;
}

interface ProjectRecord extends SeedRecord {
  readonly id: string;
  readonly stage: string;
  readonly identity: { readonly name: string };
  readonly supply: { readonly fixedSupply: {
    readonly units: string;
    readonly asset: { readonly decimals: number };
  } };
}

interface SeedDataset extends SeedRecord {
  readonly config: HarnessConfig;
  readonly projects: readonly ProjectRecord[];
  readonly holders: readonly (SeedRecord & {
    readonly projectId: string;
    readonly amount: { readonly status: string; readonly value: { readonly units: string } };
  })[];
  readonly trades: readonly (SeedRecord & {
    readonly projectId: string;
    readonly baseAmount: { readonly status: string; readonly value: { readonly units: string } };
    readonly quoteAmount: { readonly status: string };
    readonly price: { readonly status: string };
    readonly finality: { readonly status: string };
  })[];
  readonly announcements: readonly (SeedRecord & { readonly projectId: string })[];
  readonly supportCases: readonly (SeedRecord & {
    readonly status: string;
    readonly financialImpact: string;
    readonly entries: readonly SeedRecord[];
  })[];
  readonly evidenceBundles: readonly (SeedRecord & {
    readonly entries: readonly (SeedRecord & {
      readonly state: string;
      readonly value: unknown;
      readonly confidence: unknown;
    })[];
  })[];
}

function decode(raw: Buffer): SeedDataset {
  return JSON.parse(raw.toString("utf8")) as SeedDataset;
}

function assertMarked(record: SeedRecord) {
  assert.equal(record.synthetic, true);
  assert.match(record.name, /SYNTHETIC/);
}

test("seed refuses production without even creating the requested directory", t => {
  const parent = temporary(t);
  const absent = join(parent, "absent");
  denied(absent, /production/i, true, true);
  assert.equal(existsSync(absent), false);
  const existing = join(parent, "existing");
  mkdirSync(existing);
  writeFileSync(join(existing, "sentinel.txt"), "untouched");
  denied(existing, /production/i, true);
  assert.deepEqual(readdirSync(existing), ["sentinel.txt"]);
  assert.equal(readFileSync(join(existing, "sentinel.txt"), "utf8"), "untouched");
});

test("seed requires an explicit data directory with existing parents", t => {
  const parent = temporary(t);
  denied(undefined, /BARK_DATA_DIR/);
  denied("", /BARK_DATA_DIR/);
  const absentParent = join(parent, "absent-parent");
  denied(join(absentParent, "target"), /ENOENT|parent/);
  assert.equal(existsSync(absentParent), false);
});

test("seed refuses unrecognized nonempty stores, preserving every entry", t => {
  const parent = temporary(t);
  const target = join(parent, "store");
  mkdirSync(target);
  const foreign = join(target, "foreign.txt");
  writeFileSync(foreign, "SYNTHETIC filename text is not a dataset");
  denied(target, /nonempty|unrecognized/i);
  assert.deepEqual(readdirSync(target), ["foreign.txt"]);
  assert.equal(readFileSync(foreign, "utf8"), "SYNTHETIC filename text is not a dataset");
});

test("seed refuses a tampered or malformed dataset even when the root is marked synthetic", t => {
  const parent = temporary(t);
  const target = join(parent, "store");
  const { raw } = successful(target);
  const path = join(target, filename);
  // Root label is still true, but a single nested record lost its marker.
  const tampered = decode(raw);
  const projects = tampered.projects.map((project, i) =>
    i === 0 ? { ...project, synthetic: false } : project);
  const corrupted = JSON.stringify({ ...tampered, projects }, null, 2) + "\n";
  writeFileSync(path, corrupted);
  denied(target, /non-synthetic|malformed/i);
  assert.deepEqual(readdirSync(target), [filename]);
  assert.equal(readFileSync(path, "utf8"), corrupted);
  writeFileSync(path, "{");
  denied(target, /non-synthetic|malformed/i);
  assert.equal(readFileSync(path, "utf8"), "{");
});

test("seed marks every dataset record and covers each lifecycle and evidence state", t => {
  const parent = temporary(t);
  const { raw } = successful(join(parent, "store"));
  const data = decode(raw);
  assertMarked(data);
  assertMarked(data.config);
  assert.equal(data.projects.length, LIFECYCLE_STATES.length);
  assert.deepEqual(data.projects.map(project => project.stage), LIFECYCLE_STATES);
  assert.equal(new Set(data.projects.map(project => project.id)).size, data.projects.length);

  for (const collection of [
    data.projects, data.holders, data.trades, data.announcements, data.supportCases, data.evidenceBundles,
  ]) {
    assert.ok(collection.length > 0);
    for (const record of collection) assertMarked(record);
  }
  for (const project of data.projects) {
    assert.match(project.identity.name, /SYNTHETIC/);
    assert.equal(project.supply.fixedSupply.units, String(data.config.planning.maxSupply));
    assert.equal(project.supply.fixedSupply.asset.decimals, 0); // fictional token only
  }
  const projectIds = new Set(data.projects.map(project => project.id));
  for (const holder of data.holders) {
    assert.ok(projectIds.has(holder.projectId));
    assert.equal(holder.amount.status, "observed");
    assert.match(holder.amount.value.units, /^\d+$/);
  }
  for (const trade of data.trades) {
    assert.ok(projectIds.has(trade.projectId));
    assert.equal(trade.baseAmount.status, "observed");
    assert.match(trade.baseAmount.value.units, /^\d+$/);
    assert.deepEqual(trade.quoteAmount, { status: "unknown" });
    assert.deepEqual(trade.price, { status: "unknown" });
    assert.deepEqual(trade.finality, { status: "unknown" });
  }
  for (const announcement of data.announcements) assert.ok(projectIds.has(announcement.projectId));
  for (const supportCase of data.supportCases) {
    assert.equal(supportCase.status, "open");
    assert.equal(supportCase.financialImpact, "unknown");
    assert.ok(supportCase.entries.length >= 2);
    for (const entry of supportCase.entries) assertMarked(entry);
  }
  const entries = data.evidenceBundles.flatMap(bundle => bundle.entries);
  assert.deepEqual(entries.map(entry => entry.state).sort(), ["observed", "unavailable", "unknown"]);
  for (const entry of entries) {
    assertMarked(entry);
    if (entry.state !== "observed") {
      assert.equal(entry.value, null);
      assert.equal(entry.confidence, null);
    } else assert.notEqual(entry.value, null);
  }
});

test("seed is deterministic across separate directories and repeated same-directory runs", t => {
  const parent = temporary(t);
  const firstPath = join(parent, "one");
  const first = successful(firstPath, undefined, true);
  const second = successful(join(parent, "two"));
  const replay = successful(firstPath);
  assert.equal(first.calculated, second.calculated);
  assert.equal(first.calculated, replay.calculated);
  assert.deepEqual(first.raw, second.raw);
  assert.deepEqual(first.raw, replay.raw);
});

test("alternate seed config changes every project supply and ID and safely replaces a verified synthetic dataset", t => {
  const parent = temporary(t);
  const target = join(parent, "store");
  const preferred = successful(target);
  const alternate = successful(target, alternatePath);
  const other = successful(join(parent, "other"), alternatePath);
  const before = decode(preferred.raw);
  const after = decode(alternate.raw);
  const expected = loadHarnessConfig(alternatePath);
  assert.notEqual(preferred.calculated, alternate.calculated);
  assert.equal(alternate.calculated, other.calculated);
  assert.deepEqual(after.config, expected);
  assert.notEqual(after.config.seed, before.config.seed);
  assert.notEqual(after.config.planning.maxSupply, before.config.planning.maxSupply);
  assert.deepEqual(after.projects.map(p => p.stage), before.projects.map(p => p.stage));
  for (const changed of after.projects) {
    const original = before.projects.find(p => p.stage === changed.stage);
    assert.ok(original);
    assert.notEqual(changed.id, original.id);
    assert.notEqual(changed.supply.fixedSupply.units, original.supply.fixedSupply.units);
    assert.equal(changed.supply.fixedSupply.units, String(expected.planning.maxSupply));
  }
  const restored = successful(target);
  assert.equal(restored.calculated, preferred.calculated);
});

test("seed refuses symlink directory, symlink ancestors, and linked store files without touching targets", t => {
  const parent = temporary(t);
  const legitimate = join(parent, "legitimate");
  const original = successful(legitimate);
  const dataPath = join(legitimate, filename);
  const targetLink = join(parent, "directory-link");
  symlinkSync(legitimate, targetLink, "dir");
  denied(targetLink, /symlink|linked/i);
  denied(join(targetLink, "child"), /symlink|linked/i);
  assert.equal(existsSync(join(legitimate, "child")), false);

  const fileLink = join(parent, "file-link");
  mkdirSync(fileLink);
  symlinkSync(dataPath, join(fileLink, filename), "file");
  denied(fileLink, /linked|non-regular/i);
  const hardLink = join(parent, "hard-link");
  mkdirSync(hardLink);
  linkSync(dataPath, join(hardLink, filename));
  denied(hardLink, /linked|non-regular/i);
  assert.deepEqual(readFileSync(dataPath), original.raw);
  assert.deepEqual(readdirSync(legitimate), [filename]);
  assert.deepEqual(readdirSync(fileLink), [filename]);
  assert.deepEqual(readdirSync(hardLink), [filename]);
});


test("seed upgrades only a recognized schema-v1 export to the expanded synthetic read fixtures", t => {
  const parent = temporary(t);
  const target = join(parent, "store");
  mkdirSync(target);
  const oldBytes = serializeDataset(buildDataset(loadHarnessConfig(), 1));
  writeFileSync(join(target, filename), oldBytes);
  const result = successful(target);
  const data = JSON.parse(result.raw.toString("utf8"));
  assert.equal(data.schemaVersion, 2);
  assert.equal(data.creatorEvidenceBundles.length, 1);
  assertMarked(data.creatorEvidenceBundles[0]);
  assertMarked(data.creatorEvidenceBundles[0].entries[0]);
  assert.equal(data.ledgerRecords.length, 1);
  assertMarked(data.ledgerRecords[0]);
  assert.equal(data.ledgerRecords[0].evidence.status, "unknown");
  assert.deepEqual(data.projects, JSON.parse(oldBytes).projects);
  assert.deepEqual(successful(target).raw, result.raw);
});

/**
 * SYNTHETIC determinism characterisation of the seed generator (src/seed.ts)
 * and its read model (src/seed-read.ts). Queue item w2-11; test-only, no
 * source change. What this file pins:
 *
 * - buildDataset/serializeDataset bytes depend only on the parsed config and
 *   the schema version. They do not depend on the process, the time zone,
 *   the locale, the wall clock, Math.random or the key order
 *   of the config input, because parseHarnessConfig rebuilds every config
 *   object in a fixed key order.
 * - Characterised divergence: buildDataset embeds the config object it
 *   receives without change. An unparsed HarnessConfig with another key
 *   order gives the same members in another order, so other bytes. The read
 *   model refuses such a snapshot (exit 4); parseHarnessConfig restores the
 *   canonical bytes.
 * - Admission is byte-exact: reordered, reformatted or truncated copies of a
 *   valid snapshot are integrity failures (exit 4), never partial reads.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import fc from "fast-check";
import { loadConfigurationA } from "@bark/curve";
import {
  buildDataset, loadHarnessConfig, openSeedReadModel, parseHarnessConfig, ReadDataError,
  SEED_FILENAME, serializeDataset, type HarnessConfig,
} from "../src/index.js";

const harnessEntry = new URL("../src/index.js", import.meta.url).href;
const preferredPath = fileURLToPath(new URL("../../config/harness.synthetic.json", import.meta.url));
const alternatePath = fileURLToPath(new URL("../../config/alternate.synthetic.json", import.meta.url));
const CONFIG_PATHS = { preferred: preferredPath, alternate: alternatePath } as const;
type Label = keyof typeof CONFIG_PATHS;
const VERSIONS = [1, 2] as const;
type Version = typeof VERSIONS[number];
const CASES = (Object.keys(CONFIG_PATHS) as Label[])
  .flatMap(label => VERSIONS.map(version => [label, version] as const));
const INTEGRITY = "Synthetic dataset integrity failure";

const sha256 = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
const canonical = (config: HarnessConfig, version: Version = 2) => serializeDataset(buildDataset(config, version));
const rawConfig = (path: string) => JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;

/** SHA-256 per case, keyed like "preferred-v2"; configs load fresh in the given order. */
function hashCases(order: readonly (readonly [Label, Version])[]): Record<string, string> {
  return Object.fromEntries(order.map(([label, version]) =>
    [label + "-v" + version, sha256(canonical(loadHarnessConfig(CONFIG_PATHS[label]), version))]));
}

function temporary(t: TestContext): string {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), "bark-seed-determinism-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function refused(dir: string, exitCode: 3 | 4, message: string): void {
  assert.throws(() => openSeedReadModel(dir), (error: unknown) =>
    error instanceof ReadDataError && error.exitCode === exitCode && error.message === message);
}

/** Rebuilds every plain object with keys in the order `order` returns. Array element order is kept. */
function reorder(value: unknown, order: (keys: string[]) => string[]): unknown {
  if (Array.isArray(value)) return value.map(item => reorder(item, order));
  if (value === null || typeof value !== "object") return value;
  const record = value as Record<string, unknown>;
  return Object.fromEntries(order(Object.keys(record)).map(key => [key, reorder(record[key], order)]));
}
const reversed = (keys: string[]) => [...keys].reverse();
/** Seeded Fisher-Yates over xorshift32, so a fast-check counterexample replays exactly. */
function shuffled(seed: number): (keys: string[]) => string[] {
  let state = seed >>> 0 || 1;
  return keys => {
    const out = [...keys];
    for (let i = out.length - 1; i > 0; i--) {
      state ^= state << 13; state ^= state >>> 17; state ^= state << 5; state >>>= 0;
      const j = state % (i + 1);
      [out[i], out[j]] = [out[j]!, out[i]!];
    }
    return out;
  };
}

test("repeated and interleaved same-process builds give identical bytes for both configs and schema versions", () => {
  const forward = hashCases(CASES);
  assert.deepEqual(hashCases([...CASES].reverse()), forward);
  // Non-vacuous: the config and the schema version each change the bytes.
  assert.equal(new Set(Object.values(forward)).size, CASES.length);
  for (const digest of Object.values(forward)) assert.match(digest, /^[0-9a-f]{64}$/);

  const preferred = loadHarnessConfig(preferredPath);
  const dataset = buildDataset(preferred);
  const bytes = serializeDataset(dataset);
  assert.equal(serializeDataset(dataset), bytes);
  // A build of another config in between leaves no state behind.
  canonical(loadHarnessConfig(alternatePath), 1);
  assert.equal(canonical(preferred), bytes);
  assert.equal(canonical(loadHarnessConfig(preferredPath)), bytes);
});

interface ChildReport {
  readonly hashes: Record<string, string>;
  readonly timeZone: string;
  readonly locale: string;
  readonly offsetMinutes: number;
  readonly clock: readonly number[];
  readonly random: number;
  readonly grouped: string;
}
const FUTURE_MS = Date.UTC(2099, 11, 31, 23, 59, 59, 999);
// Runs as an ES module in a fresh node process.
// The wall clock moves to 2099 and Math.random is pinned
// before the harness loads, so a read of either one would
// change the hashes that the parent compares.
const CHILD_SOURCE = `
const [entry, preferred, alternate, directory, asOf] = process.argv.slice(1);
const RealDate = Date;
globalThis.Date = class extends RealDate {
  constructor(...args) { if (args.length === 0) super(${FUTURE_MS}); else super(...args); }
  static now() { return ${FUTURE_MS}; }
};
Math.random = () => 0.125;
const { createHash } = await import("node:crypto");
const { writeFileSync } = await import("node:fs");
const { join } = await import("node:path");
const harness = await import(entry);
const hashes = {};
for (const [label, path] of [["preferred", preferred], ["alternate", alternate]]) {
  for (const version of [1, 2]) {
    const bytes = harness.serializeDataset(harness.buildDataset(harness.loadHarnessConfig(path), version));
    hashes[label + "-v" + version] = createHash("sha256").update(bytes).digest("hex");
  }
}
writeFileSync(join(directory, harness.SEED_FILENAME),
  harness.serializeDataset(harness.buildDataset(harness.loadHarnessConfig(preferred))));
const options = new Intl.DateTimeFormat().resolvedOptions();
process.stdout.write(JSON.stringify({
  hashes, timeZone: options.timeZone, locale: options.locale,
  offsetMinutes: new Date(Number(asOf)).getTimezoneOffset(),
  clock: [Date.now(), new Date().getTime()], random: Math.random(),
  grouped: (1234567.5).toLocaleString(),
}));
`;
// UTC+14 with Turkish locale data, and a negative half-hour offset with
// Indian digit grouping. Offsets are taken at the dataset's own instant
// (Kiritimati moved across the date line in 1995).
const HOSTS = [
  { zone: "Pacific/Kiritimati", lang: "tr_TR.UTF-8", locale: "tr-TR", offsetMinutes: -840 },
  { zone: "America/St_Johns", lang: "en_IN.UTF-8", locale: "en-IN", offsetMinutes: 210 },
] as const;

test("child node processes in far time zones and locales, with a shifted clock, hash every build identically", t => {
  const expected = hashCases(CASES);
  const preferredBytes = canonical(loadHarnessConfig(preferredPath));
  const asOf = Date.parse(buildDataset(loadHarnessConfig(preferredPath)).asOf);
  const grouped: string[] = [];
  for (const host of HOSTS) {
    const dir = temporary(t);
    const result = spawnSync(process.execPath, [
      "--input-type=module", "-e", CHILD_SOURCE, "--",
      harnessEntry, preferredPath, alternatePath, dir, String(asOf),
    ], {
      // A literal environment: nothing is inherited from this process. The
      // explicit synthetic test profile stands in for what a node:test child
      // infers, so the fixture announcements may be posted.
      env: { TZ: host.zone, LANG: host.lang, LC_ALL: host.lang, BARK_FRONTIER_PROFILE: "test" },
      encoding: "utf8", timeout: 60_000,
    });
    if (result.error) throw result.error;
    assert.equal(result.signal, null);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, "");
    const report = JSON.parse(result.stdout) as ChildReport;
    // The child really ran elsewhere: zone, offset at the dataset instant, locale, clock, random.
    assert.equal(report.timeZone, host.zone);
    assert.equal(report.offsetMinutes, host.offsetMinutes);
    assert.equal(report.locale, host.locale);
    assert.deepEqual(report.clock, [FUTURE_MS, FUTURE_MS]);
    assert.equal(report.random, 0.125);
    assert.deepEqual(report.hashes, expected);
    // The child's snapshot reopens here, under this process's zone and locale.
    assert.equal(readFileSync(join(dir, SEED_FILENAME), "utf8"), preferredBytes);
    assert.equal(serializeDataset(openSeedReadModel(dir).dataset), preferredBytes);
    grouped.push(report.grouped);
  }
  // Locale-sensitive formatting was live, and differed between the two children.
  assert.equal(new Set(grouped).size, HOSTS.length);
});

test("parseHarnessConfig canonicalises any input key order, inline planning included, to identical dataset bytes", () => {
  const preferredRaw = rawConfig(preferredPath);
  const shapes = [
    { raw: preferredRaw, config: loadHarnessConfig(preferredPath) },
    // The named reference and the same planning values written inline parse to one config.
    { raw: { ...preferredRaw, planning: { ...loadConfigurationA() } }, config: loadHarnessConfig(preferredPath) },
    { raw: rawConfig(alternatePath), config: loadHarnessConfig(alternatePath) },
  ];
  let runs = 0;
  let reordered = 0;
  for (const shape of shapes) {
    const expected = VERSIONS.map(version => canonical(shape.config, version));
    // Deterministic edge: every object reversed, the order furthest from the file's.
    const backwards = reorder(shape.raw, reversed);
    assert.notEqual(JSON.stringify(backwards), JSON.stringify(shape.raw));
    assert.deepEqual(VERSIONS.map(version => canonical(parseHarnessConfig(backwards), version)), expected);
    fc.assert(fc.property(fc.integer({ min: 1, max: 0x7fff_ffff }), seed => {
      const input = reorder(shape.raw, shuffled(seed));
      runs++;
      if (JSON.stringify(input) !== JSON.stringify(shape.raw)) reordered++;
      const config = parseHarnessConfig(input);
      assert.deepEqual(config, shape.config);
      VERSIONS.forEach((version, i) => assert.equal(canonical(config, version), expected[i]));
    }), { seed: 1102, numRuns: 40 });
  }
  // Non-vacuous: most samples really moved at least one key.
  assert.ok(reordered > runs / 2, reordered + " of " + runs + " samples reordered");
});

test("a config file written in another key order loads to the canonical dataset bytes", t => {
  const dir = temporary(t);
  for (const [label, path] of Object.entries(CONFIG_PATHS)) {
    const original = rawConfig(path);
    const expected = canonical(loadHarnessConfig(path));
    for (const [name, order] of [["reversed", reversed], ["shuffled", shuffled(20261220)]] as const) {
      const file = join(dir, label + "-" + name + ".synthetic.json");
      const text = JSON.stringify(reorder(original, order), null, 2) + "\n";
      assert.notEqual(JSON.stringify(JSON.parse(text)), JSON.stringify(original));
      writeFileSync(file, text);
      assert.equal(canonical(loadHarnessConfig(file)), expected);
    }
  }
});

test("an unparsed reordered config keeps its key order in the bytes and the read model refuses it", t => {
  const dir = temporary(t);
  const path = join(dir, SEED_FILENAME);
  const parsed = loadHarnessConfig(alternatePath);
  // A hand-built HarnessConfig that skips parseHarnessConfig: same members, every object reversed.
  const handmade = reorder(parsed, reversed) as HarnessConfig;
  assert.deepEqual(handmade, parsed);
  const expected = canonical(parsed);
  const echoed = canonical(handmade);
  assert.notEqual(echoed, expected);
  assert.equal(echoed.length, expected.length);
  assert.deepEqual(JSON.parse(echoed), JSON.parse(expected));
  // Only the embedded config moved: every other member keeps its bytes.
  const { config: echoedConfig, ...echoedRest } = JSON.parse(echoed) as Record<string, unknown>;
  const { config: expectedConfig, ...expectedRest } = JSON.parse(expected) as Record<string, unknown>;
  assert.notEqual(JSON.stringify(echoedConfig), JSON.stringify(expectedConfig));
  assert.equal(JSON.stringify(echoedRest), JSON.stringify(expectedRest));
  // parseHarnessConfig is the canonicalising step.
  assert.equal(canonical(parseHarnessConfig(handmade)), expected);

  writeFileSync(path, echoed);
  refused(dir, 4, INTEGRITY);
  assert.equal(readFileSync(path, "utf8"), echoed);
  writeFileSync(path, expected);
  assert.equal(serializeDataset(openSeedReadModel(dir).dataset), expected);
});

test("the read model refuses reordered and reformatted copies of one valid snapshot file", t => {
  const dir = temporary(t);
  const path = join(dir, SEED_FILENAME);
  for (const version of VERSIONS) {
    const bytes = canonical(loadHarnessConfig(preferredPath), version);
    const members: unknown = JSON.parse(bytes);
    const copies = [
      JSON.stringify(reorder(members, reversed), null, 2) + "\n",
      JSON.stringify(members) + "\n",
      JSON.stringify(members, null, 4) + "\n",
      bytes.replaceAll("\n", "\r\n"),
      "\uFEFF" + bytes,
      bytes + "\n",
      " " + bytes,
    ];
    for (const copy of copies) {
      // Same members as the snapshot; only the bytes differ.
      assert.notEqual(copy, bytes);
      assert.deepEqual(JSON.parse(copy.replace(/^\uFEFF/, "")), members);
      writeFileSync(path, copy);
      refused(dir, 4, INTEGRITY);
      assert.deepEqual(readFileSync(path), Buffer.from(copy));
    }
    writeFileSync(path, bytes);
    assert.equal(serializeDataset(openSeedReadModel(dir).dataset), bytes);
  }
});

test("every config and schema version round-trips through the snapshot file unchanged", t => {
  for (const [label, version] of CASES) {
    const dir = temporary(t);
    const path = join(dir, SEED_FILENAME);
    const expected = buildDataset(loadHarnessConfig(CONFIG_PATHS[label]), version);
    const bytes = serializeDataset(expected);
    writeFileSync(path, bytes);
    const model = openSeedReadModel(dir);
    assert.deepEqual(model.dataset, expected, label + "-v" + version);
    assert.equal(serializeDataset(model.dataset), bytes);
    assert.equal(sha256(serializeDataset(model.dataset)), sha256(readFileSync(path)));
    assert.deepEqual(readdirSync(dir), [SEED_FILENAME]);
    assert.equal(readFileSync(path, "utf8"), bytes);
    // Lossless bigints: the file holds decimal strings; the reopened model holds bigint values again.
    const holder = model.dataset.holders[0]!;
    assert.equal(typeof holder.amount.value.units, "bigint");
    if (version === 2) {
      const record = model.dataset.ledgerRecords![0]!;
      assert.equal(typeof record.amount, "bigint");
      assert.equal(JSON.parse(bytes).ledgerRecords[0].amount, record.amount.toString());
    } else {
      assert.equal(model.dataset.ledgerRecords, undefined);
    }
    // A second open of the same bytes gives an equal but separate copy.
    const again = openSeedReadModel(dir).dataset;
    assert.deepEqual(again, model.dataset);
    assert.notEqual(again, model.dataset);
  }
});

test("truncated snapshots give ReadDataError 4 for every config and version and stay untouched", t => {
  const dir = temporary(t);
  const path = join(dir, SEED_FILENAME);
  for (const [label, version] of CASES) {
    const bytes = Buffer.from(canonical(loadHarnessConfig(CONFIG_PATHS[label]), version));
    const members = JSON.parse(bytes.toString("utf8")) as { holders: unknown[] };
    const cuts = [0, 1, bytes.length >> 1, bytes.length - 2, bytes.length - 1].map(length => bytes.subarray(0, length));
    // Still well-formed JSON, with the last holder record cut off.
    cuts.push(Buffer.from(JSON.stringify({ ...members, holders: members.holders.slice(0, -1) }, null, 2) + "\n"));
    for (const cut of cuts) {
      writeFileSync(path, cut);
      refused(dir, 4, INTEGRITY);
      assert.deepEqual(readFileSync(path), cut);
      assert.deepEqual(readdirSync(dir), [SEED_FILENAME]);
    }
    // Dropping only the final newline still parses as JSON; the bytes alone refuse it.
    assert.doesNotThrow(() => JSON.parse(bytes.subarray(0, bytes.length - 1).toString("utf8")));
  }
  // Truncation stays distinct from absence: a missing snapshot reads as unavailable (exit 3).
  rmSync(path);
  refused(dir, 3, "Synthetic dataset unavailable");
});

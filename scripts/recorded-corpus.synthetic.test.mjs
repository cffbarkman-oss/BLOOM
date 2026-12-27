import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { encodeBase58 } from "../packages/solana/dist/src/base58.js";
import { fixtureDigest, sha256 } from "./check-recorded-fixtures.mjs";
import { candidatePrograms, classifyTransaction } from "./devnet-programs.mjs";
import {
  corpusRecordDigest, corpusRecordFilename, makeManifest, readProgramCorpus, validateCorpusRecord,
} from "./recorded-corpus.mjs";
import "./check-recorded-fixtures.synthetic.test.mjs";

const launch = Object.values(candidatePrograms).find(program => program.name === "Raydium LaunchLab");
const unrelated = encodeBase58(Buffer.alloc(32, 23));
const prefix = category => Object.keys(launch.discriminators).find(key => launch.discriminators[key].category === category);
const address = launch.id;
const syntheticSignature = index => encodeBase58(Buffer.alloc(64, index));
const instruction = programId => ({
  programId, accounts: [], dataSha256: sha256("invented opaque data"), parsedType: null, stackHeight: null,
});
const captureTime = "2026-12-05T01:02:03.000Z";

function record(index = 4, slot = "9", status = "succeeded", category = "buy") {
  // This record is an invented validator input, not a retained transaction.
  // All writes below are to disposable directories outside the repository.
  const fixture = {
    schemaVersion: 2,
    recorded: true,
    synthetic: false,
    cluster: "devnet",
    captureProfile: "devnet-read-only",
    signature: syntheticSignature(index),
    slot,
    blockTime: null,
    programId: unrelated,
    programIds: [unrelated, address],
    preTokenBalances: null,
    postTokenBalances: null,
    providerIntegers: null,
    outerInstructions: [instruction(unrelated), instruction(address)],
    innerInstructions: [{ index: 0, instructions: [instruction(unrelated), instruction(address)] }],
    logMessages: null,
    rawAccountDataHashes: null,
    source: "Solana JSON-RPC getTransaction",
    licenceNote: "Public chain data; no program source or signed transaction bytes retained.",
    capturedAt: captureTime,
    sourceHost: "api.devnet.solana.com",
    provenance: {
      method: "getTransaction",
      encodings: ["jsonParsed", "base64"],
      commitment: "finalized",
      transactionSha256: sha256("invented transaction bytes"),
    },
  };
  fixture.provenance.fixtureSha256 = fixtureDigest(fixture);
  const observations = [
    { outerIndex: 1, innerIndex: null, discriminator: prefix(category) },
    { outerIndex: 0, innerIndex: 1, discriminator: prefix(category) },
  ];
  const result = {
    schemaVersion: 1,
    recorded: true,
    synthetic: false,
    captureProfile: "devnet-read-only",
    programId: address,
    fixture,
    status,
    observations,
    classification: classifyTransaction(address, status, observations),
  };
  result.recordSha256 = corpusRecordDigest(result);
  return result;
}

function rehash(value) {
  value.fixture.provenance.fixtureSha256 = fixtureDigest(value.fixture);
  value.recordSha256 = corpusRecordDigest(value);
}

function tempRoot(t) {
  const root = mkdtempSync(join(tmpdir(), "bark-corpus-test.synthetic."));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

function programDir(root, programId = address, cluster = "devnet") {
  const directory = join(root, "fixtures", "recorded", cluster, programId);
  mkdirSync(directory, { recursive: true });
  return directory;
}

function writeJson(path, value) {
  writeFileSync(path, JSON.stringify(value), "utf8");
}

function writeCorpus(directory, records) {
  for (const value of records) {
    writeJson(join(directory, corpusRecordFilename(value.fixture.signature)), value);
  }
  writeJson(join(directory, "manifest.recorded.json"), makeManifest(address, records));
}

function copiedGate(root) {
  mkdirSync(join(root, "scripts"), { recursive: true });
  mkdirSync(join(root, "docs", "fixtures"), { recursive: true });
  for (const file of ["check-recorded-fixtures.mjs", "recorded-corpus.mjs", "devnet-programs.mjs"]) {
    copyFileSync(fileURLToPath(new URL(file, import.meta.url)), join(root, "scripts", file));
  }
  for (const file of ["recorded-tx.v2.schema.json", "recorded-corpus-record.v1.schema.json", "recorded-corpus-manifest.v1.schema.json"]) {
    copyFileSync(fileURLToPath(new URL("../docs/fixtures/" + file, import.meta.url)), join(root, "docs", "fixtures", file));
  }
  symlinkSync(fileURLToPath(new URL("../packages", import.meta.url)), join(root, "packages"), "dir");
  const gate = join(root, "scripts", "check-recorded-fixtures.mjs");
  return (...paths) => spawnSync(process.execPath, [gate, ...paths], { encoding: "utf8" });
}

test("manifest is deterministic, lists signatures once and derives exact counts, slot range and capture time", () => {
  const one = record(4, "99");
  const two = record(5, "100", "succeeded", "sell");
  two.fixture.capturedAt = "2026-12-05T01:02:04.000Z";
  rehash(two);
  const three = record(6, "98", "failed");
  for (const value of [one, two, three]) validateCorpusRecord(value, address);
  const manifest = makeManifest(address, [three, one, two]);
  assert.deepEqual(manifest, makeManifest(address, [one, two, three]));
  assert.deepEqual(manifest.counts, { buy: 1, sell: 1, migrate: 0, create: 0, failed: 1, unknown: 0 });
  assert.deepEqual(manifest.slotRange, { min: "98", max: "100" });
  assert.equal(manifest.capturedAt, two.fixture.capturedAt);
  assert.equal(manifest.transactions.length, 3);
  assert.throws(() => makeManifest(address, [one, one]), /duplicate transaction/);
  assert.deepEqual(makeManifest(address, []).slotRange, null);
  assert.equal(makeManifest(address, []).capturedAt, null);
  assert.match(corpusRecordFilename(one.fixture.signature), /^[0-9a-f]{32}\.recorded\.json$/);
  assert.notEqual(corpusRecordFilename(one.fixture.signature), corpusRecordFilename(two.fixture.signature));
});

test("recorded manifest binds the capture profile and deterministic recorded member filenames", () => {
  const one = record();
  const manifest = makeManifest(address, [one]);
  assert.equal(manifest.captureProfile, "devnet-read-only");
  assert.deepEqual(manifest.transactions, [{
    signature: one.fixture.signature,
    filename: corpusRecordFilename(one.fixture.signature),
    recordSha256: one.recordSha256,
  }]);
  assert.match(manifest.transactions[0].filename, /^[0-9a-f]{32}\.recorded\.json$/);
});

test("manifest-bound intake refuses unmarked legacy files", t => {
  const directory = programDir(tempRoot(t));
  const value = record();
  const filename = sha256(value.fixture.signature).slice(7, 39) + ".json";
  writeJson(join(directory, filename), value);
  writeJson(join(directory, "manifest.json"), makeManifest(address, [value]));
  assert.throws(() => readProgramCorpus(directory, address));
  assert.throws(() => readProgramCorpus(directory, address, { checkManifest: false }));
});

test("resume refuses legacy manifest names and missing profiles", t => {
  const directory = programDir(tempRoot(t));
  const value = record();
  writeCorpus(directory, [value]);
  const currentManifest = join(directory, "manifest.recorded.json");
  const legacyManifest = join(directory, "manifest.json");
  writeJson(legacyManifest, makeManifest(address, [value]));
  rmSync(currentManifest);
  assert.throws(() => readProgramCorpus(directory, address, { checkManifest: false }), /filename/);
  rmSync(legacyManifest);
  writeCorpus(directory, [value]);
  const old = makeManifest(address, [value]);
  delete old.captureProfile;
  writeJson(currentManifest, old);
  assert.throws(() => readProgramCorpus(directory, address, { checkManifest: false }), /captureProfile/);
});

test("complete target instruction witnesses bind to outer and inner indices, not unrelated instruction identities", () => {
  for (const change of [
    value => { value.observations.splice(0, 1); },
    value => { value.observations.push(value.observations[0]); },
    value => { value.observations.reverse(); },
    value => { value.observations[0].outerIndex = 0; },
    value => { value.observations[1].innerIndex = 0; },
    value => { value.observations[1].outerIndex = 1; },
    value => { value.fixture.outerInstructions[1].accounts = null; value.fixture.outerInstructions[1].dataSha256 = null; },
  ]) {
    const value = record();
    change(value);
    rehash(value);
    assert.throws(() => validateCorpusRecord(value, address), /witness|discriminator/);
  }
  const accountMention = record();
  accountMention.fixture.programIds = [unrelated];
  accountMention.fixture.outerInstructions = [instruction(unrelated)];
  accountMention.fixture.innerInstructions = [];
  accountMention.observations = [];
  accountMention.status = "failed";
  accountMention.classification = "unknown";
  rehash(accountMention);
  validateCorpusRecord(accountMention, address);
});

test("record validates class, closed field schema, devnet provenance and wrapper hash independently", () => {
  for (const change of [
    value => { value.recorded = false; },
    value => { value.synthetic = true; },
    value => { delete value.captureProfile; },
    value => { value.captureProfile = "mainnet-read-only"; },
    value => { delete value.fixture.captureProfile; },
    value => { value.fixture.captureProfile = "mainnet-read-only"; },
    value => { value.classification = "sell"; },
    value => { value.status = "unknown"; },
    value => { value.status = "success"; },
    value => { value.fixture.cluster = "mainnet-beta"; value.fixture.sourceHost = "api.mainnet-beta.solana.com"; value.fixture.captureProfile = "mainnet-read-only"; },
    value => { value.programId = unrelated; },
    value => { value.observations[0].discriminator = "a".repeat(32); },
    value => { value.observations[0].payload = "invented-private-marker"; },
    value => { value.fixture.logMessages = [["api", "key"].join("_") + "=invented-marker"]; },
  ]) {
    const value = record();
    change(value);
    rehash(value);
    assert.throws(() => validateCorpusRecord(value, address), error => !error.message.includes("invented-marker"));
  }
  const value = record();
  value.observations[0].discriminator = "0000000000000011";
  value.observations[1].discriminator = "0000000000000011";
  value.classification = "unknown";
  assert.throws(() => validateCorpusRecord(value, address), /integrity mismatch/);
});

test("manifest gate diagnoses stale totals, slot range, times, record hashes, or missing and orphan files", t => {
  const directory = programDir(tempRoot(t));
  const values = [record(4, "9"), record(5, "10", "failed")];
  writeCorpus(directory, values);
  const path = join(directory, "manifest.recorded.json");
  assert.deepEqual(readProgramCorpus(directory, address).manifest, makeManifest(address, values));
  for (const change of [
    value => { value.counts.buy++; value.counts.failed--; },
    value => { value.slotRange.min = "0"; },
    value => { value.capturedAt = "2026-12-05T01:02:05.000Z"; },
    value => { value.transactions[0].recordSha256 = sha256("different record"); },
  ]) {
    const manifest = makeManifest(address, values);
    change(manifest);
    writeJson(path, manifest);
    assert.throws(() => readProgramCorpus(directory, address), /stale manifest/);
  }
  writeCorpus(directory, values);
  const removed = join(directory, corpusRecordFilename(values[0].fixture.signature));
  rmSync(removed);
  assert.throws(() => readProgramCorpus(directory, address), /stale manifest/);
  writeJson(removed, values[0]);
  const extra = record(8, "12");
  writeJson(join(directory, corpusRecordFilename(extra.fixture.signature)), extra);
  assert.throws(() => readProgramCorpus(directory, address), /stale manifest/);
});

test("interrupted capture may rebuild stale or absent manifests only from complete validated wrappers", t => {
  const directory = programDir(tempRoot(t));
  const values = [record(4, "9"), record(5, "10")];
  writeCorpus(directory, values.slice(0, 1));
  writeJson(join(directory, corpusRecordFilename(values[1].fixture.signature)), values[1]);
  assert.throws(() => readProgramCorpus(directory, address));
  assert.deepEqual(readProgramCorpus(directory, address, { checkManifest: false }).manifest, makeManifest(address, values));
  const path = join(directory, "manifest.recorded.json");
  const previousPath = join(directory, corpusRecordFilename(values[0].fixture.signature));
  rmSync(previousPath);
  assert.throws(() => readProgramCorpus(directory, address, { checkManifest: false }), /missing or changed/);
  writeJson(previousPath, values[0]);
  const altered = record(4, "999");
  writeJson(previousPath, altered);
  assert.throws(() => readProgramCorpus(directory, address, { checkManifest: false }), /missing or changed/);
  writeJson(previousPath, values[0]);
  const stale = makeManifest(address, values.slice(0, 1));
  stale.slotRange.max = "100";
  writeJson(path, stale);
  assert.throws(() => readProgramCorpus(directory, address, { checkManifest: false }), /previous manifest does not match/);
  rmSync(path);
  assert.throws(() => readProgramCorpus(directory, address), /missing or stale/);
  assert.deepEqual(readProgramCorpus(directory, address, { checkManifest: false }).manifest, makeManifest(address, values));
  const bad = makeManifest(address, values);
  bad.rpc = "https://user:invented-marker@rpc.example.invalid";
  writeJson(path, bad);
  assert.throws(() => readProgramCorpus(directory, address, { checkManifest: false }), e => !e.message.includes("invented-marker"));
  rmSync(path);
  writeJson(join(directory, corpusRecordFilename(values[1].fixture.signature)), { invalid: true });
  assert.throws(() => readProgramCorpus(directory, address, { checkManifest: false }));
});

test("gate rejects duplicate raw JSON keys, unknown or suspicious fields, and invalid manifest ordering", t => {
  const directory = programDir(tempRoot(t));
  const values = [record(), record(5, "2")];
  writeCorpus(directory, values);
  const path = join(directory, "manifest.recorded.json");
  const good = readFileSync(path, "utf8");
  writeFileSync(path, good.replace('"recorded":true', '"recorded":false,"recorded":true'));
  assert.throws(() => readProgramCorpus(directory, address), /JSON|duplicate/);
  const bad = makeManifest(address, values);
  bad.transactions.reverse();
  writeJson(path, bad);
  assert.throws(() => readProgramCorpus(directory, address), /signature/);
  for (const change of [
    value => { value.note = ["api", "key"].join("_") + "=invented-marker"; },
    value => { value.transactions[0].signature = "g".repeat(64); },
    value => { value.transactions[0].recordSha256 = "sha256:" + "z".repeat(64); },
    value => { delete value.captureProfile; },
    value => { value.captureProfile = "mainnet-read-only"; },
    value => { delete value.transactions[0].filename; },
    value => { value.transactions[0].filename = "0".repeat(32) + ".recorded.json"; },
    value => { value.transactions[0].filename = value.transactions[0].filename.replace(".recorded.", "."); },
  ]) {
    const manifest = makeManifest(address, values);
    change(manifest);
    writeJson(path, manifest);
    assert.throws(() => readProgramCorpus(directory, address), e => !e.message.includes("invented-marker"));
  }
  writeFileSync(path, good);
  const recordPath = join(directory, corpusRecordFilename(values[0].fixture.signature));
  const original = readFileSync(recordPath, "utf8");
  writeFileSync(recordPath, original.replace('"recorded":true', '"recorded":false,"recorded":true'));
  assert.throws(() => readProgramCorpus(directory, address), /duplicate/);
});

test("corpus directory traversal is candidate/cluster constrained and refuses symlinks and nonmatching record names", t => {
  const root = tempRoot(t);
  const directory = programDir(root);
  const value = record();
  writeCorpus(directory, [value]);
  const path = join(directory, corpusRecordFilename(value.fixture.signature));
  const misplaced = join(directory, "0".repeat(32) + ".recorded.json");
  writeJson(misplaced, value);
  assert.throws(() => readProgramCorpus(directory, address), /filename/);
  rmSync(misplaced);
  assert.throws(() => readProgramCorpus(programDir(root, unrelated), unrelated), /unknown devnet/);
  assert.throws(() => readProgramCorpus(programDir(root, address, "mainnet-beta"), address), /directory/);
  rmSync(path);
  const outside = join(root, "external.synthetic.json");
  writeJson(outside, value);
  symlinkSync(outside, path);
  assert.throws(() => readProgramCorpus(directory, address), /nonregular/);
  rmSync(path);
  writeJson(path, value);
  rmSync(join(directory, "manifest.recorded.json"));
  writeJson(outside, makeManifest(address, [value]));
  symlinkSync(outside, join(directory, "manifest.recorded.json"));
  assert.throws(() => readProgramCorpus(directory, address), /nonregular/);
});

test("aggregate validator discovers nested devnet corpora and validates explicit members without abandoning v2 behavior", t => {
  const root = tempRoot(t);
  const run = copiedGate(root);
  assert.equal(run().status, 0);
  const directory = programDir(root);
  const value = record();
  writeCorpus(directory, [value]);
  const fixturePath = join(directory, corpusRecordFilename(value.fixture.signature));
  const checked = run();
  assert.equal(checked.status, 0, checked.stderr);
  assert.match(checked.stdout, /checked 1 recorded fixture/);
  assert.equal(run(fixturePath).status, 0);
  assert.equal(run(join(directory, "manifest.recorded.json")).status, 0);
  const invalid = join(directory, "surprise.txt");
  writeFileSync(invalid, "invented junk");
  assert.equal(run().status, 1);
  assert.equal(run(fixturePath).status, 1, "explicit member cannot evade stale/extra corpus entries");
  rmSync(invalid);
  const mainnet = programDir(root, address, "mainnet-beta");
  assert.equal(run().status, 1, "mainnet nested corpus not supported");
  rmSync(dirname(mainnet), { recursive: true, force: true });
  const unrecognized = programDir(root, unrelated);
  assert.equal(run().status, 1, "unlisted candidate directory refused");
  rmSync(unrecognized, { recursive: true, force: true });
  assert.equal(run().status, 0);
});

test("aggregate validator enforces the strict 50 MB devnet budget across records and program manifests", t => {
  const root = tempRoot(t);
  const run = copiedGate(root);
  const directory = programDir(root);
  const records = Array.from({ length: 7 }, (_, index) => record(index + 4));
  const writePaddedJson = (path, value, size) => {
    // Trailing whitespace is valid JSON but still costs bytes in the repository.
    const json = JSON.stringify(value);
    writeFileSync(path, json + " ".repeat(size - Buffer.byteLength(json)), "utf8");
  };
  for (const value of records) {
    writePaddedJson(join(directory, corpusRecordFilename(value.fixture.signature)), value, 7_000_000);
  }
  writePaddedJson(join(directory, "manifest.recorded.json"), makeManifest(address, records), 499_999);
  const other = Object.keys(candidatePrograms).find(programId => programId !== address);
  const otherManifest = join(programDir(root, other), "manifest.recorded.json");
  const emptyManifest = makeManifest(other, []);
  writePaddedJson(otherManifest, emptyManifest, 500_000);

  // Individual files respect the per-file limit. Total: 49,999,999 bytes.
  const under = run();
  assert.equal(under.status, 0, under.stderr);
  assert.match(under.stdout, /checked 7 recorded fixture/);
  for (const size of [500_001, 500_002]) {
    writePaddedJson(otherManifest, emptyManifest, size);
    const rejected = run();
    assert.equal(rejected.status, 1, "at or above the repository budget must be rejected");
    assert.match(rejected.stderr, /devnet corpus must be under 50 MB/);
  }
});

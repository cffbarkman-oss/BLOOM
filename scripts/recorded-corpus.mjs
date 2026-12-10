/** Devnet corpus shape, discriminator witness, membership and integrity checks. Offline only. */
import { readFileSync, readdirSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import {
  canonicalJson, isAddress, isSignature, ordinaryEntry, readFixtureJson, recordedManifestFilename,
  requireOrdinaryAncestors, sha256, validateClosedSchema, validateRecordedFixture,
} from "./check-recorded-fixtures.mjs";
import { candidatePrograms, classifyTransaction } from "./devnet-programs.mjs";

const recordSchema = JSON.parse(readFileSync(new URL("../docs/fixtures/recorded-corpus-record.v1.schema.json", import.meta.url), "utf8"));
const manifestSchema = JSON.parse(readFileSync(new URL("../docs/fixtures/recorded-corpus-manifest.v1.schema.json", import.meta.url), "utf8"));

function requireCorpus(ok, reason) {
  if (!ok) throw new Error("$: " + reason);
}

function requireProgram(programId) {
  requireCorpus(isAddress(programId) && Object.hasOwn(candidatePrograms, programId), "unknown devnet candidate program");
}

export function corpusRecordFilename(signature) {
  requireCorpus(isSignature(signature), "invalid public transaction signature");
  // Use a deterministic short digest filename rather than a credential-shaped
  // full public signature. The file still binds the full signature.
  return sha256(signature).slice(7, 39) + ".recorded.json";
}

export function corpusRecordDigest(record) {
  const { recordSha256: _digest, ...fields } = record;
  return sha256(canonicalJson(fields));
}

function targetInstructions(fixture, programId) {
  const instructions = [];
  for (const [outerIndex, row] of fixture.outerInstructions.entries()) {
    if (row.programId === programId) instructions.push({ outerIndex, innerIndex: null, row });
  }
  for (const group of fixture.innerInstructions ?? []) {
    for (const [innerIndex, row] of group.instructions.entries()) {
      if (row.programId === programId) instructions.push({ outerIndex: group.index, innerIndex, row });
    }
  }
  return instructions;
}

export function validateCorpusRecord(record, programId) {
  requireProgram(programId);
  validateClosedSchema(record, recordSchema);
  validateRecordedFixture(record.fixture);
  requireCorpus(record.programId === programId && record.fixture.cluster === "devnet" &&
    record.captureProfile === record.fixture.captureProfile, "wrong program, cluster or capture profile");
  const instructions = targetInstructions(record.fixture, programId);
  requireCorpus(record.observations.length === instructions.length, "missing or extraneous target instruction witness");
  for (const [index, { outerIndex, innerIndex, row }] of instructions.entries()) {
    const observation = record.observations[index];
    requireCorpus(observation.outerIndex === outerIndex && observation.innerIndex === innerIndex, "target instruction witness coordinate mismatch");
    requireCorpus(row.dataSha256 !== null || observation.discriminator === null, "discriminator without opaque instruction observation");
  }
  // Only the first eight observed instruction bytes are retained in this
  // wrapper. Their correspondence to the v2 data digest and the observed
  // status cannot be independently attested offline without the source RPC
  // views. Bounds, identity and classification consistency are checkable.
  requireCorpus(record.classification === classifyTransaction(programId, record.status, record.observations), "classification mismatch");
  requireCorpus(record.recordSha256 === corpusRecordDigest(record), "record integrity mismatch");
}

// Internal derivation boundary: callers have already validated every wrapper.
// The public makeManifest() and on-disk gate still perform full validation.
export function manifestFromValidatedRecords(programId, records) {
  requireProgram(programId);
  requireCorpus(Array.isArray(records) && records.length <= manifestSchema.properties.transactions.maxItems, "invalid corpus record list");
  const counts = { buy: 0, sell: 0, migrate: 0, create: 0, failed: 0, unknown: 0 };
  let min = null, max = null, capturedAt = null;
  const transactions = [];
  const seen = new Set();
  for (const record of records) {
    const { signature, slot } = record.fixture;
    requireCorpus(!seen.has(signature), "duplicate transaction signature");
    seen.add(signature);
    counts[record.classification]++;
    const value = BigInt(slot);
    if (min === null || value < min) min = value;
    if (max === null || value > max) max = value;
    if (capturedAt === null || record.fixture.capturedAt > capturedAt) capturedAt = record.fixture.capturedAt;
    transactions.push({ signature, filename: corpusRecordFilename(signature), recordSha256: record.recordSha256 });
  }
  // ASCII lexicographic, independent of machine locale.
  transactions.sort((a, b) => a.signature < b.signature ? -1 : a.signature > b.signature ? 1 : 0);
  const manifest = {
    schemaVersion: 1, recorded: true, synthetic: false, cluster: "devnet", captureProfile: "devnet-read-only", programId,
    capturedAt, slotRange: min === null ? null : { min: String(min), max: String(max) },
    counts, transactions,
  };
  validateManifestShape(manifest, programId);
  return manifest;
}

function validateManifestShape(manifest, programId) {
  validateClosedSchema(manifest, manifestSchema);
  requireCorpus(manifest.programId === programId, "manifest program mismatch");
  const count = manifest.transactions.length;
  requireCorpus(Object.values(manifest.counts).reduce((a, b) => a + b, 0) === count, "manifest class total mismatch");
  requireCorpus((manifest.capturedAt === null) === (count === 0) &&
    (manifest.slotRange === null) === (count === 0), "manifest unknown capture context mismatch");
  if (manifest.capturedAt !== null) {
    const time = new Date(manifest.capturedAt);
    requireCorpus(Number.isFinite(time.getTime()) && time.toISOString() === manifest.capturedAt, "invalid manifest capture time");
    requireCorpus(BigInt(manifest.slotRange.min) <= BigInt(manifest.slotRange.max), "invalid manifest slot range");
  }
  let previous = null;
  const filenames = new Set();
  for (const { signature, filename } of manifest.transactions) {
    requireCorpus(isSignature(signature) && (previous === null || previous < signature), "invalid or duplicate manifest signature");
    requireCorpus(filename === corpusRecordFilename(signature) && !filenames.has(filename), "invalid or duplicate manifest filename");
    filenames.add(filename);
    previous = signature;
  }
}

export function makeManifest(programId, records) {
  requireProgram(programId);
  requireCorpus(Array.isArray(records) && records.length <= manifestSchema.properties.transactions.maxItems, "invalid corpus record list");
  for (const record of records) validateCorpusRecord(record, programId);
  return manifestFromValidatedRecords(programId, records);
}

/** A resumed capture can rebuild a missing/stale manifest from complete validated
 * wrappers, but still refuses malformed disk entries. The offline gate always
 * requires exact correspondence. No network or filesystem modifications here.
 */
export function readProgramCorpus(directory, programId, { checkManifest = true } = {}) {
  requireProgram(programId);
  directory = resolve(directory);
  requireCorpus(basename(directory) === programId && basename(dirname(directory)) === "devnet", "corpus directory does not match devnet program");
  requireOrdinaryAncestors(directory);
  ordinaryEntry(directory, true);
  const records = [];
  let retainedManifest;
  for (const name of readdirSync(directory).sort()) {
    const path = join(directory, name);
    if (name === recordedManifestFilename) {
      retainedManifest = readFixtureJson(path);
      validateManifestShape(retainedManifest, programId);
      continue;
    }
    requireCorpus(/^[0-9a-f]{32}\.recorded\.json(?![\s\S])/u.test(name), "unexpected program corpus filename");
    const record = readFixtureJson(path);
    validateCorpusRecord(record, programId);
    requireCorpus(corpusRecordFilename(record.fixture.signature) === name, "record filename does not match signature");
    records.push(record);
  }
  const manifest = manifestFromValidatedRecords(programId, records);
  if (checkManifest) {
    requireCorpus(retainedManifest !== undefined && canonicalJson(retainedManifest) === canonicalJson(manifest), "missing or stale manifest");
  } else if (retainedManifest !== undefined) {
    // A legitimate interruption can only append complete records before
    // publishing the replacement manifest. Never silently rebuild over
    // deleted/altered records or a tampered manifest from an earlier run.
    const bySignature = new Map(records.map(record => [record.fixture.signature, record]));
    const previousRecords = retainedManifest.transactions.map(({ signature, recordSha256 }) => {
      const record = bySignature.get(signature);
      requireCorpus(record !== undefined && record.recordSha256 === recordSha256, "previous manifest member missing or changed");
      return record;
    });
    requireCorpus(canonicalJson(manifestFromValidatedRecords(programId, previousRecords)) === canonicalJson(retainedManifest), "previous manifest does not match retained records");
  }
  return { records, manifest };
}

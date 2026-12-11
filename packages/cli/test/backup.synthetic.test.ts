import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { PUMP_PROGRAM_ID } from "@bark/pumpfun";
import { eventId } from "@bark/stream";
import { FrontierPendingError } from "@bark/frontier";
import { FileRepository } from "@bark/project";
import { BackupError, createBackup, restoreBackup, verifyBackup, type BackupErrorCode } from "../src/backup.js";

const checkpoint = "synthetic-cp-1";
const descriptorName = "checkpoint.synthetic.json";
const manifestName = "manifest.synthetic.json";
const journalName = "events.synthetic.jsonl";
const storeName = "records.synthetic.json";
const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const isError = (code: BackupErrorCode) => (e: unknown) => e instanceof BackupError && e.code === code;

function setup(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "bark-backup-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const source = join(root, "source"), backup = join(root, "backup"), target = join(root, "target");
  mkdirSync(source);
  const journal = join(source, journalName);
  const store = join(source, storeName);
  const descriptorPath = join(source, descriptorName);
  const signature = "synthetic-event-signature";
  writeFileSync(journal, JSON.stringify({ synthetic: true, id: eventId(signature, 0, "pumpfun", "launch"), signature,
    slot: 1, index: 0, transactionIndex: 0, blockTime: 1795000000,
    kind: "launch", source: "pumpfun", projectId: "synthetic-project", mint: "synthetic-mint", chain: "solana-localnet",
    programId: PUMP_PROGRAM_ID.toString(), commitment: "finalized", observedAt: "2026-11-19T15:00:00.000Z",
    payload: {type: "launch", creatorAddress: "synthetic-creator"} }) + "\n");
  writeFileSync(store, JSON.stringify({ synthetic: true, id: "synthetic-record" }));
  const descriptor = () => ({
    synthetic: true, schemaVersion: 1, checkpointId: checkpoint,
    files: [
      { path: journalName, kind: "journal", schemaVersion: 1, sha256: hash(readFileSync(journal)) },
      { path: storeName, kind: "store", schemaVersion: 1, sha256: hash(readFileSync(store)) },
    ],
  });
  const saveDescriptor = () => writeFileSync(descriptorPath, JSON.stringify(descriptor()));
  saveDescriptor();
  return { root, source, backup, target, journal, store, descriptorPath, descriptor, saveDescriptor };
}

test("backup create verifies checkpoint-bound exact member set and restores into empty directory", t => {
  const s = setup(t);
  const original = new Map(readdirSync(s.source).map(path => [path, readFileSync(join(s.source, path))]));
  const result = createBackup(s.source, s.backup, checkpoint);
  assert.equal(result.synthetic, true);
  assert.equal(result.schemaVersion, 1);
  assert.equal(result.checkpointId, checkpoint);
  assert.equal(result.files.length, original.size);
  for (const item of result.files) {
    assert.equal(item.sha256, hash(original.get(item.path)!));
    assert.equal(item.schemaVersion, 1);
  }
  assert.deepEqual(verifyBackup(s.backup, checkpoint), result);
  mkdirSync(s.target);
  assert.deepEqual(restoreBackup(s.backup, s.target, checkpoint), result);
  assert.deepEqual(readdirSync(s.target).sort(), [...original.keys()].sort());
  for (const [path, bytes] of original) {
    assert.deepEqual(readFileSync(join(s.source, path)), bytes);
    assert.deepEqual(readFileSync(join(s.target, path)), bytes);
  }
});

test("backup refuses source mutations after the checkpoint without publishing output", t => {
  const s = setup(t);
  writeFileSync(s.store, JSON.stringify({ synthetic: true, id: "changed-record" }));
  assert.throws(() => createBackup(s.source, s.backup, checkpoint), isError("checksum-mismatch"));
  assert.equal(existsSync(s.backup), false);
});

test("backup refuses a file changed during the multi-file checkpoint read", t => {
  const s = setup(t);
  // Deterministic fault injection into the child filesystem observation.
  // Mutate the store after the initial member stamps, while reading the
  // first member; the separate initial and final stamp passes must disagree.
  const code = `
    import fs from "node:fs";
    import { syncBuiltinESMExports } from "node:module";
    const { createBackup, BackupError } = await import(${JSON.stringify(new URL("../src/backup.js", import.meta.url).href)});
    const original = fs.readSync;
    let mutated = false;
    fs.readSync = (...args) => {
      const result = original(...args);
      if (!mutated) {
        mutated = true;
        fs.appendFileSync(process.argv[3], " ");
      }
      return result;
    };
    syncBuiltinESMExports();
    try { createBackup(process.argv[1], process.argv[2], ${JSON.stringify(checkpoint)}); }
    catch (error) { if (error instanceof BackupError && error.code === "source-changed") process.exit(0); }
    process.exit(1);
  `;
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", code, s.source, s.backup, s.store],
    { env: { ...process.env, BARK_FRONTIER_PROFILE: "test" }, timeout: 10000 });
  assert.equal(result.status, 0);
  assert.equal(existsSync(s.backup), false);
});

test("backup refuses omitted, extra, symlinked, or hardlinked members", t => {
  const s = setup(t);
  const omitted = s.descriptor();
  omitted.files.pop();
  writeFileSync(s.descriptorPath, JSON.stringify(omitted));
  assert.throws(() => createBackup(s.source, s.backup, checkpoint), isError("invalid-manifest"));
  s.saveDescriptor();
  const extra = join(s.source, "extra.synthetic.json");
  writeFileSync(extra, "{\"synthetic\":true}");
  assert.throws(() => createBackup(s.source, s.backup, checkpoint), isError("invalid-member"));
  rmSync(extra);
  const outside = join(s.root, "outside.synthetic.json");
  writeFileSync(outside, readFileSync(s.store));
  rmSync(s.store);
  symlinkSync(outside, s.store);
  assert.throws(() => createBackup(s.source, s.backup, checkpoint), isError("invalid-member"));
  rmSync(s.store);
  linkSync(outside, s.store);
  assert.throws(() => createBackup(s.source, s.backup, checkpoint), isError("invalid-member"));
  assert.equal(existsSync(s.backup), false);
});

test("backup verify refuses missing, changed, and extra members before touching the restore target", t => {
  const s = setup(t);
  createBackup(s.source, s.backup, checkpoint);
  const member = join(s.backup, storeName);
  const bytes = readFileSync(member);
  mkdirSync(s.target);
  rmSync(member);
  assert.throws(() => restoreBackup(s.backup, s.target, checkpoint), isError("invalid-member"));
  assert.deepEqual(readdirSync(s.target), []);
  writeFileSync(member, Buffer.concat([bytes, Buffer.from(" ")]));
  assert.throws(() => restoreBackup(s.backup, s.target, checkpoint), isError("checksum-mismatch"));
  assert.deepEqual(readdirSync(s.target), []);
  writeFileSync(member, bytes);
  writeFileSync(join(s.backup, "extra.synthetic.json"), "{}");
  assert.throws(() => verifyBackup(s.backup, checkpoint), isError("invalid-member"));
  assert.deepEqual(readdirSync(s.target), []);
});

test("backup refuses schema upgrades, checkpoint mismatches, and malformed manifests", t => {
  const s = setup(t);
  const desc = s.descriptor();
  writeFileSync(s.descriptorPath, JSON.stringify({ ...desc, schemaVersion: 2 }));
  assert.throws(() => createBackup(s.source, s.backup, checkpoint), isError("unsupported-schema"));
  writeFileSync(s.descriptorPath, JSON.stringify(desc).replace('"schemaVersion":1', '"schemaVersion":1.00000000000000001'));
  assert.throws(() => createBackup(s.source, s.backup, checkpoint), isError("invalid-manifest"));
  writeFileSync(s.descriptorPath, JSON.stringify({ ...desc, files: desc.files.map(row => ({ ...row, schemaVersion: 2 })) }));
  assert.throws(() => createBackup(s.source, s.backup, checkpoint), isError("unsupported-schema"));
  s.saveDescriptor();
  assert.throws(() => createBackup(s.source, s.backup, "synthetic-other"), isError("checkpoint-mismatch"));
  createBackup(s.source, s.backup, checkpoint);
  assert.throws(() => restoreBackup(s.backup, s.target, "synthetic-other"), isError("checkpoint-mismatch"));
  assert.equal(existsSync(s.target), false);
  const manifest = join(s.backup, manifestName);
  const bytes = readFileSync(manifest);
  const parsed = JSON.parse(bytes.toString());
  writeFileSync(manifest, JSON.stringify({ ...parsed, schemaVersion: 2 }));
  assert.throws(() => verifyBackup(s.backup, checkpoint), isError("unsupported-schema"));
  writeFileSync(manifest, bytes.toString().replace('"synthetic": true', '"synthetic": true, "synthetic": true'));
  assert.throws(() => verifyBackup(s.backup, checkpoint), isError("invalid-manifest"));
  writeFileSync(manifest, JSON.stringify({ ...parsed, files: parsed.files.map((row: object) =>
    ({ ...row, sha256: "0".repeat(64) })) }));
  assert.throws(() => verifyBackup(s.backup, checkpoint), isError("checksum-mismatch"));
});

test("backup refuses nonempty or aliased targets and leaves their contents alone", t => {
  const s = setup(t);
  createBackup(s.source, s.backup, checkpoint);
  assert.throws(() => restoreBackup(s.backup, s.target, checkpoint), isError("target-not-empty"));
  assert.equal(existsSync(s.target), false);
  mkdirSync(s.target);
  const existing = join(s.target, "existing");
  writeFileSync(existing, "preserve");
  assert.throws(() => restoreBackup(s.backup, s.target, checkpoint), isError("target-not-empty"));
  assert.equal(readFileSync(existing, "utf8"), "preserve");
  assert.throws(() => restoreBackup(s.backup, s.source, checkpoint), isError("target-not-empty"));
  const alias = join(s.root, "alias");
  symlinkSync(s.target, alias);
  assert.throws(() => restoreBackup(s.backup, alias, checkpoint), isError("target-not-empty"));
});

test("backup refuses unlabeled, malformed, or credential-shaped payloads without exposing them", t => {
  const s = setup(t);
  writeFileSync(s.store, JSON.stringify({ synthetic: false }));
  s.saveDescriptor();
  assert.throws(() => createBackup(s.source, s.backup, checkpoint), isError("invalid-member"));
  writeFileSync(s.store, "{\"synthetic\":true,\"synthetic\":true}");
  s.saveDescriptor();
  assert.throws(() => createBackup(s.source, s.backup, checkpoint), isError("invalid-member"));
  writeFileSync(s.store, JSON.stringify({ synthetic: true, privateKey: "fictional-rejected-placeholder" }));
  s.saveDescriptor();
  assert.throws(() => createBackup(s.source, s.backup, checkpoint), isError("secret-detected"));
  assert.equal(existsSync(s.backup), false);
});

test("backup refuses malformed or torn synthetic journals and newer payload schemas", t => {
  const s = setup(t);
  const original = readFileSync(s.journal, "utf8");
  for (const bytes of [original.trimEnd(), '{"synthetic":true}\n', original.replace('"slot":1', '"slot":-1')]) {
    writeFileSync(s.journal, bytes);
    s.saveDescriptor();
    assert.throws(() => createBackup(s.source, s.backup, checkpoint), isError("invalid-member"));
  }
  writeFileSync(s.journal, original);
  writeFileSync(s.store, JSON.stringify({ synthetic: true, schemaVersion: 2 }));
  s.saveDescriptor();
  assert.throws(() => createBackup(s.source, s.backup, checkpoint), isError("unsupported-schema"));
  assert.equal(existsSync(s.backup), false);
});

test("backup scans actual repository decoded credential-labelled fields and disguised byte arrays", t => {
  const s = setup(t);
  const path = "repository.synthetic.jsonl";
  const absolute = join(s.source, path);
  for (const value of [
    { synthetic: true, id: "synthetic-record", credential: "fictional-field" },
    { synthetic: true, id: "synthetic-record", bytes: Array(32).fill(0) },
  ]) {
    const repo = new FileRepository(absolute, () => "2026-11-19T15:00:00.000Z");
    repo.append(value, 0);
    const descriptor = s.descriptor();
    descriptor.files.push({ path, kind: "repository", schemaVersion: 1, sha256: hash(readFileSync(absolute)) });
    writeFileSync(s.descriptorPath, JSON.stringify(descriptor));
    assert.throws(() => createBackup(s.source, s.backup, checkpoint), isError("secret-detected"));
    assert.equal(existsSync(s.backup), false);
    rmSync(absolute);
  }
});

test("backup API refuses explicit non-test profiles before path access", t => {
  const s = setup(t);
  const old = process.env.BARK_FRONTIER_PROFILE;
  t.after(() => { if (old === undefined) delete process.env.BARK_FRONTIER_PROFILE; else process.env.BARK_FRONTIER_PROFILE = old; });
  for (const profile of ["localnet", "devnet", "mainnet", "production", "unknown", ""]) {
    process.env.BARK_FRONTIER_PROFILE = profile;
    assert.throws(() => createBackup(s.source, s.backup, checkpoint), FrontierPendingError);
    assert.throws(() => verifyBackup(s.backup, checkpoint), FrontierPendingError);
    assert.throws(() => restoreBackup(s.backup, s.target, checkpoint), FrontierPendingError);
  }
  assert.equal(existsSync(s.backup), false);
  assert.equal(existsSync(s.target), false);
});

test.todo("TODO(frontier: F14) approved retention policy and qualified durable restoration/deletion fences for real-data backups (Q05/Q08)");

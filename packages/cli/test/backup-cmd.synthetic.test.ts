import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { PUMP_PROGRAM_ID } from "@bark/pumpfun";
import { eventId } from "@bark/stream";
import { runBackupCommand } from "../src/backup-cmd.js";

const CLI = fileURLToPath(new URL("../src/entry.js", import.meta.url));
const CHECKPOINT = "synthetic-checkpoint-1";

function workspace(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), "bark-backup-cli-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function cli(dir: string, args: string[], profile: string | null = "test") {
  const preload = join(dir, "offline.synthetic.mjs");
  writeFileSync(preload, 'globalThis.fetch = () => { process.exit(99); };\n');
  const env: NodeJS.ProcessEnv = { ...process.env, BARK_RPC_URL: "https://rpc.synthetic.invalid" };
  if (profile === null) delete env.BARK_FRONTIER_PROFILE;
  else env.BARK_FRONTIER_PROFILE = profile;
  return spawnSync(process.execPath, ["--import", preload, CLI, ...args], {
    cwd: dir, timeout: 15_000, encoding: "utf8", env,
  });
}

function argumentsFor(dir: string) {
  return {
    create: ["backup", "create", "--quiescent", "--source", join(dir, "source"), "--backup", join(dir, "backup"), "--checkpoint", CHECKPOINT],
    verify: ["backup", "verify", "--backup", join(dir, "backup"), "--checkpoint", CHECKPOINT],
    restore: ["backup", "restore", "--backup", join(dir, "backup"), "--target", join(dir, "target"), "--checkpoint", CHECKPOINT],
  };
}

test("backup help dispatches offline with no test profile or datastore", t => {
  const dir = workspace(t);
  for (const flags of [["--help"], ["-h"]]) {
    const help = cli(dir, ["backup", ...flags], null);
    assert.equal(help.status, 0, help.stderr);
    assert.match(help.stdout, /bark-recon backup create --quiescent/);
    assert.match(help.stdout, /bark-recon backup verify/);
    assert.match(help.stdout, /bark-recon backup restore/);
  }
  assert.match(cli(dir, ["--help"], null).stdout, /bark-recon backup create --quiescent/);
  assert.equal(existsSync(join(dir, "source")), false);
});

test("backup CLI refuses missing, duplicate, unknown and cross-command options before opening paths", t => {
  const dir = workspace(t);
  const args = argumentsFor(dir);
  for (const invalid of [
    ["backup"], ["backup", "unknown"], ["backup", "create"], ["backup", "verify"],
    args.create.filter(arg => arg !== "--quiescent"),
    [...args.create, "--quiescent"], [...args.create, "--target", join(dir, "target")],
    args.verify.slice(0, -2), [...args.verify, "--backup", "/unexpected"],
    [...args.verify, "--quiescent"], [...args.verify, "--source", join(dir, "source")],
    [...args.restore, "--help"], [...args.restore, "--unexpected", "operator-private-value"],
    [...args.restore, "--target"], [...args.restore, "operator-private-value"],
    args.restore.slice(0, -1), args.restore.map(arg => arg === CHECKPOINT ? " " : arg),
  ]) {
    const result = cli(dir, invalid);
    assert.equal(result.status, 2, result.stderr);
    assert.match(result.stderr, /backup create/);
    assert.equal(result.stdout, "");
    assert.doesNotMatch(result.stderr, /operator-private-value/);
    for (const name of ["source", "backup", "target"]) assert.equal(existsSync(join(dir, name)), false);
  }
});

test("backup CLI denies all non-test profiles before path access", async t => {
  const dir = workspace(t);
  const args = argumentsFor(dir);
  const profiles = [null, "devnet", "localnet", "simulation", "production", "unknown"] as const;
  for (const profile of profiles) {
    // Subprocess smoke tests for CLI dispatch; full 18-case matrix runs in-process below.
    for (const command of profile === null ? [args.create, args.verify, args.restore] : [args.create]) {
      const result = cli(dir, command, profile);
      assert.equal(result.status, 1, result.stderr);
      assert.match(result.stderr, /owner decision pending.*test profile/i);
      assert.equal(result.stdout, "");
    }
  }
  const prevProfile = process.env.BARK_FRONTIER_PROFILE;
  const origOut = process.stdout.write.bind(process.stdout);
  const origErr = process.stderr.write.bind(process.stderr);
  try {
    for (const profile of profiles) {
      if (profile === null) delete process.env.BARK_FRONTIER_PROFILE;
      else process.env.BARK_FRONTIER_PROFILE = profile;
      for (const command of [args.create, args.verify, args.restore]) {
        let out = "", err = "";
        process.stdout.write = ((chunk: string | Uint8Array) => { out += String(chunk); return true; }) as typeof process.stdout.write;
        process.stderr.write = ((chunk: string | Uint8Array) => { err += String(chunk); return true; }) as typeof process.stderr.write;
        const status = await runBackupCommand(command[0] === "backup" ? command.slice(1) : command);
        process.stdout.write = origOut;
        process.stderr.write = origErr;
        assert.equal(status, 1, err);
        assert.match(err, /owner decision pending.*test profile/i);
        assert.equal(out, "");
      }
    }
  } finally {
    process.stdout.write = origOut;
    process.stderr.write = origErr;
    if (prevProfile === undefined) delete process.env.BARK_FRONTIER_PROFILE;
    else process.env.BARK_FRONTIER_PROFILE = prevProfile;
  }
  for (const name of ["source", "backup", "target"]) assert.equal(existsSync(join(dir, name)), false);
});

function checkpoint(dir: string) {
  const source = join(dir, "source");
  mkdirSync(source);
  const signature = "synthetic-event";
  const journal = JSON.stringify({
    synthetic: true, id: eventId(signature, 0, "pumpfun", "launch"), signature,
    index: 0, slot: 1, blockTime: 1795000000, transactionIndex: 0, kind: "launch",
    source: "pumpfun", projectId: "synthetic-project", mint: "synthetic-mint",
    chain: "solana-localnet", programId: PUMP_PROGRAM_ID.toString(),
    commitment: "finalized", observedAt: "2026-11-19T15:00:00.000Z",
    payload: { type: "launch", creatorAddress: "synthetic-creator" },
  }) + "\n";
  const store = JSON.stringify({ synthetic: true, records: [{ id: "synthetic-record", synthetic: true }] }) + "\n";
  const files = [
    { path: "events.synthetic.jsonl", kind: "journal", schemaVersion: 1, bytes: journal },
    { path: "records.synthetic.json", kind: "store", schemaVersion: 1, bytes: store },
  ];
  for (const file of files) writeFileSync(join(source, file.path), file.bytes);
  writeFileSync(join(source, "checkpoint.synthetic.json"), JSON.stringify({
    synthetic: true, schemaVersion: 1, checkpointId: CHECKPOINT,
    files: files.map(({ bytes, ...entry }) => ({ ...entry, sha256: createHash("sha256").update(bytes).digest("hex") })),
  }) + "\n");
  return files;
}

test("backup CLI creates, verifies and restores a checkpoint with synthetic JSON reports", t => {
  const dir = workspace(t);
  const files = checkpoint(dir);
  const args = argumentsFor(dir);
  mkdirSync(join(dir, "target"));
  for (const operation of ["create", "verify", "restore"] as const) {
    const result = cli(dir, args[operation]);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, "");
    assert.deepEqual(JSON.parse(result.stdout), { synthetic: true, operation, status: "ok" });
    assert.doesNotMatch(result.stdout, /synthetic-event|synthetic-record/);
  }
  for (const file of files) {
    assert.equal(readFileSync(join(dir, "target", file.path), "utf8"), file.bytes);
    assert.equal(readFileSync(join(dir, "source", file.path), "utf8"), file.bytes);
  }
});

test("backup CLI reports fixed typed checkpoint failures and leaves empty restore target unchanged", t => {
  const dir = workspace(t);
  checkpoint(dir);
  const args = argumentsFor(dir);
  const created = cli(dir, args.create);
  assert.equal(created.status, 0, created.stderr);
  const target = join(dir, "target");
  mkdirSync(target);
  const bad = cli(dir, args.restore.map(arg => arg === CHECKPOINT ? "synthetic-wrong-checkpoint" : arg));
  assert.equal(bad.status, 1, bad.stderr);
  assert.match(bad.stderr, /checkpoint-mismatch/);
  assert.doesNotMatch(bad.stderr, /synthetic-wrong-checkpoint|synthetic-event|synthetic-record/);
  assert.equal(bad.stdout, "");
  assert.deepEqual(readdirSync(target), []);
});

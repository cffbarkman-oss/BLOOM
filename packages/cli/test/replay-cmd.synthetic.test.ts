import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { PUMP_PROGRAM_ID } from "@bark/pumpfun";
import { eventId } from "@bark/stream";

const CLI = fileURLToPath(new URL("../src/entry.js", import.meta.url));

function directory(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), "bark-replay-cli-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function cli(dir: string, ...args: string[]) {
  // No provider URL points to a live endpoint. Reject any attempted fetch in
  // the child as a second guard even when operator source flags are present.
  const preload = join(dir, "offline.synthetic.mjs");
  writeFileSync(preload, 'globalThis.fetch = () => { process.exit(99); };\n');
  return spawnSync(process.execPath, ["--import", preload, CLI, ...args], {
    cwd: dir, timeout: 15_000, encoding: "utf8",
    env: { ...process.env, BARK_RPC_URL: "https://rpc.synthetic.invalid" },
  });
}

const args = (dir: string) => [
  "--from", "0", "--to", "0", "--target", "projection", "--dry-run",
  "--journal", join(dir, "journal.synthetic.jsonl"), "--live-dir", join(dir, "live"),
  "--source-id", "synthetic-source", "--scratch-parent", join(dir, "scratch"),
];

test("replay help is available without journal or datastore", t => {
  const dir = directory(t);
  for (const flags of [["--help"], ["-h"]]) {
    const help = cli(dir, "replay", ...flags);
    assert.equal(help.status, 0, help.stderr);
    assert.match(help.stdout, /--target projection\|search\|views\|notifications/);
    assert.match(help.stdout, /--dry-run/);
  }
  assert.match(cli(dir, "--help").stdout, /bark-recon replay --from/);
  assert.equal(existsSync(join(dir, "live")), false);
  assert.equal(existsSync(join(dir, "scratch")), false);
});

test("replay validates all flags before reading inputs", t => {
  const dir = directory(t);
  const base = args(dir);
  const replace = (flag: string, value: string) => base.map((arg, i) => i > 0 && base[i - 1] === flag ? value : arg);
  for (const invalid of [
    base.filter(arg => arg !== "--dry-run"),
    replace("--from", "01"),
    replace("--from", "1e0"),
    replace("--from", "-1"),
    replace("--to", "9007199254740992"),
    replace("--to", "0.0"),
    replace("--from", "1"),
    replace("--target", "market"),
    [...base, "--target", "projection"],
    [...base, "--swap"],
    [...base, "--help"],
    [...base, "--source", "other"],
    [...base, "--context"],
    [...base, "--source-id", "duplicate"],
    [...base, "--dry-run"],
    [...base, "positional"],
    base.slice(0, -5),
  ]) {
    const result = cli(dir, "replay", ...invalid);
    assert.equal(result.status, 2, result.stderr);
    assert.match(result.stderr, /bark-recon replay --from/);
    assert.equal(result.stdout, "");
    assert.equal(existsSync(join(dir, "live")), false);
    assert.equal(existsSync(join(dir, "scratch")), false);
  }
});

test("RPC replay fails closed before file or provider reads", t => {
  const dir = directory(t);
  const result = cli(dir, "replay", ...args(dir), "--source", "rpc");
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /RPC replay unavailable.*no network read or checkpoint attempted/);
  assert.equal(existsSync(join(dir, "live")), false);
  assert.equal(existsSync(join(dir, "scratch")), false);
});

test.todo("TODO(frontier: F4): Qualified RPC evidence admission and project binding for replay");

test("replay returns JSON with an unavailable live snapshot", t => {
  const dir = directory(t);
  const journal = join(dir, "journal.synthetic.jsonl");
  const scratch = join(dir, "scratch");
  mkdirSync(scratch);
  const fixture = {
    synthetic: true, id: eventId("synthetic-stage", 0, "pumpfun", "launch"),
    signature: "synthetic-stage", index: 0, slot: 0, blockTime: 1795000000,
    transactionIndex: 0, kind: "launch", source: "pumpfun", mint: "synthetic-mint",
    projectId: "synthetic-project", chain: "solana-localnet", programId: PUMP_PROGRAM_ID.toString(),
    commitment: "finalized", observedAt: "2026-11-19T15:00:00.000Z",
    payload: { type: "stage", stage: "curve-trading" },
  };
  const bytes = JSON.stringify(fixture) + "\n";
  writeFileSync(journal, bytes);
  const result = cli(dir, "replay", ...args(dir), "--json");
  assert.equal(result.status, 1, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.status, "incomplete");
  assert.equal(readFileSync(journal, "utf8"), bytes);
  assert.equal(existsSync(join(dir, "live")), false);
  assert.ok(readdirSync(scratch).length > 0);
});

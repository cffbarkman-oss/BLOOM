import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test, type TestContext } from "node:test";
import { FileCommunityRepository, ModerationWorkspace, verifyModerationAudit, type ModerationAuditEntry } from "@bark/community";
import { assertReadJson } from "./read-schema.js";
import { invokeCli, spawnCli } from "./cli-invoke.js";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const repositoryClock = () => "2026-12-04T12:00:00.000Z";

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "bark-moderation-cli-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "moderation.synthetic.jsonl");
  const repository = new FileCommunityRepository<ModerationAuditEntry>(path, repositoryClock);
  const workspace = new ModerationWorkspace(repository, {
    synthetic: true, clock: () => 1796385600, ownerOf: () => "synthetic-owner", canReport: () => true,
    slaSeconds: { low: 3600, medium: 1800, high: 900 },
  });
  for (const n of [1, 2]) workspace.report({
    credential: { id: "synthetic-credential-" + n, scopes: ["read"] },
    principalId: "synthetic-reporter", roles: [], chatProjects: [],
  }, {
    id: "synthetic-report-" + n, target: { kind: "post", id: "synthetic-post-" + n },
    reasonCode: "spam", policyArea: "community", severity: "medium", evidenceRefs: ["synthetic-evidence"],
  });
  const bytes = readFileSync(path, "utf8");
  return { dir, path, bytes, entries: repository.all(), checkpoint: verifyModerationAudit(repository.all()) };
}

async function invoke(path: string, args: string[], writeDenied = false, spawn = false) {
  const flags = writeDenied ? [
    process.allowedNodeEnvironmentFlags.has("--permission") ? "--permission" : "--experimental-permission",
    "--allow-fs-read=*", "--no-warnings",
  ] : [];
  const argv = ["moderation", "verify", path, ...args];
  const env = { ...process.env, BARK_ENV: "synthetic" };
  const result = writeDenied || spawn
    ? spawnCli(argv, { cwd: root, timeout: 20_000, env, execArgv: flags })
    : await invokeCli(argv, { cwd: root, env });
  assert.ifError(result.error);
  assert.equal(result.signal, null);
  assert.doesNotMatch(result.stdout + result.stderr, /synthetic-(reporter|evidence|report-|credential|post)/);
  return result;
}

async function assertFailure(path: string, args: string[], expected: number): Promise<void> {
  const result = await invoke(path, args);
  assert.equal(result.status, expected, result.stderr + result.stdout);
  assert.equal(result.stdout, "");
  assert.ok(result.stderr);
}

test("moderation verifier emits only summary metadata and never writes", async t => {
  const { dir, path, bytes, checkpoint } = fixture(t);
  const result = await invoke(path, ["--json"], true);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, "");
  const payload = { synthetic: true, ...checkpoint, checkpoint: "not-supplied" };
  assertReadJson(["moderation", "verify"], JSON.parse(result.stdout));
  assert.deepEqual(JSON.parse(result.stdout), payload);
  assert.equal(payload.count, 2);
  const explicit = await invoke(path, ["--expected-count", "2", "--expected-head", checkpoint.head, "--json"], true);
  assert.equal(explicit.status, 0, explicit.stderr);
  assert.deepEqual(JSON.parse(explicit.stdout), { ...payload, checkpoint: "matched" });
  const table = await invoke(path, [], true);
  assert.equal(table.status, 0, table.stderr);
  assert.match(table.stdout, /not-supplied/);
  assert.match(table.stdout, new RegExp(checkpoint.head));
  assert.deepEqual(readdirSync(dir), ["moderation.synthetic.jsonl"]);
  assert.equal(readFileSync(path, "utf8"), bytes);
});

test("moderation verifier rejects modified and incomplete histories", async t => {
  const { path, bytes, checkpoint } = fixture(t);
  const [first, second] = bytes.trimEnd().split("\n");
  // A structurally valid prefix is only locally consistent. The known
  // checkpoint is necessary to distinguish it from the complete history.
  writeFileSync(path, first + "\n");
  const smoke = await invoke(path, ["--json"], false, true);
  assert.equal(smoke.status, 0, smoke.stderr);
  const prefix = await invoke(path, ["--json"]);
  assert.equal(prefix.status, 0, prefix.stderr);
  assert.equal(JSON.parse(prefix.stdout).checkpoint, "not-supplied");
  await assertFailure(path, ["--expected-count", "2", "--expected-head", checkpoint.head, "--json"], 4);
  writeFileSync(path, second + "\n" + first + "\n");
  await assertFailure(path, ["--json"], 4);
  writeFileSync(path, bytes.replace("synthetic-evidence", "changed-evidence"));
  await assertFailure(path, ["--json"], 4);
  writeFileSync(path, bytes.slice(0, -1));
  await assertFailure(path, ["--json"], 4);
  writeFileSync(path, "{");
  await assertFailure(path, ["--json"], 4);
});

test("moderation verifier rejects unavailable and unmarked journals", async t => {
  const { dir, path, entries } = fixture(t);
  const absent = join(dir, "absent.synthetic.jsonl");
  await assertFailure(absent, ["--json"], 3);
  assert.equal(readdirSync(dir).includes("absent.synthetic.jsonl"), false);
  const linked = join(dir, "link.synthetic.jsonl");
  symlinkSync(path, linked);
  await assertFailure(linked, ["--json"], 4);
  const unmarked = join(dir, "unmarked.synthetic.jsonl");
  const repo = new FileCommunityRepository(unmarked, repositoryClock);
  const { synthetic: _marker, ...entry } = entries[0]!;
  repo.append(entry);
  await assertFailure(unmarked, ["--json"], 4);
  writeFileSync(path, "");
  await assertFailure(path, ["--json"], 3);
});

test("moderation verifier uses strict paired checkpoint arguments", async t => {
  const { path, checkpoint } = fixture(t);
  const head = ["--expected-head", checkpoint.head];
  for (const args of [
    ["--expected-count", "2"],
    head,
    ["--expected-count", "1e2", ...head],
    ["--expected-count", "02", ...head],
    ["--expected-count", "9007199254740993", ...head],
    ["--expected-count", "2", "--expected-head", "not-a-head"],
    ["--expected-count", "2", ...head, ...head],
    ["--out", "output.synthetic.json"],
    ["--allow-real-data"],
    ["extra"],
  ]) await assertFailure(path, args, 2);
  const wrongHead = checkpoint.head === "0".repeat(64) ? "1".repeat(64) : "0".repeat(64);
  await assertFailure(path, ["--expected-count", "2", "--expected-head", wrongHead], 4);
});

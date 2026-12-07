import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test, type TestContext } from "node:test";

const CLI = fileURLToPath(new URL("../src/entry.js", import.meta.url));

function workspace(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "bark-operator.synthetic."));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function cli(dir: string, ...args: string[]) {
  // Fatal tripwire for network API use. Neither operator command needs RPC
  // configuration or application data, even outside the test profile.
  const preload = join(dir, "offline.synthetic.mjs");
  writeFileSync(preload, `
import fs from "node:fs";
import net from "node:net";
import { syncBuiltinESMExports } from "node:module";
globalThis.fetch = () => { process.exit(99); };
net.Socket.prototype.connect = () => { process.exit(99); };
const open = fs.openSync;
fs.openSync = (path, ...args) => {
  if (typeof path === "string" && /(?:^|\\/)(?:\\.env|\\.npmrc)$/.test(path)) process.exit(99);
  return open(path, ...args);
};
syncBuiltinESMExports();
`);
  return spawnSync(process.execPath, ["--import", preload, CLI, ...args], {
    cwd: dir, timeout: 10_000, encoding: "utf8",
    env: { ...process.env, BARK_FRONTIER_PROFILE: "production" },
  });
}

test("operator commands appear in global and command-specific help", t => {
  const dir = workspace(t);
  const help = cli(dir, "--help");
  assert.equal(help.status, 0);
  assert.match(help.stdout, /bark-recon doctor/);
  assert.match(help.stdout, /bark-recon status/);
  for (const command of ["doctor", "status"]) {
    const output = cli(dir, command, "--help");
    assert.equal(output.status, 0);
    assert.match(output.stdout, new RegExp("bark-recon " + command));
  }
});

test("operator commands reject extra unknown or duplicate flags without echoing inputs", t => {
  const dir = workspace(t);
  for (const command of ["doctor", "status"]) {
    for (const flags of [["--json", "--json"], ["--synthetic", "--synthetic"],
      ["--private-argument"], ["private-argument"], ["--help", "--json"]]) {
      const output = cli(dir, command, ...flags);
      assert.equal(output.status, 2);
      assert.equal(output.stdout, "");
      assert.doesNotMatch(output.stderr, /private-argument/);
    }
  }
});

test("operator reports on a missing synthetic repository retain unknowns and are read only", t => {
  const dir = workspace(t);
  writeFileSync(join(dir, ".env"), "operator-private-sentinel\n");
  for (const command of ["doctor", "status"]) {
    const report = cli(dir, command, "--synthetic", "--json");
    assert.equal(report.status, 1);
    assert.equal(report.stderr, "");
    assert.doesNotMatch(report.stdout, /operator-private-sentinel/);
    const parsed = JSON.parse(report.stdout);
    assert.equal(parsed.synthetic, true);
    if (command === "doctor") {
      assert.ok(parsed.checks.some((check: { state: string }) => check.state === "fail"));
      assert.ok(parsed.checks.every((check: { hint: string }) => typeof check.hint === "string"));
    } else {
      assert.equal(parsed.gates, null);
      assert.equal(parsed.frontier, null);
      assert.equal(parsed.audit, null);
      assert.equal(parsed.r3, null);
      assert.equal(parsed.handoffs, null);
      assert.equal(parsed.skips, null);
    }
    const human = cli(dir, command, "--synthetic");
    assert.equal(human.status, 1);
    assert.match(human.stdout, /synthetic/i);
    assert.doesNotMatch(human.stdout, /operator-private-sentinel/);
  }
  assert.deepEqual(readdirSync(dir).sort(), [".env", "offline.synthetic.mjs"]);
});

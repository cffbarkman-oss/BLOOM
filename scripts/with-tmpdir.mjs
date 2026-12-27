#!/usr/bin/env node
/**
 * Runs one command with a fresh temporary folder of its own, then removes that folder.
 *
 * TMPDIR, TMP and TEMP point at a new folder under the system temp dir, so `os.tmpdir()`
 * (and every `mkdtemp` built on it) in the command and its children lands there. Standard
 * input, output and error are inherited; SIGINT, SIGTERM and SIGHUP are forwarded to the
 * child. The folder is removed after the child ends (success, failure or signal), and the
 * wrapper then ends the same way: same exit code, or the same signal re-raised.
 * BARK_TEST_SHARD (ci-30, scripts/test-shards.mjs) limits a `node --test` command to one part of its files.
 *
 * Usage: node scripts/with-tmpdir.mjs <command> [args...]
 */

import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { constants, tmpdir } from "node:os";
import { join } from "node:path";
import { applyTestConcurrency } from "./test-concurrency.mjs";
import { applyTestShard } from "./test-shards.mjs";

const FORWARDED = ["SIGINT", "SIGTERM", "SIGHUP"];

const argv = process.argv.slice(2);
const allowShard = argv[0] === "--allow-test-shard";
const [command, ...rawArgs] = allowShard ? argv.slice(1) : argv;
if (!command) {
  process.stderr.write("usage: node scripts/with-tmpdir.mjs [--allow-test-shard] <command> [args...]\n");
  process.exit(2);
}
if (!allowShard && process.env.BARK_TEST_SHARD !== undefined) {
  process.stderr.write("with-tmpdir: BARK_TEST_SHARD is only allowed with --allow-test-shard (use scripts/gate-shards.mjs)\n");
  process.exit(2);
}
let args;
try {
  const part = applyTestShard(command, applyTestConcurrency(rawArgs));
  args = part.args;
  if (part.note !== undefined) process.stdout.write(part.note + "\n");
} catch (error) {
  process.stderr.write("with-tmpdir: " + error.message + "\n");
  process.exit(2);
}

const folder = mkdtempSync(join(tmpdir(), "bark-run-"));
let removed = false;
function cleanup() {
  if (removed) return;
  removed = true;
  try {
    rmSync(folder, { recursive: true, force: true, maxRetries: 3 });
  } catch (error) {
    process.stderr.write("with-tmpdir: could not remove " + folder + ": " + error.message + "\n");
  }
}

// Install the forwarding handlers before the child starts. Signal callbacks run only on the
// event loop, after this script's synchronous part, so `child` is always set by then; with
// the handlers installed after spawn() a loaded machine could deliver a signal first and
// end the wrapper with the child still running and its folder left behind.
let child;
const forward = signal => {
  if (child.exitCode === null && child.signalCode === null) child.kill(signal);
};
for (const signal of FORWARDED) process.on(signal, forward);

child = spawn(command, args, {
  stdio: "inherit",
  // Without BARK_TEST_SHARD: a test that runs this wrapper itself must get its whole list, not a part of it.
  env: { ...process.env, TMPDIR: folder, TMP: folder, TEMP: folder, BARK_TEST_SHARD: undefined },
});

child.on("error", error => {
  process.stderr.write("with-tmpdir: cannot run " + command + ": " + error.message + "\n");
  cleanup();
  process.exit(127);
});

child.on("close", (code, signal) => {
  cleanup();
  if (signal) {
    // End with the child's own signal so callers see the same termination.
    for (const name of FORWARDED) process.removeListener(name, forward);
    process.kill(process.pid, signal);
    // Only reached when the signal's default action does not end this process.
    process.exit(128 + (constants.signals[signal] ?? 0));
  }
  process.exit(code ?? 1);
});

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const WRAPPER = fileURLToPath(new URL("./with-tmpdir.mjs", import.meta.url));

// The child prints its temp settings as one JSON line, checks the folder exists while it
// runs, echoes stdin, then ends as the mode says.
const CHILD = `
const os = require("node:os"), fs = require("node:fs");
const seen = { TMPDIR: process.env.TMPDIR, TMP: process.env.TMP, TEMP: process.env.TEMP, os: os.tmpdir() };
seen.exists = fs.statSync(seen.os).isDirectory();
fs.writeFileSync(require("node:path").join(seen.os, "leftover.txt"), "x");
process.stdout.write(JSON.stringify(seen) + "\\n");
const mode = process.argv[1];
if (mode === "wait") setInterval(() => {}, 1000);
else if (mode === "self-kill") process.kill(process.pid, "SIGTERM");
else {
  let input = "";
  process.stdin.on("data", chunk => { input += chunk; });
  process.stdin.on("end", () => { process.stderr.write("stdin:" + input); process.exit(Number(mode)); });
}
`;

function run(parent, mode, { input = "", signal } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [WRAPPER, process.execPath, "-e", CHILD, mode], {
      env: { ...process.env, TMPDIR: parent, TMP: parent, TEMP: parent },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "", stderr = "", seen;
    child.stdout.on("data", chunk => {
      stdout += chunk;
      if (!seen && stdout.includes("\n")) {
        seen = JSON.parse(stdout.split("\n")[0]);
        seen.existsFromOutside = existsSync(seen.os);
        if (signal) child.kill(signal);
        // The child waits for the end of stdin before it exits, so the folder is still
        // there when existsFromOutside is read above; only now let it finish.
        else child.stdin.end(input);
      }
    });
    child.stderr.on("data", chunk => { stderr += chunk; });
    child.on("error", reject);
    child.on("close", (code, endSignal) => resolve({ code, signal: endSignal, seen, stderr }));
    // A child that exits before its first line (spawn failure) never needs stdin; ignore
    // EPIPE from a stdin end that comes after it is gone.
    child.stdin.on("error", () => {});
  });
}

function parentFolder(t) {
  const parent = mkdtempSync(join(tmpdir(), "bark-with-tmpdir-test-"));
  t.after(() => rmSync(parent, { recursive: true, force: true }));
  return parent;
}

test("with-tmpdir gives the command its own temp folder and removes it on every ending", async t => {
  await t.test("success: env and os.tmpdir() point at a fresh folder that exists during the run", async t => {
    const parent = parentFolder(t);
    const result = await run(parent, "0", { input: "hello" });
    assert.equal(result.code, 0);
    assert.equal(result.signal, null);
    assert.equal(result.seen.TMPDIR, result.seen.os);
    assert.equal(result.seen.TMP, result.seen.os);
    assert.equal(result.seen.TEMP, result.seen.os);
    assert.equal(join(result.seen.os, ".."), parent);
    assert.match(result.seen.os, /bark-run-[^/]+$/);
    assert.equal(result.seen.exists, true);
    assert.equal(result.seen.existsFromOutside, true);
    assert.equal(result.stderr, "stdin:hello");
    assert.equal(existsSync(result.seen.os), false);
    assert.deepEqual(readdirSync(parent), []);
  });

  await t.test("failure: the exit code passes through and the folder is removed", async t => {
    const parent = parentFolder(t);
    for (const code of [1, 7, 255]) {
      const result = await run(parent, String(code));
      assert.equal(result.code, code);
      assert.equal(result.signal, null);
      assert.equal(existsSync(result.seen.os), false);
    }
    assert.deepEqual(readdirSync(parent), []);
  });

  for (const signal of ["SIGTERM", "SIGINT"]) {
    await t.test(signal + " to the wrapper reaches the child and the folder is removed", async t => {
      const parent = parentFolder(t);
      const result = await run(parent, "wait", { signal });
      assert.equal(result.code, null);
      assert.equal(result.signal, signal);
      assert.equal(result.seen.existsFromOutside, true);
      assert.equal(existsSync(result.seen.os), false);
      assert.deepEqual(readdirSync(parent), []);
    });
  }

  await t.test("a child ended by a signal ends the wrapper with the same signal", async t => {
    const parent = parentFolder(t);
    const result = await run(parent, "self-kill");
    assert.equal(result.code, null);
    assert.equal(result.signal, "SIGTERM");
    assert.equal(existsSync(result.seen.os), false);
    assert.deepEqual(readdirSync(parent), []);
  });

  await t.test("a missing command or argument fails without leaving a folder", async t => {
    const parent = parentFolder(t);
    const env = { ...process.env, TMPDIR: parent, TMP: parent, TEMP: parent };
    for (const [args, code] of [[[], 2], [[join(parent, "no-such-command")], 127]]) {
      const result = await new Promise((resolve, reject) => {
        const child = spawn(process.execPath, [WRAPPER, ...args], { env, stdio: "ignore" });
        child.on("error", reject);
        child.on("close", (exit, signal) => resolve({ exit, signal }));
      });
      assert.deepEqual(result, { exit: code, signal: null });
    }
    assert.deepEqual(readdirSync(parent), []);
  });
});

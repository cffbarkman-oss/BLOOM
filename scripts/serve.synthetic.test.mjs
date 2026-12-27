// AUD-126: the local serve launcher keeps its dev key out of stdout and stderr.
//
// Every case spawns the real launcher on port 0.
// Each gets a fresh data directory under the test TMPDIR.
// Cases wait on the launcher's own output, never on a timer.
// The key here is a local API bearer key, not a wallet key.
// Nothing here leaves 127.0.0.1.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const SERVE = fileURLToPath(new URL("./serve.mjs", import.meta.url));
const BANNER_END = /GET \/health {2}\/metrics/;

function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), "serve-dev-key-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// Starts the launcher.
// With `umask` set, a POSIX shell applies it, then runs node in its place.
// The test kills the process at its end.
// So a serve that never exits cannot outlive the test.
function serve(t, args, { umask } = {}) {
  const argv = [SERVE, ...args];
  const child = umask === undefined
    ? spawn(process.execPath, argv, { stdio: ["ignore", "pipe", "pipe"] })
    : spawn("sh", ["-c", "umask " + umask + " && exec \"$0\" \"$@\"", process.execPath, ...argv], { stdio: ["ignore", "pipe", "pipe"] });
  const run = { child, stdout: "", stderr: "" };
  child.stdout.setEncoding("utf8").on("readable", () => { for (let c; (c = child.stdout.read()) !== null;) run.stdout += c; });
  child.stderr.setEncoding("utf8").on("readable", () => { for (let c; (c = child.stderr.read()) !== null;) run.stderr += c; });
  run.exit = new Promise((resolve) => child.on("close", (code, signal) => resolve({ code, signal })));
  t.after(() => child.kill("SIGKILL"));
  return run;
}

// Resolves once stdout matches; rejects if the process ends first.
function banner(run) {
  return new Promise((resolve, reject) => {
    const check = () => {
      if (BANNER_END.test(run.stdout)) { run.child.stdout.off("readable", check); resolve(run.stdout); }
    };
    run.child.stdout.on("readable", check);
    check();
    run.exit.then(({ code }) => reject(new Error("serve ended with " + code + " before its banner: " + run.stderr)));
  });
}

// The exit of a serve that must refuse to start.
// Fails at once if that serve prints its banner instead.
function refusal(run) {
  return new Promise((resolve, reject) => {
    run.exit.then(resolve);
    banner(run).then(() => reject(new Error("serve started instead of refusing")), () => {});
  });
}

async function stop(run) {
  run.child.kill("SIGTERM");
  return run.exit;
}

function keyOf(dataDir) {
  return readFileSync(join(dataDir, "dev-key"), "utf8");
}

// Fails if the text holds the key or any 8-character slice of its secret.
function assertNoKey(text, key, where) {
  assert.equal(text.includes(key), false, where + " holds the full key");
  const secret = key.slice(3);
  for (let i = 0; i + 8 <= secret.length; i += 1) {
    assert.equal(text.includes(secret.slice(i, i + 8)), false, where + " holds part of the secret");
  }
}

async function status(port, path, authorization) {
  const response = await fetch("http://127.0.0.1:" + port + path, { headers: authorization ? { authorization } : {} });
  await response.arrayBuffer();
  return response.status;
}

test("serve writes the dev key to a 0600 file and prints only its fingerprint", { timeout: 60_000 }, async (t) => {
  const dataDir = join(scratch(t), "data");
  const run = serve(t, ["--port", "0", "--data", dataDir]);
  const out = await banner(run);
  const file = join(dataDir, "dev-key");
  const info = lstatSync(file);
  assert.equal(info.isFile(), true);
  assert.equal(info.mode & 0o777, 0o600);
  const key = keyOf(dataDir);
  assert.match(key, /^bk_[A-Za-z0-9_-]{32}$/, "one key, no trailing newline");
  assert.equal(info.size, key.length);
  assertNoKey(out, key, "stdout");
  assertNoKey(run.stderr, key, "stderr");
  const fingerprint = createHash("sha256").update(readFileSync(file)).digest("hex").slice(0, 16);
  assert.match(out, new RegExp("key sha256: " + fingerprint + " "));
  assert.ok(out.includes("  dev key   : " + file + " (mode 0600; scopes read, trade, admin)"));

  // The file holds a working key with the admin scope kept.
  // A made-up key of the same shape gets 401.
  const port = Number(/url {7}: http:\/\/127\.0\.0\.1:(\d+)/.exec(out)[1]);
  const good = await status(port, "/metrics", "Bearer " + key);
  assert.ok(good === 200 || good === 404, "admin route answers past auth, got " + good);
  assert.equal(await status(port, "/metrics", "Bearer bk_" + "A".repeat(32)), 401);

  const result = await stop(run);
  assert.deepEqual(result, { code: 0, signal: null });
  assert.equal(existsSync(file), false, "exit removes the key file");
  assertNoKey(run.stdout + run.stderr, key, "the whole run");
});

test("a second serve refuses the key file of a running serve", { timeout: 60_000 }, async (t) => {
  const dataDir = join(scratch(t), "data");
  const first = serve(t, ["--port", "0", "--data", dataDir]);
  await banner(first);
  const file = join(dataDir, "dev-key");
  const before = lstatSync(file);
  const key = keyOf(dataDir);

  const second = serve(t, ["--port", "0", "--data", dataDir]);
  const refused = await refusal(second);
  assert.deepEqual(refused, { code: 2, signal: null });
  assert.ok(second.stderr.includes(file + " already exists"), second.stderr);
  assert.doesNotMatch(second.stdout, /url {7}:/, "the refused serve never listened");
  assertNoKey(second.stdout + second.stderr, key, "the refused serve");
  const after = lstatSync(file);
  assert.equal(after.ino, before.ino);
  assert.equal(after.mode & 0o777, 0o600);
  assert.equal(keyOf(dataDir), key);

  assert.deepEqual(await stop(first), { code: 0, signal: null });
  assert.equal(existsSync(file), false);
});

test("a key file left behind blocks the next start and is never overwritten", { timeout: 60_000 }, async (t) => {
  const dataDir = scratch(t);
  const file = join(dataDir, "dev-key");
  writeFileSync(file, "left by a killed serve", { mode: 0o644 });
  const run = serve(t, ["--port", "0", "--data", dataDir]);
  assert.deepEqual(await refusal(run), { code: 2, signal: null });
  assert.match(run.stderr, /already exists.*remove the file.*never overwritten/);
  assert.equal(readFileSync(file, "utf8"), "left by a killed serve");
  assert.equal(lstatSync(file).mode & 0o777, 0o644);
});

test("a symlink at the key path is refused and its target is never created", { timeout: 60_000 }, async (t) => {
  const dir = scratch(t);
  const target = join(dir, "elsewhere");
  symlinkSync(target, join(dir, "dev-key"));
  const run = serve(t, ["--port", "0", "--data", dir]);
  assert.deepEqual(await refusal(run), { code: 2, signal: null });
  assert.match(run.stderr, /already exists/);
  assert.equal(existsSync(target), false);
  assert.equal(lstatSync(join(dir, "dev-key")).isSymbolicLink(), true);
});

for (const umask of ["000", "277"]) {
  test("umask " + umask + " still gives a 0600 key file", { timeout: 60_000 }, async (t) => {
    const dataDir = scratch(t);
    const run = serve(t, ["--port", "0", "--data", dataDir], { umask });
    await banner(run);
    assert.equal(lstatSync(join(dataDir, "dev-key")).mode & 0o777, 0o600);
    assert.deepEqual(await stop(run), { code: 0, signal: null });
  });
}

test("after a clean stop the next serve gets a fresh key", { timeout: 60_000 }, async (t) => {
  const dataDir = scratch(t);
  const first = serve(t, ["--port", "0", "--data", dataDir]);
  await banner(first);
  const firstKey = keyOf(dataDir);
  assert.deepEqual(await stop(first), { code: 0, signal: null });

  const second = serve(t, ["--port", "0", "--data", dataDir]);
  await banner(second);
  assert.notEqual(keyOf(dataDir), firstKey);
  assert.deepEqual(await stop(second), { code: 0, signal: null });
});

test("exit leaves alone a different file that replaced the key file", { timeout: 60_000 }, async (t) => {
  const dataDir = scratch(t);
  const run = serve(t, ["--port", "0", "--data", dataDir]);
  await banner(run);
  const file = join(dataDir, "dev-key");
  unlinkSync(file);
  writeFileSync(file, "not the serve's file");
  assert.deepEqual(await stop(run), { code: 0, signal: null });
  assert.equal(readFileSync(file, "utf8"), "not the serve's file");
});

test("a refused fetcher exits without leaving the key file", { timeout: 60_000 }, async (t) => {
  const dir = scratch(t);
  const fetcher = join(dir, "no-fetch.mjs");
  writeFileSync(fetcher, "export const nothing = 1;\n");
  const dataDir = join(dir, "data");
  const run = serve(t, ["--port", "0", "--data", dataDir, "--fetcher", fetcher]);
  assert.deepEqual(await refusal(run), { code: 2, signal: null });
  assert.match(run.stderr, /must export fetchBatch/);
  assert.equal(existsSync(join(dataDir, "dev-key")), false);
});

test("self-test issues no key file and prints no key", { timeout: 60_000 }, async (t) => {
  const dataDir = scratch(t);
  const run = serve(t, ["--self-test", "--data", dataDir]);
  assert.deepEqual(await run.exit, { code: 0, signal: null });
  assert.match(run.stdout, /serve self-test ok/);
  assert.doesNotMatch(run.stdout + run.stderr, /bk_/);
  assert.equal(existsSync(join(dataDir, "dev-key")), false);
});

// Callers wait for the banner before they signal.
// So the drain handlers must be in place before the first banner line.
test("serve installs its signal handlers before it prints the banner", () => {
  const source = readFileSync(SERVE, "utf8");
  const bannerAt = source.indexOf("console.log(\"bark serve\");");
  assert.ok(bannerAt > 0, "banner line found");
  for (const signal of ["SIGINT", "SIGTERM"]) {
    const handlerAt = source.indexOf("process.on(\"" + signal + "\"");
    assert.ok(handlerAt > 0 && handlerAt < bannerAt, signal + " handler precedes the banner");
  }
});

// AUD-126: the local serve launcher keeps its dev key out of stdout and stderr.
// It also replaces a key file left by a killed serve, and never one that may have a living owner.
//
// Every case spawns the real launcher on port 0.
// Each gets a fresh data directory under the test TMPDIR.
// Cases wait on the launcher's own output, never on a timer.
// The key here is a local API bearer key, not a wallet key.
// Nothing here leaves 127.0.0.1.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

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
// `before` is any other shell command to run first, in the process that becomes the serve.
// `preload` is module source that runs in the serve before the launcher does.
function serve(t, args, { umask, before = umask === undefined ? undefined : "umask " + umask, preload } = {}) {
  const argv = [SERVE, ...args];
  if (preload !== undefined) {
    const file = join(scratch(t), "preload.mjs");
    writeFileSync(file, preload);
    argv.unshift("--import", pathToFileURL(file).href);
  }
  const child = before === undefined
    ? spawn(process.execPath, argv, { stdio: ["ignore", "pipe", "pipe"] })
    : spawn("sh", ["-c", before + " && exec \"$0\" \"$@\"", process.execPath, ...argv], { stdio: ["ignore", "pipe", "pipe"] });
  const run = { child, stdout: "", stderr: "" };
  child.stdout.setEncoding("utf8").on("readable", () => { for (let c; (c = child.stdout.read()) !== null;) run.stdout += c; });
  child.stderr.setEncoding("utf8").on("readable", () => { for (let c; (c = child.stderr.read()) !== null;) run.stderr += c; });
  run.exit = new Promise((resolve) => child.on("close", (code, signal) => resolve({ code, signal })));
  t.after(() => child.kill("SIGKILL"));
  return run;
}

// Resolves once the stream matches; rejects if the process ends first.
function output(run, stream, pattern) {
  return new Promise((resolve, reject) => {
    const check = () => {
      if (pattern.test(run[stream])) { run.child[stream].off("readable", check); resolve(run[stream]); }
    };
    run.child[stream].on("readable", check);
    check();
    run.exit.then(({ code }) => reject(new Error("serve ended with " + code + " before " + pattern + ": " + run.stderr)));
  });
}

// Says nothing about stderr. The two pipes are independent, so either one can lag behind the other.
// A case that needs a line on stderr waits for that line, or for the exit.
function banner(run) {
  return output(run, "stdout", BANNER_END);
}

// The stderr line of a serve that replaced the key file of this process.
function replacedBy(pid) {
  return new RegExp("replaced the dev key file that process " + pid + " left behind\\. That process is gone\\.\n");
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

// The rest covers a key file whose serve was killed and could not remove it.
// A gone PID here is always a child that this test has already reaped.

const OWNER = /^dev-key\.owner-(\d+)-([0-9a-f]{16})-([0-9a-f]{16})$/;

// Everything the launcher put next to the journal, sorted.
function keyFiles(dataDir) {
  return readdirSync(dataDir).filter((name) => name.startsWith("dev-key")).sort();
}

function sha16(bytes) {
  return createHash("sha256").update(bytes).digest("hex").slice(0, 16);
}

function portOf(out) {
  return Number(/url {7}: http:\/\/127\.0\.0\.1:(\d+)/.exec(out)[1]);
}

// Starts a serve, kills it so that no exit handler runs, and returns what it left.
async function killedServe(t, options) {
  const dataDir = join(scratch(t), "data");
  const run = serve(t, ["--port", "0", "--data", dataDir], options);
  await banner(run);
  run.child.kill("SIGKILL");
  assert.deepEqual(await run.exit, { code: null, signal: "SIGKILL" });
  const key = keyOf(dataDir);
  const record = keyFiles(dataDir).find((name) => OWNER.test(name));
  const [, , scope, fingerprint] = OWNER.exec(record ?? "") ?? [];
  return { dataDir, file: join(dataDir, "dev-key"), key, pid: run.child.pid, record, scope, fingerprint };
}

// Source of a preload that replaces one node:fs function for the launcher.
// `body` sees the original as `real` and the call's arguments as `args`.
function patchFs(name, body) {
  return [
    "import fs from \"node:fs\";",
    "import { syncBuiltinESMExports } from \"node:module\";",
    "const real = fs." + name + ";",
    "fs." + name + " = (...args) => { " + body + " };",
    "syncBuiltinESMExports();",
  ].join("\n");
}

test("a serve replaces the key file of a killed serve", { timeout: 60_000 }, async (t) => {
  const left = await killedServe(t);
  assert.deepEqual(keyFiles(left.dataDir), ["dev-key", left.record]);
  assert.equal(OWNER.exec(left.record)[1], String(left.pid));
  assert.equal(left.fingerprint, sha16(left.key));
  assert.equal(lstatSync(join(left.dataDir, left.record)).size, 0, "the record holds no key");
  // A loosened mode on the old file must not carry over to the new one.
  chmodSync(left.file, 0o644);
  const before = lstatSync(left.file);

  const run = serve(t, ["--port", "0", "--data", left.dataDir]);
  const out = await banner(run);
  const info = lstatSync(left.file);
  assert.equal(info.isFile(), true);
  assert.equal(info.mode & 0o777, 0o600);
  assert.equal(info.ino === before.ino, false, "a new file took the place of the old one");
  const key = keyOf(left.dataDir);
  assert.equal(/^bk_[A-Za-z0-9_-]{32}$/.test(key), true, "one whole key");
  assert.equal(key === left.key, false, "a fresh key");
  assert.ok(out.includes("key sha256: " + sha16(key) + " "));
  await output(run, "stderr", replacedBy(left.pid));
  // Only the new serve's own record is left, and no half-made replacement.
  const now = keyFiles(left.dataDir);
  assert.equal(now.length, 2);
  assert.equal(OWNER.exec(now[1])[1], String(run.child.pid));

  const good = await status(portOf(out), "/metrics", "Bearer " + key);
  assert.ok(good === 200 || good === 404, "the new key passes auth, got " + good);
  assert.equal(await status(portOf(out), "/metrics", "Bearer " + left.key), 401, "the old key is dead");

  assert.deepEqual(await stop(run), { code: 0, signal: null });
  assert.deepEqual(keyFiles(left.dataDir), [], "a clean stop leaves nothing");
  for (const secret of [key, left.key]) assertNoKey(run.stdout + run.stderr, secret, "the whole run");
});

// A suspended process answers nothing and touches no file, but it still lives.
test("a suspended serve keeps its key file", { timeout: 60_000 }, async (t) => {
  const dataDir = scratch(t);
  const first = serve(t, ["--port", "0", "--data", dataDir]);
  await banner(first);
  const key = keyOf(dataDir);
  const files = keyFiles(dataDir);
  first.child.kill("SIGSTOP");

  const second = serve(t, ["--port", "0", "--data", dataDir]);
  assert.deepEqual(await refusal(second), { code: 2, signal: null });
  assert.ok(second.stderr.includes("Process " + first.child.pid + " may still be a running serve"), second.stderr);
  assertNoKey(second.stdout + second.stderr, key, "the refused serve");
  assert.equal(keyOf(dataDir) === key, true);
  assert.deepEqual(keyFiles(dataDir), files, "the refused serve removed only its own record");

  first.child.kill("SIGCONT");
  assert.deepEqual(await stop(first), { code: 0, signal: null });
  assert.deepEqual(keyFiles(dataDir), []);
});

// Each case changes one thing about files that a serve would otherwise replace.
// `records` gets the killed serve's PID, scope and fingerprint.
const OTHER = "0123456789abcdef";
const FOREIGN = /cannot be tied to this boot and container, so its PID proves nothing here/;
const KEPT = [
  { name: "the recorded process lives", reason: /may still be a running serve/,
    records: (left) => [process.pid + "-" + left.scope + "-" + left.fingerprint] },
  { name: "the recorded process belongs to the system", reason: /Process 1 may still be a running serve/,
    records: (left) => ["1-" + left.scope + "-" + left.fingerprint] },
  { name: "the recorded PID cannot exist", reason: /Process 9999999999 may still be a running serve/,
    records: (left) => ["9999999999-" + left.scope + "-" + left.fingerprint] },
  { name: "the record is from another boot or container", reason: FOREIGN,
    records: (left) => [left.pid + "-" + OTHER + "-" + left.fingerprint] },
  { name: "a gone serve and one from elsewhere both claim the key", reason: FOREIGN,
    records: (left) => [left.pid + "-" + left.scope + "-" + left.fingerprint, left.pid + "-" + OTHER + "-" + left.fingerprint] },
  { name: "a serve from elsewhere has a record for another key", reason: FOREIGN,
    records: (left) => [left.pid + "-" + left.scope + "-" + left.fingerprint, "1-" + OTHER + "-" + OTHER] },
  { name: "two gone serves claim the key", reason: /More than one owner record matches it/,
    records: (left) => [left.pid, spawnSync("true").pid].map((pid) => pid + "-" + left.scope + "-" + left.fingerprint) },
  { name: "the record is for other key bytes", reason: /No owner record matches/,
    records: (left) => [left.pid + "-" + left.scope + "-" + OTHER] },
  { name: "there is no record", reason: /No owner record matches/, records: () => [] },
  { name: "a record names PID 0", reason: /"dev-key\.owner-0-.*" is not readable/,
    records: (left) => [left.pid + "-" + left.scope + "-" + left.fingerprint, "0-" + left.scope + "-" + left.fingerprint] },
  { name: "a record has an unknown layout", reason: /"dev-key\.owner-v2\\n" is not readable/,
    records: (left) => [left.pid + "-" + left.scope + "-" + left.fingerprint, "v2\n"] },
  { name: "another serve is starting too", reason: /may still be a running serve/,
    records: (left) => [left.pid + "-" + left.scope + "-" + left.fingerprint, process.pid + "-" + left.scope + "-" + OTHER] },
  { name: "the file grew", reason: /No owner record matches/, extra: "x",
    records: (left) => [left.pid + "-" + left.scope + "-" + left.fingerprint] },
  { name: "the path is a symlink to the key", reason: /No owner record matches/,
    place: (file, key) => { writeFileSync(file + "-elsewhere", key, { mode: 0o600 }); symlinkSync(file + "-elsewhere", file); },
    records: (left) => [left.pid + "-" + left.scope + "-" + left.fingerprint] },
  { name: "the path is a directory", reason: /No owner record matches/,
    place: (file) => mkdirSync(file),
    records: (left) => [left.pid + "-" + left.scope + "-" + left.fingerprint] },
  { name: "the path is a named pipe", reason: /No owner record matches/,
    place: (file) => assert.equal(spawnSync("mkfifo", [file]).status, 0),
    records: (left) => [left.pid + "-" + left.scope + "-" + left.fingerprint] },
];

// The cases share nothing but the killed serve's PID and key, so four run at a time.
test("a key file stays when its serve is not proven gone", { timeout: 120_000, concurrency: 4 }, async (t) => {
  const left = await killedServe(t);
  await Promise.all(KEPT.map(({ name, reason, records, extra = "", place }) =>
    t.test(name, { timeout: 60_000 }, async (t) => {
      const dataDir = scratch(t);
      const file = join(dataDir, "dev-key");
      if (place === undefined) writeFileSync(file, left.key + extra, { mode: 0o600 });
      else place(file, left.key);
      for (const record of records(left)) writeFileSync(join(dataDir, "dev-key.owner-" + record), "");
      const files = keyFiles(dataDir);
      const before = lstatSync(file);

      const run = serve(t, ["--port", "0", "--data", dataDir]);
      assert.deepEqual(await refusal(run), { code: 2, signal: null });
      assert.ok(run.stderr.includes(file + " already exists. "), run.stderr);
      assert.match(run.stderr, reason);
      assertNoKey(run.stdout + run.stderr, left.key, "the refused serve");
      const after = lstatSync(file);
      assert.deepEqual([after.ino, after.mode, after.size, after.mtimeMs], [before.ino, before.mode, before.size, before.mtimeMs]);
      if (before.isFile()) assert.equal(readFileSync(file, "utf8") === left.key + extra, true, "the bytes stay");
      assert.deepEqual(keyFiles(dataDir), files, "no file came or went");
    })));
});

// A container restart gives the new serve the PID of the killed one.
// That PID is alive then, but only because the new serve has it.
test("a record with the new serve's own PID counts as gone", { timeout: 60_000 }, async (t) => {
  const left = await killedServe(t);
  const tail = "-" + left.scope + "-" + left.fingerprint;
  const run = serve(t, ["--port", "0", "--data", left.dataDir], {
    before: "mv '" + join(left.dataDir, left.record) + "' '" + join(left.dataDir, "dev-key.owner-") + "'$$'" + tail + "'",
  });
  await banner(run);
  await output(run, "stderr", replacedBy(run.child.pid));
  assert.equal(keyOf(left.dataDir) === left.key, false);
  assert.deepEqual(await stop(run), { code: 0, signal: null });
  assert.deepEqual(keyFiles(left.dataDir), []);
});

// Source of a preload that holds a serve at one node:fs call until the returned go().
// That is the first call for which `held` is true. It sees the arguments as `args`.
// Later calls pass, such as the unlink of the key file on exit.
// With `after` set, the call is made first and its result comes back late.
function hold(t, name, held, { after = false } = {}) {
  const pipe = join(scratch(t), "go");
  assert.equal(spawnSync("mkfifo", [pipe]).status, 0);
  const first = "!globalThis.wasHeld && (" + held + ")";
  const wait = "globalThis.wasHeld = true; fs.writeSync(2, \"held\\n\"); fs.readFileSync(" + JSON.stringify(pipe) + ");";
  return {
    preload: patchFs(name, after
      ? "const result = real(...args); if (" + first + ") { " + wait + " } return result;"
      : "if (" + first + ") { " + wait + " } return real(...args);"),
    go: () => writeFile(pipe, "go"),
  };
}

// The moments of a recovery that has proven the file stale, in order.
// Each condition first holds when the serve is at that moment.
const RECOVERY_MOMENTS = [
  // The mark check lists the directory too, so the list of owners is the second one.
  { name: "has just listed the owners", call: "readdirSync", held: "(globalThis.lists = (globalThis.lists ?? 0) + 1) === 2", after: true },
  { name: "is about to remove the stale file", call: "unlinkSync", held: "args[0].endsWith(\"/dev-key\")" },
  { name: "has removed the stale file", call: "linkSync", held: "!fs.existsSync(args[1])" },
];

// Here a person clears the stale file while the first serve replaces it.
// The second serve then finds a free path, but it must not take it.
// Otherwise the first would remove or overwrite the key of a running serve.
for (const { name, call, held, after } of RECOVERY_MOMENTS) {
  test("no other serve publishes a key while a recovery " + name, { timeout: 60_000 }, async (t) => {
    const left = await killedServe(t);
    const { preload, go } = hold(t, call, held, { after });
    const first = serve(t, ["--port", "0", "--data", left.dataDir], { preload });
    await output(first, "stderr", /held\n/);

    for (const cleared of [false, true]) {
      if (cleared) rmSync(left.file, { force: true });
      const files = keyFiles(left.dataDir);
      const second = serve(t, ["--port", "0", "--data", left.dataDir]);
      assert.deepEqual(await refusal(second), { code: 2, signal: null });
      assert.ok(second.stderr.includes("another serve may be replacing " + left.file), second.stderr);
      assert.ok(second.stderr.includes("Process " + first.child.pid + " may still be a running serve"), second.stderr);
      assert.deepEqual(keyFiles(left.dataDir), files, "the refused serve left nothing and took nothing");
    }

    await go();
    if (after) {
      // This one had not read the file yet, so it has no proof now.
      assert.deepEqual(await refusal(first), { code: 2, signal: null });
      assert.match(first.stderr, /No owner record matches it/);
      assert.deepEqual(keyFiles(left.dataDir), [left.record]);
      return;
    }
    const out = await banner(first);
    const key = keyOf(left.dataDir);
    assert.ok(out.includes("key sha256: " + sha16(key) + " "), "the file holds the first serve's key");
    assert.deepEqual(await stop(first), { code: 0, signal: null });
    assertNoKey(first.stdout + first.stderr, key, "the first serve");
    assert.deepEqual(keyFiles(left.dataDir), []);
  });
}

// This starter has looked for marks already and is about to make its link.
// It would take the path at any time, so no recovery may remove what is there.
test("a serve about to publish its key stops every recovery", { timeout: 60_000 }, async (t) => {
  const left = await killedServe(t);
  const { preload, go } = hold(t, "linkSync", "true");
  const starter = serve(t, ["--port", "0", "--data", left.dataDir], { preload });
  await output(starter, "stderr", /held\n/);

  const recovery = serve(t, ["--port", "0", "--data", left.dataDir]);
  assert.deepEqual(await refusal(recovery), { code: 2, signal: null });
  assert.ok(recovery.stderr.includes("Process " + starter.child.pid + " may still be a running serve"), recovery.stderr);
  assert.equal(keyOf(left.dataDir) === left.key, true, "the stale file stays");

  unlinkSync(left.file);
  await go();
  const out = await banner(starter);
  assert.ok(out.includes("key sha256: " + sha16(keyOf(left.dataDir)) + " "));
  assert.deepEqual(await stop(starter), { code: 0, signal: null });
  assert.deepEqual(keyFiles(left.dataDir), []);
});

// This starter has no record yet, so the recovery cannot know about it.
// It must therefore look for marks after it has made its record, not before.
test("a serve without a record yet still stops at the mark of a recovery", { timeout: 60_000 }, async (t) => {
  const left = await killedServe(t);
  const late = hold(t, "openSync", "String(args[0]).includes(\"/dev-key.owner-\")");
  const starter = serve(t, ["--port", "0", "--data", left.dataDir], { preload: late.preload });
  await output(starter, "stderr", /held\n/);

  const { preload, go } = hold(t, "unlinkSync", "args[0].endsWith(\"/dev-key\")");
  const recovery = serve(t, ["--port", "0", "--data", left.dataDir], { preload });
  await output(recovery, "stderr", /held\n/);
  unlinkSync(left.file);

  await late.go();
  assert.deepEqual(await refusal(starter), { code: 2, signal: null });
  assert.ok(starter.stderr.includes("Process " + recovery.child.pid + " may still be a running serve"), starter.stderr);
  await go();
  const out = await banner(recovery);
  assert.ok(out.includes("key sha256: " + sha16(keyOf(left.dataDir)) + " "));
  assert.deepEqual(await stop(recovery), { code: 0, signal: null });
  assert.deepEqual(keyFiles(left.dataDir), []);
});

// An older serve makes no record and looks for no mark.
// The link still cannot overwrite the key that such a serve put there.
test("a recovery never overwrites a file that came back during it", { timeout: 60_000 }, async (t) => {
  const left = await killedServe(t);
  const run = serve(t, ["--port", "0", "--data", left.dataDir], {
    preload: patchFs("linkSync", "if (!fs.existsSync(args[1])) fs.writeFileSync(args[1], \"bk_\" + \"A\".repeat(32), { mode: 0o600 }); return real(...args);"),
  });
  assert.deepEqual(await refusal(run), { code: 2, signal: null });
  assert.ok(run.stderr.includes(left.file + " came back during its replacement"), run.stderr);
  assert.equal(keyOf(left.dataDir) === "bk_" + "A".repeat(32), true);
  assert.deepEqual(keyFiles(left.dataDir), ["dev-key", left.record]);
});

// With no key file in the way, only an unfinished recovery blocks a start.
const MARKS = [
  { name: "a living process", reason: /may still be a running serve/, tag: (left) => process.pid + "-" + left.scope + "-" + left.fingerprint },
  { name: "another boot or container", reason: FOREIGN, tag: (left) => left.pid + "-" + OTHER + "-" + left.fingerprint },
  { name: "an unknown version", reason: /"dev-key\.replace-v2" is not readable/, tag: () => "v2" },
  { name: "a gone serve, seen without a scope", reason: FOREIGN, tag: (left) => left.pid + "-" + left.scope + "-" + left.fingerprint,
    preload: patchFs("readlinkSync", "throw Object.assign(new Error(\"synthetic\"), { code: \"ENOENT\" });") },
];
test("a mark that is not proven to be of a gone serve stops the first key too", { timeout: 120_000, concurrency: 4 }, async (t) => {
  const left = await killedServe(t);
  await Promise.all(MARKS.map(({ name, reason, tag, preload }) => t.test(name, { timeout: 60_000 }, async (t) => {
    const dataDir = scratch(t);
    const mark = "dev-key.replace-" + tag(left);
    writeFileSync(join(dataDir, mark), "");
    const run = serve(t, ["--port", "0", "--data", dataDir], { preload });
    assert.deepEqual(await refusal(run), { code: 2, signal: null });
    assert.match(run.stderr, reason);
    assert.match(run.stderr, /may be replacing .* remove every dev-key file in it first/);
    assert.deepEqual(keyFiles(dataDir), [mark], "no key file, and the mark stays");
  })));
});

// The owner stops cleanly during the check, and a third serve then takes the free path.
// That one makes no record, as an older serve would, so only the bytes in the file can tell.
test("a key file that changes hands during the check stays", { timeout: 60_000 }, async (t) => {
  const left = await killedServe(t);
  const run = serve(t, ["--port", "0", "--data", left.dataDir], {
    preload: [
      "import fs from \"node:fs\";",
      "const real = process.kill.bind(process);",
      "const file = " + JSON.stringify(left.file) + ";",
      "process.kill = (...args) => {",
      "  fs.unlinkSync(file);",
      "  fs.writeFileSync(file, \"bk_\" + \"A\".repeat(32), { mode: 0o600 });",
      "  return real(...args);",
      "};",
    ].join("\n"),
  });
  assert.deepEqual(await refusal(run), { code: 2, signal: null });
  assert.match(run.stderr, /No owner record matches/);
  assert.equal(keyOf(left.dataDir) === "bk_" + "A".repeat(32), true, "the third serve keeps its key");
});

// The operating system picks the order here. The rules hold for every order.
for (const stale of [false, true]) {
  test("serves that start together over " + (stale ? "a stale" : "no") + " key file never share it", { timeout: 60_000 }, async (t) => {
    const dataDir = stale ? (await killedServe(t)).dataDir : scratch(t);
    const oldKey = stale ? keyOf(dataDir) : null;
    const runs = Array.from({ length: 4 }, () => serve(t, ["--port", "0", "--data", dataDir]));
    const started = await Promise.all(runs.map((run) => banner(run).then(() => true, () => false)));
    const winners = runs.filter((_, i) => started[i]);
    // With no file in the way, the first link always wins.
    // Nobody makes a mark before that, because only a file in the way leads to one.
    // Over a stale file, starters that see each other may all refuse.
    assert.ok(winners.length === 1 || (stale && winners.length === 0), winners.length + " serves started");
    for (const run of runs) if (!winners.includes(run)) assert.deepEqual(await run.exit, { code: 2, signal: null });
    const [winner = serve(t, ["--port", "0", "--data", dataDir])] = winners;
    const out = await banner(winner);
    assert.ok(out.includes("key sha256: " + sha16(keyOf(dataDir)) + " "), "the file holds the winner's key");
    assert.equal(keyOf(dataDir) === oldKey, false);
    assert.deepEqual(await stop(winner), { code: 0, signal: null });
    assert.deepEqual(keyFiles(dataDir), []);
  });
}

// Every call in a start that touches one of the dev-key files, in order.
// "fd" is the new key file while it is open.
// The readlink, list and PID checks change nothing. A kill there equals one at the next call.
const STAGE = ["openSync owner", "openSync new", "fchmodSync fd", "writeFileSync fd", "openSync new"];
const FIRST_KEY = [...STAGE, "linkSync new", "unlinkSync new", "unlinkSync replace"];
const RECOVERY = [...STAGE, "linkSync new", "openSync replace", "openSync dev-key", "unlinkSync dev-key", "linkSync new",
  "unlinkSync new", "unlinkSync replace", "unlinkSync new", "unlinkSync replace", "unlinkSync owner"];

// Source of a preload that kills the serve right before call number `count`.
// It names the call on stderr first.
function killBefore(count) {
  return [
    "import fs from \"node:fs\";",
    "import { syncBuiltinESMExports } from \"node:module\";",
    "const key = new Set();",
    "let calls = 0;",
    "for (const name of [\"openSync\", \"fchmodSync\", \"writeFileSync\", \"linkSync\", \"renameSync\", \"unlinkSync\"]) {",
    "  const real = fs[name];",
    "  fs[name] = (...args) => {",
    "    const file = /\\/dev-key(?:\\.([a-z]+)-[^/]*)?$/.exec(String(args[0]));",
    "    const what = key.has(args[0]) ? \"fd\" : file === null ? null : file[1] ?? \"dev-key\";",
    "    if (what === null) return real(...args);",
    "    calls += 1;",
    "    if (calls === " + count + ") {",
    "      fs.writeSync(2, \"killed before \" + name + \" \" + what + \"\\n\");",
    "      process.kill(process.pid, \"SIGKILL\");",
    "      throw new Error(\"unreachable\");",
    "    }",
    "    const result = real(...args);",
    "    if (name === \"openSync\" && what === \"new\") key.add(result);",
    "    return result;",
    "  };",
    "}",
    "syncBuiltinESMExports();",
  ].join("\n");
}

// What must hold after a kill, and what the next start must then do.
async function assertNextStartWorks(t, dataDir, oldKey = null) {
  const found = keyFiles(dataDir).includes("dev-key") ? keyOf(dataDir) : null;
  if (found !== null) {
    assert.equal(/^bk_[A-Za-z0-9_-]{32}$/.test(found), true, "dev-key never holds a part of a key");
    assert.equal(keyFiles(dataDir).filter((name) => OWNER.exec(name)?.[3] === sha16(found)).length, 1, "its record is there");
  }
  for (const name of keyFiles(dataDir)) assert.equal(lstatSync(join(dataDir, name)).mode & 0o777, 0o600, name);

  const run = serve(t, ["--port", "0", "--data", dataDir]);
  const out = await banner(run);
  const key = keyOf(dataDir);
  assert.equal(key === found || key === oldKey, false, "a fresh key");
  assert.ok(out.includes("key sha256: " + sha16(key) + " "));
  assert.equal(lstatSync(join(dataDir, "dev-key")).mode & 0o777, 0o600);
  const [, record, ...rest] = keyFiles(dataDir);
  assert.equal(OWNER.exec(record)?.[1], String(run.child.pid));
  assert.deepEqual(rest, [], "all leftovers of gone serves are cleared");
  assert.deepEqual(await stop(run), { code: 0, signal: null });
  assert.equal(run.stderr.includes("replaced the dev key file"), found !== null, run.stderr);
  for (const secret of [key, found, oldKey]) if (secret !== null) assertNoKey(run.stdout + run.stderr, secret, "the next serve");
  assert.deepEqual(keyFiles(dataDir), []);
}

for (const [what, steps] of [["first key", FIRST_KEY], ["recovery", RECOVERY]]) {
  test("a " + what + " cut short at any step does not block the next start", { timeout: 180_000, concurrency: 4 }, async (t) => {
    const left = what === "recovery" ? await killedServe(t) : null;
    const prepare = (t) => {
      const dataDir = scratch(t);
      if (left !== null) {
        writeFileSync(join(dataDir, "dev-key"), left.key, { mode: 0o600 });
        writeFileSync(join(dataDir, left.record), "", { mode: 0o600 });
      }
      return dataDir;
    };
    await Promise.all(steps.map((step, i) => t.test((i + 1) + ": before " + step, { timeout: 60_000 }, async (t) => {
      const dataDir = prepare(t);
      const killed = serve(t, ["--port", "0", "--data", dataDir], { preload: killBefore(i + 1) });
      assert.deepEqual(await killed.exit, { code: null, signal: "SIGKILL" }, killed.stderr);
      assert.doesNotMatch(killed.stdout, /url {7}:/, "it never listened");
      await assertNextStartWorks(t, dataDir, left?.key);
      assert.ok(killed.stderr.endsWith("killed before " + step + "\n"), killed.stderr);
    })));
    // There is no further call before the banner, so the list above is complete.
    const whole = serve(t, ["--port", "0", "--data", prepare(t)], { preload: killBefore(steps.length + 1) });
    await banner(whole);
  });
}

test("a first key cut short in the middle of its bytes never blocks the next start", { timeout: 60_000 }, async (t) => {
  const dataDir = scratch(t);
  const killed = serve(t, ["--port", "0", "--data", dataDir], {
    preload: patchFs("writeFileSync", "if (!String(args[1]).startsWith(\"bk_\")) return real(...args); " +
      "fs.writeSync(args[0], args[1].slice(0, 9)); process.kill(process.pid, \"SIGKILL\"); throw new Error(\"unreachable\");"),
  });
  assert.deepEqual(await killed.exit, { code: null, signal: "SIGKILL" });
  const files = keyFiles(dataDir);
  assert.equal(files.length, 2);
  assert.equal(files.includes("dev-key"), false, "the unfinished key was never published");
  assert.deepEqual(files.map((name) => lstatSync(join(dataDir, name)).size), [9, 0]);
  await assertNextStartWorks(t, dataDir);
});

// The key gets to its path only after its bytes and mode are proven.
for (const { name, reason, options } of [
  { name: "the bytes are cut short", reason: /the written key does not read back/,
    options: { preload: patchFs("writeFileSync", "return real(args[0], String(args[1]).startsWith(\"bk_\") ? args[1].slice(0, 9) : args[1], args[2]);") } },
  { name: "the mode does not hold", reason: /mode 400 instead of 600/, options: { umask: "277", preload: patchFs("fchmodSync", "") } },
  { name: "the file system cannot hard-link", reason: /EPERM/,
    options: { preload: patchFs("linkSync", "throw Object.assign(new Error(\"synthetic\"), { code: \"EPERM\" });") } },
]) {
  test("no key file appears when " + name, { timeout: 60_000 }, async (t) => {
    const dataDir = scratch(t);
    const run = serve(t, ["--port", "0", "--data", dataDir], options);
    assert.deepEqual(await refusal(run), { code: 2, signal: null });
    assert.ok(run.stderr.includes("cannot write the dev key file " + join(dataDir, "dev-key") + ": "), run.stderr);
    assert.match(run.stderr, reason);
    assert.doesNotMatch(run.stdout + run.stderr, /bk_/);
    assert.deepEqual(keyFiles(dataDir), []);
  });
}

test("a stale file that cannot be removed stays as it was", { timeout: 60_000 }, async (t) => {
  const left = await killedServe(t);
  const files = keyFiles(left.dataDir);
  const run = serve(t, ["--port", "0", "--data", left.dataDir], {
    preload: patchFs("unlinkSync", "if (args[0].endsWith(\"/dev-key\")) throw Object.assign(new Error(\"synthetic\"), { code: \"EIO\" }); return real(...args);"),
  });
  assert.deepEqual(await refusal(run), { code: 2, signal: null });
  assert.ok(run.stderr.includes("could not remove " + left.file + ": EIO"), run.stderr);
  assert.ok(run.stderr.includes("cannot replace the stale dev key file " + left.file), run.stderr);
  assertNoKey(run.stdout + run.stderr, left.key, "the failed serve");
  assert.equal(keyOf(left.dataDir) === left.key, true);
  assert.deepEqual(keyFiles(left.dataDir), files);
});

// The stale key is gone by then, and the next start makes a new first key.
test("a recovery that cannot publish leaves a free path", { timeout: 60_000 }, async (t) => {
  const left = await killedServe(t);
  const run = serve(t, ["--port", "0", "--data", left.dataDir], {
    preload: patchFs("linkSync", "if (!fs.existsSync(args[1])) throw Object.assign(new Error(\"synthetic\"), { code: \"EIO\" }); return real(...args);"),
  });
  assert.deepEqual(await refusal(run), { code: 2, signal: null });
  assert.ok(run.stderr.includes("cannot write the dev key file " + left.file + ": EIO"), run.stderr);
  assert.deepEqual(keyFiles(left.dataDir), [left.record]);
  await assertNextStartWorks(t, left.dataDir, left.key);
});

// Without /proc a PID cannot be tied to a boot and a container.
// The launcher then still starts, but never replaces a file.
// Its record has zeros for the scope, so no serve takes it for gone.
for (const [name, patch] of [
  ["has no PID namespace link", patchFs("readlinkSync", "throw Object.assign(new Error(\"synthetic\"), { code: \"ENOENT\" });")],
  ["has an empty boot id", patchFs("readFileSync", "return args[0] === \"/proc/sys/kernel/random/boot_id\" ? \"\" : real(...args);")],
]) {
  test("a system that " + name + " never replaces a key file", { timeout: 60_000 }, async (t) => {
    const blind = await killedServe(t, { preload: patch });
    assert.deepEqual(keyFiles(blind.dataDir), ["dev-key", "dev-key.owner-" + blind.pid + "-" + "0".repeat(16) + "-" + sha16(blind.key)]);
    const seeing = serve(t, ["--port", "0", "--data", blind.dataDir]);
    assert.deepEqual(await refusal(seeing), { code: 2, signal: null });
    assert.match(seeing.stderr, FOREIGN);
    assert.equal(keyOf(blind.dataDir) === blind.key, true);

    const left = await killedServe(t);
    const files = keyFiles(left.dataDir);
    const run = serve(t, ["--port", "0", "--data", left.dataDir], { preload: patch });
    assert.deepEqual(await refusal(run), { code: 2, signal: null });
    assert.match(run.stderr, /already exists\. This system cannot tell which serve wrote it\./);
    assert.equal(keyOf(left.dataDir) === left.key, true);
    assert.deepEqual(keyFiles(left.dataDir), files);
  });
}

// Removing the key file by hand unblocks the next start, unless a recovery may be unfinished.
// Records then go only when their process is proven gone.
test("a start without a key file clears the records of gone serves only", { timeout: 60_000 }, async (t) => {
  const left = await killedServe(t);
  unlinkSync(left.file);
  const tail = "-" + left.scope + "-" + left.fingerprint;
  const kept = [process.pid + tail, left.pid + "-" + OTHER + "-" + left.fingerprint, "v2"].map((tag) => "dev-key.owner-" + tag).sort();
  for (const name of kept) writeFileSync(join(left.dataDir, name), "");
  writeFileSync(join(left.dataDir, "dev-key.new-" + left.pid + tail), "unfinished", { mode: 0o600 });

  const run = serve(t, ["--port", "0", "--data", left.dataDir]);
  await banner(run);
  const own = keyFiles(left.dataDir).filter((name) => OWNER.exec(name)?.[1] === String(run.child.pid));
  assert.equal(own.length, 1);
  assert.deepEqual(keyFiles(left.dataDir), ["dev-key", ...own, ...kept].sort());
  assert.deepEqual(await stop(run), { code: 0, signal: null });
  assert.equal(run.stderr, "", "nothing was replaced");
  assert.deepEqual(keyFiles(left.dataDir), kept);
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

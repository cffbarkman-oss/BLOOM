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

function banner(run) {
  return output(run, "stdout", BANNER_END);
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
  assert.ok(run.stderr.includes("replaced the dev key file that process " + left.pid + " left behind"), run.stderr);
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
const KEPT = [
  { name: "the recorded process lives", reason: /may still be a running serve/,
    records: (left) => [process.pid + "-" + left.scope + "-" + left.fingerprint] },
  { name: "the recorded process belongs to the system", reason: /Process 1 may still be a running serve/,
    records: (left) => ["1-" + left.scope + "-" + left.fingerprint] },
  { name: "the recorded PID cannot exist", reason: /Process 9999999999 may still be a running serve/,
    records: (left) => ["9999999999-" + left.scope + "-" + left.fingerprint] },
  { name: "the record is from another boot or container", reason: /before a reboot, or in another container or host/,
    records: (left) => [left.pid + "-" + OTHER + "-" + left.fingerprint] },
  { name: "the record is for other key bytes", reason: /No owner record matches/,
    records: (left) => [left.pid + "-" + left.scope + "-" + OTHER] },
  { name: "there is no record", reason: /No owner record matches/, records: () => [] },
  { name: "a record names PID 0", reason: /Owner record "dev-key\.owner-0-.*" is not readable/,
    records: (left) => [left.pid + "-" + left.scope + "-" + left.fingerprint, "0-" + left.scope + "-" + left.fingerprint] },
  { name: "a record has an unknown layout", reason: /Owner record "dev-key\.owner-v2\\n" is not readable/,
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
  assert.ok(run.stderr.includes("that process " + run.child.pid + " left behind"), run.stderr);
  assert.equal(keyOf(left.dataDir) === left.key, false);
  assert.deepEqual(await stop(run), { code: 0, signal: null });
  assert.deepEqual(keyFiles(left.dataDir), []);
});

// The first serve has judged the file stale and waits right before its rename.
// The second must not judge the same file stale as well.
test("two serves never replace the same key file", { timeout: 60_000 }, async (t) => {
  const left = await killedServe(t);
  const pipe = join(scratch(t), "go");
  assert.equal(spawnSync("mkfifo", [pipe]).status, 0);
  const first = serve(t, ["--port", "0", "--data", left.dataDir], {
    preload: patchFs("renameSync", "fs.writeSync(2, \"about to rename\\n\"); fs.readFileSync(" + JSON.stringify(pipe) + "); return real(...args);"),
  });
  await output(first, "stderr", /about to rename/);
  assert.equal(keyOf(left.dataDir) === left.key, true, "the old file stays until the rename");

  const second = serve(t, ["--port", "0", "--data", left.dataDir]);
  assert.deepEqual(await refusal(second), { code: 2, signal: null });
  assert.ok(second.stderr.includes("Process " + first.child.pid + " may still be a running serve"), second.stderr);
  assert.equal(keyOf(left.dataDir) === left.key, true);

  await writeFile(pipe, "go");
  const out = await banner(first);
  assert.ok(out.includes("key sha256: " + sha16(keyOf(left.dataDir)) + " "), "the file holds the first serve's key");
  assert.deepEqual(await stop(first), { code: 0, signal: null });
  assert.deepEqual(keyFiles(left.dataDir), []);
});

// The owner stops cleanly during the check, and a third serve then takes the free path.
// Its record came too late to be listed, so only the bytes in the file can tell.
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
    // With no file in the way, exclusive creation always has one winner.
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

for (const [moment, body] of [
  ["before", "process.kill(process.pid, \"SIGKILL\"); throw new Error(\"unreachable\");"],
  ["after", "real(...args); process.kill(process.pid, \"SIGKILL\"); throw new Error(\"unreachable\");"],
]) {
  test("a serve killed right " + moment + " it replaces the file blocks nothing", { timeout: 60_000 }, async (t) => {
    const left = await killedServe(t);
    const killed = serve(t, ["--port", "0", "--data", left.dataDir], { preload: patchFs("renameSync", body) });
    assert.deepEqual(await killed.exit, { code: null, signal: "SIGKILL" });
    assert.equal(keyOf(left.dataDir) === left.key, moment === "before");
    // Two records either way; before the rename also the finished replacement.
    const files = keyFiles(left.dataDir);
    assert.equal(files.length, moment === "before" ? 4 : 3);
    for (const name of files.filter((name) => !OWNER.test(name))) {
      assert.equal(lstatSync(join(left.dataDir, name)).mode & 0o777, 0o600, name);
    }

    const run = serve(t, ["--port", "0", "--data", left.dataDir]);
    const out = await banner(run);
    const owner = moment === "before" ? left.pid : killed.child.pid;
    assert.ok(run.stderr.includes("that process " + owner + " left behind"), run.stderr);
    assert.ok(out.includes("key sha256: " + sha16(keyOf(left.dataDir)) + " "));
    assert.equal(keyFiles(left.dataDir).length, 2, "all leftovers of both killed serves are gone");
    assert.deepEqual(await stop(run), { code: 0, signal: null });
    assert.deepEqual(keyFiles(left.dataDir), []);
  });
}

test("a failed replacement leaves the old files and no new ones", { timeout: 60_000 }, async (t) => {
  const left = await killedServe(t);
  const files = keyFiles(left.dataDir);
  const run = serve(t, ["--port", "0", "--data", left.dataDir], {
    preload: patchFs("renameSync", "throw Object.assign(new Error(\"synthetic\"), { code: \"EIO\" });"),
  });
  assert.deepEqual(await refusal(run), { code: 2, signal: null });
  assert.ok(run.stderr.includes("cannot replace the stale dev key file " + left.file + ": EIO"), run.stderr);
  assertNoKey(run.stdout + run.stderr, left.key, "the failed serve");
  assert.equal(keyOf(left.dataDir) === left.key, true);
  assert.deepEqual(keyFiles(left.dataDir), files);
});

// Without /proc a PID cannot be tied to a boot and a container.
// The launcher then works as before: it starts, but never replaces a file.
for (const [name, patch] of [
  ["has no PID namespace link", patchFs("readlinkSync", "throw Object.assign(new Error(\"synthetic\"), { code: \"ENOENT\" });")],
  ["has an empty boot id", patchFs("readFileSync", "return args[0] === \"/proc/sys/kernel/random/boot_id\" ? \"\" : real(...args);")],
]) {
  test("a system that " + name + " never replaces a key file", { timeout: 60_000 }, async (t) => {
    const blind = await killedServe(t, { preload: patch });
    assert.deepEqual(keyFiles(blind.dataDir), ["dev-key"], "a serve without a scope writes no record");
    const seeing = serve(t, ["--port", "0", "--data", blind.dataDir]);
    assert.deepEqual(await refusal(seeing), { code: 2, signal: null });
    assert.match(seeing.stderr, /No owner record matches/);

    const left = await killedServe(t);
    const files = keyFiles(left.dataDir);
    const run = serve(t, ["--port", "0", "--data", left.dataDir], { preload: patch });
    assert.deepEqual(await refusal(run), { code: 2, signal: null });
    assert.match(run.stderr, /already exists\. This system cannot tell which serve wrote it\./);
    assert.equal(keyOf(left.dataDir) === left.key, true);
    assert.deepEqual(keyFiles(left.dataDir), files);
  });
}

// Removing the key file by hand always unblocks the next start.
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
  assert.equal(run.stderr, "");
  const own = keyFiles(left.dataDir).filter((name) => OWNER.exec(name)?.[1] === String(run.child.pid));
  assert.equal(own.length, 1);
  assert.deepEqual(keyFiles(left.dataDir), ["dev-key", ...own, ...kept].sort());
  assert.deepEqual(await stop(run), { code: 0, signal: null });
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

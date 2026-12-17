import assert from "node:assert/strict";
import fs, { chmodSync, existsSync, lstatSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { generateKeyPairSync, sign } from "node:crypto";
import { test, type TestContext } from "node:test";
import { FileTelegramBindingStore } from "../src/binding-store-file.js";
import { bindingMessage, type BindingChallenge } from "../src/wallet-proof.js";

function walletFromPublicKey(publicKey: Buffer): string {
  const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  let zeros = 0;
  while (zeros < publicKey.length && publicKey[zeros] === 0) zeros += 1;
  let n = BigInt("0x" + (publicKey.subarray(zeros).toString("hex") || "0"));
  let out = "";
  while (n > 0n) { const rem = Number(n % 58n); out = ALPHABET[rem] + out; n /= 58n; }
  return "1".repeat(zeros) + out;
}

const pair = generateKeyPairSync("ed25519");
const rawPublic = Buffer.from(pair.publicKey.export({ format: "der", type: "spki" })).subarray(12);
const wallet = walletFromPublicKey(rawPublic);
process.env.BARK_FRONTIER_PROFILE = "test";

test("a binding is written to disk and read back by a new instance", () => {
  const dir = mkdtempSync(join(tmpdir(), "bark-bind-"));
  const path = join(dir, "bindings.json");
  const store = new FileTelegramBindingStore(path, { now: () => 1_700_000_000, nonce: () => "abcdefghijklmnop" });
  const issued = store.issue("chat-1", wallet);
  assert.ok(issued.challenge !== null);
  const signature = sign(null, Buffer.from(bindingMessage(issued.challenge!), "utf8"), pair.privateKey).toString("base64");
  assert.equal(store.confirm("chat-1", signature).ok, true);
  const reloaded = new FileTelegramBindingStore(path, { now: () => 1_700_000_000 });
  assert.equal(reloaded.walletFor("chat-1"), wallet);
  // CLAUDE-wallet-authority-008: written through a fresh random temp name, so a symlink planted at
  // the old fixed temp path is never followed and never renamed over the binding file.
  const victim = join(dir, "unrelated.txt");
  writeFileSync(victim, "untouched");
  symlinkSync(victim, path + ".tmp");
  assert.equal(reloaded.unbind("chat-1"), true);
  assert.equal(readFileSync(victim, "utf8"), "untouched");
  assert.equal(lstatSync(path).isFile(), true);
  assert.deepEqual(readdirSync(dir).sort(), ["bindings.json", "bindings.json.tmp", "unrelated.txt"]);
  assert.equal(new FileTelegramBindingStore(path, { now: () => 1_700_000_000 }).walletFor("chat-1"), null);

  // Review of CLAUDE-wallet-authority-006/007: a write copies the in-memory store, whose entries were
  // checked on load or issue, instead of re-running the curve check on every stored entry (each write
  // cost as much as a full load). Every binding is still written, and a lapsed challenge says so.
  let clock = 1_700_000_000;
  const many = join(dir, "many.json");
  writeFileSync(many, JSON.stringify({ pending: [], bound: Array.from({ length: 1500 }, (_, i) => ({ chatId: "chat-" + i, wallet })) }));
  let started = process.hrtime.bigint();
  const large = new FileTelegramBindingStore(many, { now: () => clock, nonce: () => "abcdefghijklmnop", ttlSeconds: 60 });
  const load = process.hrtime.bigint() - started;
  let fastest = load;
  for (const chat of ["new-1", "new-2", "new-3"]) {
    started = process.hrtime.bigint();
    assert.ok(large.issue(chat, wallet).challenge !== null);
    const elapsed = process.hrtime.bigint() - started;
    if (elapsed < fastest) fastest = elapsed;
  }
  assert.ok(fastest * 5n < load, "a write must not re-check every stored binding");
  const saved = JSON.parse(readFileSync(many, "utf8"));
  assert.deepEqual([saved.bound.length, saved.pending.length], [1500, 3]);
  const lapsed = large.issue("late", wallet).challenge!;
  clock += 61;
  // A write between the expiry and the confirm: the staged copy must carry the lapsed entry over.
  assert.ok(large.issue("other", wallet).challenge !== null);
  const lateSignature = sign(null, Buffer.from(bindingMessage(lapsed), "utf8"), pair.privateKey).toString("base64");
  assert.deepEqual(large.confirm("late", lateSignature), { ok: false, reason: "expired" });
});

test("a corrupt file refuses startup and is left for the operator", () => {
  const dir = mkdtempSync(join(tmpdir(), "bark-bind-"));
  const path = join(dir, "bindings.json");
  writeFileSync(path, "{not json");
  // CLAUDE-wallet-authority-008: never read as an empty store, which the next write would persist.
  assert.throws(() => new FileTelegramBindingStore(path, { now: () => 1, nonce: () => "abcdefghijklmnop" }), /corrupt/);
  assert.equal(readFileSync(path, "utf8"), "{not json");
  for (const foreign of ["null", "[]", "{}", "{\"bound\":[],\"pending\":{}}"]) {
    writeFileSync(path, foreign);
    assert.throws(() => new FileTelegramBindingStore(path, { now: () => 1 }), /corrupt/);
  }
  // A torn write of a real file (a crash or a partial restore) is refused, not emptied.
  writeFileSync(path, JSON.stringify({ pending: [], bound: [{ chatId: "chat-1", wallet }] }).slice(0, 40));
  assert.throws(() => new FileTelegramBindingStore(path, { now: () => 1 }), /corrupt/);
  writeFileSync(path, JSON.stringify({ pending: [], bound: [{ chatId: "chat-1", wallet }] }));
  assert.equal(new FileTelegramBindingStore(path, { now: () => 1 }).walletFor("chat-1"), wallet);
});

// CLAUDE-wallet-authority-008, the rest of the fix: how each write gets to the disk.
const OPTIONS = { now: () => 1_700_000_000, nonce: () => "abcdefghijklmnop" };

function scratch(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), "bark-bind-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function proof(challenge: BindingChallenge): string {
  return sign(null, Buffer.from(bindingMessage(challenge), "utf8"), pair.privateKey).toString("base64");
}

function modeOf(path: string): number {
  return statSync(path).mode & 0o777;
}

/** Called with each recorded fs call (step counts from 0) before it runs. An error it returns makes that call fail. */
type Hook = (name: string, step: number, args: readonly unknown[]) => Error | undefined;

/**
 * Runs `operation` with the write-path fs calls recorded: paths, flags and modes, descriptors as fd1, fd2 in
 * opening order, never the bytes. A call the hook fails acts like a real failing one: open, fsync, rename and
 * unlink change nothing, write leaves a 16-character prefix, close releases the descriptor.
 */
function trace<T>(t: TestContext, operation: () => T, hook: Hook = () => undefined): { calls: unknown[][]; value?: T; error?: unknown } {
  const calls: unknown[][] = [];
  const labels = new Map<number, string>();
  let opened = 0;
  const shown = (fd: number): unknown => labels.get(fd) ?? fd;
  const enter = (name: string, args: readonly unknown[], recorded: readonly unknown[]): Error | undefined => {
    calls.push([name, ...recorded]);
    return hook(name, calls.length - 1, args);
  };
  const real = { open: fs.openSync, write: fs.writeFileSync, fsync: fs.fsyncSync, close: fs.closeSync, rename: fs.renameSync, unlink: fs.unlinkSync };
  const mocks = [
    t.mock.method(fs, "openSync", ((path, flags, mode) => {
      const failure = enter("openSync", [path, flags, mode], [path, flags, mode]);
      if (failure) throw failure;
      const fd = real.open(path, flags, mode);
      opened += 1;
      labels.set(fd, "fd" + opened);
      return fd;
    }) as typeof fs.openSync),
    t.mock.method(fs, "writeFileSync", ((file, data, options) => {
      const failure = enter("writeFileSync", [file, data], [typeof file === "number" ? shown(file) : file]);
      if (failure) {
        real.write(file, typeof data === "string" ? data.slice(0, 16) : "", options);
        throw failure;
      }
      real.write(file, data, options);
    }) as typeof fs.writeFileSync),
    t.mock.method(fs, "fsyncSync", ((fd) => {
      const failure = enter("fsyncSync", [fd], [shown(fd)]);
      if (failure) throw failure;
      real.fsync(fd);
    }) as typeof fs.fsyncSync),
    t.mock.method(fs, "closeSync", ((fd) => {
      const failure = enter("closeSync", [fd], [shown(fd)]);
      real.close(fd);
      if (failure) throw failure;
    }) as typeof fs.closeSync),
    t.mock.method(fs, "renameSync", ((from, to) => {
      const failure = enter("renameSync", [from, to], [from, to]);
      if (failure) throw failure;
      real.rename(from, to);
    }) as typeof fs.renameSync),
    t.mock.method(fs, "unlinkSync", ((path) => {
      const failure = enter("unlinkSync", [path], [path]);
      if (failure) throw failure;
      real.unlink(path);
    }) as typeof fs.unlinkSync),
  ];
  syncBuiltinESMExports();
  try {
    return { calls, value: operation() };
  } catch (error) {
    return { calls, error };
  } finally {
    for (const mock of mocks) mock.mock.restore();
    syncBuiltinESMExports();
  }
}

/** The calls of one successful write, in order. */
function writeSteps(tmp: string, path: string): unknown[][] {
  return [
    ["openSync", tmp, "wx", 0o600],
    ["writeFileSync", "fd1"],
    ["fsyncSync", "fd1"],
    ["closeSync", "fd1"],
    ["renameSync", tmp, path],
    ["openSync", dirname(path), "r", undefined],
    ["fsyncSync", "fd2"],
    ["closeSync", "fd2"],
  ];
}

test("the binding file is written owner-only (0600) under any umask and replaces an older wider file", (t) => {
  // Review test 008 #1 runs under umask 022. A umask only takes bits away: 0277 leaves 0400, still readable.
  for (const [mask, mode] of [[0o022, 0o600], [0o002, 0o600], [0o000, 0o600], [0o077, 0o600], [0o277, 0o400]]) {
    const dir = scratch(t); // made before the umask changes, so it stays writable
    const path = join(dir, "bindings.json");
    const previous = process.umask(mask);
    try {
      const store = new FileTelegramBindingStore(path, OPTIONS);
      const challenge = store.issue("chat-1", wallet).challenge!;
      assert.equal(modeOf(path), mode, "issue, umask 0" + mask.toString(8));
      assert.equal(store.confirm("chat-1", proof(challenge)).ok, true);
      assert.equal(modeOf(path), mode, "confirm, umask 0" + mask.toString(8));
      assert.equal(new FileTelegramBindingStore(path, OPTIONS).walletFor("chat-1"), wallet);
      assert.equal(store.unbind("chat-1"), true);
      assert.equal(modeOf(path), mode, "unbind, umask 0" + mask.toString(8));
      assert.deepEqual(readdirSync(dir), ["bindings.json"]);
    } finally {
      process.umask(previous);
    }
  }
  // A file that an older build wrote with the default mode: loading it changes nothing, and the
  // next write replaces it with an owner-only file holding every binding.
  const path = join(scratch(t), "bindings.json");
  writeFileSync(path, JSON.stringify({ pending: [], bound: [{ chatId: "chat-0", wallet }] }));
  chmodSync(path, 0o644);
  const previous = process.umask(0o022);
  try {
    const store = new FileTelegramBindingStore(path, OPTIONS);
    assert.equal(modeOf(path), 0o644);
    assert.ok(store.issue("chat-1", wallet).challenge !== null);
    assert.equal(modeOf(path), 0o600);
    assert.equal(new FileTelegramBindingStore(path, OPTIONS).walletFor("chat-0"), wallet);
  } finally {
    process.umask(previous);
  }
});

test("each write creates its temp file exclusively at 0600, syncs it, renames it, then syncs the directory", (t) => {
  const dir = scratch(t);
  const path = join(dir, "bindings.json");
  const store = new FileTelegramBindingStore(path, OPTIONS);
  let challenge: BindingChallenge | null = null;
  const temps = new Set<string>();
  for (const [name, write] of [
    ["issue", () => (challenge = store.issue("chat-1", wallet).challenge) !== null],
    ["confirm", () => store.confirm("chat-1", proof(challenge!)).ok],
    ["unbind", () => store.unbind("chat-1")],
  ] as const) {
    const { calls, value, error } = trace(t, write);
    assert.equal(error, undefined, name);
    assert.equal(value, true, name);
    const tmp = String(calls[0]?.[1]);
    assert.equal(dirname(tmp), dir, name);
    assert.match(basename(tmp), /^bindings\.json\.[0-9a-f]{24}\.tmp$/, name);
    assert.equal(temps.has(tmp), false, name + ": temp name reused");
    temps.add(tmp);
    assert.deepEqual(calls, writeSteps(tmp, path), name);
    assert.equal(readFileSync(path, "utf8"), JSON.stringify(store.toJSON(), null, 2) + "\n", name);
    assert.deepEqual(readdirSync(dir), ["bindings.json"], name);
  }
  // A refused or no-op mutation touches no file at all.
  for (const [name, refused] of [
    ["issue for a non-wallet", () => store.issue("chat-2", "not-a-wallet").challenge === null],
    ["confirm without a challenge", () => store.confirm("chat-2", proof(challenge!)).ok === false],
    ["unbind of an unbound chat", () => store.unbind("chat-2") === false],
  ] as const) {
    const { calls, value } = trace(t, refused);
    assert.equal(value, true, name);
    assert.deepEqual(calls, [], name);
  }
});

test("a write that fails at any step keeps memory, removes its temp file and can be retried", (t) => {
  for (let step = 0; step < 8; step++) {
    const dir = scratch(t);
    const path = join(dir, "bindings.json");
    const store = new FileTelegramBindingStore(path, OPTIONS);
    const signature = proof(store.issue("chat-1", wallet).challenge!);
    const bytes = readFileSync(path, "utf8");
    const memory = store.toJSON();
    const failure = Object.assign(new Error("injected failure"), { code: "EIO" });
    const { calls, error } = trace(t, () => store.confirm("chat-1", signature), (_name, at) => (at === step ? failure : undefined));
    const tmp = String(calls[0]?.[1]);
    const steps = writeSteps(tmp, path);
    const label = "step " + step + " (" + String(steps[step][0]) + ")";
    // A descriptor left open by a failed write or fsync is still closed. The temp file is removed
    // unless the open failed (nothing was created) or the rename already turned it into the binding file.
    const closing = step === 1 || step === 2 ? [steps[3]] : step === 6 ? [steps[7]] : [];
    const removing = step >= 1 && step <= 4 ? [["unlinkSync", tmp]] : [];
    assert.equal(error, failure, label);
    assert.deepEqual(calls, [...steps.slice(0, step + 1), ...closing, ...removing], label);
    assert.deepEqual(store.toJSON(), memory, label);
    assert.equal(store.walletFor("chat-1"), null, label);
    assert.deepEqual(readdirSync(dir), ["bindings.json"], label);
    if (step <= 4) assert.equal(readFileSync(path, "utf8"), bytes, label);
    // Only the directory sync failed: the renamed file already holds the binding, memory does not.
    else assert.equal(new FileTelegramBindingStore(path, OPTIONS).walletFor("chat-1"), wallet, label);
    // Memory still holds the challenge, so the same confirm succeeds on retry and persists.
    assert.deepEqual(store.confirm("chat-1", signature), { ok: true, wallet }, label);
    assert.equal(new FileTelegramBindingStore(path, OPTIONS).walletFor("chat-1"), wallet, label);
    assert.deepEqual(readdirSync(dir), ["bindings.json"], label);
  }

  // A temp file that cannot be removed does not hide the write error; it stays owner-only and is never read.
  const dir = scratch(t);
  const path = join(dir, "bindings.json");
  const store = new FileTelegramBindingStore(path, OPTIONS);
  const signature = proof(store.issue("chat-1", wallet).challenge!);
  const bytes = readFileSync(path, "utf8");
  const failure = Object.assign(new Error("injected fsync failure"), { code: "EIO" });
  const stuck = Object.assign(new Error("injected unlink failure"), { code: "EACCES" });
  const { calls, error } = trace(t, () => store.confirm("chat-1", signature),
    (name, at) => (at === 2 ? failure : name === "unlinkSync" ? stuck : undefined));
  const tmp = String(calls[0]?.[1]);
  assert.equal(error, failure);
  assert.deepEqual(calls.map((call) => call[0]), ["openSync", "writeFileSync", "fsyncSync", "closeSync", "unlinkSync"]);
  assert.deepEqual(readdirSync(dir).sort(), ["bindings.json", basename(tmp)].sort());
  assert.equal(modeOf(tmp), 0o600);
  assert.equal(readFileSync(path, "utf8"), bytes);
  assert.equal(new FileTelegramBindingStore(path, OPTIONS).walletFor("chat-1"), null);
  assert.deepEqual(store.confirm("chat-1", signature), { ok: true, wallet });
  assert.equal(new FileTelegramBindingStore(path, OPTIONS).walletFor("chat-1"), wallet);
});

test("a file or symlink planted at the temp name fails the write and is left as found", (t) => {
  const plantFile = fs.writeFileSync; // taken before trace() swaps the fs exports
  for (const plant of ["symlink", "dangling symlink", "file"] as const) {
    const dir = scratch(t);
    const path = join(dir, "bindings.json");
    const victim = join(dir, "unrelated.txt");
    const absent = join(dir, "created-by-the-write.txt");
    writeFileSync(victim, "untouched");
    const store = new FileTelegramBindingStore(path, OPTIONS);
    const signature = proof(store.issue("chat-1", wallet).challenge!);
    const bytes = readFileSync(path, "utf8");
    const memory = store.toJSON();
    // Another local user wins the race: the entry appears at the drawn name just before the open.
    const { calls, error } = trace(t, () => store.confirm("chat-1", signature), (name, at, args) => {
      if (at === 0 && name === "openSync") {
        const target = String(args[0]);
        if (plant === "file") plantFile(target, "planted");
        else symlinkSync(plant === "symlink" ? victim : absent, target);
      }
      return undefined;
    });
    const tmp = String(calls[0]?.[1]);
    assert.equal((error as NodeJS.ErrnoException | undefined)?.code, "EEXIST", plant);
    assert.deepEqual(calls, [["openSync", tmp, "wx", 0o600]], plant);
    assert.equal(readFileSync(victim, "utf8"), "untouched", plant);
    assert.equal(existsSync(absent), false, plant);
    if (plant === "file") assert.equal(readFileSync(tmp, "utf8"), "planted", plant);
    else assert.equal(readlinkSync(tmp), plant === "symlink" ? victim : absent, plant);
    assert.equal(readFileSync(path, "utf8"), bytes, plant);
    assert.deepEqual(store.toJSON(), memory, plant);
    // The next write draws a fresh name, so the planted entry blocks nothing and stays where it was put.
    assert.deepEqual(store.confirm("chat-1", signature), { ok: true, wallet }, plant);
    assert.equal(new FileTelegramBindingStore(path, OPTIONS).walletFor("chat-1"), wallet, plant);
    assert.equal(lstatSync(path).isFile(), true, plant);
    assert.deepEqual(readdirSync(dir).sort(), ["bindings.json", basename(tmp), "unrelated.txt"].sort(), plant);
  }
});

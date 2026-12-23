import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import fs, { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { withLockedLiquidityState } from "../src/liquidity-state-file.js";
import { LiquidityWatch } from "../src/liquidity-watch.js";

const sample = "synthetic-mint";
const baseline = { [sample]: { usd: 100, observedAt: 1, peakUsd: 100 } };
const preload = (source: string) => "data:text/javascript;base64," + Buffer.from(source).toString("base64");

function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "bark-synthetic-liquidity-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const state = join(dir, "state.synthetic.json");
  writeFileSync(state, JSON.stringify(baseline));
  const args = (mock: string, mint = sample, flags: string[] = []) => [
    "--import", preload(mock), "scripts/liquidity-watch.mjs", mint, "--state", state, ...flags,
  ];
  return { dir, state, args };
}

const immediate = (usd: number, seconds: number) => `
  Date.now = () => ${seconds} * 1000;
  globalThis.fetch = async input => Response.json({ synthetic: true, pairs: [{ chainId: "solana", dexId: "synthetic-dex", pairAddress: "p", baseToken: { address: new URL(input).pathname.split("/").at(-1) }, quoteToken: { address: "synthetic-quote" }, liquidity: { usd: ${usd} } }] });
`;

function run(args: string[]) {
  const result = spawnSync(process.execPath, args, { encoding: "utf8", timeout: 10_000, env: {} });
  assert.ifError(result.error);
  return result;
}

const gated = `
  import { once } from "node:events";
  Date.now = () => 2000;
  globalThis.fetch = async (input, { signal }) => {
    if (!signal) throw new Error("missing request cancellation");
    const gate = once(process, "message");
    process.send("ready");
    await gate;
    process.disconnect();
    return Response.json({ synthetic: true, pairs: [{ chainId: "solana", dexId: "synthetic-dex", pairAddress: "p", baseToken: { address: new URL(input).pathname.split("/").at(-1) }, quoteToken: { address: "synthetic-quote" }, liquidity: { usd: 200 } }] });
  };
`;

async function withOwner<T>(args: string[], during: (owner: ReturnType<typeof spawn>) => T | Promise<T>) {
  const owner = spawn(process.execPath, args, {
    stdio: ["ignore", "pipe", "pipe", "ipc"], timeout: 15_000, env: {},
  });
  let output = "";
  owner.stdout!.on("data", chunk => { output += chunk; });
  owner.stderr!.on("data", chunk => { output += chunk; });
  const closed = once(owner, "close");
  try {
    const [ready] = await Promise.race([once(owner, "message"), closed]);
    assert.equal(ready, "ready", output);
    const value = await during(owner);
    const [code, signal] = await closed;
    return { code, signal, value, output };
  } finally {
    if (owner.exitCode === null && owner.signalCode === null) owner.kill("SIGKILL");
    await closed;
  }
}

test("AUD-154: two concurrent script writers cannot lose committed observations", async t => {
  const { state, args } = setup(t);
  const second = args(immediate(300, 3), "synthetic-other");
  const result = await withOwner(args(gated), owner => {
    const contender = run(second);
    assert.deepEqual(JSON.parse(readFileSync(state, "utf8")), baseline);
    owner.send("release");
    return contender;
  });
  assert.equal(result.code, 0, result.output);
  assert.notEqual(result.value.status, 0);
  assert.match(result.value.stderr, /liquidity state is locked/);
  const retried = run(second);
  assert.equal(retried.status, 0, retried.stderr);
  assert.deepEqual(JSON.parse(readFileSync(state, "utf8")), {
    [sample]: { usd: 200, observedAt: 2, peakUsd: 200 },
    "synthetic-other": { usd: 300, observedAt: 3, peakUsd: 300 },
  });
});

test("AUD-154: orderly SIGTERM on a pending uncooperative read releases ownership without saving a partial round", async t => {
  const { dir, state, args } = setup(t);
  // An in-flight adapter never resolves. The signal must unwind the script, not
  // rely on that adapter to honor cancellation or on the OS to delete its lock.
  const mock = `
    globalThis.fetch = async () => {
      process.send("ready");
      process.disconnect();
      return new Promise(() => {});
    };
  `;
  const result = await withOwner(args(mock), owner => { assert.equal(owner.kill("SIGTERM"), true); });
  assert.equal(result.code, 143, result.output);
  assert.equal(result.signal, null);
  assert.match(result.output, /interrupted; last saved state preserved/);
  assert.doesNotMatch(result.output, /state written/);
  assert.deepEqual(JSON.parse(readFileSync(state, "utf8")), baseline);
  assert.deepEqual(readdirSync(dir), ["state.synthetic.json"]);
  const retry = run(args(immediate(200, 2)));
  assert.equal(retry.status, 0, retry.stderr);
  assert.equal(JSON.parse(readFileSync(state, "utf8"))[sample].usd, 200);
});

test("AUD-154: even a stalled response body is bounded and preserves the last-good baseline", t => {
  const { state, args } = setup(t);
  const mock = `globalThis.fetch = async () => ({ ok: true, json: async () => new Promise(() => {}) });`;
  const result = run(args(mock, sample, ["--request-timeout-ms", "20"]));
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /observed 0 of 1, failed 1, alerts 0, observed subtotal unavailable/);
  assert.deepEqual(JSON.parse(readFileSync(state, "utf8")), baseline);
  assert.equal(existsSync(state + ".lock"), false);
});

test("AUD-154: an unreadable existing state is not a cold baseline and is not overwritten", t => {
  const { state, args } = setup(t);
  writeFileSync(state, "{incomplete");
  const result = run(args(immediate(300, 3)));
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /state file unreadable/);
  assert.equal(readFileSync(state, "utf8"), "{incomplete");
  assert.equal(existsSync(state + ".lock"), false);
});

type Session = Parameters<typeof withLockedLiquidityState>[1];
type FsStep = "copyFileSync" | "mkdirSync" | "mkdtempSync" | "readFileSync" | "renameSync" | "writeFileSync";

/** Every entry under `dir`, links not followed: its type, identity and content. */
function tree(dir: string): string[] {
  return readdirSync(dir).sort().flatMap(name => {
    const path = join(dir, name);
    const info = lstatSync(path);
    const row = name + " " + info.mode + " " + info.ino + " ";
    if (info.isDirectory()) return [row, ...tree(path).map(entry => name + "/" + entry)];
    return [row + (info.isSymbolicLink() ? readlinkSync(path) : info.isFile() ? readFileSync(path, "latin1") : "special")];
  });
}

/** Replaces one fs call, also for the module under test, until the test ends or `restore` runs. */
function intercept(t: TestContext, step: FsStep, replacement: (real: (...args: unknown[]) => unknown, args: unknown[]) => unknown) {
  const real = fs[step] as (...args: unknown[]) => unknown;
  const mock = t.mock.method(fs, step, ((...args: unknown[]) => replacement(real, args)) as never);
  syncBuiltinESMExports();
  const restore = () => { mock.mock.restore(); syncBuiltinESMExports(); };
  t.after(restore);
  return restore;
}

const failure = (code: string) => Object.assign(new Error("synthetic " + code), { code });
const usdAt = (path: string) => JSON.parse(readFileSync(path, "utf8"))[sample].usd as number;

test("a state path that is not a regular file is refused before the lock and left as it was", async t => {
  const kinds: Record<string, (path: string, dir: string) => string> = {
    "empty directory": path => { mkdirSync(path); return path; },
    "directory with content": path => { mkdirSync(path); writeFileSync(join(path, "keep.json"), "{}"); return path; },
    "pipe": path => { assert.equal(spawnSync("mkfifo", [path]).status, 0); return path; },
    "dangling link": (path, dir) => { symlinkSync(join(dir, "missing.json"), path); return path; },
    "dangling link with a trailing slash": (path, dir) => { symlinkSync(join(dir, "missing.json"), path); return path + "/"; },
    "link to a dangling link": (path, dir) => {
      symlinkSync(join(dir, "missing.json"), join(dir, "middle.json"));
      symlinkSync("middle.json", path);
      return path;
    },
    "link to itself": path => { symlinkSync("state.json", path); return path; },
  };
  for (const [kind, make] of Object.entries(kinds)) {
    const dir = mkdtempSync(join(tmpdir(), "bark-synthetic-liquidity-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const path = make(join(dir, "state.json"), dir);
    // Another writer's lock is the probe: taking the lock first would report it instead of the file.
    for (const locked of [false, true]) {
      if (locked) mkdirSync(join(dir, "state.json.lock"));
      const before = tree(dir);
      const taken: unknown[] = [];
      const restore = intercept(t, "mkdirSync", (real, args) => { taken.push(args[0]); return real(...args); });
      let ran = false;
      for (const options of [{}, { recovery: { report: () => { ran = true; } } }]) {
        await assert.rejects(
          withLockedLiquidityState(path, async () => { ran = true; }, options),
          /^Error: baseline unreadable: state file unreadable \((?:not a regular file|unresolved symbolic link|ELOOP)\)/,
          kind,
        );
      }
      restore();
      assert.equal(ran, false, kind);
      assert.deepEqual(taken, [], kind + " must not reach the lock");
      assert.deepEqual(tree(dir), before, kind);
    }
  }
});

test("a file replaced by a link or a directory after the check is neither read nor overwritten", async t => {
  const { dir, state } = setup(t);
  const target = join(dir, "target.json");
  // A valid baseline, so that only the kind of file can be the reason for the refusal.
  const other = JSON.stringify({ [sample]: { usd: 1, observedAt: 1 } });
  writeFileSync(target, other);
  const refused = /state file unreadable \((?:not a regular file|unresolved symbolic link)\)/;
  const swaps = [() => symlinkSync(target, state), () => mkdirSync(state)];
  for (const swap of swaps) {
    // While the lock is being taken: loading must look again.
    const restore = intercept(t, "mkdirSync", (real, args) => { restore(); rmSync(state); swap(); return real(...args); });
    await assert.rejects(withLockedLiquidityState(state, async () => assert.fail("must not run")), refused);
    rmSync(state, { recursive: true });
    // During the session: saving must look again.
    writeFileSync(state, JSON.stringify(baseline));
    await assert.rejects(withLockedLiquidityState(state, async (_path, save, watch) => {
      rmSync(state);
      swap();
      save(watch);
    }), refused);
    assert.equal(lstatSync(state).isFile(), false);
    assert.equal(readFileSync(target, "utf8"), other);
    assert.deepEqual(readdirSync(dir).sort(), ["state.synthetic.json", "target.json"]);
    rmSync(state, { recursive: true });
    writeFileSync(state, JSON.stringify(baseline));
  }
});

test("every alias of one state file meets the same lock, whether or not the file exists", async t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-synthetic-liquidity-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const real = join(dir, "real");
  mkdirSync(real);
  symlinkSync(real, join(dir, "absolute"));
  symlinkSync("absolute", join(dir, "chained"));
  const state = join(real, "state.json");
  const parents = [state, join(dir, "absolute", "state.json"), join(dir, "chained", "state.json"), dir + "/real/../chained/./state.json"];
  const observeAll = async (aliases: string[], firstAt: number) => {
    for (const [index, owner] of aliases.entries()) {
      const at = firstAt + index;
      await withLockedLiquidityState(owner, async (path, save, watch) => {
        assert.equal(path, state);
        const held = tree(dir);
        for (const contender of aliases) {
          for (const options of [{}, { recovery: { report: () => {} } }]) {
            await assert.rejects(
              withLockedLiquidityState(contender, async () => assert.fail("must not run"), options),
              { message: "liquidity state is locked: " + state + ".lock; retry after the other writer exits" },
            );
          }
        }
        assert.deepEqual(tree(dir), held, "a refused writer changes nothing");
        assert.equal(watch.size, at === 1 ? 0 : 1, "each owner starts from the last commit");
        watch.observe(sample, 100 + at, at);
        save(watch);
      });
      assert.equal(usdAt(state), 100 + at);
      assert.deepEqual(readdirSync(real), ["state.json"]);
    }
  };
  await observeAll(parents, 1);
  // A link to the file itself is followed too. It stays a link, and the file keeps its mode.
  const link = join(dir, "link.json");
  symlinkSync(join("chained", "state.json"), link);
  fs.chmodSync(state, 0o600);
  await observeAll([link, ...parents], 10);
  assert.equal(readlinkSync(link), join("chained", "state.json"));
  assert.equal(lstatSync(state).mode & 0o777, 0o600);
});

test("of many writers started together exactly one runs, and retries lose no observation", async t => {
  const { dir, state } = setup(t);
  const mints = ["a", "b", "c", "d", "e"].map(name => "synthetic-" + name);
  const write = (mint: string) => withLockedLiquidityState(state, async (_path, save, watch) => {
    await new Promise(resolve => setImmediate(resolve));
    watch.observe(mint, 7, 2);
    save(watch);
  });
  const results = await Promise.allSettled(mints.map(write));
  assert.deepEqual(results.map(result => result.status), ["fulfilled", ...mints.slice(1).map(() => "rejected")]);
  for (const result of results.slice(1)) assert.match(String((result as PromiseRejectedResult).reason), /liquidity state is locked/);
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(state, "utf8"))), [sample, mints[0]]);
  for (const mint of mints.slice(1)) await write(mint);
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(state, "utf8"))), [sample, ...mints]);
  assert.deepEqual(readdirSync(dir), ["state.synthetic.json"]);
});

test("a writer whose lock was cleared by hand cannot overwrite or unlock its successor", async t => {
  const { dir, state } = setup(t);
  const lost = { message: "liquidity state lock is no longer held: " + state + ".lock; existing baselines left untouched" };
  let endSuccessor = () => {};
  let successor: Promise<void> | undefined;
  await withLockedLiquidityState(state, async (_path, save, watch) => {
    watch.observe(sample, 90, 2);
    save(watch);
    rmSync(state + ".lock", { recursive: true });
    assert.throws(() => save(watch), lost, "the lock is gone and nobody holds it");
    const open = new Promise<void>(resolve => { endSuccessor = resolve; });
    successor = withLockedLiquidityState(state, async (_successorPath, saveSuccessor, next) => {
      assert.equal(next.entry(sample)?.usd, 90);
      next.observe(sample, 80, 3);
      saveSuccessor(next);
      await open;
      next.observe(sample, 70, 4);
      saveSuccessor(next);
    });
    const before = tree(dir);
    watch.observe(sample, 10, 5);
    assert.throws(() => save(watch), lost);
    assert.deepEqual(tree(dir), before);
  });
  assert.equal(existsSync(state + ".lock"), true, "the successor still holds its lock");
  await assert.rejects(withLockedLiquidityState(state, async () => {}), /liquidity state is locked/);
  endSuccessor();
  await successor;
  assert.equal(usdAt(state), 70);
  assert.deepEqual(readdirSync(dir), ["state.synthetic.json"]);
});

test("a save kept after its session ended is refused, also while another writer holds the lock", async t => {
  const { dir, state } = setup(t);
  let late = () => {};
  await withLockedLiquidityState(state, async (_path, save, watch) => {
    late = () => { watch.observe(sample, 1, 9); save(watch); };
  });
  assert.throws(late, /lock is no longer held/);
  await withLockedLiquidityState(state, async () => {
    const before = tree(dir);
    assert.throws(late, /lock is no longer held/);
    assert.deepEqual(tree(dir), before);
  });
  assert.deepEqual(JSON.parse(readFileSync(state, "utf8")), baseline);
});

test("damaged state is refused by default, and recovery archives its exact bytes first", async t => {
  const kept = { usd: 100, observedAt: 1, peakUsd: 120, lastAlertAt: 1 };
  const damaged: [string, Buffer, number][] = [
    ["invalid UTF-8 inside valid JSON", Buffer.concat([Buffer.from('{"synthetic-'), Buffer.from([0xff, 0xfe]), Buffer.from('":{"usd":1,"observedAt":1}}')]), 0],
    ["truncated UTF-8 character", Buffer.concat([Buffer.from(JSON.stringify(baseline)), Buffer.from([0xe2, 0x82])]), 0],
    ["torn JSON", Buffer.from(JSON.stringify(baseline).slice(0, -1)), 0],
    ["empty file", Buffer.alloc(0), 0],
    ["null root", Buffer.from("null"), 0],
    ["array root", Buffer.from(JSON.stringify([baseline])), 0],
    ["one bad row", Buffer.from(JSON.stringify({ [sample]: kept, other: { ...kept, usd: null } })), 1],
    ["overflowing number", Buffer.from('{"' + sample + '":' + JSON.stringify(kept) + ',"other":{"usd":1e999,"observedAt":1}}'), 1],
  ];
  for (const [kind, bytes, salvaged] of damaged) {
    const { dir, state } = setup(t);
    writeFileSync(state, bytes);
    const before = tree(dir);
    await assert.rejects(
      withLockedLiquidityState(state, async () => assert.fail("must not run")),
      /^Error: baseline unreadable: .*existing baselines left untouched \(use --recover-baseline/,
      kind,
    );
    assert.deepEqual(tree(dir), before, kind);

    const said: string[] = [];
    const archives = () => readdirSync(dir).filter(name => name.includes(".unreadable-"));
    const recovery = { report: (message: string) => {
      said.push(message);
      const at = /^original baseline preserved at (.*)$/.exec(message)?.[1];
      if (at === undefined) return;
      assert.deepEqual(readFileSync(at), bytes, kind + ": archived in full when it is announced");
      assert.deepEqual(readFileSync(state), bytes, kind + ": archived before the original is replaced");
    } };
    await withLockedLiquidityState(state, async (_path, _save, watch) => { assert.equal(watch.size, salvaged, kind); }, { recovery });
    assert.deepEqual(tree(dir), before, kind + ": recovery without a save changes nothing");
    assert.equal(said.length, 1, kind);

    await withLockedLiquidityState(state, async (_path, save, watch) => {
      assert.deepEqual(watch.toJSON(), salvaged === 0 ? {} : { [sample]: kept }, kind);
      watch.observe("fresh", 5, 2);
      save(watch);
      save(watch);
    }, { recovery });
    assert.equal(said.length, 3, kind + ": one more diagnostic and one archive for two saves");
    assert.equal(archives().length, 1, kind);
    assert.deepEqual(readFileSync(join(dir, archives()[0]!, "state.json")), bytes, kind);
    assert.deepEqual(readdirSync(dir).sort(), ["state.synthetic.json", archives()[0]], kind);
    await withLockedLiquidityState(state, async (_path, _save, watch) => { assert.equal(watch.size, salvaged + 1, kind); });
  }
});

test("a save that fails at any step keeps the stored file whole, can be retried and leaves no lock", async t => {
  const good = Buffer.from(JSON.stringify(baseline));
  const torn = Buffer.from('{"torn":');
  // Half of the new file reaches the disk before the device is full.
  const halfWritten = (real: (...args: unknown[]) => unknown, [path, data, options]: unknown[]) => {
    real(path, String(data).slice(0, 20), options);
    throw failure("ENOSPC");
  };
  const refuse = () => { throw failure("EIO"); };
  const steps: [FsStep, Buffer, typeof halfWritten, RegExp, number][] = [
    ["writeFileSync", good, halfWritten, /synthetic ENOSPC/, 0],
    ["renameSync", good, refuse, /synthetic EIO/, 0],
    ["writeFileSync", torn, halfWritten, /synthetic ENOSPC/, 0],
    ["mkdtempSync", torn, refuse, /synthetic EIO/, 0],
    ["copyFileSync", torn, (real, args) => { real(...args); throw failure("EIO"); }, /unable to preserve original baseline/, 0],
    // The archive was already announced, so it stays where the message says it is.
    ["renameSync", torn, refuse, /synthetic EIO/, 1],
  ];
  for (const [step, bytes, broken, expected, announced] of steps) {
    for (const retry of [false, true]) {
      const kind = step + " on " + bytes + (retry ? ", retried" : "");
      const { dir, state } = setup(t);
      writeFileSync(state, bytes);
      const said: string[] = [];
      const session: Session = async (_path, save, watch) => {
        watch.observe(sample, 60, 2);
        const restore = intercept(t, step, broken);
        try {
          if (!retry) save(watch);
          for (let attempt = 0; attempt < 2; attempt += 1) assert.throws(() => save(watch), expected, kind);
        } finally {
          restore();
        }
        assert.deepEqual(readFileSync(state), bytes, kind);
        save(watch);
      };
      const done = withLockedLiquidityState(state, session, { recovery: { report: message => { said.push(message); } } });
      if (retry) await done;
      else await assert.rejects(done, expected, kind);
      if (retry) assert.equal(usdAt(state), 60, kind);
      else assert.deepEqual(readFileSync(state), bytes, kind);
      const archives = readdirSync(dir).filter(name => name !== "state.synthetic.json");
      assert.equal(archives.length, bytes === torn && retry ? 1 : announced, kind + ": " + archives);
      assert.deepEqual(archives.map(name => join(dir, name, "state.json")),
        said.flatMap(message => /^original baseline preserved at (.*)$/.exec(message)?.[1] ?? []), kind);
      for (const name of archives) assert.deepEqual(readFileSync(join(dir, name, "state.json")), torn, kind);
    }
  }
});

test("the state file is replaced in one step, by a complete file staged on the same filesystem", async t => {
  const { dir, state } = setup(t);
  const moves: unknown[] = [];
  await withLockedLiquidityState(state, async (_path, save, watch) => {
    const restore = intercept(t, "renameSync", (real, [from, to]) => {
      assert.deepEqual(JSON.parse(readFileSync(String(from), "utf8")), watch.toJSON());
      assert.equal(lstatSync(String(from)).dev, lstatSync(dir).dev);
      moves.push(to, usdAt(state));
      real(from, to);
      moves.push(usdAt(state));
    });
    for (const usd of [90, 80]) { watch.observe(sample, usd, 2); save(watch); }
    restore();
  });
  assert.deepEqual(moves, [state, 100, 90, state, 90, 80]);
});

test("a callback or setup failure keeps its own error and always releases the lock", async t => {
  const { dir, state } = setup(t);
  const boom = new Error("synthetic callback failure");
  const sessions: Session[] = [
    async () => { throw boom; },
    () => { throw boom; },
    async (_path, save, watch) => { save(watch); await Promise.resolve(); throw boom; },
    // The lock is already gone: tidying up must not hide why the session failed.
    async () => { rmSync(state + ".lock", { recursive: true }); throw boom; },
    async () => { renameSync(state + ".lock", join(dir, "moved")); rmSync(join(dir, "moved"), { recursive: true }); throw boom; },
  ];
  for (const session of sessions) {
    await assert.rejects(withLockedLiquidityState(state, session), error => error === boom);
    assert.deepEqual(readdirSync(dir), ["state.synthetic.json"]);
    assert.deepEqual(JSON.parse(readFileSync(state, "utf8")), baseline);
  }
  const setups: [FsStep, RegExp][] = [["mkdtempSync", /synthetic EIO/], ["readFileSync", /state file unreadable \(EIO\)/]];
  for (const [step, expected] of setups) {
    const restore = intercept(t, step, () => { throw failure("EIO"); });
    const refused = withLockedLiquidityState(state, async () => assert.fail("must not run"), { recovery: { report: () => {} } });
    await assert.rejects(refused, expected);
    restore();
    assert.deepEqual(readdirSync(dir), ["state.synthetic.json"], step);
    assert.deepEqual(JSON.parse(readFileSync(state, "utf8")), baseline);
  }
});

test("fromJSON counts every bad row, keeps every good one and refuses any root but a plain object", () => {
  const row = { usd: 100, observedAt: 5, peakUsd: 120, lastAlertAt: 4 };
  const bad: unknown[] = [
    null, 1, "row", [row], {}, { ...row, usd: undefined }, { ...row, usd: "100" }, { ...row, usd: -1 }, { ...row, usd: NaN },
    { ...row, usd: Infinity }, { ...row, observedAt: null }, { ...row, observedAt: -1 }, { ...row, peakUsd: 99 }, { ...row, peakUsd: null },
    { ...row, peakUsd: Infinity }, { ...row, lastAlertAt: 6 }, { ...row, lastAlertAt: -1 }, { ...row, lastAlertAt: null },
  ];
  for (const value of bad) {
    const { watch, skipped, status } = LiquidityWatch.fromJSON({ first: row, bad: value, last: row });
    assert.deepEqual([skipped, status], [1, "partial"], String(JSON.stringify(value)));
    assert.deepEqual(watch.toJSON(), { first: row, last: row });
  }
  const rows = Object.fromEntries(bad.map((value, index) => ["bad-" + index, value]));
  assert.equal(LiquidityWatch.fromJSON({ ...rows, " ": row, good: row }).skipped, bad.length + 1);
  for (const root of [undefined, null, true, 1, "{}", [], [row], new Map([["first", row]]), new Set([row]), new Date(0), new LiquidityWatch()]) {
    const { watch, status } = LiquidityWatch.fromJSON(root);
    assert.deepEqual([watch.size, status], [0, "unreadable"], String(root));
  }
  assert.equal(LiquidityWatch.fromJSON({}).status, "valid");
  assert.deepEqual(LiquidityWatch.fromJSON(Object.assign(Object.create(null), { first: row })).watch.toJSON(), { first: row });
  // The checked value is the stored value, even if a second read would differ.
  let reads = 0;
  const shifting = { ...row, get usd() { reads += 1; return reads === 1 ? 100 : NaN; } };
  assert.equal(LiquidityWatch.fromJSON({ first: shifting }).watch.entry("first")?.usd, 100);
});

test("whatever a watch accepts restores as valid, so a saved file never needs recovery", () => {
  const watch = new LiquidityWatch({ minAlertIntervalSeconds: 0 });
  for (const mint of ["", " ", "\t\n"]) assert.throws(() => watch.observe(mint, 1, 1), /mint must not be blank/);
  assert.equal(watch.size, 0);
  for (const mint of [sample, "__proto__", "constructor", " padded ", "\u{1f415}"]) {
    for (const [usd, at] of [[0, 0], [Number.MAX_VALUE, 0], [Number.MIN_VALUE, 1.5], [0, 1.5], [3, Number.MAX_SAFE_INTEGER]] as const) {
      watch.observe(mint, usd, at);
      const text = JSON.stringify(watch.toJSON());
      const restored = LiquidityWatch.fromJSON(JSON.parse(text));
      assert.deepEqual([restored.status, restored.skipped, restored.watch.size], ["valid", 0, watch.size]);
      assert.equal(JSON.stringify(restored.watch.toJSON()), text);
    }
  }
});

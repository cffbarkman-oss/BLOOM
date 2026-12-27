import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { runMain } from "../src/main.js";

// main.ts loads a command's module only when that command runs, so a broken module no longer stops every
// start. This test loads each one, so it cannot ship broken either.
const main = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");
const lazy = [...main.matchAll(/import\("(\.\/commands\/[a-z-]+\.js)"\);\s*await runWithArgv\(argv, \(\) => mod\.(command[A-Za-z]+)\(/g)]
  .map((match) => ({ file: match[1]!, name: match[2]! }));

test("every lazily loaded command module loads and exports its command", async () => {
  for (const { file, name } of lazy) {
    const module = await import(new URL("../src/" + file.slice(2), import.meta.url).href) as Record<string, unknown>;
    assert.equal(typeof module[name], "function", file + " exports " + name);
  }
});

test("main.ts covers every command module and loads none of them at start", () => {
  const helpers = ["fill-input.js", "shared.js"];
  const modules = readdirSync(new URL("../src/commands/", import.meta.url))
    .filter((file) => file.endsWith(".js") && !helpers.includes(file)).map((file) => "./commands/" + file);
  assert.deepEqual(lazy.map(({ file }) => file).sort(), modules.sort());
  assert.deepEqual(
    [...main.matchAll(/^import\s+(?:.*\s+from\s+)?["'](\.\/commands\/[^"']+)["'];$/gm)].map((match) => match[1]),
    ["./commands/shared.js"],
  );
});

test("runMain snapshots argv before lazy alerts import so overlapping invocations cannot swap --rpc", async () => {
  const prevArgv = process.argv;
  const prevFetch = globalThis.fetch;
  const prevExit = process.exit;
  const prevExitCode = process.exitCode;
  const prevMainnet = process.env.BARK_MAINNET_READ;
  const seenUrls: string[] = [];
  const mint = "11111111111111111111111111111111";
  const approvedRpc = "http://127.0.0.1:18899";
  const foreignRpc = "https://unapproved-mainnet.example.com";
  delete process.env.BARK_MAINNET_READ;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    seenUrls.push(String(input));
    throw new Error("stop-after-url-capture");
  }) as typeof fetch;
  process.exit = ((code?: number) => {
    throw new Error("exit:" + String(code ?? 0));
  }) as typeof process.exit;
  try {
    process.argv = ["node", "cli", "alerts", "from", mint, "--rpc", approvedRpc, "--holders", "1"];
    const first = runMain();
    // Immediately overwrite process.argv while first is awaiting the lazy import.
    process.argv = ["node", "cli", "alerts", "from", mint, "--rpc", foreignRpc, "--holders", "1"];
    const second = runMain();
    await assert.rejects(() => second, /exit:2/);
    await assert.rejects(() => first, /exit:1/);
    assert.ok(seenUrls.length > 0, "fetch should have been called on the approved RPC");
    assert.ok(seenUrls.every((u) => u === approvedRpc), "unexpected RPC URL: " + seenUrls.join(", "));
  } finally {
    process.argv = prevArgv;
    globalThis.fetch = prevFetch;
    process.exit = prevExit;
    process.exitCode = prevExitCode;
    if (prevMainnet === undefined) delete process.env.BARK_MAINNET_READ;
    else process.env.BARK_MAINNET_READ = prevMainnet;
  }
});

test("runMain snapshots argv before lazy demo import so overlapping invocations cannot overwrite another --out path", async () => {
  const dir = mkdtempSync(join(tmpdir(), "bark-cli-demo-race-"));
  const firstOut = join(dir, "first.html");
  const secondOut = join(dir, "second.json");
  const prevArgv = process.argv;
  const prevWrite = process.stdout.write;
  process.stdout.write = (() => true) as typeof process.stdout.write;
  try {
    const callerAfter = ["node", "cli", "caller-sentinel"];
    process.argv = ["node", "cli", "demo", "11111111111111111111111111111111", "--out", firstOut];
    const first = runMain();
    // Immediately overwrite process.argv and start a second overlapping invocation.
    process.argv = ["node", "cli", "demo", "11111111111111111111111111111111", "--out", secondOut];
    const second = runMain();
    process.argv = callerAfter;
    await Promise.all([first, second]);
    assert.equal(existsSync(firstOut), true, "first demo output should be written");
    assert.equal(existsSync(secondOut), true, "second demo output should be written");
    assert.strictEqual(process.argv, callerAfter, "caller process.argv must be restored after overlapping invocations");
  } finally {
    process.argv = prevArgv;
    process.stdout.write = prevWrite;
    rmSync(dir, { recursive: true, force: true });
  }
});

test("staggered overlapping runMain calls keep each invocation's arguments and leave the caller's process.argv untouched", async () => {
  const dir = mkdtempSync(join(tmpdir(), "bark-cli-staggered-"));
  const firstOut = join(dir, "first.html");
  const secondOut = join(dir, "second.html");
  const prevArgv = process.argv;
  const prevWrite = process.stdout.write;
  const prevFetch = globalThis.fetch;
  const prevExit = process.exit;
  const prevExitCode = process.exitCode;
  process.stdout.write = (() => true) as typeof process.stdout.write;
  process.exit = ((code?: number) => { throw new Error("exit:" + String(code ?? 0)); }) as typeof process.exit;
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let entered = 0;
  globalThis.fetch = (async () => { entered++; await gate; throw new Error("stop-after-gate"); }) as typeof fetch;
  const mint = "11111111111111111111111111111111";
  try {
    // First invocation enters its handler and waits on the (mocked) RPC.
    process.argv = ["node", "cli", "alerts", "from", mint, "--rpc", "http://127.0.0.1:18899", "--holders", "1"];
    const first = runMain().catch((e: unknown) => e);
    for (let i = 0; i < 200 && entered === 0; i++) await new Promise((r) => setTimeout(r, 5));
    assert.ok(entered > 0, "first invocation should be waiting on RPC");
    // Second invocation starts while the first is awaiting, with different demo arguments.
    process.argv = ["node", "cli", "demo", mint, "--out", secondOut];
    const second = runMain().catch((e: unknown) => e);
    const callerAfter = ["node", "cli", "caller-sentinel"];
    process.argv = callerAfter;
    await second;
    assert.strictEqual(process.argv, callerAfter, "caller process.argv must survive the second invocation");
    release();
    await first;
    assert.strictEqual(process.argv, callerAfter, "caller process.argv must survive the first invocation finishing later");
    assert.equal(existsSync(secondOut), true, "second demo output should be written to its own path");
    assert.equal(existsSync(firstOut), false);
  } finally {
    release();
    process.argv = prevArgv;
    globalThis.fetch = prevFetch;
    process.exit = prevExit;
    process.exitCode = prevExitCode;
    process.stdout.write = prevWrite;
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a command scheduled from a finished handler's callback sees the caller's process.argv, not the finished invocation's snapshot", async () => {
  const dir = mkdtempSync(join(tmpdir(), "bark-cli-callback-"));
  const firstOut = join(dir, "first.html");
  const secondOut = join(dir, "second.html");
  const prevArgv = process.argv;
  const prevWrite = process.stdout.write;
  process.stdout.write = (() => true) as typeof process.stdout.write;
  const mint = "11111111111111111111111111111111";
  let second: Promise<void> | undefined;
  let scheduled: Promise<void> | undefined;
  const callerAfter = ["node", "cli", "demo", mint, "--out", secondOut];
  // stdout.write runs inside the first handler's async-local scope; a callback created there inherits that scope.
  process.stdout.write = (() => {
    if (scheduled === undefined) {
      scheduled = new Promise<void>((resolve) => {
        setImmediate(() => {
          process.argv = callerAfter;
          second = runMain();
          resolve();
        });
      });
    }
    return true;
  }) as typeof process.stdout.write;
  try {
    process.argv = ["node", "cli", "demo", mint, "--out", firstOut];
    await runMain();
    await scheduled;
    assert.ok(second !== undefined, "the callback should have started the second invocation");
    await second;
    assert.equal(existsSync(secondOut), true, "callback-scheduled demo should write its own --out path");
    assert.strictEqual(process.argv, callerAfter, "caller process.argv must be unchanged");
  } finally {
    process.argv = prevArgv;
    process.stdout.write = prevWrite;
    rmSync(dir, { recursive: true, force: true });
  }
});

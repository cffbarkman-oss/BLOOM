import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { main as entryMain } from "../src/entry.js";
import { runMain } from "../src/main.js";

// Silence CLI text output but keep the test runner's own binary frames, which also go through stdout.write.
const quiet = ((chunk: unknown, ...rest: unknown[]) =>
  typeof chunk === "string" ? true : (quiet.real as (...a: unknown[]) => boolean).call(process.stdout, chunk, ...rest)) as unknown as typeof process.stdout.write & { real: typeof process.stdout.write };
quiet.real = process.stdout.write;

// main.ts loads a command's module only when that command runs, so a broken module no longer stops every
// start. This test loads each one, so it cannot ship broken either.
const main = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");
const lazy = [...main.matchAll(/import\("(\.\/commands\/[a-z-]+\.js)"\);\s*await mod\.(command[A-Za-z]+)\(([^)]*)\);/g)]
  .map((match) => ({ file: match[1]!, name: match[2]!, passed: match[3]!.split(",").map((arg) => arg.trim()) }));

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
  process.stdout.write = quiet;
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
  process.stdout.write = quiet;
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

test("every command module that reads arguments is handed the invocation's snapshot", () => {
  assert.doesNotMatch(main, /defineProperty\(process|process\.argv\s*=[^=]/);
  for (const { file, passed } of lazy) {
    const source = readFileSync(new URL("../src/" + file.slice(2), import.meta.url), "utf8");
    const reads = source.match(/process\.argv/g)?.length ?? 0;
    if (reads === 0) {
      assert.equal(passed.includes("argv"), false, file + " takes no argv");
      continue;
    }
    assert.equal(reads, 1, file + " reads process.argv only as the default of its argv parameter");
    assert.match(source, /argv = process\.argv\)/, file);
    assert.equal(passed.at(-1), "argv", file + " is handed the snapshot");
  }
});

test("a command scheduled from a handler's callback through the public entry sees the caller's process.argv", async () => {
  const dir = mkdtempSync(join(tmpdir(), "bark-cli-callback-"));
  const firstOut = join(dir, "first.html");
  const secondOut = join(dir, "second.html");
  const prevArgv = process.argv;
  const prevWrite = process.stdout.write;
  const mint = "11111111111111111111111111111111";
  const callerAfter = ["node", "cli", "demo", mint, "--out", secondOut];
  let scheduled: Promise<number> | undefined;
  try {
    const code = await entryMain(["demo", mint, "--out", firstOut], {
      stdout: {
        write() {
          scheduled ??= new Promise<number>((resolve, reject) => {
            setImmediate(() => {
              process.argv = callerAfter;
              process.stdout.write = quiet;
              entryMain().then(resolve, reject);
            });
          });
        },
      },
    });
    assert.equal(code, 0);
    assert.ok(scheduled !== undefined, "the callback should have started the second invocation");
    assert.equal(await scheduled, 0);
    assert.equal(existsSync(firstOut), true);
    assert.equal(existsSync(secondOut), true, "callback-scheduled demo should write its own --out path");
    assert.strictEqual(process.argv, callerAfter, "caller process.argv must be restored");
  } finally {
    process.argv = prevArgv;
    process.stdout.write = prevWrite;
    rmSync(dir, { recursive: true, force: true });
  }
});

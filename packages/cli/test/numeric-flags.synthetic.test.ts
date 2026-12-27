import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { SolanaRpc } from "@bark/solana";
import { commandLabel } from "../src/commands/label.js";
import { commandLaunchlab } from "../src/commands/launchlab.js";
import { commandLiqalert } from "../src/commands/liqalert.js";
import { commandPrices } from "../src/commands/prices.js";
import { commandResolve } from "../src/commands/resolve.js";
import { commandSentiment } from "../src/commands/sentiment.js";
import type { Args } from "../src/commands/shared.js";
import { spawnCli } from "./cli-invoke.js";

// Synthetic data only. Every request is answered in-process, so nothing here reaches a network.
const MINT = "synthetic-mint-".padEnd(32, "A");
const POOL = "114cttHr3d3LTZJhMFxmta14tXRtAyhC4e3i6ZJz17E";
const POOL_FIXTURE = fileURLToPath(new URL("../../../venues/test/fixtures/raydium-launchlab-pool.json", import.meta.url));
const RPC = "https://synthetic.invalid";
const ASSETS = [{ symbol: "USDC", tokens: [{ blockchain: "Solana", contractAddress: "synthetic-usdc" }] }];
const NOW = Date.parse("2026-12-27T12:00:00.000Z");
const LAST_UNIX_SECOND = 253_402_300_799;

const pairs = (usd: number) => ({ synthetic: true, pairs: [{ synthetic: true, chainId: "solana", dexId: "synthetic-dex",
  pairAddress: "synthetic-pair", baseToken: { address: MINT }, quoteToken: { address: "synthetic-quote" }, liquidity: { usd } }] });

/** A directory with a valid input for every command, so a refusal can only come from the flag. */
function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "bark-numeric-flags-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const write = (name: string, value: unknown) => {
    writeFileSync(join(dir, name), typeof value === "string" ? value : JSON.stringify(value));
    return join(dir, name);
  };
  const label = (index: number) => JSON.stringify({ mint: String(index).repeat(32), verdict: "rug", verifier: "synthetic-reviewer",
    labelledAt: "2026-12-01T00:0" + index + ":00Z", notes: "synthetic decision", evidence: [] });
  const post = (id: number, followers: number, at: number) =>
    JSON.stringify({ id: String(id), author: "synthetic-" + id, followers, at, text: "synthetic moon" });
  return {
    dir,
    write,
    state: write("state.json", { [MINT]: { usd: 100, observedAt: 1, peakUsd: 100 } }),
    pairs: write("pairs.json", pairs(85)),
    quotes: write("quotes.json", { synthetic: true, quotes: [
      { venue: "raydium-amm-v4", pool: "synthetic-1", price: 100 }, { venue: "orca-whirlpool", pool: "synthetic-2", price: 101 }] }),
    posts: write("posts.jsonl", [post(1, 0, 0), post(2, 50, 100), post(3, 100, 200)].join("\n") + "\n"),
    labels: write("labels.jsonl", [label(1), label(2), label(3)].join("\n") + "\n"),
    cache: write("cache.json", { fetchedAt: new Date(NOW).toISOString(), assets: ASSETS }),
    /** Every file with its bytes: a lock, a backup or a rewrite shows up as a difference. */
    files: () => Object.fromEntries(readdirSync(dir).sort().map((name) => [name, readFileSync(join(dir, name), "utf8")])),
  };
}
type Setup = ReturnType<typeof setup>;

/** Preloaded into the real CLI process: names each request on stderr and answers it with a refusal. */
const NETWORK = "data:text/javascript," + encodeURIComponent(
  "globalThis.fetch = async (input) => { process.stderr.write('NETWORK ' + input + '\\n');" +
  " return Response.json({ synthetic: true, error: { code: -32000, message: 'synthetic outage' } }); };");

function cli(files: Setup, argv: string[]) {
  const result = spawnCli(argv, { env: {}, cwd: files.dir, execArgv: ["--import", NETWORK] });
  assert.ifError(result.error);
  return result;
}

class Exit extends Error {
  constructor(readonly code: number) { super("exit " + code); }
}

/** Runs one command module in this process, with its exit, output and requests recorded. */
async function call(t: TestContext, run: (argv: string[], rpc: SolanaRpc) => Promise<void>, argv: string[]) {
  let stdout = "";
  let stderr = "";
  const requests: string[] = [];
  const answer = async (input: unknown) => {
    requests.push(String(input));
    return Response.json(ASSETS);
  };
  const before = process.exitCode;
  const realWrite = process.stdout.write.bind(process.stdout) as (...rest: unknown[]) => boolean;
  const mocks = [
    t.mock.method(process, "exit", (code?: number) => { throw new Exit(code ?? 0); }),
    t.mock.method(process.stderr, "write", (chunk: string) => { stderr += chunk; return true; }),
    // The runner reports through the same stream with binary frames, which must still pass.
    t.mock.method(process.stdout, "write", (chunk: unknown, ...rest: unknown[]) => {
      if (typeof chunk !== "string") return realWrite(chunk, ...rest);
      stdout += chunk;
      return true;
    }),
    t.mock.method(globalThis, "fetch", answer),
  ];
  let code: number;
  try {
    process.exitCode = undefined;
    await run(["node", "cli", ...argv], new SolanaRpc({ endpoint: RPC, maxRetries: 0, fetch: answer }));
    code = Number(process.exitCode ?? 0);
  } catch (error) {
    if (!(error instanceof Exit)) throw error;
    code = error.code;
  } finally {
    process.exitCode = before;
    for (const mock of mocks) mock.mock.restore();
  }
  return { code, stdout, stderr, requests };
}

const args = (command: string, target: string): Args => ({ command, target, extra: [], rpcUrl: "", json: false,
  seconds: 30, taker: "", watchSeconds: 0, outPath: "" });

interface FlagCase {
  /** How the refusal starts. */
  command: string;
  flag: string;
  needs: string;
  /** Plain decimals just outside the range. */
  outside: string[];
  /** Both ends of the range, and a usual value. */
  inside: string[];
  argv: (files: Setup) => string[];
  run: (files: Setup) => (argv: string[], rpc: SolanaRpc) => Promise<void>;
}

const prices = () => (argv: string[], rpc: SolanaRpc) => commandPrices(args("prices", "SOL/USDC"), rpc, argv);
const launchlab = () => (argv: string[], rpc: SolanaRpc) => commandLaunchlab(args("launchlab", POOL), rpc, argv);
const sentiment = (files: Setup) => (argv: string[]) => commandSentiment(args("sentiment", files.posts), argv);
const label = () => (argv: string[]) => commandLabel(args("label", ""), argv);
const liqalert = () => (argv: string[]) => commandLiqalert(args("liqalert", MINT), argv);
const resolve = () => (argv: string[]) => commandResolve(args("resolve", "USDC"), argv);

const WHOLE_FROM_ONE = "a whole number of at least 1";
const TOO_MANY = "9007199254740992"; // 2^53, the first count that a double can confuse with its neighbour
const CASES: FlagCase[] = [
  { command: "liqalert", flag: "--min-drop-bps", needs: "a number of bps within 0..10000", outside: ["10000.5", "10001"],
    inside: ["0", "3000", "12.5", "10000"], argv: (f) => ["liqalert", MINT, "--state", f.state, "--fixture", f.pairs], run: liqalert },
  { command: "prices", flag: "--alert-bps", needs: "a number of bps above 0", outside: ["0", "0.0"],
    inside: ["0.5", "50", "20000"], argv: (f) => ["prices", "SOL/USDC", "--fixture", f.quotes], run: prices },
  { command: "prices", flag: "--watch", needs: "1..3600 seconds", outside: ["0", "0.5", "3600.5", "3601"],
    inside: ["1", "1.5", "3600"], argv: (f) => ["prices", "SOL/USDC", "--fixture", f.quotes, "--iterations", "1"], run: prices },
  { command: "prices", flag: "--iterations", needs: WHOLE_FROM_ONE, outside: ["0", "1.5", TOO_MANY],
    inside: ["1", "9007199254740991"], argv: (f) => ["prices", "SOL/USDC", "--fixture", f.quotes], run: prices },
  { command: "launchlab", flag: "--watch", needs: "1..3600 seconds", outside: ["0", "0.5", "3600.5", "3601"],
    inside: ["1", "1.5", "3600"], argv: () => ["launchlab", POOL, "--fixture", POOL_FIXTURE, "--iterations", "1"], run: launchlab },
  { command: "launchlab", flag: "--iterations", needs: WHOLE_FROM_ONE, outside: ["0", "1.5", TOO_MANY],
    inside: ["1", "9007199254740991"], argv: () => ["launchlab", POOL, "--fixture", POOL_FIXTURE], run: launchlab },
  { command: "sentiment", flag: "--min-followers", needs: "a whole number of followers", outside: ["0.5", TOO_MANY],
    inside: ["0", "50", "9007199254740991"], argv: (f) => ["sentiment", f.posts], run: sentiment },
  { command: "sentiment", flag: "--since", needs: "a Unix time in whole seconds",
    outside: ["100.5", String(LAST_UNIX_SECOND + 1), String(NOW)], // NOW is in milliseconds
    inside: ["0", "100", String(NOW / 1000), String(LAST_UNIX_SECOND)], argv: (f) => ["sentiment", f.posts], run: sentiment },
  { command: "resolve", flag: "--max-age", needs: "a number of seconds of at least 0", outside: [],
    inside: ["0", "0.5", "3600"], argv: (f) => ["resolve", "USDC", "--cache", f.cache], run: resolve },
  { command: "label status", flag: "--target", needs: WHOLE_FROM_ONE, outside: ["0", "200.5", TOO_MANY],
    inside: ["1", "200", "9007199254740991"], argv: (f) => ["label", "status", "--file", f.labels], run: label },
  { command: "label cost", flag: "--target", needs: WHOLE_FROM_ONE, outside: ["0", "200.5", TOO_MANY],
    inside: ["1", "200", "9007199254740991"], argv: (f) => ["label", "cost", "--file", f.labels], run: label },
];

/** Never one plain decimal, although Number() reads many of these as a finite value. */
const NOT_A_DECIMAL = ["", " ", "x", "NaN", "Infinity", "-Infinity", "-1", "-0", "+5", "1e3", "0x10", "0b1", "1_000", "5,000",
  "10%", "50bps", "5s", "5O0", "2026-12-01", " 200", "200 ", "200\n", "5.", ".5", "1.2.3", "\u0662\u0660\u0660", "9".repeat(400), "--json"];

test("the reported invalid values exit 2, name the flag, make no request and write nothing", (t) => {
  const files = setup(t);
  const before = files.files();
  const live = ["--rpc", RPC];
  const reported: Array<[argv: string[], refusal: string]> = [
    [["liqalert", MINT, "--state", files.state, "--min-drop-bps", "10%"], "liqalert: --min-drop-bps needs a number of bps within 0..10000"],
    // With no --state the default file would be created in the working directory.
    [["liqalert", MINT, "--min-drop-bps", "10%"], "liqalert: --min-drop-bps needs a number of bps within 0..10000"],
    [["prices", "SOL/USDC", ...live, "--alert-bps", "50bps"], "prices: --alert-bps needs a number of bps above 0"],
    [["prices", "SOL/USDC", ...live, "--watch", "5s"], "prices: --watch needs 1..3600 seconds"],
    [["prices", "SOL/USDC", ...live, "--iterations", "x"], "prices: --iterations needs a whole number of at least 1"],
    [["launchlab", POOL, ...live, "--iterations", "x"], "launchlab: --iterations needs a whole number of at least 1"],
    [["launchlab", POOL, ...live, "--watch", "5s"], "launchlab: --watch needs 1..3600 seconds"],
    [["sentiment", files.posts, "--since", "2026-12-01"], "sentiment: --since needs a Unix time in whole seconds"],
    [["sentiment", files.posts, "--min-followers", "1k"], "sentiment: --min-followers needs a whole number of followers"],
    [["resolve", "USDC", "--cache", files.cache, "--max-age", "1h"], "resolve: --max-age needs a number of seconds of at least 0"],
    [["label", "status", "--file", files.labels, "--target", "5O0"], "label status: --target needs a whole number of at least 1"],
    [["label", "cost", "--file", files.labels, "--target", "5O0"], "label cost: --target needs a whole number of at least 1"],
  ];
  for (const [argv, refusal] of reported) {
    const result = cli(files, argv);
    // The whole of stderr is compared, so a request would show as an extra NETWORK line.
    assert.deepEqual([result.status, result.stdout, result.stderr], [2, "", refusal + "\n"], argv.join(" "));
    assert.deepEqual(files.files(), before, argv.join(" "));
  }
});

test("the same live commands do send a request once the value is valid", (t) => {
  const files = setup(t);
  for (const [argv, host] of [
    [["liqalert", MINT, "--state", files.state, "--min-drop-bps", "1000"], "https://api.dexscreener.com/"],
    [["prices", "SOL/USDC", "--rpc", RPC, "--alert-bps", "50"], RPC],
    [["launchlab", POOL, "--rpc", RPC, "--iterations", "1"], RPC],
    [["resolve", "USDC", "--cache", files.cache, "--max-age", "0"], "https://api.backpack.exchange/"],
  ] as const) {
    assert.ok(cli(files, [...argv]).stderr.includes("NETWORK " + host), argv.join(" "));
  }
});

for (const { command, flag, needs, outside, inside, argv, run } of CASES) {
  test(command + " " + flag + " takes one plain decimal in its range and refuses everything else", async (t) => {
    const files = setup(t);
    const before = files.files();
    const base = argv(files);
    const refusal = { code: 2, stdout: "", stderr: command + ": " + flag + " needs " + needs + "\n", requests: [] };
    for (const text of [...NOT_A_DECIMAL, ...outside]) {
      assert.deepEqual(await call(t, run(files), [...base, flag, text]), refusal, JSON.stringify(text));
      // The value counts wherever the flag stands, not only at the end.
      assert.deepEqual(await call(t, run(files), [base[0]!, base[1]!, flag, text, ...base.slice(2)]), refusal, JSON.stringify(text));
    }
    assert.deepEqual(await call(t, run(files), [...base, flag]), refusal, "a missing value");
    const repeated = { ...refusal, stderr: command + ": " + flag + " was given more than once\n" };
    assert.deepEqual(await call(t, run(files), [...base, flag, inside[0]!, flag, "10%"]), repeated);
    assert.deepEqual(await call(t, run(files), [...base, flag, inside[0]!, flag, inside[0]!]), repeated);
    assert.deepEqual(files.files(), before);

    t.mock.timers.enable({ apis: ["Date"], now: NOW });
    for (const text of inside) {
      const result = await call(t, run(files), [...base, flag, text]);
      assert.deepEqual([result.code, result.stderr, result.requests], [0, "", []], text);
      assert.notEqual(result.stdout, "", text);
    }
  });
}

test("liqalert alerts at the given threshold, and at 3000 bps only when no threshold is given", async (t) => {
  const files = setup(t);
  const baseline = readFileSync(files.state, "utf8");
  const alerts = async (usd: number, flags: string[]) => {
    writeFileSync(files.state, baseline);
    files.write("pairs.json", pairs(usd));
    const { code, stdout } = await call(t, liqalert(), ["liqalert", MINT, "--state", files.state, "--fixture", files.pairs, ...flags]);
    assert.equal(code, 0);
    assert.match(stdout, /^(?:no )?alert: /);
    return stdout.startsWith("alert: ");
  };
  // The stored baseline is 100 USD, so a reading of 85 is a drop of 1500 bps.
  assert.equal(await alerts(85, ["--min-drop-bps", "1000"]), true);
  assert.equal(await alerts(85, ["--min-drop-bps", "1500"]), true);
  assert.equal(await alerts(85, ["--min-drop-bps", "1501"]), false);
  assert.equal(await alerts(85, []), false);
  // 0 is the lowest threshold and not a request for the default.
  assert.equal(await alerts(99, ["--min-drop-bps", "0"]), true);
  assert.equal(await alerts(1, ["--min-drop-bps", "10000"]), false);
  assert.equal(await alerts(0, ["--min-drop-bps", "10000"]), true);
  for (const flags of [[], ["--min-drop-bps", "3000"]]) {
    assert.equal(await alerts(70, flags), true);
    assert.equal(await alerts(70.01, flags), false);
  }
});

test("liqalert refuses a bad threshold before it touches an unreadable state file", (t) => {
  const files = setup(t);
  writeFileSync(files.state, "{ torn");
  const before = files.files();
  const result = cli(files, ["liqalert", MINT, "--state", files.state, "--fixture", files.pairs, "--recover-baseline", "--min-drop-bps", "10%"]);
  assert.deepEqual([result.status, result.stdout, result.stderr],
    [2, "", "liqalert: --min-drop-bps needs a number of bps within 0..10000\n"]);
  assert.deepEqual(files.files(), before);
});

test("prices honours a fractional --alert-bps and the given --iterations", async (t) => {
  const files = setup(t);
  // The two synthetic quotes are 100 bps apart.
  const line = async (...flags: string[]) => {
    const { code, stdout } = await call(t, prices(), ["prices", "SOL/USDC", "--fixture", files.quotes, ...flags]);
    assert.equal(code, 0);
    return stdout.trimEnd().split("\n").at(-1)!;
  };
  assert.match(await line("--alert-bps", "99.5"), /^SIGNAL /);
  assert.match(await line("--alert-bps", "100.5"), /^no signal: /);
  assert.match(await line(), /^spread 100\.0 bps/);
  assert.match(await line("--watch", "3600", "--iterations", "1", "--alert-bps", "99.5"), /^poll 1: spread 100\.0 bps SIGNAL /);
});

test("sentiment counts the posts that its two limits keep, and 0 keeps them all", async (t) => {
  const files = setup(t);
  // Followers 0, 50 and 100, at 0, 100 and 200 seconds.
  const kept = async (...flags: string[]) => {
    const { code, stdout } = await call(t, sentiment(files), ["sentiment", files.posts, ...flags]);
    assert.equal(code, 0);
    return Number(/^posts (\d+) /.exec(stdout)?.[1]);
  };
  assert.equal(await kept(), 3);
  assert.equal(await kept("--min-followers", "0", "--since", "0"), 3);
  assert.equal(await kept("--min-followers", "50"), 2);
  assert.equal(await kept("--min-followers", "51"), 1);
  assert.equal(await kept("--since", "100"), 2);
  assert.equal(await kept("--since", "101"), 1);
  assert.equal(await kept("--min-followers", "51", "--since", "201"), 0);
});

test("label status and label cost use the given target, or 200 when there is none", async (t) => {
  const files = setup(t);
  // Three labels, one minute apart.
  const report = async (sub: string, ...flags: string[]) => {
    const { code, stdout } = await call(t, label(), ["label", sub, "--file", files.labels, ...flags]);
    assert.equal(code, 0);
    return stdout;
  };
  for (const [flags, target, remaining] of [[[], 200, 197], [["--target", "200"], 200, 197], [["--target", "500"], 500, 497],
    [["--target", "1"], 1, 0]] as const) {
    assert.ok((await report("status", ...flags)).includes("labelled  3 of " + target + " (" + remaining + " to go)"), String(flags));
    assert.ok((await report("cost", ...flags)).includes("remaining   " + remaining + " labels"), String(flags));
  }
});

test("resolve --max-age 0 never serves a cache entry of positive age", async (t) => {
  const files = setup(t);
  const source = async (ageMs: number, ...flags: string[]) => {
    files.write("cache.json", { fetchedAt: new Date(NOW - ageMs).toISOString(), assets: ASSETS });
    const { code, stdout, requests } = await call(t, resolve(), ["resolve", "USDC", "--cache", files.cache, ...flags]);
    assert.equal(code, 0);
    assert.equal(requests.length, stdout.includes("live (") ? 1 : 0, "the printed source is the source that was read");
    return requests.length === 0 ? "cache" : "live";
  };
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  for (const ageMs of [1, 499, 500, 1_000, 3_599_000, 3_600_000]) {
    assert.equal(await source(ageMs, "--max-age", "0"), "live", ageMs + " ms old");
  }
  // The documented limit, the default and a short limit each hold to the millisecond.
  for (const [limitMs, flags] of [[3_600_000, ["--max-age", "3600"]], [3_600_000, []], [500, ["--max-age", "0.5"]], [0, ["--max-age", "0"]]] as const) {
    assert.equal(await source(limitMs, ...flags), "cache", String(flags));
    assert.equal(await source(limitMs + 1, ...flags), "live", String(flags));
  }
});

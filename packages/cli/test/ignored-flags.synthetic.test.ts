import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { parseSeries } from "../src/basis.js";
import { USAGE } from "../src/legacy-args.js";
import { spawnCli } from "./cli-invoke.js";
import { runSeriesWatch } from "./fixtures/series-watch.synthetic.js";

// Synthetic data only. Each command is the real CLI in its own process, and every request is answered inside it.
const PAIR = "SOL/USDC";
const MINT = "A".repeat(32);
const OTHER = "B".repeat(32);
const DEFAULT_STATE = ".bark-watch.json";

const pair = (venue: string, id: string, fields: object) => ({ synthetic: true, chainId: "solana", dexId: venue,
  pairAddress: "synthetic-" + id, baseToken: { address: MINT }, quoteToken: { address: OTHER }, ...fields });
const PAIRS = { synthetic: true, pairs: [
  pair("orca", "1", { priceUsd: "0.2", liquidity: { usd: 300 }, volume: { h24: 30 } }),
  pair("raydium", "2", { priceUsd: "0.1", liquidity: { usd: 100 }, volume: { h24: 0 } }),
  // Publishes neither figure, so the raydium totals are floors.
  pair("raydium", "3", {}),
  pair("meteora", "4", { liquidity: { usd: 0 }, volume: { h24: 0 } }),
  pair("pumpfun", "5", {}),
  // Another chain: rejected, and reported as such.
  pair("orca", "6", { chainId: "synthetic-chain", priceUsd: "9", liquidity: { usd: 9 } }),
] };
const REJECTED = "venues: rejected pair rows 1 (scope or identity); report is incomplete\n";
const RESOLVED = "resolved BONK -> " + MINT + "\n";

/** Preloaded into the CLI process: names each request on stderr, then answers it. */
const NETWORK = "data:text/javascript," + encodeURIComponent("globalThis.fetch = async (input) => {" +
  " process.stderr.write('NETWORK ' + new URL(input).host + '\\n'); return Response.json(" + JSON.stringify(PAIRS) + "); };");

function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "bark-ignored-flags-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const write = (name: string, value: unknown) => writeFileSync(join(dir, name), JSON.stringify(value));
  write("pairs.json", PAIRS);
  write("liquid.json", { synthetic: true, pairs: [pair("orca", "1", { liquidity: { usd: 300 } })] });
  write("assets.json", [{ symbol: "BONK", tokens: [{ blockchain: "Solana", contractAddress: MINT }] }]);
  return {
    dir,
    write,
    /** Every file with its bytes, so a lock, a new file or a rewrite shows up as a difference. */
    files: () => Object.fromEntries(readdirSync(dir).sort().map((name) => [name, readFileSync(join(dir, name), "utf8")])),
    run: (...argv: string[]) => {
      const result = spawnCli(argv, { env: {}, cwd: dir, execArgv: ["--import", NETWORK] });
      assert.ifError(result.error);
      return { code: result.status, stdout: result.stdout, stderr: result.stderr };
    },
  };
}

/** The whole of stderr is compared: a request adds a NETWORK line, and a file read fails on `absent`. */
function refuses(t: TestContext, cases: readonly (readonly [argv: readonly string[], message: string])[], state?: object) {
  const { files, run, write } = setup(t);
  if (state !== undefined) write(DEFAULT_STATE, state);
  const before = files();
  for (const [argv, message] of cases) {
    assert.deepEqual(run(...argv), { code: 2, stdout: "", stderr: message + "\n" }, argv.join(" "));
    assert.deepEqual(files(), before, argv.join(" "));
  }
}

test("basis refuses --watch, --out and --json where it would ignore them", (t) => {
  const chain = "basis: --watch needs --chain";
  const json = "basis: --watch cannot be used with --json";
  const out = "basis: --out needs --watch";
  refuses(t, [
    [["basis", PAIR, "--watch", "10"], chain],
    [["basis", PAIR, "--watch"], chain],
    [["basis", PAIR, "--out", "out.jsonl"], out],
    [["basis", PAIR, "--chain", "--out", "out.jsonl"], out],
    [["basis", PAIR, "--chain", "--watch", "10", "--json"], json],
    // The legacy parser reads --json as the value of --watch here.
    [["basis", PAIR, "--chain", "--watch", "--json"], json],
    [["basis", PAIR, "--json", "--chain", "--out", "out.jsonl", "--watch"], json],
  ]);
});

test("basis refuses those flags before it opens a file or resolves a symbol", (t) => {
  refuses(t, [
    [["basis", "BONK", "--venues", "--watch", "10"], "basis: --watch needs --chain"],
    [["basis", "BONK", "--venues", "--assets", "absent", "--out", "out.jsonl"], "basis: --out needs --watch"],
    [["basis", MINT, "--venues-file", "absent", "--out", "out.jsonl"], "basis: --out needs --watch"],
    [["basis", "--summary", "absent", "--watch", "10"], "basis: --watch needs --chain"],
    [["basis", "--summary", "absent", "--out", "out.jsonl"], "basis: --out needs --watch"],
  ]);
});

test("bare basis --watch samples for the 60 seconds in the help", (t) => {
  const { dir } = setup(t);
  const file = join(dir, "series.synthetic.jsonl");
  const named = /basis <pair> .*--watch (\d+)/.exec(USAGE)?.[1];
  assert.equal(named, "60");
  // More answers than 60 seconds need, so the clock ends the run and not the script.
  const answers = (answer: object) => Array.from({ length: 20 }, () => answer);
  const watch = (...flags: string[]) => {
    rmSync(file, { force: true });
    const stdout = runSeriesWatch(["basis", PAIR, ...flags], {
      "https://api.backpack.exchange/api/v1/ticker": answers({ symbol: "SOL_USDC", lastPrice: "75" }),
      "https://lite-api.jup.ag/swap/v1/quote": answers({ inAmount: "1000000000", outAmount: "75000000" }),
    });
    assert.equal(existsSync(file), true, flags.join(" "));
    const at = parseSeries(readFileSync(file, "utf8")).samples.map((sample) => Date.parse(sample.at));
    return { stdout, samples: at.length, seconds: (at.at(-1)! - at[0]!) / 1000 };
  };
  const explicit = watch("--chain", "--watch", named, "--out", file);
  assert.deepEqual([explicit.samples, explicit.seconds], [13, 60]);
  for (const flags of [["--chain", "--watch", "--out", file], ["--chain", "--out", file, "--watch"], ["--watch", "--chain", "--out", file]]) {
    assert.deepEqual(watch(...flags), explicit, flags.join(" "));
  }
  // A given duration still wins over the default.
  const short = watch("--chain", "--watch", "10", "--out", file);
  assert.deepEqual([short.samples, short.seconds], [3, 10]);
});

test("basis --venues-file --json prints one document and keeps unknown totals apart from zero", (t) => {
  const { files, run } = setup(t);
  const before = files();
  const expected = {
    mint: MINT,
    venues: [
      { venue: "orca", pairs: 1, liquidityUsd: 300, volume24hUsd: 30, liquidityUnknownPairs: 0, volume24hUnknownPairs: 0 },
      { venue: "raydium", pairs: 2, liquidityUsd: 100, volume24hUsd: 0, liquidityUnknownPairs: 1, volume24hUnknownPairs: 1 },
      { venue: "meteora", pairs: 1, liquidityUsd: 0, volume24hUsd: 0, liquidityUnknownPairs: 0, volume24hUnknownPairs: 0 },
      { venue: "pumpfun", pairs: 1, liquidityUsd: null, volume24hUsd: null, liquidityUnknownPairs: 1, volume24hUnknownPairs: 1 },
    ],
    spread: { low: 0.1, high: 0.2, lowVenue: "raydium", highVenue: "orca", ratio: 2 },
    pairs: 5,
    unpriced: 3,
    rejectedPairs: 1,
  };
  for (const [argv, stderr] of [
    [[MINT, "--venues-file", "pairs.json"], REJECTED],
    [["BONK", "--venues-file", "pairs.json", "--assets", "assets.json"], RESOLVED + REJECTED],
    [["BONK", "--venues", "--assets", "assets.json"], RESOLVED + "NETWORK api.dexscreener.com\n" + REJECTED],
    [["--venues", MINT], "NETWORK api.dexscreener.com\n" + REJECTED],
  ] as const) {
    const result = run("basis", ...argv, "--json");
    assert.deepEqual([result.code, result.stderr], [0, stderr], argv.join(" "));
    const { capturedAt, ...document } = JSON.parse(result.stdout) as { capturedAt: string };
    assert.deepEqual(document, expected, argv.join(" "));
    assert.equal(new Date(capturedAt).toISOString(), capturedAt);
  }
  assert.deepEqual(files(), before);
});

test("basis --venues without --json keeps the resolved note and the table on stdout", (t) => {
  const { run } = setup(t);
  const { code, stdout, stderr } = run("basis", "BONK", "--venues-file", "pairs.json", "--assets", "assets.json");
  assert.deepEqual([code, stderr], [0, REJECTED]);
  assert.ok(stdout.startsWith(RESOLVED + "venues " + MINT + "\n\n  venue "), stdout);
  assert.match(stdout, /^ {2}pumpfun +1 +unknown +unknown$/m);
  assert.match(stdout, /^ {2}coverage {2}5 pair\(s\), 3 without a price$/m);
});

test("basis --venues --json leaves stdout empty when no pair is accepted", (t) => {
  const { run, write } = setup(t);
  write("none.json", { synthetic: true, pairs: [] });
  assert.deepEqual(run("basis", MINT, "--venues-file", "none.json", "--json"),
    { code: 1, stdout: "", stderr: "venues: no pairs for " + MINT + "\n" });
});

const MISSING: readonly (readonly [flag: string, flags: string[]])[] = [
  ["--state", ["--fixture", "liquid.json", "--state"]],
  ["--state", ["--state", "", "--fixture", "liquid.json"]],
  ["--state", ["--state", "--fixture", "liquid.json"]],
  ["--fixture", ["--state", "absent", "--fixture"]],
  ["--fixture", ["--fixture", " ", "--state", "absent"]],
  ["--fixture", ["--fixture", "--json"]],
];

test("liqalert refuses --state and --fixture without a value", (t) => {
  const cases = MISSING.map(([flag, flags]) =>
    [["liqalert", MINT, ...flags], "liqalert: " + flag + " needs a value"] as const);
  // The default state file is the one a bare --state used to rewrite.
  refuses(t, cases, { [MINT]: { usd: 900, observedAt: 1, peakUsd: 900 } });
  refuses(t, cases);
});

test("liqalert keeps the refusal text of --recover-baseline", (t) => {
  refuses(t, [...MISSING, ["--min-drop-bps", ["--state", "absent", "--min-drop-bps"]] as const].map(([flag, flags]) =>
    [["liqalert", MINT, "--recover-baseline", ...flags], "liqalert: " + flag + " needs a value before recovering a baseline"] as const));
});

test("liqalert still takes a valid --state and --fixture, and uses its defaults without them", (t) => {
  const { dir, files, run, write } = setup(t);
  const quiet = "no alert: " + MINT + " at $300\n";
  assert.deepEqual(run("liqalert", MINT, "--state", "state.json", "--fixture", "liquid.json"), { code: 0, stdout: quiet, stderr: "" });
  assert.equal(JSON.parse(files()["state.json"]!)[MINT].usd, 300);
  assert.equal(existsSync(join(dir, DEFAULT_STATE)), false);

  write("liquid.json", { synthetic: true, pairs: [pair("orca", "1", { liquidity: { usd: 30 } })] });
  const fallen = run("liqalert", MINT, "--state", "state.json", "--fixture", "liquid.json");
  assert.deepEqual([fallen.code, fallen.stderr], [0, ""]);
  assert.match(fallen.stdout, /^alert: .*liquidity fell/);

  assert.deepEqual(run("liqalert", MINT, "--fixture", "liquid.json"),
    { code: 0, stdout: "no alert: " + MINT + " at $30\n", stderr: "" });
  assert.equal(JSON.parse(files()[DEFAULT_STATE]!)[MINT].usd, 30);
  assert.match(run("liqalert", MINT).stderr, /^NETWORK api\.dexscreener\.com\n/);
});

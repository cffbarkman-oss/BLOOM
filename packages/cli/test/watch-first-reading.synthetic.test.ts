import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  decodeRaydiumLaunchPool, graduationSignal, graduationState, launchProgress, spreadAlert, summarizeQuotes,
} from "@bark/venues";
import { spawnCli } from "./cli-invoke.js";
import type { Answer, Run, Scenario } from "./fixtures/watch-runs.synthetic.js";

// Synthetic data only: made-up prices and pool balances, no network and no real waiting.
const POOL = "114cttHr3d3LTZJhMFxmta14tXRtAyhC4e3i6ZJz17E";
const SECONDS = 7;
const RECORDED_POOL = Buffer.from((JSON.parse(readFileSync(
  new URL("../../../venues/test/fixtures/raydium-launchlab-pool.json", import.meta.url), "utf8",
)) as { dataBase64: string }).dataBase64, "base64");

function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state / 2 ** 32;
  };
}

/** Runs every scenario through the real CLI entry in one child process, with a fake clock for the watch interval. */
function runAll(scenarios: Scenario[]): Run[] {
  const result = spawnSync(process.execPath, [fileURLToPath(new URL("./fixtures/watch-runs.synthetic.js", import.meta.url))], {
    encoding: "utf8", env: {}, timeout: 60_000, maxBuffer: 16 * 1024 * 1024,
    input: JSON.stringify({ intervalMs: SECONDS * 1_000, scenarios }),
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  const runs = JSON.parse(result.stdout) as Run[];
  assert.equal(runs.length, scenarios.length);
  return runs;
}

/** N readings with one wait between each pair: none before the first and none after the last. */
function spaced(readings: number, reading: string[]): string[] {
  return Array.from({ length: readings }, (_, poll) => poll === 0 ? reading : ["wait", ...reading]).flat();
}

function pool(realQuote: bigint): Buffer {
  const bytes = Buffer.from(RECORDED_POOL);
  bytes.writeBigUInt64LE(1_000_000n, 69); // synthetic fundraising target
  bytes.writeBigUInt64LE(realQuote, 61); // synthetic amount raised
  return bytes;
}

/** The percentage a line must print, read from the digits of the ppm value. 994117 gives 99.411%: the last 7 is cut. */
function cutPercent(ppm: number): string {
  const digits = String(ppm).padStart(5, "0");
  return `${digits.slice(0, -4)}.${digits.slice(-4, -1)}%`;
}

/** What each poll must print, written without the command's loop. */
function launchlabLines(pools: Buffer[]): string[] {
  const states = pools.map((bytes) => graduationState(launchProgress(decodeRaydiumLaunchPool(bytes))));
  return pools.map((bytes, poll) => {
    const progress = launchProgress(decodeRaydiumLaunchPool(bytes));
    const signal = graduationSignal(states[poll - 1] ?? null, states[poll]!, progress);
    return `poll ${poll + 1}: ${states[poll]}, ${cutPercent(progress.progressPpm)}` +
      (signal.fire ? ` SIGNAL ${signal.text}\n` : ` (no new signal: ${signal.reason})\n`);
  });
}

type Quotes = Array<{ venue: "raydium-amm-v4" | "orca-whirlpool"; pool: string; price: number }>;

function pricesLines(readings: Quotes[], alertBps: number): string[] {
  return readings.map((quotes, poll) => {
    const before = poll > 0 && spreadAlert(readings[poll - 1]!, alertBps, false).above;
    const alert = spreadAlert(quotes, alertBps, before);
    return `poll ${poll + 1}: spread ${summarizeQuotes(quotes).spreadBps.toFixed(1)} bps` +
      (alert.fire ? ` SIGNAL ${alert.text}\n` : ` (no new signal: ${alert.reason})\n`);
  });
}

const launchlab = (...flags: string[]) => ["launchlab", POOL, "--rpc", "https://synthetic.invalid", "--watch", String(SECONDS), ...flags];

const prices = (path: string, ...flags: string[]) => ["prices", "SOL/USDC", "--fixture", path, "--watch", String(SECONDS), ...flags];
const account = (bytes: Buffer): Answer => ({ data: bytes.toString("base64") });

function withQuotesFile(use: (path: string) => void): void {
  const directory = mkdtempSync(join(tmpdir(), "bark-watch-first-"));
  try {
    use(join(directory, "quotes.json"));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test("launchlab --watch reads at once, then waits between readings, with every reading and signal kept", () => {
  const next = random(20_261_226);
  const cases = Array.from({ length: 60 }, () => ({
    // The command opens with one read of the pool, which is poll 1; each later poll reads the pool again.
    pools: Array.from({ length: 1 + Math.floor(next() * 5) }, () => pool(BigInt(970_000 + Math.floor(next() * 45_000)))),
  }));
  const runs = runAll(cases.map(({ pools }) => ({
    argv: launchlab("--iterations", String(pools.length)), answers: pools.map(account),
  })));
  runs.forEach((result, index) => {
    const { pools } = cases[index]!;
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(result.lines, launchlabLines(pools));
    assert.deepEqual(result.log, spaced(pools.length, ["request", "line"]));
  });
  const lines = runs.flatMap((result) => result.lines);
  assert.ok(lines.some((line) => line.includes("SIGNAL")) && lines.some((line) => line.includes("no new signal")));
});

test("launchlab prints the alert's percentage, and 100.000% only once the target is met", () => {
  // The synthetic target is 1,000,000 units, so the amount raised is also the uncapped ppm value.
  const cases = [
    { raised: 994_117n, percent: "99.411%", ppm: 994_117, bps: 9_941, state: "imminent" },
    { raised: 999_999n, percent: "99.999%", ppm: 999_999, bps: 9_999, state: "imminent" },
    { raised: 1_000_000n, percent: "100.000%", ppm: 1_000_000, bps: 10_000, state: "eligible" },
    { raised: 1_000_001n, percent: "100.000%", ppm: 1_000_000, bps: 10_000, state: "eligible" },
  ];
  const once = ["launchlab", POOL, "--rpc", "https://synthetic.invalid"];
  const runs = runAll(cases.flatMap(({ raised }) => [launchlab("--iterations", "1"), once, [...once, "--json"]]
    .map((argv) => ({ argv, answers: [account(pool(raised))] }))));
  cases.forEach(({ raised, percent, ppm, bps, state }, index) => {
    const [watched, single, json] = runs.slice(index * 3, index * 3 + 3).map((result) => {
      assert.equal(result.code, 0, result.stderr);
      return result.lines;
    });
    const alert = `funding ${percent} (${ppm} ppm) - ${raised} of 1000000 lamports`;
    assert.deepEqual(watched, [`poll 1: ${state}, ${percent} SIGNAL ${alert}\n`]);
    assert.equal(single![1], `progress   ${percent} (${ppm} ppm, ${bps} bps)\n`);
    assert.equal(single!.at(-1), `signal     ${alert}\n`);
    const view = JSON.parse(json!.join("")) as Record<string, unknown> & { signal: { text: string } };
    assert.deepEqual([view["progressPpm"], view["progressBps"], view["state"], view["eligible"], view.signal.text],
      [ppm, bps, state, state === "eligible", alert]);
  });
});

test("prices --watch reads at once, then waits between readings, with every reading and signal kept", () => {
  withQuotesFile((path) => {
    const next = random(33);
    // Prices move during each wait, so a reading taken at the wrong moment prints the wrong spread.
    const cases = Array.from({ length: 60 }, () => Array.from({ length: 1 + Math.floor(next() * 5) }, (): Quotes => [
      { venue: "raydium-amm-v4", pool: "synthetic-1", price: 100 },
      { venue: "orca-whirlpool", pool: "synthetic-2", price: 100 + next() },
    ]));
    const runs = runAll(cases.map((readings) => ({
      argv: prices(path, "--alert-bps", "50", "--iterations", String(readings.length)), quotes: { path, readings },
    })));
    runs.forEach((result, index) => {
      const readings = cases[index]!;
      assert.equal(result.code, 0, result.stderr);
      assert.deepEqual(result.lines, pricesLines(readings, 50));
      assert.deepEqual(result.log, spaced(readings.length, ["line"]));
    });
    const lines = runs.flatMap((result) => result.lines);
    for (const kind of ["SIGNAL", "still above threshold", "below"]) assert.ok(lines.some((line) => line.includes(kind)), kind);
  });
});

test("without --iterations the number of readings stays 60 for launchlab and 12 for prices", () => {
  withQuotesFile((path) => {
    const quotes: Quotes = [
      { venue: "raydium-amm-v4", pool: "synthetic-1", price: 100 }, { venue: "orca-whirlpool", pool: "synthetic-2", price: 101 },
    ];
    const [watched, priced] = runAll([
      { argv: launchlab(), answers: [account(pool(1n))] },
      { argv: prices(path), quotes: { path, readings: [quotes] } },
    ]);
    assert.equal(watched!.code, 0, watched!.stderr);
    assert.deepEqual(watched!.log, spaced(60, ["request", "line"]));
    assert.equal(priced!.code, 0, priced!.stderr);
    assert.deepEqual(priced!.log, spaced(12, ["line"]));
  });
});

test("a failed reading still ends the watch with exit 1, at the reading that failed", () => {
  // Request 0 is the opening read and poll 1; request n is poll n + 1.
  const cases = (["down", "missing"] as const).flatMap((failure) => [0, 1, 3].map((failed) => ({ failure, failed })));
  const good = account(pool(1n));
  const runs = runAll(cases.map(({ failure, failed }) => ({
    argv: launchlab("--iterations", "4"), answers: [...Array.from({ length: failed }, () => good), failure, good],
  })));
  runs.forEach((result, index) => {
    const { failure, failed } = cases[index]!;
    assert.equal(result.code, 1);
    assert.match(result.stderr, failure === "down" ? /RPC error/ : /no account at/);
    assert.deepEqual(result.log, [...spaced(failed, ["request", "line"]), ...(failed > 0 ? ["wait"] : []), "request"]);
  });
});

test("launchlab --watch never exceeds a provider that allows one request per interval", () => {
  const good = account(pool(1n));
  const runs = runAll([1, 2, 4].map((readings) => ({
    argv: launchlab("--iterations", String(readings)), answers: [good], minGapMs: SECONDS * 1_000,
  })));
  runs.forEach((result, index) => {
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(result.log, spaced([1, 2, 4][index]!, ["request", "line"]));
  });
});

test("prices still refuses an interval above one hour with exit 2 before any reading", () => {
  const refused = spawnCli(["prices", "SOL/USDC", "--fixture", "synthetic-missing.json", "--watch", "3601"], { env: {} });
  assert.equal(refused.status, 2);
  assert.equal(refused.stdout, "");
  assert.match(refused.stderr, /^prices: --watch needs 1\.\.3600 seconds\n$/);
});

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { graduationDelivery } from "@bark/alerts";
import { decodeBase58 } from "@bark/solana";
import {
  decodeRaydiumLaunchPool, graduationSignal, graduationState, launchProgress, RAYDIUM_LAUNCHLAB_PROGRAM_ID, spreadAlert, summarizeQuotes,
} from "@bark/venues";
import { invokeCli, spawnCli } from "./cli-invoke.js";
import type { Answer, Run, Scenario } from "./fixtures/watch-runs.synthetic.js";

// Synthetic provider. Prices and balances are synthetic unless marked as recorded.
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

function pool(realQuote: bigint, status = 0): Buffer {
  const bytes = Buffer.from(RECORDED_POOL);
  bytes[17] = status;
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

test("LaunchLab keeps the reviewed privacy map evidence", async () => {
  const gate = await import(new URL("../../../../scripts/privacy-data-map.mjs", import.meta.url).href) as {
    storageSignals(path: string, source: string): string[];
  };
  const path = "packages/cli/src/commands/launchlab.ts";
  const source = readFileSync(new URL("../../src/commands/launchlab.ts", import.meta.url), "utf8");
  assert.deepEqual(gate.storageSignals(path, source), [
    'file-operation:runLaunchlab.fixture:readFileSync ( fixturePath , "utf8" )',
    "store-call:runLaunchlab.progress:launchProgress ( pool )",
    "store-call:runLaunchlab.state:graduationState ( progress )",
    "store-call:runLaunchlab:graduationState ( progress )",
    "store-call:runLaunchlab:launchProgress ( pool )",
  ]);
});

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

test("LaunchLab watch stops signalling at migration, including on restart", () => {
  const fixture = JSON.parse(readFileSync(
    new URL("../../../venues/test/fixtures/launchlab-devnet-layout-535460444.json", import.meta.url), "utf8",
  )) as { recordedAccounts: { id: string; dataHex: string }[] };
  const recorded = fixture.recordedAccounts.find(row => row.id === "launch_pool");
  assert.ok(recorded);
  const bytes = Buffer.from(recorded.dataHex, "hex");
  assert.equal(bytes[17], 2);
  const migrated = account(bytes);
  const before = Buffer.from(bytes);
  before[17] = 1; // Synthetic pre-migration reading of the same pool.
  const waiting = account(before);
  const once = ["launchlab", POOL, "--rpc", "https://synthetic.invalid"];
  const [watch, restart, single, json, pending, funding] = runAll([
    { argv: launchlab("--iterations", "3"), answers: [waiting, migrated, migrated] },
    { argv: launchlab("--iterations", "1"), answers: [migrated] },
    { argv: once, answers: [migrated] },
    { argv: [...once, "--json"], answers: [migrated] },
    { argv: once, answers: [waiting] },
    { argv: once, answers: [account(pool(1_000_000n))] },
  ]);
  for (const result of [watch, restart, single, json, pending, funding]) assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(watch.log, spaced(3, ["request", "line"]));
  assert.deepEqual(watch.lines, [
    "poll 1: eligible (waiting for migration), 99.999% SIGNAL funding 99.999% (999999 ppm) - 1999999 of 2000000 lamports\n",
    "poll 2: migrated, 99.999% (no new signal: already migrated)\n",
    "poll 3: migrated, 99.999% (no new signal: already migrated)\n",
  ]);
  assert.deepEqual(restart.lines, ["poll 1: migrated, 99.999% (no new signal: already migrated)\n"]);
  assert.equal(single.lines[2], "real       0.001999999 SOL of 0.002000000 SOL\n");
  assert.deepEqual(single.lines.slice(-2), ["state      migrated\n", "signal     none: already migrated\n"]);
  assert.doesNotMatch(single.lines.join(""), /not migrated|eligible|waiting/);
  const view = JSON.parse(json.lines.join(""));
  assert.deepEqual([view.status, view.state, view.eligible, view.signal],
    [2, "migrated", false, { fire: false, text: null, reason: "already migrated" }]);
  assert.equal(pending.lines.at(-2), "state      eligible (waiting for migration)\n");
  assert.equal(funding.lines.at(-2), "state      eligible\n");
});

test("LaunchLab refuses unknown and regressing statuses before output", () => {
  const invalid = account(pool(1_000_000n, 9));
  const waiting = account(pool(1_000_000n, 1));
  const migrated = account(pool(1_000_000n, 2));
  const runs = runAll([
    { argv: ["launchlab", POOL, "--rpc", "https://synthetic.invalid", "--json"], answers: [invalid] },
    { argv: launchlab("--iterations", "3"), answers: [migrated, invalid, waiting] },
    { argv: launchlab("--iterations", "3"), answers: [migrated, waiting, migrated] },
    { argv: launchlab("--iterations", "3"), answers: [waiting, account(pool(999_999n)), migrated] },
  ]);
  runs.forEach((result, index) => {
    assert.equal(result.code, 1);
    assert.match(result.stderr, index < 2 ? /pool status 9/ : /status regressed/);
    assert.equal(result.lines.length, index === 0 ? 0 : 1);
    if (index === 1 || index === 2) assert.doesNotMatch(result.lines.join(""), /SIGNAL|eligible/);
  });
});

test("LaunchLab skips a stale migration and signals the next eligible reading", async (t) => {
  const readings = [
    { slot: 23, bytes: pool(500_000n) },
    { slot: 22, bytes: pool(1_000_000n, 2) },
    { slot: 24, bytes: pool(1_000_000n, 1) },
  ];
  let requests = 0;
  const schedule = globalThis.setTimeout;
  t.mock.method(globalThis, "setTimeout", (callback: () => void, delay: number) => {
    if (delay === SECONDS * 1_000) return queueMicrotask(callback);
    return schedule(callback, delay);
  });
  t.mock.method(globalThis, "fetch", async (_input: unknown, init: RequestInit) => {
    const { id } = JSON.parse(String(init.body));
    const { slot, bytes } = readings[requests++]!;
    return Response.json({ synthetic: true, jsonrpc: "2.0", id, result: {
      context: { slot },
      value: { owner: RAYDIUM_LAUNCHLAB_PROGRAM_ID, data: [bytes.toString("base64"), "base64"],
        executable: false, lamports: 1, rentEpoch: 0, space: bytes.length },
    } });
  });
  const result = await invokeCli(launchlab("--iterations", "3"), { env: {} });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(requests, 3);
  assert.equal(result.stdout,
    "poll 1: open, 50.000% (no new signal: below the imminent band)\n" +
    "poll 2: stale reading, no new signal\n" +
    "poll 3: eligible (waiting for migration), 100.000% SIGNAL funding 100.000% (1000000 ppm) - 1000000 of 1000000 lamports\n");
});

test("LaunchLab shows USDC units and refuses quote changes", () => {
  const mint = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
  const bytes = pool(12_450_000_000n);
  bytes.writeBigUInt64LE(12_500_000_000n, 69);
  bytes[19] = 6;
  bytes.set(decodeBase58(mint), 237);
  const other = Buffer.from(bytes);
  other[237] ^= 1;
  other[17] = 2;
  const once = ["launchlab", POOL, "--rpc", "https://synthetic.invalid"];
  const [single, json, watch] = runAll([
    { argv: once, answers: [account(bytes)] },
    { argv: [...once, "--json"], answers: [account(bytes)] },
    { argv: launchlab("--iterations", "2"), answers: [account(bytes), account(other)] },
  ]);
  const alert = `funding 99.600% (996000 ppm) - 12450000000 of 12500000000 base units (mint ${mint})`;
  assert.equal(single.code, 0, single.stderr);
  assert.equal(json.code, 0, json.stderr);
  assert.equal(single.lines.at(-1), "signal     " + alert + "\n");
  assert.equal(JSON.parse(json.lines.join("")).signal.text, alert);
  assert.deepEqual(watch.lines, [`poll 1: imminent, 99.600% SIGNAL ${alert}\n`]);
  assert.equal(watch.code, 1);
  assert.match(watch.stderr, /pool identity changed/);
});

test("a migrated LaunchLab signal cannot reach delivery", () => {
  const decoded = decodeRaydiumLaunchPool(pool(1_000_000n, 2));
  const progress = launchProgress(decoded);
  const signal = graduationSignal(null, graduationState(progress), progress);
  const context = { pool: POOL, mint: decoded.baseMint, at: 123, channels: [] };
  assert.equal(graduationDelivery(signal, context), null);
  const inconsistent = { ...signal, fire: true, text: "synthetic" };
  assert.equal(graduationDelivery(inconsistent, context), null);
  let reads = 0;
  assert.equal(graduationDelivery({
    ...inconsistent,
    get state() { return ++reads === 1 ? "eligible" as const : "migrated" as const; },
  }, context)?.message, "LaunchLab eligible: synthetic (pool " + POOL.slice(0, 8) + "...)");
  assert.equal(reads, 1);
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

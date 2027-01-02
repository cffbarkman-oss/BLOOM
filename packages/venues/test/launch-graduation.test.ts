import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { NATIVE_SOL_MINT } from "@bark/solana";
import { graduationPercent, graduationSignal, graduationState, launchProgress } from "../src/launch-graduation.js";
import { decodeRaydiumLaunchPool, type RaydiumLaunchPool } from "../src/raydium-launchlab.js";

const SOL = { quoteMint: NATIVE_SOL_MINT, quoteDecimals: 9 };
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const TARGET_MET = "fund-raising target met; eligible for migration, not migrated";

/** A finalized devnet LaunchLab pool, exactly as recorded. */
function recordedPool(id: string): RaydiumLaunchPool {
  const fixture = JSON.parse(readFileSync(
    join(process.cwd(), "packages/venues/test/fixtures/launchlab-devnet-layout-535460444.json"), "utf8",
  )) as { recordedAccounts: { id: string; dataHex: string }[] };
  const rows = fixture.recordedAccounts.filter((row) => row.id === id);
  assert.equal(rows.length, 1, id);
  return decodeRaydiumLaunchPool(Uint8Array.from(Buffer.from(rows[0]!.dataHex, "hex")));
}

test("progress is measured against the fund-raising target, not a price", () => {
  const progress = launchProgress({ status: 0, realQuote: 1_968_421n, totalQuoteFundRaising: 85_000_000_000n });
  assert.equal(progress.progressBps, 0);
  assert.equal(progress.progressPpm, 23);
  assert.equal(progress.eligible, false);
  assert.equal(graduationState(progress), "open");
});

test("the imminent band and eligibility are distinct states", () => {
  const near = launchProgress({ ...SOL, status: 0, realQuote: 84_500_000_000n, totalQuoteFundRaising: 85_000_000_000n });
  assert.equal(near.eligible, false);
  assert.equal(graduationState(near), "imminent");
  const over = launchProgress({ status: 0, realQuote: 90_000_000_000n, totalQuoteFundRaising: 85_000_000_000n });
  assert.equal(over.eligible, true);
  assert.equal(over.progressBps, 10_000);
  assert.equal(graduationState(over), "eligible");
});

test("a zero target is refused rather than dividing by zero", () => {
  assert.throws(() => launchProgress({ status: 0, realQuote: 1n, totalQuoteFundRaising: 0n }), /target is zero/);
});

test("alerts fire on transitions, not on every poll", () => {
  const near = launchProgress({ ...SOL, status: 0, realQuote: 84_500_000_000n, totalQuoteFundRaising: 85_000_000_000n });
  const first = graduationSignal(null, "imminent", near);
  assert.equal(first.fire, true);
  assert.equal(first.text, "funding 99.411% (994117 ppm) - 84500000000 of 85000000000 lamports");
  assert.equal(graduationSignal("imminent", "imminent", near).fire, false);
  const done = launchProgress({ status: 0, realQuote: 85_000_000_000n, totalQuoteFundRaising: 85_000_000_000n });
  const escalated = graduationSignal("imminent", "eligible", done);
  assert.equal(escalated.fire, true);
  assert.equal(escalated.reason.includes("eligible for migration, not migrated"), true);
  assert.equal(graduationSignal("eligible", "eligible", done).fire, false);
  assert.equal(graduationSignal("eligible", "imminent", near).fire, false);
});

test("an open pool fires nothing, first sight or not", () => {
  const open = launchProgress({ status: 0, realQuote: 1_000_000n, totalQuoteFundRaising: 85_000_000_000n });
  assert.equal(graduationSignal(null, "open", open).fire, false);
  assert.equal(graduationSignal("open", "open", open).fire, false);
});

test("graduation observation text localizes exact raw lamports and distinguishes eligibility", () => {
  const progress = launchProgress({ ...SOL, status: 0, realQuote: 9007199254740993123456789n, totalQuoteFundRaising: 9007199254740993123456789n });
  const english = graduationSignal("imminent", "eligible", progress);
  const swedish = graduationSignal("imminent", "eligible", progress, "sv");
  assert.equal(english.text, "funding 100.000% (1000000 ppm) - 9007199254740993123456789 of 9007199254740993123456789 lamports");
  assert.equal(swedish.text, "finansiering 100,000 % (1000000 ppm) - 9007199254740993123456789 av 9007199254740993123456789 lamports");
  assert.equal(swedish.reason, "finansieringsmålet uppnått; berättigad till migrering, inte migrerad");
  assert.deepEqual({ ...swedish, text: english.text, reason: english.reason }, english);
  assert.equal(graduationSignal("eligible", "eligible", progress, "sv").fire, false);
});

test("USDC observations preserve raw amounts and the mint in both languages", () => {
  for (const quoteDecimals of [6, 9, undefined]) {
    const progress = launchProgress({
      status: 0, realQuote: 12_450_000_000n, totalQuoteFundRaising: 12_500_000_000n, quoteMint: USDC, quoteDecimals,
    });
    const state = graduationState(progress);
    assert.equal(state, "imminent");
    assert.equal(graduationSignal(null, state, progress).text,
      `funding 99.600% (996000 ppm) - 12450000000 of 12500000000 base units (mint ${USDC})`);
    assert.equal(graduationSignal(null, state, progress, "sv").text,
      `finansiering 99,600 % (996000 ppm) - 12450000000 av 12500000000 basenheter (mint ${USDC})`);
  }
});

test("missing or contradictory denomination evidence never implies lamports", () => {
  const amounts = { status: 0, realQuote: 99n, totalQuoteFundRaising: 100n };
  for (const pool of [amounts, { ...amounts, quoteDecimals: 9 }, { ...amounts, ...SOL, quoteDecimals: 6 },
    Object.assign(Object.create(SOL), amounts)]) {
    const progress = launchProgress(pool);
    assert.equal(graduationSignal(null, "imminent", progress).text,
      "funding 99.000% (990000 ppm) - 99 of 100 base units (mint unknown)");
    assert.equal(graduationSignal(null, "imminent", progress, "sv").text,
      "finansiering 99,000 % (990000 ppm) - 99 av 100 basenheter (okänd mint)");
  }
});

test("one unit below the target reads 99.999% in English and Swedish, never 100.000%", () => {
  for (const target of [1_000_000n, 85_000_000_000n, 9007199254740993123456789n]) {
    const progress = launchProgress({ ...SOL, status: 0, realQuote: target - 1n, totalQuoteFundRaising: target });
    assert.deepEqual([progress.progressPpm, progress.progressBps, progress.eligible], [999_999, 9_999, false]);
    const state = graduationState(progress);
    assert.equal(state, "imminent");
    assert.equal(graduationSignal(null, state, progress).text, `funding 99.999% (999999 ppm) - ${target - 1n} of ${target} lamports`);
    assert.equal(graduationSignal(null, state, progress, "sv").text, `finansiering 99,999 % (999999 ppm) - ${target - 1n} av ${target} lamports`);
  }
});

test("the exact target and an overshoot read 100.000% and are eligible", () => {
  const target = 85_000_000_000n;
  for (const realQuote of [target, target + 1n, target * 3n]) {
    const progress = launchProgress({ ...SOL, status: 0, realQuote, totalQuoteFundRaising: target });
    assert.deepEqual([progress.progressPpm, progress.progressBps, progress.eligible], [1_000_000, 10_000, true]);
    const state = graduationState(progress);
    assert.equal(state, "eligible");
    assert.equal(graduationSignal("imminent", state, progress).text, `funding 100.000% (1000000 ppm) - ${realQuote} of ${target} lamports`);
    assert.equal(graduationSignal("imminent", state, progress, "sv").text, `finansiering 100,000 % (1000000 ppm) - ${realQuote} av ${target} lamports`);
  }
});

test("the percentage is cut to three decimals for every ppm value", () => {
  assert.equal(graduationPercent(994_117), "99.411");
  assert.equal(graduationPercent(994_117, "sv"), "99,411");
  // The expected text comes from the digits of the whole number, with no division: 994117 is 99, 411 and a cut 7.
  const cut = (ppm: number, separator: string) => {
    const digits = String(ppm).padStart(5, "0");
    return digits.slice(0, -4) + separator + digits.slice(-4, -1);
  };
  const wrong: number[] = [];
  for (let ppm = 0; ppm <= 1_000_000; ppm += 1) {
    if (graduationPercent(ppm) !== cut(ppm, ".")) wrong.push(ppm);
    // Each Swedish call builds a formatter, so Swedish covers both ends and a sample in between.
    if ((ppm < 100 || ppm % 997 === 0 || ppm > 999_900) && graduationPercent(ppm, "sv") !== cut(ppm, ",")) wrong.push(ppm);
  }
  assert.deepEqual(wrong, []);
});

test("a ppm value that launchProgress cannot produce is refused, not printed", () => {
  for (const ppm of [Number.NaN, Number.POSITIVE_INFINITY, -1, 0.5, 999_999.9, 1_000_001]) {
    assert.throws(() => graduationPercent(ppm), RangeError, String(ppm));
    assert.throws(() => graduationPercent(ppm, "sv"), RangeError, String(ppm));
  }
});

test("the recorded pool one lamport short is migrated at 99.999%", () => {
  const pool = recordedPool("launch_pool");
  assert.deepEqual([pool.status, pool.realQuote, pool.totalQuoteFundRaising], [2, 1_999_999n, 2_000_000n]);
  const progress = launchProgress(pool);
  const state = graduationState(progress);
  assert.equal(state, "migrated");
  assert.deepEqual([progress.realQuote, progress.targetQuote, progress.progressBps, progress.progressPpm, progress.eligible, progress.migrated],
    [1_999_999n, 2_000_000n, 9_999, 999_999, false, true]);
  for (const previous of [null, "open", "imminent", "eligible", state] as const) {
    assert.deepEqual(graduationSignal(previous, state, progress), {
      fire: false, state: "migrated", text: null, reason: "already migrated",
    });
  }
  // An older caller might still pass the pre-migration band.
  assert.deepEqual(graduationSignal("imminent", "eligible", progress, "sv"), {
    fire: false, state: "migrated", text: null, reason: "redan migrerad",
  });
});

test("status 1 is eligible whatever the raise, and is not migrated", () => {
  for (const [realQuote, ppm] of [[0n, 0], [1_000_000n, 500_000], [1_999_999n, 999_999]] as const) {
    const progress = launchProgress({ status: 1, realQuote, totalQuoteFundRaising: 2_000_000n });
    assert.deepEqual([progress.eligible, progress.migrated, graduationState(progress)], [true, false, "eligible"], String(realQuote));
    // The measured raise is reported as it is: ending the curve does not lift it to the target.
    assert.equal(progress.progressPpm, ppm, String(realQuote));
    assert.equal(graduationSignal("imminent", "eligible", progress).reason, "waiting for migration", String(realQuote));
    assert.equal(graduationSignal(null, "eligible", progress, "sv").reason, "väntar på migrering");
    assert.deepEqual(graduationSignal("migrated", "eligible", progress), {
      fire: false, state: "migrated", text: null, reason: "stale reading after migration",
    });
  }
});

test("a funding pool below its target stays open or imminent on the amounts that are eligible once funding ends", () => {
  const cases = [
    { realQuote: 0n, state: "open" }, { realQuote: 1_979_999n, state: "open" },
    { realQuote: 1_980_000n, state: "imminent" }, { realQuote: 1_999_999n, state: "imminent" },
  ];
  for (const { realQuote, state } of cases) {
    const at = (status: number) => launchProgress({ status, realQuote, totalQuoteFundRaising: 2_000_000n });
    assert.deepEqual([at(0).eligible, at(0).migrated, graduationState(at(0))], [false, false, state], String(realQuote));
    assert.deepEqual([1, 2].map((status) => graduationState(at(status))), ["eligible", "migrated"], String(realQuote));
  }
  const trading = recordedPool("trade_pool");
  assert.deepEqual([trading.status, graduationState(launchProgress(trading))], [0, "open"]);
});

test("status distinguishes eligibility from migration at and above target", () => {
  for (const status of [0, 1, 2]) {
    for (const realQuote of [2_000_000n, 2_000_001n]) {
      const progress = launchProgress({ ...SOL, status, realQuote, totalQuoteFundRaising: 2_000_000n });
      assert.deepEqual(progress, {
        status, quote: { mint: NATIVE_SOL_MINT, decimals: 9 },
        realQuote, targetQuote: 2_000_000n, progressBps: 10_000, progressPpm: 1_000_000, eligible: status !== 2, migrated: status === 2,
      });
      const state = graduationState(progress);
      assert.equal(state, status === 2 ? "migrated" : "eligible");
      assert.deepEqual(graduationSignal("imminent", state, progress), status === 2 ? {
        fire: false, state: "migrated", text: null, reason: "already migrated",
      } : {
        fire: true, state: "eligible", text: `funding 100.000% (1000000 ppm) - ${realQuote} of 2000000 lamports`,
        reason: status === 1 ? "waiting for migration" : TARGET_MET,
      });
    }
  }
  const migrated = recordedPool("migrated_pool");
  assert.deepEqual([migrated.status, migrated.realQuote - migrated.totalQuoteFundRaising], [2, 1n]);
  const progress = launchProgress(migrated);
  assert.equal(graduationState(progress), "migrated");
  assert.deepEqual(graduationSignal(null, "migrated", progress), {
    fire: false, state: "migrated", text: null, reason: "already migrated",
  });
});

test("a watcher alerts once when a curve sells out short of its target, not again at migration", () => {
  let previous: ReturnType<typeof graduationState> | null = null;
  const fired = [[0, 1_970_000n], [0, 1_990_000n], [1, 1_999_999n], [1, 1_999_999n], [2, 1_999_999n]].map(([status, realQuote]) => {
    const progress = launchProgress({ status: Number(status), realQuote: BigInt(realQuote!), totalQuoteFundRaising: 2_000_000n });
    const state = graduationState(progress);
    const signal = graduationSignal(previous, state, progress);
    previous = state;
    return signal.fire ? state : null;
  });
  assert.deepEqual(fired, [null, "imminent", "eligible", null, null]);
});

test("a status that is missing or not 0, 1 or 2 is refused, whatever the amount says", () => {
  for (const status of [3, 9, 255, -1, 0.5, Number.NaN, "1", 1n, true, null, undefined]) {
    for (const realQuote of [0n, 1_999_999n, 2_000_000n, 2_000_001n]) {
      assert.throws(() => launchProgress({ status: status as number, realQuote, totalQuoteFundRaising: 2_000_000n }),
        { name: "Error", message: `pool status ${String(status)} is not 0, 1 or 2: graduation is unknown` });
    }
  }
});

test("inherited and malformed readings cannot supply a migration status", () => {
  const amounts = { realQuote: 1n, totalQuoteFundRaising: 1n };
  assert.throws(() => launchProgress(Object.assign(Object.create({ status: 2 }), amounts)), /graduation is unknown/);
  const valid = launchProgress({ ...amounts, status: 1 });
  const inherited = Object.assign(Object.create(valid), { status: 0 });
  assert.throws(() => graduationState(inherited), /missing graduation progress field: eligible/);
  assert.throws(() => graduationSignal(null, "eligible", inherited), /missing graduation progress field: eligible/);
  const invalid = { ...valid, status: 9 } as unknown as typeof valid;
  assert.throws(() => graduationState(invalid), /pool status 9/);
  assert.throws(() => graduationSignal(null, "eligible", invalid), /pool status 9/);
  assert.throws(() => graduationSignal(null, "migrated", valid), /disagrees/);
  assert.throws(() => launchProgress({ ...amounts, status: 0, realQuote: -1n }), /invalid fund-raising/);
});

test("each pool field is read once, so one result cannot mix two readings", () => {
  const reads: string[] = [];
  const later = <T>(name: string, first: T, next: T): T => {
    reads.push(name);
    return reads.filter((read) => read === name).length === 1 ? first : next;
  };
  const progress = launchProgress({
    get quoteMint() { return later("quoteMint", USDC, NATIVE_SOL_MINT); },
    get quoteDecimals() { return later("quoteDecimals", 6, 9); },
    get status() { return later("status", 0, 2); },
    get realQuote() { return later("realQuote", 1_000_000n, 2_000_000n); },
    get totalQuoteFundRaising() { return later("totalQuoteFundRaising", 2_000_000n, 1n); },
  });
  assert.deepEqual(progress, {
    status: 0, quote: { mint: USDC, decimals: 6 },
    realQuote: 1_000_000n, targetQuote: 2_000_000n, progressBps: 5_000, progressPpm: 500_000, eligible: false, migrated: false,
  });
  assert.deepEqual(reads.sort(), ["quoteDecimals", "quoteMint", "realQuote", "status", "totalQuoteFundRaising"]);
});

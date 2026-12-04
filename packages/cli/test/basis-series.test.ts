import assert from "node:assert/strict";
import { test } from "node:test";
import { summarizeBasis, renderSeriesSummary, basisSeriesLine, parseSeries } from "../src/basis.js";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FIRST_AT, runSeriesWatch } from "./fixtures/series-watch.synthetic.js";

const sample = (at: string, bps: number) => ({ at, venuePrice: 75, chainPrice: 75.1, bps });

test("a series summarises with a median rather than a favourite number", () => {
  const summary = summarizeBasis([
    sample("2026-11-19T14:00:00Z", -7.6),
    sample("2026-11-19T14:00:05Z", 15.0),
    sample("2026-11-19T14:00:10Z", 5.0),
  ]);
  assert.equal(summary?.samples, 3);
  assert.equal(summary?.p50Bps, 5);
  assert.equal(summary?.minBps, -7.6);
  assert.equal(summary?.maxBps, 15);
  assert.equal(summary?.spanSeconds, 10);
});

test("an even count averages the two middle values", () => {
  const summary = summarizeBasis([
    sample("2026-11-19T14:00:00Z", -10),
    sample("2026-11-19T14:00:05Z", 0),
    sample("2026-11-19T14:00:10Z", 10),
    sample("2026-11-19T14:00:15Z", 20),
  ]);
  assert.equal(summary?.p50Bps, 5);
});

test("an empty series summarises to null rather than zeros", () => {
  assert.equal(summarizeBasis([]), null);
});

test("the summary prints its span and its caveat", () => {
  const summary = summarizeBasis([sample("2026-11-19T14:00:00Z", 1), sample("2026-11-19T14:00:30Z", 3)]);
  const text = renderSeriesSummary(summary as NonNullable<typeof summary>, "/tmp/basis.jsonl");
  assert.match(text, /2 samples over 30s/);
  assert.match(text, /median\s+\+2\.0 bps/);
  assert.match(text, /range   1\.0 \.\. 3\.0 bps/);
  assert.match(text, /four samples are arithmetic, not evidence/);
});


test("a written line reads back with both legs intact", () => {
  const line = basisSeriesLine("2026-11-19T15:00:00Z", { bps: 1.3, venuePrice: 75.12, chainPrice: 75.11 });
  const parsed = parseSeries(line);
  assert.equal(parsed.malformed, 0);
  assert.equal(parsed.samples.length, 1);
  assert.equal(parsed.samples[0]?.venuePrice, 75.12);
  assert.equal(parsed.samples[0]?.chainPrice, 75.11);
  assert.equal(parsed.samples[0]?.bps, 1.3);
});

test("AUD-146: series writers and readers admit only usable basis observations", () => {
  const at = "2026-11-19T15:00:00Z";
  const flat = { bps: 0, venuePrice: 75, chainPrice: 75 };
  assert.deepEqual(parseSeries(basisSeriesLine(at, flat)), { samples: [{ at, ...flat }], malformed: 0 });
  for (const unusable of [
    { ...flat, chainPrice: 0 },
    { ...flat, venuePrice: -1 },
    { ...flat, venuePrice: Number.MAX_VALUE, chainPrice: Number.MIN_VALUE },
    { ...flat, bps: -10_001 },
  ]) {
    assert.throws(() => basisSeriesLine(at, unusable), /unavailable/);
    assert.deepEqual(parseSeries(JSON.stringify({ at, metric: "basis", ...unusable })), { samples: [], malformed: 1 });
  }
});

test("AUD-146: CLI basis watch associates each recorded sample with its own legs and reports unmeasured reads", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "bark-basis-watch-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "basis.synthetic.jsonl");
  const stdout = runSeriesWatch(["basis", "SOL/USDC", "--chain", "--watch", "10", "--out", file], {
    "https://api.backpack.exchange/api/v1/ticker": [
      { symbol: "SOL_USDC", lastPrice: "75" },
      { symbol: "SOL_USDC", lastPrice: "80" },
      { symbol: "SOL_USDC", lastPrice: "90" },
    ],
    "https://lite-api.jup.ag/swap/v1/quote": [
      { inAmount: "1000000000", outAmount: "75000000" },
      { inAmount: "1000000000", outAmount: "0" },
      { inAmount: "1000000000", outAmount: "100000000" },
    ],
  });
  assert.deepEqual(parseSeries(readFileSync(file, "utf8")), { malformed: 0, samples: [
    { at: FIRST_AT, venuePrice: 75, chainPrice: 75, bps: 0 },
    { at: "2026-11-19T15:00:10.000Z", venuePrice: 90, chainPrice: 100, bps: -1000 },
  ] });
  assert.match(stdout, /75\.00 vs 75\.00  0\.0 bps/);
  assert.match(stdout, /90\.00 vs 100\.00  -1000\.0 bps/);
  assert.match(stdout, /unmeasured 1 read\(s\)/);
  assert.match(stdout, /2 samples over 10s/);
  assert.doesNotMatch(stdout, /fetch failures/);
});

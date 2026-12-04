import { appendFileSync, readFileSync } from "node:fs";
import { summarize, detectGaps as seriesGaps, sampleFor } from "@bark/series";
import { readSeriesFlags, runNotes } from "../series-cli.js";
import { fetchHealth, lagMetricMismatch, parseLagSeries, renderLagReport } from "../lag.js";
import { type Args, fail } from "./shared.js";

async function runLag(server: string, watchSeconds: number, outPath: string, summaryPath: string): Promise<void> {
  const NL = String.fromCharCode(10);
  if (summaryPath.length > 0) {
    const text = readFileSync(summaryPath, "utf8");
    const mismatch = lagMetricMismatch(text);
    if (mismatch !== null) fail(mismatch, 2);
    const parsed = parseLagSeries(text);
    const samples = parsed.samples.map((sample) => ({ at: sample.at, values: { lagSeconds: sample.lagSeconds } }));
    process.stdout.write(renderLagReport({
      summary: summarize(samples, "lagSeconds"),
      gaps: seriesGaps(samples, 5000),
      malformed: parsed.malformed,
      path: summaryPath,
      expectedIntervalMs: 5000,
    }) + NL);
    return;
  }
  const out = outPath.length > 0 ? outPath : ".bark-lag.jsonl";
  const points: Array<{ at: string; lagSeconds: number; events: number }> = [];
  let lastEvents = -1;
  const run = await sampleFor({
    intervalMs: 5000,
    durationMs: watchSeconds * 1000,
    read: async () => {
      const reading = await fetchHealth({ server, fetchImpl: (url) => fetch(url) });
      if (reading.events !== null) lastEvents = reading.events;
      return reading.lagSeconds;
    },
    onPoint: (point) => {
      points.push({ at: point.at, lagSeconds: point.value, events: lastEvents });
      appendFileSync(out, JSON.stringify({ at: point.at, metric: "lag", lagSeconds: point.value, events: lastEvents }) + NL);
      process.stdout.write(point.at + "  lag " + point.value + "s  events " + lastEvents + NL);
    },
  });

  const samples = points.map((point) => ({ at: point.at, values: { lagSeconds: point.lagSeconds } }));
  process.stdout.write(renderLagReport({ summary: summarize(samples, "lagSeconds"), gaps: seriesGaps(samples, 5000), malformed: 0, path: out, expectedIntervalMs: 5000 }) + NL);
  process.stdout.write(runNotes(run));
}

async function commandLag(args: Args): Promise<void> {
    const flags = readSeriesFlags(process.argv.slice(2), { watchSeconds: 30, server: "http://127.0.0.1:8080" });
    await runLag(flags.server, flags.watchSeconds, flags.outPath, flags.summaryPath);
    return;
  }

export { commandLag };

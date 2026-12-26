import { appendFileSync, readFileSync } from "node:fs";
import { summarize, detectGaps as seriesGaps, sampleFor } from "@bark/series";
import { readSeriesFlags, runNotes } from "../series-cli.js";
import { fetchHealth, lagLine, lagMetricMismatch, parseLagSeries, renderLagReport, type HealthReading } from "../lag.js";
import { fetchUnlessQuiet } from "../quiet-fetch.js";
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
  let current: HealthReading | null = null;
  const run = await sampleFor({
    intervalMs: 5000,
    durationMs: watchSeconds * 1000,
    read: async () => {
      current = null;
      current = await fetchHealth({ server, fetchImpl: (url) => fetchUnlessQuiet(url) });
      return current.lagSeconds;
    },
    onPoint: (point) => {
      // The count and lag are from the same response. An absent count stays
      // unknown in the text and uses the documented -1 sentinel in JSONL.
      if (current === null) throw new Error("health reading unavailable");
      appendFileSync(out, lagLine(current, point.at) + NL);
      process.stdout.write(point.at + "  lag " + point.value + "s  events " + (current.events ?? "unknown") + NL);
    },
  });

  const samples = run.points.map((point) => ({ at: point.at, values: { lagSeconds: point.value } }));
  process.stdout.write(renderLagReport({ summary: summarize(samples, "lagSeconds"), gaps: seriesGaps(samples, 5000), malformed: 0, path: out, expectedIntervalMs: 5000 }) + NL);
  process.stdout.write(runNotes(run));
}

async function commandLag(args: Args): Promise<void> {
    const flags = readSeriesFlags(process.argv.slice(2), { watchSeconds: 30, server: "http://127.0.0.1:8080" });
    await runLag(flags.server, flags.watchSeconds, flags.outPath, flags.summaryPath);
    return;
  }

export { commandLag };

import type { SampleRun } from "@bark/series";

const NL = String.fromCharCode(10);

export interface SeriesFlags {
  summaryPath: string;
  outPath: string;
  watchSeconds: number;
  server: string;
}

/**
 * Flags shared by every metric command.
 *
 * The behaviour was unified first; this unifies the surface. A flag that exists on one metric
 * command and not another is a small inconsistency that becomes a support question, so the parse
 * lives here and each command decides only what to do with the values.
 */
export function readSeriesFlags(argv: string[], defaults: { watchSeconds: number; server: string }): SeriesFlags {
  const valueOf = (flag: string): string => {
    const index = argv.indexOf(flag);
    return index >= 0 ? (argv[index + 1] ?? "") : "";
  };
  const watchAt = argv.indexOf("--watch");
  const watchValue = watchAt >= 0 ? argv[watchAt + 1] : undefined;
  // Like the other CLI watch commands, limit a single run to one hour.
  // An omitted value or a following flag preserves the intentional bare-flag default.
  let watch = defaults.watchSeconds;
  if (watchValue !== undefined && !watchValue.startsWith("--")) {
    watch = Number(watchValue);
    if (!Number.isFinite(watch) || watch <= 0 || watch > 3600) {
      throw new Error("--watch requires a duration greater than zero and at most 3600 seconds");
    }
  }
  return {
    summaryPath: valueOf("--summary"),
    outPath: valueOf("--out"),
    watchSeconds: watch,
    server: valueOf("--server").length > 0 ? valueOf("--server") : defaults.server,
  };
}

/**
 * Diagnostics for unavailable, failed and late reads in a sampling run.
 *
 * Printed only when non-zero: a quiet run should stay quiet, and a reader should never have to
 * scan past "0 failures" to find the one line that matters.
 */
export function runNotes(run: Pick<SampleRun, "failures" | "unmeasured"> & Partial<Pick<SampleRun, "lateReads">>): string {
  const lines: string[] = [];
  if (run.unmeasured > 0) {
    lines.push("  unmeasured " + run.unmeasured + " read(s): nothing to measure yet (not written as zeros)");
  }
  if (run.failures > 0) {
    lines.push("  fetch failures " + run.failures + " (not written as samples)");
  }
  if (run.lateReads !== undefined && run.lateReads > 0) {
    lines.push("  late reads " + run.lateReads + " (completed after watch window)");
  }
  return lines.length === 0 ? "" : lines.join(NL) + NL;
}

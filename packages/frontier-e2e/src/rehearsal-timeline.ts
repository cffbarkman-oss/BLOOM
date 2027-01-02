/**
 * A read-only timeline of one recorded M2 rehearsal (see devnet-rehearsal-harness.ts).
 *
 * It shows the launch-to-recovery steps, D5 to D11, exactly as the record holds them. It adds no
 * evidence and never runs, signs, sends or writes. It is no sign-off: `signedOff` is always false,
 * and that decision stays with Charlie.
 */
import { readRehearsal, type RehearsalStep } from "./devnet-rehearsal-harness.js";
import { summarizeRecordedRehearsal, type RecordedRehearsalSummary } from "./recorded-rehearsal-summary.js";

/** Launch, buy, sell, migrate, receipt, claim and recovery drill. All are devnet steps. */
const SHOWN: readonly string[] = ["D5", "D6", "D7", "D8", "D9", "D10", "D11"];

export interface RehearsalTimeline {
  readonly schema: "bark.devnet-rehearsal-timeline.v1";
  readonly runId: string;
  readonly signedOff: false;
  /**
   * The seven recorded rows, unchanged and in run order. `result` is the only state of a step.
   * A `not-run` row with a time was reported as not run. Without a time, nobody reported it.
   */
  readonly steps: readonly RehearsalStep[];
  /**
   * The first failed or unknown step of the whole run. It explains the `not-run` rows after it.
   * It can lie outside `steps`, such as a failed preflight. Null proves no pass: see `outcome`.
   */
  readonly endedAt: RehearsalStep | null;
  /** For all of REHEARSAL_STEPS, as the summary has it. Seven passed rows alone are not `complete`. */
  readonly outcome: RecordedRehearsalSummary["outcome"];
  /** The owner's "Don't retry" wording while any step of the run is unknown. Otherwise null. */
  readonly notice: RecordedRehearsalSummary["notice"];
}

/**
 * Turns a record from the harness, or from `JSON.parse` of a saved one, into a frozen timeline.
 * readRehearsal checks it first. A mainnet, malformed, relabelled or signed-off record throws.
 */
export function rehearsalTimeline(recorded: unknown): RehearsalTimeline {
  // The caller's record is read here only. The summary gets the checked, frozen copy.
  const rehearsal = readRehearsal(recorded);
  const { outcome, notice } = summarizeRecordedRehearsal(rehearsal);
  const { runId, signedOff, steps } = rehearsal;
  return Object.freeze({
    schema: "bark.devnet-rehearsal-timeline.v1", runId, signedOff,
    steps: Object.freeze(steps.filter(row => SHOWN.includes(row.step))),
    endedAt: steps.find(row => row.result === "failed" || row.result === "unknown") ?? null,
    outcome, notice,
  });
}

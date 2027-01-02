/**
 * A read-only summary of one recorded devnet rehearsal (see devnet-rehearsal-harness.ts).
 *
 * It reports what the record says and adds no evidence. It never runs, signs, sends or writes.
 * It is no sign-off either: `signedOff` is always false, and that decision stays with Charlie.
 */
import { readRehearsal, type RehearsalStep, type StepResult } from "./devnet-rehearsal-harness.js";

/**
 * - `complete`: all of REHEARSAL_STEPS passed, both clusters and the close-out included.
 * - `failed`: at least one step failed.
 * - `unknown`: the record proves neither. A step has an unknown outcome or did not run.
 *
 * A planned skip is `unknown` too. The record holds a blocked, skipped or unsupported step as `not-run`,
 * and that does not show which one it was.
 */
export type RecordedRunOutcome = "complete" | "failed" | "unknown";

/** Launch, buy, sell, receipt and recovery drill, in run order. All are devnet steps. */
const SUMMARIZED: readonly string[] = ["D5", "D6", "D7", "D9", "D11"];

export interface RecordedRehearsalSummary {
  readonly schema: "bark.devnet-rehearsal-summary.v1";
  readonly runId: string;
  readonly signedOff: false;
  readonly outcome: RecordedRunOutcome;
  /** Owner wording (6 Dec 2026 #7) while any step has an unknown outcome, even in a failed run. Otherwise null. */
  readonly notice: "Outcome unknown. Don't retry." | null;
  /** The rows for launch, buy, sell, receipt and recovery drill, unchanged. */
  readonly steps: readonly RehearsalStep[];
  /** Every step of the whole run that did not pass, by id, in the list for its own result. */
  readonly failedSteps: readonly string[];
  readonly unknownSteps: readonly string[];
  readonly notRunSteps: readonly string[];
}

/**
 * Summarizes a record from the harness or from `JSON.parse` of a saved one, and returns a frozen copy.
 * readRehearsal checks it first, so a malformed, relabelled or signed-off record throws and gets no summary.
 */
export function summarizeRecordedRehearsal(recorded: unknown): RecordedRehearsalSummary {
  const { runId, signedOff, steps } = readRehearsal(recorded);
  const idsOf = (result: StepResult) => Object.freeze(steps.filter(row => row.result === result).map(row => row.step));
  const failedSteps = idsOf("failed"), unknownSteps = idsOf("unknown"), notRunSteps = idsOf("not-run");
  return Object.freeze({
    schema: "bark.devnet-rehearsal-summary.v1", runId, signedOff,
    outcome: failedSteps.length > 0 ? "failed" : steps.every(row => row.result === "passed") ? "complete" : "unknown",
    notice: unknownSteps.length > 0 ? "Outcome unknown. Don't retry." : null,
    steps: Object.freeze(steps.filter(row => SUMMARIZED.includes(row.step))),
    failedSteps, unknownSteps, notRunSteps,
  });
}

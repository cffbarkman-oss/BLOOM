import { requireAssumption, requireDecision } from "@bark/frontier-gates/decisions";
import { flagEnabled } from "@bark/frontier-gates/flags";
import { profile } from "@bark/frontier-gates/profile";

// The disabled test root exposes no composition capability. Like every frontier root it exports types only.
// Import summarizeRecordedRehearsal from "@bark/frontier-e2e/recorded-rehearsal-summary".
// Import rehearsalTimeline from "@bark/frontier-e2e/rehearsal-timeline".
if (profile !== "test" || flagEnabled("F04")) requireDecision(requireAssumption("DECISION-Q01-CURVE-R").question);

export type { RecordedRehearsalSummary, RecordedRunOutcome } from "./recorded-rehearsal-summary.js";
export type { RehearsalTimeline } from "./rehearsal-timeline.js";

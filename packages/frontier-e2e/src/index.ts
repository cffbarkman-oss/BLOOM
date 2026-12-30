import { requireAssumption, requireDecision } from "@bark/frontier-gates/decisions";
import { flagEnabled } from "@bark/frontier-gates/flags";
import { profile } from "@bark/frontier-gates/profile";

// The disabled test root exposes no composition capability, but it does offer the read-only rehearsal summary.
// A devnet or localnet process imports that from "@bark/frontier-e2e/recorded-rehearsal-summary".
if (profile !== "test" || flagEnabled("F04")) requireDecision(requireAssumption("DECISION-Q01-CURVE-R").question);

export { summarizeRecordedRehearsal, type RecordedRehearsalSummary, type RecordedRunOutcome } from "./recorded-rehearsal-summary.js";

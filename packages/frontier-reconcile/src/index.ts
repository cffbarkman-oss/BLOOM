import { requireAssumption, requireDecision } from "@bark/frontier-gates/decisions";
import { flagEnabled } from "@bark/frontier-gates/flags";
import { profile } from "@bark/frontier-gates/profile";

// The disabled test root exposes no runtime capability. Activation awaits G4.
if (profile !== "test" || flagEnabled("F04")) requireDecision(requireAssumption("DECISION-Q01-CURVE-R").question);
export type { Result as SyntheticOutcome } from "./model.synthetic.js";

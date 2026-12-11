import { requireAssumption, requireDecision } from "@bark/frontier-gates/decisions";
import { profile } from "@bark/frontier-gates/profile";

if (profile !== "test") requireDecision(requireAssumption("DECISION-Q01-CURVE-R").question);
export type { LocalEvidence } from "./harness.localnet.js";

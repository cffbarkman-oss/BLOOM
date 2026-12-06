import { requireAssumption, requireDecision } from "@bark/frontier-gates/decisions";
import { flagEnabled } from "@bark/frontier-gates/flags";
import { profile } from "@bark/frontier-gates/profile";

if (profile !== "test" || flagEnabled("F08")) requireDecision(requireAssumption("DECISION-Q01-CURVE-R").question);
export type { FeeDestinationPort, RightsContract } from "./destination.js";

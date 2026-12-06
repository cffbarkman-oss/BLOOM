import { requireAssumption, requireDecision } from "@bark/frontier-gates/decisions";
import { flagEnabled } from "@bark/frontier-gates/flags";
import { profile } from "@bark/frontier-gates/profile";

if (profile !== "test" || flagEnabled("F14")) requireDecision(requireAssumption("DECISION-Q05-COUNSEL").question);

import { requireDecision } from "@bark/frontier-gates/decisions";
import { flagEnabled } from "@bark/frontier-gates/flags";
import { profile } from "@bark/frontier-gates/profile";

// The disabled test root exposes no composition capability.
if (profile !== "test" || flagEnabled("F04")) requireDecision("Q01");

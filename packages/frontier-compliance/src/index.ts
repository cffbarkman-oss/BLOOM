import { requireDecision } from "@bark/frontier-gates/decisions";
import { flagEnabled } from "@bark/frontier-gates/flags";

if (flagEnabled("F14")) requireDecision("Q05");

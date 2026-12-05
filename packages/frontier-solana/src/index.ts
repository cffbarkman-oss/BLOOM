import { requireDecision } from "@bark/frontier-gates/decisions";
import { flagEnabled } from "@bark/frontier-gates/flags";

// G7 is open. The disabled root exports no runtime capability.
if (flagEnabled("F06") || process.env.BARK_FRONTIER_F06_RAYDIUM === "devnet") {
  requireDecision("Q01");
}

if (flagEnabled("F11")) requireDecision("Q04");
export type { ConductPolicy, ConductRule, AppealRecord, OpeningHypothesis } from "./conduct.js";

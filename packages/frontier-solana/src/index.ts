import { requireAssumption, requireDecision } from "@bark/frontier-gates/decisions";
import { flagEnabled } from "@bark/frontier-gates/flags";

// G7 is open. The disabled root exports no runtime capability.
if (flagEnabled("F06") || process.env.BARK_FRONTIER_F06_RAYDIUM === "devnet") {
  requireDecision(requireAssumption("DECISION-Q01-CURVE-R").question);
}

if (flagEnabled("F11")) requireDecision(requireAssumption("DECISION-Q04-CONDUCT").question);
export type { ConductPolicy, ConductRule, AppealRecord, OpeningHypothesis } from "./conduct.js";
// The root exports only types. The check itself is in "@bark/frontier-solana/devnet-receipt-replay".
export type { AcceptedFills, DevnetFill, DevnetReceipt, DevnetReceiptCheck, FillIdentity } from "./devnet-receipt-replay.js";

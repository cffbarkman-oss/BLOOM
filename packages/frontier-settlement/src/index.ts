import { requireAssumption, requireDecision } from "@bark/frontier-gates/decisions";
import { flagEnabled } from "@bark/frontier-gates/flags";
import { profile } from "@bark/frontier-gates/profile";

if (profile !== "test" || flagEnabled("F10")) requireDecision(requireAssumption("DECISION-SETTLEMENT-OPTION-3").question);
export type { LocalSettlementReceipt } from "./destination.localnet.js";

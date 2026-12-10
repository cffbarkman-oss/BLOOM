import { requireDecision } from "@bark/frontier-gates/decisions";
import { flagEnabled } from "@bark/frontier-gates/flags";
import { profile } from "@bark/frontier-gates/profile";

if (profile !== "test" || flagEnabled("F10")) requireDecision("Q01");
export type { LocalSettlementReceipt } from "./destination.localnet.js";

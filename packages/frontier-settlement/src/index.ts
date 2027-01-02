import { requireAssumption, requireDecision } from "@bark/frontier-gates/decisions";
import { flagEnabled } from "@bark/frontier-gates/flags";
import { profile } from "@bark/frontier-gates/profile";

if (profile !== "test" || flagEnabled("F10")) requireDecision(requireAssumption("ASSUME-SETTLEMENT-OPTION-3").question);

/** The localnet port snapshots this receipt once and snapshots rights on every assessment. */
export type { LocalSettlementReceipt } from "./destination.localnet.js";
// The root stays free of runtime exports. Import the checks from "@bark/frontier-settlement/devnet-settlement".
export type {
  DevnetConfirmation, DevnetConfirmationTransport, DevnetSettlementIntent, DevnetSettlementResult,
  SettlementClaim, SettlementClaims, SettlementRefusal,
} from "./gate-settlement-user-return.js";

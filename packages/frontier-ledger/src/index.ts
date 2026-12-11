import { requireAssumption, requireDecision } from "@bark/frontier-gates/decisions";
import { flagEnabled } from "@bark/frontier-gates/flags";
export type { NativePayoutWithTopUpStrategy } from "@bark/ledger";

// G5 has not qualified a runtime export. Explicit activation still needs the owner decision.
if (flagEnabled("F05")) requireDecision(requireAssumption("DECISION-Q03-EARNED-CLAIMS").question);

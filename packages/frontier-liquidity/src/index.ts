import { requireAssumption, requireDecision } from "@bark/frontier-gates/decisions";
import { flagEnabled } from "@bark/frontier-gates/flags";
import { profile } from "@bark/frontier-gates/profile";
if (profile !== "test" || flagEnabled("F07")) requireDecision(requireAssumption("DECISION-Q01-FUNDED-LAUNCH").question);

export type { Account, Binding, Checkpoint, Prefix } from "./controller.synthetic.js";

import { requireDecision } from "@bark/frontier-gates/decisions";
import { flagEnabled } from "@bark/frontier-gates/flags";
import { profile } from "@bark/frontier-gates/profile";
if (profile !== "test" || flagEnabled("F07")) requireDecision("Q01");

export type { Account, Binding, Checkpoint, Prefix } from "./controller.synthetic.js";

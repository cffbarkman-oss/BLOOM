import { requireDecision } from "@bark/frontier-gates/decisions";
import { flagEnabled } from "@bark/frontier-gates/flags";
import { profile } from "@bark/frontier-gates/profile";

if (profile !== "test" || flagEnabled("F08")) requireDecision("Q01");
export type { FeeDestinationPort, RightsContract } from "./destination.js";

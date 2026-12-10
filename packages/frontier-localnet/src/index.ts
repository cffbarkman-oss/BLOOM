import { requireDecision } from "@bark/frontier-gates/decisions";
import { profile } from "@bark/frontier-gates/profile";

if (profile !== "test") requireDecision("Q01");
export type { LocalEvidence } from "./harness.localnet.js";

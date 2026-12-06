import { anyFlagEnabled } from "./flags.js";
import { requireAssumption, requireDecision } from "./decisions.js";

if (anyFlagEnabled) requireDecision(requireAssumption("DECISION-Q08-FRONTIER-PACKAGES").question);
export type { Profile } from "./profile.js";
export type { GenesisProvider } from "./cluster.js";

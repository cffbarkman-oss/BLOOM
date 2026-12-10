import { anyFlagEnabled } from "./flags.js";
import { requireDecision } from "./decisions.js";

if (anyFlagEnabled) requireDecision("Q08");
export type { Profile } from "./profile.js";
export type { GenesisProvider } from "./cluster.js";

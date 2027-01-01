import { anyFlagEnabled } from "./flags.js";
import { requireAssumption, requireDecision } from "./decisions.js";

if (anyFlagEnabled) requireDecision(requireAssumption("ASSUME-Q08-ACID-STORE").question);
export type { Profile } from "./profile.js";
export type { GenesisProvider } from "./cluster.js";
export type { BoundDevnetWallet, DevnetWalletReader } from "./keys.js";

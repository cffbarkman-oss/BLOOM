import { requireAssumption, requireDecision } from "@bark/frontier-gates/decisions";
import { flagEnabled } from "@bark/frontier-gates/flags";

// G8 and the owner decision are both outstanding.
if (flagEnabled("F09")) requireDecision(requireAssumption("DECISION-Q02-WALLET-PILOT").question);

export type { WalletPort, WalletSigningRequest } from "./port.js";
// The root stays free of runtime exports. Import the devnet functions from "@bark/frontier-wallet/devnet-signer".
export type {
  DevnetBindingCluster, DevnetBindingRefusal, DevnetCluster, DevnetPreview, DevnetSignerSession, DevnetTestKey,
  DevnetUnsignedBinding,
} from "./devnet-signer-transport-bind.js";

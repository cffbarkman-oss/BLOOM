import { requireAssumption, requireDecision } from "@bark/frontier-gates/decisions";
// The package index can follow a re-export to a .ts file only, so the names of these two .tsx files are exported here.
import { App } from "./app.js";
import {
  readUnsigned, sameOriginPorts, WRAPPED_SOL, type CheckedTransaction, type LiveAccount, type LiveBuilder, type LiveConfirmation,
  type LiveDevnetPorts, type LiveTransport, type LiveVenue, type LiveWallet, type TransactionRequest, type VenueTrade,
} from "./web-live-devnet-workspace.js";

export function openWorkspace(): never {
  return requireDecision(requireAssumption("ASSUME-Q13-NIGHT-ORCHARD-DARK").question);
}

// The web application. A host turns on wallets, balances and trading in its live devnet mode with <App live={ports}/>.
export { App, readUnsigned, sameOriginPorts, WRAPPED_SOL };
export type { CheckedTransaction, LiveAccount, LiveBuilder, LiveConfirmation, LiveDevnetPorts, LiveTransport, LiveVenue, LiveWallet, TransactionRequest, VenueTrade };
export { liveReads, type LiveQuoteRequest, type LiveReads } from "./data.js";

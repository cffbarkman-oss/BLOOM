/**
 * @bark/simulate - sell-path simulation for honeypot detection.
 *
 * Builds the JSON-RPC call, classifies the result, and refuses to call an unrelated failure a
 * honeypot. Live verification needs a funded account and a recent blockhash, which is the one thing
 * this package cannot supply.
 *
 * `gateTradeSimulation` checks a marketplace or Jupiter trade before it is signed. It simulates the
 * exact transaction on devnet, and only a result that matches the user's review passes.
 */

export * from "./honeypot.js";
export * from "./gate-trade-simulation.js";

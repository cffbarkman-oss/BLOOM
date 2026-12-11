/**
 * @bark/simulate - sell-path simulation for honeypot detection.
 *
 * Builds the JSON-RPC call, classifies the result, and refuses to call an unrelated failure a
 * honeypot. Live verification needs a funded account and a recent blockhash, which is the one thing
 * this package cannot supply.
 */

export * from "./honeypot.js";

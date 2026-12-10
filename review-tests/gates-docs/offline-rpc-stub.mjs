// Preload for CLAUDE-gates-docs-001. Replaces fetch before the script under test
// loads, so nothing reaches the network. Records each JSON-RPC method name.
import { appendFileSync } from "node:fs";

const log = process.env.REVIEW_RPC_LOG;
// Public genesis hash of mainnet-beta.
const MAINNET_GENESIS = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";

globalThis.fetch = async (_url, init) => {
  const { method } = JSON.parse(init.body);
  appendFileSync(log, method + "\n");
  let result;
  if (method === "getGenesisHash") result = MAINNET_GENESIS;
  else if (method === "getLatestBlockhash") result = { value: { blockhash: "11111111111111111111111111111112" } };
  else return { ok: true, json: async () => ({ error: { message: "offline review stub" } }) };
  return { ok: true, json: async () => ({ result }) };
};

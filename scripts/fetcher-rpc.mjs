/**
 * A real RPC fetcher for scripts/serve.mjs.
 *
 * Reads BARK_RPC_URL and BARK_ADDRESS, polls recent signatures, and decodes pump.fun trades with
 * the package decoder. Every request shape is tested offline in packages/rpc; what is NOT tested is
 * a live node answering - which is the declared unverified claim 'live-indexer'.
 *
 * Usage: BARK_RPC_URL=https://... BARK_ADDRESS=... node scripts/serve.mjs --fetcher ./scripts/fetcher-rpc.mjs
 */

import { createRpcFetcher } from "../packages/rpc/dist/src/fetcher.js";
import { decodePumpfunTransaction } from "../packages/pumpfun/dist/src/decode-transaction.js";

const url = process.env.BARK_RPC_URL;
const address = process.env.BARK_ADDRESS;
if (!url || !address) {
  throw new Error("set BARK_RPC_URL and BARK_ADDRESS to use the rpc fetcher");
}

const fetcher = createRpcFetcher({
  url,
  address,
  fetchImpl: (target, init) => fetch(target, init),
  limit: 10,
});

export async function fetchBatch() {
  return fetcher.fetchBatch();
}

export function decode(transaction) {
  return decodePumpfunTransaction(transaction);
}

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
import { decodePumpfunTransaction, decodePumpfunTransactionDetailed } from "../packages/pumpfun/dist/src/decode-transaction.js";

const url = process.env.BARK_RPC_URL;
const address = process.env.BARK_ADDRESS;
if (!url || !address) {
  throw new Error("set BARK_RPC_URL and BARK_ADDRESS to use the rpc fetcher");
}

// A read that is quiet for this long gets a spare copy, if the provider was fast until then. Without
// it, one stalled response stops indexing until fetch gives up after five minutes. A shorter wait
// would send spares to a provider that is only slow. A longer one would pass the scheduler's 30 s
// freshness window before the spare can help.
const SPARE_AFTER_MS = 25_000;

const fetcher = createRpcFetcher({
  url,
  address,
  fetchImpl: (target, init) => fetch(target, init),
  limit: 10,
  // one extra request in ten buys a measured version mix; the counts are a sample, not a census
  versionSampleEvery: 10,
  spareAfterMs: SPARE_AFTER_MS,
});

export async function fetchBatch(signal) {
  return fetcher.fetchBatch(signal);
}

export function decode(transaction) {
  const trades = decodePumpfunTransaction(transaction);
  // report the sampled format when checked, and why when there is no trade to report
  const outcome = { trades };
  if (transaction.version !== undefined) outcome.version = String(transaction.version);
  if (trades.length === 0) outcome.reason = decodePumpfunTransactionDetailed(transaction).reason;
  return outcome;
}

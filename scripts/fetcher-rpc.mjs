/**
 * A real RPC fetcher for scripts/serve.mjs.
 *
 * Reads BARK_RPC_URL and BARK_ADDRESS, polls recent signatures, and decodes pump.fun trades with
 * the package decoder. Every request shape is tested offline in packages/rpc; what is NOT tested is
 * a live node answering - which is the declared unverified claim 'live-indexer'.
 *
 * Usage: BARK_RPC_URL=https://... BARK_ADDRESS=... node scripts/serve.mjs --fetcher ./scripts/fetcher-rpc.mjs
 */

import { setImmediate as letOthersRun } from "node:timers/promises";
import { createRpcFetcher } from "../packages/rpc/dist/src/fetcher.js";
import { decodePumpfunTransaction, decodePumpfunTransactionDetailed } from "../packages/pumpfun/dist/src/decode-transaction.js";

const url = process.env.BARK_RPC_URL;
const address = process.env.BARK_ADDRESS;
// Off by default: on, a busy address costs hundreds of megabytes per minute, and the event store, which
// keeps everything in memory, grows many times faster. See docs/rpc-client.md.
const catchUpSetting = process.env.BARK_RPC_CATCH_UP ?? "";
if (!["", "0", "1"].includes(catchUpSetting)) {
  throw new Error("BARK_RPC_CATCH_UP must be 1 (on), or 0, empty or unset (off)");
}
const catchUp = catchUpSetting === "1";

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
  catchUp,
  // one extra request in ten buys a measured version mix; the counts are a sample, not a census
  versionSampleEvery: 10,
  spareAfterMs: SPARE_AFTER_MS,
});

/** Outcomes of decodes done ahead, by transaction. */
const decoded = new WeakMap();

/**
 * The scheduler decodes a whole batch in one go, about a millisecond per trade. A busy address
 * delivers hundreds at a time, so decode them here first and let web requests in between.
 */
export async function fetchBatch(signal) {
  const batch = await fetcher.fetchBatch(signal);
  if (!catchUp) return batch;
  let since = performance.now();
  for (const transaction of batch) {
    if (transaction.meta?.err !== null) continue;
    try {
      decoded.set(transaction, decodeNow(transaction));
    } catch {
      // decode() below meets the same error, where the indexer records it.
    }
    if (performance.now() - since > 4) {
      await letOthersRun();
      since = performance.now();
    }
  }
  return batch;
}

export function decode(transaction) {
  return decoded.get(transaction) ?? decodeNow(transaction);
}

function decodeNow(transaction) {
  const trades = decodePumpfunTransaction(transaction);
  // report the sampled format when checked, and why when there is no trade to report
  const outcome = { trades };
  if (transaction.version !== undefined) outcome.version = String(transaction.version);
  if (trades.length === 0) outcome.reason = decodePumpfunTransactionDetailed(transaction).reason;
  return outcome;
}

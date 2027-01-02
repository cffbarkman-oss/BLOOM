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
import { decodePumpfunTransactionDetailed } from "../packages/pumpfun/dist/src/decode-transaction.js";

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
if (process.env.BARK_MAINNET_READ !== "1" && !cannotBeMainnet(url)) {
  // The URL itself may hold a credential, so it is not repeated here.
  throw new Error("BARK_RPC_URL is not a local validator or the public devnet root, so it may be mainnet;" +
    " set BARK_MAINNET_READ=1 to allow public read-only mainnet data");
}

/**
 * The rule of the CLI (readableEndpoint in packages/cli/src/main.ts): a loopback host, the public devnet root
 * or a reserved `.invalid` name, because that never resolves. A URL does not prove any other provider's cluster.
 */
function cannotBeMainnet(endpoint) {
  if (!URL.canParse(endpoint)) return false;
  const { protocol, hostname, port } = new URL(endpoint);
  if (protocol !== "http:" && protocol !== "https:") return false;
  return ["127.0.0.1", "localhost", "[::1]"].includes(hostname) || hostname.endsWith(".invalid")
    || (protocol === "https:" && hostname === "api.devnet.solana.com" && port === "");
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
  const detailed = decodePumpfunTransactionDetailed(transaction);
  const trades = detailed.trades;
  // report the sampled format when checked, and why when there is no trade to report
  const outcome = { trades, unreadable: detailed.unreadable, unpriceable: detailed.unpriceable };
  if (transaction.version !== undefined) outcome.version = String(transaction.version);
  if (trades.length === 0) outcome.reason = detailed.reason;
  return outcome;
}

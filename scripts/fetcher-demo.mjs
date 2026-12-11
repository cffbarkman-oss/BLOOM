/**
 * A demo fetcher for scripts/serve.mjs.
 *
 * Emits three synthetic transactions on the first call and nothing afterwards. It exists so the
 * serve wiring - scheduler, store, /health lastBatch - can be exercised without a provider. It is
 * NOT a data source: the trades it produces are invented, and the mint is a well-known real address
 * purely so the routes have something to answer about.
 */

const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
let calls = 0;

export async function fetchBatch() {
  calls += 1;
  if (calls > 1) return [];
  return [1, 2, 3].map((n) => ({
    signature: "demo-" + n,
    slot: n,
    blockTime: 1_700_000_000 + n * 60,
    transaction: { message: { accountKeys: ["A", "B"] } },
    meta: { err: null },
  }));
}

export function decode() {
  return [{ mint: MINT, price: 1.5, baseSize: 10n, quoteSize: 15n }];
}

import { MarketAlertService, type MarketWatchlistInput } from "@bark/alerts";
import type { WatchlistOptions, WatchlistPrincipalBinding } from "@bark/server";

const asset = { chain: "solana-localnet", address: "synthetic-watchlist-asset" };
const common = { asset, intervalSeconds: 60, cooldownSeconds: 60 } as const;
export const syntheticWatchlistInput = {
  assets: [asset],
  rules: [
    { ...common, metric: "price", sourceId: "market-candles-finalized", unit: "quote:synthetic-quote-per-base-unit", condition: { kind: "above", threshold: "9007199254740993.1" } },
    { ...common, metric: "volume", sourceId: "market-candles-finalized", unit: "base-units", condition: { kind: "below", threshold: "10" } },
    { ...common, metric: "holders", sourceId: "market-holders:fixture", unit: "holders", condition: { kind: "percent-change", direction: "increase", threshold: "12.5", windowSeconds: 120 } },
    { ...common, metric: "liquidity", sourceId: "market-liquidity:fixture", unit: "usd-observed", condition: { kind: "stale", staleSeconds: 120 } },
  ],
} satisfies MarketWatchlistInput;

/** Local-only metadata fixture: no data source or dispatch capability bound. */
export function watchlistsFixture(ownerId = "synthetic-watchlist-owner") {
  const backend = new MarketAlertService({ synthetic: true });
  const row = backend.create(ownerId, syntheticWatchlistInput);
  const binding: WatchlistPrincipalBinding = { ownerId, canWrite: true };
  const options = (credentialId: string, grant: WatchlistPrincipalBinding | null = binding): WatchlistOptions => ({
    synthetic: true, backend, bind: id => id === credentialId ? grant : null,
  });
  return { synthetic: true as const, backend, binding, id: row.id, options };
}

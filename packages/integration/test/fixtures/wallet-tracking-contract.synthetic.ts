/** In-process synthetic tracking fixture with an explicit private principal. */
import { PortfolioStore, WalletTrackingStore } from "@bark/wallet-tracking";
import { createProgramRegistry, FixtureReplaySource, type FixtureEvent } from "@bark/projection";
import { eventId } from "@bark/stream";
import { encodeBase58 } from "@bark/solana";
import type { WalletTrackingOptions } from "@bark/server";

export const trackingAddress = encodeBase58(new Uint8Array(32).fill(19));

export function walletTrackingFixture(now: number) {
  const synthetic = true;
  const backend = new WalletTrackingStore({ enabled: true });
  const binding = { userId: "synthetic-tracking-viewer", canWrite: true };
  const record = backend.add(binding.userId, { address: trackingAddress, label: "Fixture wallet" }, now - 10, "synthetic-tracking-add");
  if (!record) throw new Error("Expected synthetic tracking record");
  const signature = "synthetic-tracking-launch";
  const programId = [...createProgramRegistry().values()].find(entry => entry.decoder === "pumpfun")!.programId;
  const observation: FixtureEvent = {
    synthetic, id: eventId(signature, 0, "pumpfun", "launch"), signature, index: 0,
    kind: "launch", source: "pumpfun", slot: 10, blockTime: now - 5,
    chain: "solana-localnet", commitment: "finalized", observedAt: new Date(now * 1000).toISOString(),
    projectId: "synthetic-tracking-project", mint: trackingAddress, programId,
    payload: { type: "launch", creatorAddress: trackingAddress },
  };
  backend.refresh(new FixtureReplaySource([observation]));
  const quoteMint = encodeBase58(new Uint8Array(32).fill(20));
  const unknownMint = encodeBase58(new Uint8Array(32).fill(21));
  const portfolio = new PortfolioStore({ tracking: backend, quoteMint, quoteDecimals: 9, staleSeconds: 60 });
  const common = { synthetic: true as const, chain: "solana-localnet" as const, source: "synthetic-contract-source" };
  portfolio.observeBalance({ ...common, address: trackingAddress, mint: trackingAddress, decimals: 6,
    amountBaseUnits: 9007199254740993123n, observedAt: now - 9 });
  portfolio.observeBalance({ ...common, address: trackingAddress, mint: unknownMint, decimals: "unknown",
    amountBaseUnits: 7n, observedAt: now - 9 });
  const observedAt = now - 8;
  portfolio.observePrice({ ...common, mint: trackingAddress, decimals: 6, quoteMint, quoteDecimals: 9,
    observedAt, numerator: 1_000_000n, denominator: 1n, candleClosed: true });
  portfolio.recordClose(binding.userId, record.id, { ...common, mint: trackingAddress, quoteMint, quoteDecimals: 9, closedAt: observedAt });
  function options(credentialId: string): WalletTrackingOptions {
    return { synthetic, backend, portfolio, bind: id => id === credentialId ? binding : null };
  }
  return { synthetic, backend, binding, options, record, portfolio };
}

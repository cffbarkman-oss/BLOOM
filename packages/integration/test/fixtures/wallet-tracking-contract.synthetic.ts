/** In-process synthetic tracking fixture with an explicit private principal. */
import { WalletTrackingStore } from "@bark/wallet-tracking";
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
  function options(credentialId: string): WalletTrackingOptions {
    return { synthetic, backend, bind: id => id === credentialId ? binding : null };
  }
  return { synthetic, backend, binding, options, record };
}

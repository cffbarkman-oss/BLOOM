import { decodeBase58, isBase58 } from "@bark/solana";
import { profile } from "./profile.js";

const devnet = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const testnet = "4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY";
const mainnet = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";

export interface GenesisProvider { getGenesisHash(): Promise<string> }
export class ClusterNotAllowed extends Error {
  override readonly name = "ClusterNotAllowed";
}
// The local pin comes from the operator's validator bootstrap, never from this RPC.
export async function requireCluster(provider: GenesisProvider,
  target: "devnet" | "testnet" | "localnet", localGenesis?: string): Promise<void> {
  const deny = () => new ClusterNotAllowed("Cluster identity unavailable or disallowed");
  let hash;
  try { hash = await provider.getGenesisHash(); } catch { throw deny(); }
  if (typeof hash !== "string" || hash.length > 44 || !isBase58(hash) || decodeBase58(hash).length !== 32
      || hash === mainnet) throw deny();
  // Each target names the profiles that admit it. No profile is admitted by omission.
  if (target === "devnet" && (profile === "test" || profile === "devnet") && hash === devnet) return;
  if (target === "testnet" && profile === "test" && hash === testnet) return;
  if (target === "localnet" && (profile === "test" || profile === "localnet") && hash === localGenesis
      && hash !== devnet && hash !== testnet) return;
  throw deny();
}

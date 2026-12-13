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
// Only devnet and localnet can be admitted (CLAUDE-wallet-authority-011). The public testnet is no
// target: no owner decision covers it. Its genesis hash stays named here so that it can never be
// admitted as a local pin either. Mainnet is denied for every target.
export async function requireCluster(provider: GenesisProvider,
  target: "devnet" | "localnet", localGenesis?: string): Promise<void> {
  const deny = () => new ClusterNotAllowed("Cluster identity unavailable or disallowed");
  let hash;
  try { hash = await provider.getGenesisHash(); } catch { throw deny(); }
  if (typeof hash !== "string" || hash.length > 44 || !isBase58(hash) || decodeBase58(hash).length !== 32
      || hash === mainnet) throw deny();
  // Each target names the profiles that admit it. No profile is admitted by omission.
  if (target === "devnet" && (profile === "test" || profile === "devnet") && hash === devnet) return;
  if (target === "localnet" && (profile === "test" || profile === "localnet") && hash === localGenesis
      && hash !== devnet && hash !== testnet) return;
  throw deny();
}

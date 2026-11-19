import type { HolderFact } from "@bark/alerts";

/**
 * Holder shares from the chain, in the shape rule proposals want.
 *
 * The generator could only read a JSON file that nothing produced. This closes that gap with the
 * same two RPC calls the holders command already makes - supply and largest accounts - and the same
 * arithmetic: a share is a holder's amount over the supply, in basis points.
 *
 * The RPC is injected as an interface rather than a concrete client, so the arithmetic is testable
 * without a node, and a failure is a thrown error rather than an empty list: "no holders" and
 * "the request failed" must not look alike.
 */

export interface HolderSource {
  getTokenSupply(mint: string): Promise<{ amount: string; decimals: number } | null>;
  getTokenLargestAccounts(mint: string): Promise<Array<{ address: string; amount: string }>>;
}

export async function holderShares(source: HolderSource, mint: string): Promise<HolderFact[]> {
  const supply = await source.getTokenSupply(mint);
  if (supply === null) {
    throw new Error("no token supply for " + mint);
  }
  const total = BigInt(supply.amount);
  if (total <= 0n) {
    throw new Error("token supply is zero for " + mint);
  }
  const largest = await source.getTokenLargestAccounts(mint);
  const facts: HolderFact[] = [];
  for (const account of largest) {
    const amount = BigInt(account.amount);
    if (amount <= 0n) continue;
    // basis points, rounded down: a share that rounds up would overstate a holder's weight
    facts.push({ address: account.address, shareBps: Number((amount * 10_000n) / total) });
  }
  facts.sort((a, b) => b.shareBps - a.shareBps);
  return facts;
}

import type { HolderFact } from "@bark/alerts";
import { decodeAccountData, decodeTokenAccount, isTokenProgram, TOKEN_2022_PROGRAM, TOKEN_ACCOUNT_MIN_LENGTH, type RpcAccountInfo } from "@bark/solana";

/**
 * Holder shares from the chain, in the shape rule proposals want.
 *
 * The largest-accounts RPC returns token accounts, not owners. Resolve their owners with one
 * batched metadata read before proposing wallet rules. Shares cover the observed largest
 * accounts only, not every account an owner may hold.
 *
 * The RPC is injected as an interface rather than a concrete client, so the arithmetic is testable
 * without a node, and a failure is a thrown error rather than an empty list: "no holders" and
 * "the request failed" must not look alike.
 */

export interface HolderSource {
  getTokenSupply(mint: string): Promise<{ amount: string; decimals: number } | null>;
  getTokenLargestAccounts(mint: string): Promise<Array<{ address: string; amount: string }>>;
  getMultipleAccounts(addresses: string[]): Promise<Array<RpcAccountInfo | null>>;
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
  const addresses = [...new Set(largest.filter((account) => BigInt(account.amount) > 0n).map((account) => account.address))];
  if (addresses.length === 0) return [];
  const accounts = await source.getMultipleAccounts(addresses);
  if (accounts.length !== addresses.length) throw new Error("incomplete token account metadata for " + mint);

  const byOwner = new Map<string, bigint>();
  let observed = 0n;
  for (const [index, address] of addresses.entries()) {
    const account = accounts[index];
    if (!account || account.executable || !isTokenProgram(account.owner)) {
      throw new Error("could not resolve token account owner for " + address);
    }
    const data = decodeAccountData(account);
    // Extended Token-2022 accounts have an Account type byte (2) after the base layout.
    // Multisig accounts use a reserved 355-byte layout; neither they nor mints are holders.
    const extended = TOKEN_2022_PROGRAM.equals(account.owner) &&
      data.length > TOKEN_ACCOUNT_MIN_LENGTH && data.length !== 355 && data[TOKEN_ACCOUNT_MIN_LENGTH] === 2;
    const state = data[108]; // initialized (1) or frozen (2)
    if ((data.length !== TOKEN_ACCOUNT_MIN_LENGTH && !extended) || (state !== 1 && state !== 2)) {
      throw new Error("invalid token account data for " + address);
    }
    const decoded = decodeTokenAccount(address, data);
    if (!decoded.mint.equals(mint)) throw new Error("token account mint mismatch for " + address);
    // Use the balance read with the owner, not a possibly stale balance from the largest list.
    if (decoded.amount <= 0n) continue;
    observed += decoded.amount;
    const owner = decoded.owner.toBase58();
    byOwner.set(owner, (byOwner.get(owner) ?? 0n) + decoded.amount);
  }
  // Supply and account metadata are separate observations; do not report impossible shares.
  if (observed > total) throw new RangeError("holder balances exceed total supply");
  // Sum base units before rounding down to basis points.
  const facts: HolderFact[] = [...byOwner].map(([address, amount]) => ({ address, shareBps: Number((amount * 10_000n) / total) }));
  facts.sort((a, b) => b.shareBps - a.shareBps);
  return facts;
}

import type { HolderFact } from "@bark/alerts";
import { decodeAccountData, decodeTokenAccount, isTokenProgram, TOKEN_2022_PROGRAM, TOKEN_ACCOUNT_MIN_LENGTH, type RpcAccountInfo } from "@bark/solana";
import { assertHolderConservation, parseHolderAmount } from "@bark/market-intel";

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

export interface HolderShareReport {
  facts: HolderFact[];
  identity: "owner";
  /** Only balances for accounts selected by the largest-accounts read, not all owner accounts. */
  coverage: "largest-accounts-only";
  /** These RPC methods discard context slots; no same-slot or freshness guarantee. */
  observationContext: "unknown";
  totalSupply: bigint;
  listedSupply: bigint;
  observedSupply: bigint;
  largestRows: number;
  resolvedAccounts: number;
}

export async function holderShareReport(source: HolderSource, mint: string): Promise<HolderShareReport> {
  const supply = await source.getTokenSupply(mint);
  if (supply === null) {
    throw new Error("no token supply for " + mint);
  }
  if (!Number.isInteger(supply.decimals) || supply.decimals < 0 || supply.decimals > 255) {
    throw new RangeError("invalid token supply decimals for " + mint);
  }
  const total = parseHolderAmount(supply.amount);
  if (total <= 0n) {
    throw new Error("token supply is zero for " + mint);
  }
  const largest = await source.getTokenLargestAccounts(mint);
  const seen = new Set<string>();
  const listedAmounts: bigint[] = [];
  const addresses: string[] = [];
  for (const account of largest) {
    if (typeof account.address !== "string" || account.address.trim() === "") throw new TypeError("missing token account address");
    if (seen.has(account.address)) throw new Error("duplicate token account in largest-account snapshot");
    seen.add(account.address);
    const amount = parseHolderAmount(account.amount);
    listedAmounts.push(amount);
    if (amount > 0n) addresses.push(account.address);
  }
  const listedSupply = assertHolderConservation(listedAmounts, total);
  const accounts = addresses.length === 0 ? [] : await source.getMultipleAccounts(addresses);
  if (accounts.length !== addresses.length) throw new Error("incomplete token account metadata for " + mint);

  const byOwner = new Map<string, bigint>();
  const resolvedAmounts: bigint[] = [];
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
    resolvedAmounts.push(decoded.amount);
    if (decoded.amount === 0n) continue;
    const owner = decoded.owner.toBase58();
    byOwner.set(owner, (byOwner.get(owner) ?? 0n) + decoded.amount);
  }
  // Supply and account metadata are separate observations; do not report impossible shares.
  const observedSupply = assertHolderConservation(resolvedAmounts, total);
  // Sum base units before rounding down to basis points.
  const facts: HolderFact[] = [...byOwner].map(([address, amount]) => ({ address, shareBps: Number((amount * 10_000n) / total) }));
  facts.sort((a, b) => b.shareBps - a.shareBps);
  return { facts, identity: "owner", coverage: "largest-accounts-only", observationContext: "unknown",
    totalSupply: total, listedSupply, observedSupply, largestRows: largest.length, resolvedAccounts: accounts.length };
}

export async function holderShares(source: HolderSource, mint: string): Promise<HolderFact[]> {
  // TODO(frontier: F16) The protected CLI caller must propagate coverage and unknown context
  // rather than presenting these observed owner-account balances as a complete distribution.
  return (await holderShareReport(source, mint)).facts;
}

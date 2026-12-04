import type { SolanaRpc } from "@bark/solana";
import { PublicKey, decodeAccountData, decodeTokenAccount, TOKEN_ACCOUNT_MIN_LENGTH } from "@bark/solana";
import { assertHolderConservation } from "./holders.js";

/**
 * Full holder sets, not the top twenty.
 *
 * getTokenLargestAccounts caps at 20 accounts. The only public-RPC route to every holder is
 * getProgramAccounts on the token programs, filtered by mint alone. The size filter is deliberately absent:
 * Token-2022 accounts carrying extensions are longer than 165 bytes, and a dataSize filter would drop them
 * silently. That is one scan per mint: expensive, rate-limited on public endpoints, and honest about both.
 *
 * Token accounts are aggregated by owner, because a holder may own several accounts. Amounts are base
 * units; the caller divides by the mint supply.
 */

export const SPL_TOKEN_PROGRAM_ID = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
export const TOKEN_2022_PROGRAM_ID = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";

export interface TokenHolder {
  owner: string;
  amount: bigint;
}

export interface FullHolderSet {
  holders: TokenHolder[];
  identity: "owner";
  observedSupply: bigint;
  /** Null when the separate supply observation was not provided. */
  totalSupply: bigint | null;
  /** Account rows examined across both programs, including rows that did not decode. */
  accountsScanned: number;
  /** Rows validated and decoded for the requested mint, absent only in older scan records. */
  accountsDecoded?: number;
  /** Accounts excluded from holder aggregation (decode failure, another mint or no balance). */
  skipped: number;
}

/** Pure aggregation: token accounts in, holders out. Useful without a network. */
export function aggregateTokenAccounts(
  accounts: Array<{ owner: string; mint: string; amount: bigint }>,
  mint: string,
): { holders: TokenHolder[]; skipped: number } {
  const byOwner = new Map<string, bigint>();
  let skipped = 0;
  assertHolderConservation(accounts.map(account => account.amount), null);
  for (const account of accounts) {
    if (account.mint !== mint) { skipped += 1; continue; }
    if (account.amount <= 0n) { skipped += 1; continue; }
    byOwner.set(account.owner, (byOwner.get(account.owner) ?? 0n) + account.amount);
  }
  const holders = [...byOwner.entries()].map(([owner, amount]) => ({ owner, amount }));
  holders.sort((a, b) => (a.amount === b.amount ? 0 : a.amount > b.amount ? -1 : 1));
  return { holders, skipped };
}

/**
 * Scans both token programs for every account of one mint.
 *
 * A public endpoint may refuse getProgramAccounts or throttle it; that surfaces as a thrown error
 * rather than an empty holder list, because "no holders" and "could not scan" are different answers.
 */
export async function fetchFullHolders(rpc: SolanaRpc, mint: string, totalSupply: bigint | null = null): Promise<FullHolderSet> {
  const accounts: Array<{ owner: string; mint: string; amount: bigint }> = [];
  const decodedAddresses = new Set<string>();
  let accountsScanned = 0;
  let skipped = 0;
  for (const programId of [SPL_TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID]) {
    const rows = await rpc.getProgramAccounts(programId, {
      encoding: "base64",
      // no dataSize: Token-2022 extension accounts are longer than the 165-byte base layout
      filters: [{ memcmp: { offset: 0, bytes: mint } }],
    });
    for (const row of rows) {
      accountsScanned += 1;
      let decoded;
      try {
        const account = row.account;
        if (account.owner !== programId || account.executable !== false) {
          throw new Error("unexpected holder account program or executable state");
        }
        const data = decodeAccountData(account);
        // A raw token-account prefix alone does not establish the account type.
        // Legacy SPL accounts are fixed-size; Token-2022 extension accounts
        // have the Account type byte after the base layout, except multisigs.
        const extended = programId === TOKEN_2022_PROGRAM_ID &&
          data.length > TOKEN_ACCOUNT_MIN_LENGTH && data.length !== 355 &&
          data[TOKEN_ACCOUNT_MIN_LENGTH] === 2;
        const state = data[108];
        if ((data.length !== TOKEN_ACCOUNT_MIN_LENGTH && !extended) || (state !== 1 && state !== 2)) {
          throw new Error("invalid holder account type or state");
        }
        decoded = decodeTokenAccount(new PublicKey(row.pubkey), data);
        if (!decoded.mint.equals(mint)) throw new Error("holder account mint mismatch");
      } catch {
        skipped += 1;
        continue;
      }
      if (decodedAddresses.has(row.pubkey)) throw new Error("duplicate token account in holder scan");
      decodedAddresses.add(row.pubkey);
      accounts.push({ owner: decoded.owner.toBase58(), mint: decoded.mint.toBase58(), amount: decoded.amount });
    }
  }
  const aggregated = aggregateTokenAccounts(accounts, mint);
  const observedSupply = assertHolderConservation(aggregated.holders.map(holder => holder.amount), totalSupply);
  return { holders: aggregated.holders, identity: "owner", observedSupply, totalSupply,
    accountsScanned, accountsDecoded: accounts.length, skipped: skipped + aggregated.skipped };
}

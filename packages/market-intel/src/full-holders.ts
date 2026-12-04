import type { SolanaRpc } from "@bark/solana";
import { PublicKey, decodeTokenAccount } from "@bark/solana";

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
  /** Account rows examined across both programs, including rows that did not decode. */
  accountsScanned: number;
  /** Successfully decoded rows, absent only in older scan records. */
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
  for (const account of accounts) {
    if (account.mint !== mint) { skipped += 1; continue; }
    if (account.amount <= 0n) { skipped += 1; continue; }
    byOwner.set(account.owner, (byOwner.get(account.owner) ?? 0n) + account.amount);
  }
  const holders = [...byOwner.entries()].map(([owner, amount]) => ({ owner, amount }));
  holders.sort((a, b) => (a.amount === b.amount ? 0 : a.amount > b.amount ? -1 : 1));
  return { holders, skipped };
}

interface ProgramAccount {
  pubkey: string;
  account: { data: [string, string] };
}

/**
 * Scans both token programs for every account of one mint.
 *
 * A public endpoint may refuse getProgramAccounts or throttle it; that surfaces as a thrown error
 * rather than an empty holder list, because "no holders" and "could not scan" are different answers.
 */
export async function fetchFullHolders(rpc: SolanaRpc, mint: string): Promise<FullHolderSet> {
  const accounts: Array<{ owner: string; mint: string; amount: bigint }> = [];
  let accountsScanned = 0;
  let skipped = 0;
  for (const programId of [SPL_TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID]) {
    const rows = await rpc.getProgramAccounts(programId, {
      encoding: "base64",
      // no dataSize: Token-2022 extension accounts are longer than the 165-byte base layout
      filters: [{ memcmp: { offset: 0, bytes: mint } }],
    });
    for (const row of rows as ProgramAccount[]) {
      accountsScanned += 1;
      try {
        const decoded = decodeTokenAccount(new PublicKey(row.pubkey), new Uint8Array(Buffer.from(row.account.data[0], "base64")));
        accounts.push({ owner: decoded.owner.toBase58(), mint: decoded.mint.toBase58(), amount: decoded.amount });
      } catch {
        skipped += 1;
      }
    }
  }
  const aggregated = aggregateTokenAccounts(accounts, mint);
  return { holders: aggregated.holders, accountsScanned, accountsDecoded: accounts.length, skipped: skipped + aggregated.skipped };
}

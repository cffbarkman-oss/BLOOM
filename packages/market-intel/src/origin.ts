import type { SolanaRpc } from "@bark/solana";

/**
 * Walking an address history back toward its first transaction, and naming the programs it touched.
 *
 * The manual version of this took six pages and still did not reach Believe's creation. The tool does not
 * make the walk cheap; it makes it explicit - it reports how many signatures it read, whether it reached
 * the end, and which programs the earliest transaction in the window invoked. "Not reached" is a result,
 * not a failure.
 */

export interface OriginPage {
  signature: string;
}

export interface OriginWalk {
  /** Newest first, as the chain returns them. */
  signatures: string[];
  pages: number;
  /** True when a short page proved there is nothing older. */
  reachedEnd: boolean;
}

export async function walkSignatureHistory(
  fetchPage: (before: string | undefined) => Promise<OriginPage[]>,
  maxPages: number,
  limit = 1_000,
): Promise<OriginWalk> {
  if (!Number.isInteger(maxPages) || maxPages <= 0) throw new Error("maxPages must be a positive integer");
  const signatures: string[] = [];
  let pages = 0;
  let before: string | undefined;
  while (pages < maxPages) {
    const page = await fetchPage(before);
    pages += 1;
    if (page.length === 0) return { signatures, pages, reachedEnd: true };
    for (const entry of page) signatures.push(entry.signature);
    before = page[page.length - 1]!.signature;
    if (page.length < limit) return { signatures, pages, reachedEnd: true };
  }
  return { signatures, pages, reachedEnd: false };
}

/** Program ids invoked by a jsonParsed transaction, top-level and inner, deduplicated and sorted. */
export function programIdsFromParsedTransaction(transaction: unknown): string[] {
  const found = new Set<string>();
  const message = (transaction as { transaction?: { message?: { instructions?: unknown[] } } })?.transaction?.message;
  const collect = (instructions: unknown): void => {
    if (!Array.isArray(instructions)) return;
    for (const instruction of instructions as Array<{ programId?: unknown }>) {
      if (typeof instruction?.programId === "string") found.add(instruction.programId);
    }
  };
  collect(message?.instructions);
  const meta = (transaction as { meta?: { innerInstructions?: Array<{ instructions?: unknown[] }> } })?.meta;
  for (const inner of meta?.innerInstructions ?? []) collect(inner.instructions);
  return [...found].sort();
}

export interface OriginResult {
  address: string;
  signaturesWalked: number;
  pages: number;
  reachedEnd: boolean;
  earliestSignature: string | null;
  programs: string[];
}

/** Walks back at most maxPages and names the programs in the earliest transaction it could reach. */
export async function findOriginPrograms(rpc: SolanaRpc, address: string, maxPages = 3): Promise<OriginResult> {
  const walk = await walkSignatureHistory(async (before) => rpc.getSignaturesForAddress(address, { limit: 1_000, before }), maxPages);
  if (walk.signatures.length === 0) {
    return { address, signaturesWalked: 0, pages: walk.pages, reachedEnd: true, earliestSignature: null, programs: [] };
  }
  const earliestSignature = walk.signatures[walk.signatures.length - 1]!;
  const transaction = await rpc.getTransaction(earliestSignature);
  return {
    address,
    signaturesWalked: walk.signatures.length,
    pages: walk.pages,
    reachedEnd: walk.reachedEnd,
    earliestSignature,
    programs: transaction === null ? [] : programIdsFromParsedTransaction(transaction),
  };
}

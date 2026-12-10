/** Exact raw units, with their asset identity and independently known precision. */
export interface Denominated {
  amount: bigint;
  mint: string;
  decimals: number | null;
}

export type Denomination = Pick<Denominated, "mint" | "decimals">;

/** Missing asset identity is not evidence that two amounts share a currency. */
export const UNKNOWN_QUOTE_MINT = "unknown";
export const NATIVE_SOL_MINT = "So11111111111111111111111111111111111111112";

/** Read metadata only; never infer SOL from a missing mint or a source name. */
export function quoteDenomination(mint: unknown, decimals: unknown = undefined): Denomination {
  if (typeof mint !== "string" || mint.trim() === "" || mint.trim() !== mint || mint === UNKNOWN_QUOTE_MINT) {
    return { mint: UNKNOWN_QUOTE_MINT, decimals: null };
  }
  // The canonical wrapped native mint represents the same lamport-sized unit.
  if (mint === NATIVE_SOL_MINT && (decimals === undefined || decimals === null)) {
    return { mint, decimals: 9 };
  }
  if (decimals === undefined || decimals === null) return { mint, decimals: null };
  if (typeof decimals !== "number" || !Number.isInteger(decimals) || decimals < 0 || decimals > 255
    || (mint === NATIVE_SOL_MINT && decimals !== 9)) {
    return { mint: UNKNOWN_QUOTE_MINT, decimals: null };
  }
  return { mint, decimals };
}

/** A key for exact raw-unit aggregation. Unresolved identity has no usable key. */
export function denominationKey(value: Denomination): string | null {
  if (value.mint === UNKNOWN_QUOTE_MINT || typeof value.mint !== "string" || value.mint.trim() === "" || value.mint.trim() !== value.mint
      || (value.decimals !== null && (!Number.isInteger(value.decimals) || value.decimals < 0 || value.decimals > 255))
      || (value.mint === NATIVE_SOL_MINT && value.decimals !== 9)) {
    return null;
  }
  return JSON.stringify([value.mint, value.decimals]);
}

/** No conversion, no price lookup: both amount labels must agree exactly.
 * Null precision is allowed only with a known mint and equally unresolved precision.
 */
export function sameDenomination(left: Denomination, right: Denomination): boolean {
  const key = denominationKey(left);
  return key !== null && key === denominationKey(right);
}

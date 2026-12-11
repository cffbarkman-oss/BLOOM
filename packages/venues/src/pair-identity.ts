/** Provider-reported pair identity; names and symbols are not identifiers. */
export interface VenuePairIdentity {
  chainId: string;
  venue: string;
  pairAddress: string;
  baseMint: string;
  quoteMint: string;
}

export type PairIdentityValidation =
  | { status: "valid"; identity: VenuePairIdentity }
  | { status: "mismatch" | "malformed" };

export function isIdentity(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.trim() === value;
}

export function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined;
}

/** Check all identity fields, optionally matching a known chain, pair or oriented
 * mint pair, or requiring a requested token on either side of the pair. */
export function validateVenuePairIdentity(value: unknown, scope: Partial<VenuePairIdentity> & { mint?: string } = {}): PairIdentityValidation {
  const row = asRecord(value);
  const chainId = row?.chainId;
  const venue = row?.venue;
  const pairAddress = row?.pairAddress;
  const baseMint = row?.baseMint;
  const quoteMint = row?.quoteMint;
  if (!isIdentity(chainId) || !isIdentity(venue) || !isIdentity(pairAddress) ||
    !isIdentity(baseMint) || !isIdentity(quoteMint)) return { status: "malformed" };
  const identity = { chainId, venue, pairAddress, baseMint, quoteMint };
  for (const key of Object.keys(identity) as (keyof VenuePairIdentity)[]) {
    if (scope[key] !== undefined && scope[key] !== identity[key]) return { status: "mismatch" };
  }
  if (scope.mint !== undefined && baseMint !== scope.mint && quoteMint !== scope.mint) return { status: "mismatch" };
  return { status: "valid", identity };
}

/** Adapt DexScreener's wire fields; validation itself is shared with normalized rows. */
export function validateDexPairIdentity(value: unknown, scope: Partial<VenuePairIdentity> & { mint?: string } = {}): PairIdentityValidation {
  const row = asRecord(value);
  return validateVenuePairIdentity({
    chainId: row?.chainId,
    venue: row?.dexId,
    pairAddress: row?.pairAddress,
    baseMint: asRecord(row?.baseToken)?.address,
    quoteMint: asRecord(row?.quoteToken)?.address,
  }, scope);
}

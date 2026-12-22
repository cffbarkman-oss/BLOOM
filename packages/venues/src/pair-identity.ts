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

/** Control characters (C0, DEL and C1), line and paragraph separators, and lone UTF-16 surrogates.
 * Unicode mode reads a well-formed surrogate pair as a single code point, so `\p{Cs}` matches only a
 * lone half. No chain, venue, pair or mint identifier holds one of these. Each one can split a log
 * line, steer a terminal or fail a later UTF-8 encode. An identity holding one is malformed; it is
 * never cleaned. */
const UNSAFE_IDENTITY_CHARACTER = /[\p{Cc}\p{Zl}\p{Zp}\p{Cs}]/u;

/** An EVM address: 0x and 40 hex digits. Base58 has no `0`, so no Solana mint has this shape. */
const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;

export function isIdentity(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.trim() === value
    && !UNSAFE_IDENTITY_CHARACTER.test(value);
}

export function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined;
}

/** Whether two mints name one token. Base58 mints are case-sensitive and compare exactly. EVM
 * address case is only an EIP-55 checksum, so two EVM addresses compare case-insensitively. */
function sameMint(a: string, b: string): boolean {
  return a === b || (EVM_ADDRESS.test(a) && EVM_ADDRESS.test(b) && a.toLowerCase() === b.toLowerCase());
}

/** Check all identity fields, optionally matching a known chain, pair or oriented
 * mint pair, or requiring a requested token on either side of the pair.
 *
 * A row whose base and quote name one token is malformed. A token cannot be paired with itself,
 * and such a row would meet a `mint` scope on both sides.
 *
 * An absent scope (`undefined` or `null`) matches every well-formed row. Any other scope that is
 * not a plain object (a bare mint string, an array, a number) cannot be read, so the row is a
 * mismatch: an unreadable scope never widens the match to every pair. Scope fields compare exactly. */
export function validateVenuePairIdentity(value: unknown, scope: Partial<VenuePairIdentity> & { mint?: string } = {}): PairIdentityValidation {
  const row = asRecord(value);
  const chainId = row?.chainId;
  const venue = row?.venue;
  const pairAddress = row?.pairAddress;
  const baseMint = row?.baseMint;
  const quoteMint = row?.quoteMint;
  if (!isIdentity(chainId) || !isIdentity(venue) || !isIdentity(pairAddress) ||
    !isIdentity(baseMint) || !isIdentity(quoteMint)) return { status: "malformed" };
  if (sameMint(baseMint, quoteMint)) return { status: "malformed" };
  const wanted = (scope as unknown) === null ? {} : asRecord(scope);
  if (wanted === undefined) return { status: "mismatch" };
  const identity = { chainId, venue, pairAddress, baseMint, quoteMint };
  for (const key of Object.keys(identity) as (keyof VenuePairIdentity)[]) {
    if (wanted[key] !== undefined && wanted[key] !== identity[key]) return { status: "mismatch" };
  }
  if (wanted.mint !== undefined && baseMint !== wanted.mint && quoteMint !== wanted.mint) return { status: "mismatch" };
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

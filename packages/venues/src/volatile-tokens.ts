/**
 * Choosing which mints are worth watching.
 *
 * A watchlist costs one request per mint per round, so it should hold tokens where liquidity is most likely
 * to move: high 24h volume relative to the liquidity backing it. The function is pure and takes already
 * aggregated rows - one per mint - because a mint can trade on several venues and the caller decides how to
 * combine them.
 *
 * Caller mistakes throw before any row is ranked: `rows` must be a dense array of objects, and `options`,
 * when given, must be a plain object. A wrong type throws `TypeError` and an out-of-range value throws
 * `RangeError`. Bad data inside a row is dropped instead, so it is never ranked: a mint that is not a
 * non-empty string without surrounding whitespace, liquidity that is not finite or is under the floor, volume
 * that is negative or not finite, or a turnover too large to represent. Every returned turnover is a finite
 * number of zero or more. The order does not depend on the order of the input rows (see `compareVolatility`).
 */

export interface TokenLiquidityRow {
  mint: string;
  liquidityUsd: number;
  volume24hUsd: number;
}

export interface VolatileOptions {
  /**
   * Rows below this liquidity are excluded: a thin pair moves for reasons that are not a rug. Must be a finite
   * number above zero, because a zero floor admits zero-liquidity rows and turnover would divide by zero.
   * Defaults to 5000.
   */
  minLiquidityUsd?: number;
  /** Most tokens returned; a non-negative integer. Defaults to 10. */
  limit?: number;
}

export interface VolatileToken extends TokenLiquidityRow {
  /** 24h volume divided by liquidity; higher means the pair turns over faster. Always finite and never negative. */
  turnover: number;
}

const DEFAULT_MIN_LIQUIDITY_USD = 5000;
const DEFAULT_LIMIT = 10;

export function selectVolatileTokens(rows: TokenLiquidityRow[], options: VolatileOptions = {}): VolatileToken[] {
  if (!isPlainObject(options)) throw new TypeError("options must be a plain object");
  // Destructuring reads each option once, so an accessor cannot pass the check with one value and then use
  // another. Only `undefined` takes the default; `null` is a wrong type.
  const { minLiquidityUsd = DEFAULT_MIN_LIQUIDITY_USD, limit = DEFAULT_LIMIT } = options;
  if (typeof minLiquidityUsd !== "number") throw new TypeError("minLiquidityUsd must be a number");
  if (!Number.isFinite(minLiquidityUsd) || minLiquidityUsd <= 0) {
    throw new RangeError("minLiquidityUsd must be a finite number greater than zero");
  }
  if (typeof limit !== "number") throw new TypeError("limit must be a number");
  if (!Number.isInteger(limit) || limit < 0) throw new RangeError("limit must be a non-negative integer");
  if (!Array.isArray(rows)) throw new TypeError("rows must be an array");

  const best = new Map<string, TokenLiquidityRow>();
  // An index loop, not for-of: a hole must throw rather than read as undefined or through the prototype chain.
  for (let index = 0; index < rows.length; index += 1) {
    if (!Object.hasOwn(rows, index)) throw new TypeError(`rows[${index}] is a hole; rows must be a dense array`);
    const row = rows[index];
    if (typeof row !== "object" || row === null || Array.isArray(row)) {
      throw new TypeError(`rows[${index}] must be a non-null object`);
    }
    // One read per field: the checks and the returned row see the same values even if a field is an accessor.
    const { mint, liquidityUsd, volume24hUsd } = row;
    if (!isCanonicalMint(mint)) continue;
    if (!Number.isFinite(liquidityUsd) || liquidityUsd < minLiquidityUsd) continue;
    if (!Number.isFinite(volume24hUsd) || volume24hUsd < 0) continue;
    // A tiny floor admits tiny liquidity, and a large volume over it can overflow to Infinity.
    if (!Number.isFinite(volume24hUsd / liquidityUsd)) continue;
    const existing = best.get(mint);
    if (existing === undefined || replacesSameMint(liquidityUsd, volume24hUsd, existing)) {
      best.set(mint, { ...row, mint, liquidityUsd, volume24hUsd });
    }
  }
  // `+ 0` turns a -0 turnover (from a volume of -0) into 0; every other value is unchanged.
  const selected = [...best.values()].map((row) => ({ ...row, turnover: row.volume24hUsd / row.liquidityUsd + 0 }));
  selected.sort(compareVolatility);
  return selected.slice(0, limit);
}

/** Own prototype is `Object.prototype` or `null`: no array, no class instance, no boxed primitive. */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** A mint address is used as given: an empty or whitespace-padded string is malformed data, not a mint. */
function isCanonicalMint(mint: unknown): mint is string {
  return typeof mint === "string" && mint.length > 0 && mint.trim() === mint;
}

/**
 * Two rows for one mint: the deeper pool wins, as before. At equal depth the busier row wins, so the kept row
 * does not depend on input order and leans towards watching the mint. Fully equal rows keep the first one.
 */
function replacesSameMint(liquidityUsd: number, volume24hUsd: number, existing: TokenLiquidityRow): boolean {
  if (liquidityUsd !== existing.liquidityUsd) return liquidityUsd > existing.liquidityUsd;
  return volume24hUsd > existing.volume24hUsd;
}

/**
 * A total order: higher turnover first, then deeper liquidity, then mint ascending by UTF-16 code units (the
 * `<` operator, never a locale). Mints are unique after deduplication, so no two selected rows ever compare equal.
 */
function compareVolatility(a: VolatileToken, b: VolatileToken): number {
  if (a.turnover !== b.turnover) return a.turnover > b.turnover ? -1 : 1;
  if (a.liquidityUsd !== b.liquidityUsd) return a.liquidityUsd > b.liquidityUsd ? -1 : 1;
  if (a.mint === b.mint) return 0;
  return a.mint < b.mint ? -1 : 1;
}

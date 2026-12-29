/**
 * Profit and loss, from fills.
 *
 * The map's rule (F17) is that PnL comes from balance deltas, never from a provider's number: a
 * provider computes against its own fee assumptions, and the moment fees change the number is wrong
 * in a way nobody can audit. This module takes the fills Bark indexed and computes the rest.
 *
 * Method is FIFO with integer arithmetic in quote units. Floats are avoided on purpose - a PnL that
 * drifts by rounding is indistinguishable from a PnL that drifts because of a bug.
 */

export interface Fill {
  id: string;
  wallet: string;
  mint: string;
  side: "buy" | "sell";
  /** Base units bought or sold. */
  baseSize: bigint;
  /** Quote units paid or received. */
  quoteSize: bigint;
  /** Read-only denomination evidence, absent on unresolved legacy fills. */
  quoteMint?: string;
  /** Explicit precision, absent or null when not observed. */
  quoteDecimals?: number | null;
  /** Unix seconds. */
  at: number;
  /** Chain order, when available; absent on legacy fills. */
  slot?: number;
  transactionIndex?: number;
  /** Occurrence ordinal within the transaction and event source. */
  index?: number;
  signature?: string;
  source?: string;
  /** Explicit reporting-only sequence, e.g. a simulated append order; not on-chain evidence. */
  reportSequence?: number;
}

export interface Lot {
  baseSize: bigint;
  quoteCost: bigint;
}

export interface Position {
  mint: string;
  wallet: string;
  /** Base units still held. */
  baseHeld: bigint;
  /** Quote units still tied up in the held base. */
  costBasis: bigint;
  /** Realized profit, in quote units, can be negative. */
  realizedPnl: bigint;
  /** Average cost per base unit, floored. */
  averageCost: bigint;
  /** True when a sell exceeded the recorded holdings, which means history is incomplete. */
  oversold: boolean;
  /** True means ambiguous order: chronology cannot be established and the FIFO figures are provisional. */
  orderUnknown: boolean;
}

export class PnlError extends Error {
  public override readonly name = "PnlError";
}

function isOrdinal(value: number | undefined): value is number {
  return value !== undefined && Number.isSafeInteger(value) && value >= 0;
}

function compareOrdinal(a: number | undefined, b: number | undefined): number {
  const left = isOrdinal(a) ? a : Infinity;
  const right = isOrdinal(b) ? b : Infinity;
  return left < right ? -1 : left > right ? 1 : 0;
}

function compareSize(a: bigint, b: bigint): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

// The same conservative rule as reporting-cost.ts: only the wrapped native mint implies a precision.
const NATIVE_SOL_MINT = "So11111111111111111111111111111111111111112";

/**
 * The quote identity of a fill is the pair (quoteMint, quoteDecimals); quote amounts can be netted
 * or summed only inside one identity. An absent mint is an identity of its own and never matches a
 * known mint. An unobserved precision (absent or null) never matches an observed one, except that
 * the native mint establishes 9.
 */
function quoteIdentity(fill: Fill): string {
  const decimals = fill.quoteDecimals ?? (fill.quoteMint === NATIVE_SOL_MINT ? 9 : null);
  // The precision is the text after the last "|", so no mint spelling can forge another identity.
  return (fill.quoteMint === undefined ? "absent" : "mint:" + fill.quoteMint) + "|" + (decimals ?? "unobserved");
}

/**
 * True when two fills have different quote identities. Equal fields mean equal identities, so the usual case
 * builds no identity strings. Unequal fields can still share one identity (absent and null, or native and 9).
 */
function hasOtherQuote(a: Fill, b: Fill): boolean {
  if (a.quoteMint === b.quoteMint && a.quoteDecimals === b.quoteDecimals) return false;
  return quoteIdentity(a) !== quoteIdentity(b);
}

/**
 * Numeric positions order observations before any provisional tie break. Occurrence ordinals
 * are authoritative only within a shared transaction and source (checked separately).
 */
function compareChainOrder(a: Fill, b: Fill): number {
  return compareOrdinal(a.slot, b.slot)
    || (isOrdinal(a.slot) ? compareOrdinal(a.transactionIndex, b.transactionIndex)
      || compareOrdinal(a.index, b.index) : 0);
}

/**
 * Stable display estimate only: unknown-order rows have no FIFO chronology. Never choose a lot
 * by signature or ID spelling. Preserve an explicitly supplied reporting sequence; otherwise,
 * use the economic contents solely for reproducibility (buy before sell, then sizes).
 * The orderUnknown marker remains set even when this fallback gives a determinate estimate.
 */
function compareProvisional(a: Fill, b: Fill): number {
  return compareOrdinal(a.reportSequence, b.reportSequence)
    || (a.side === b.side ? 0 : a.side === "buy" ? -1 : 1)
    || compareSize(a.baseSize, b.baseSize)
    || compareSize(a.quoteSize, b.quoteSize);
}

function hasKnownOrder(a: Fill, b: Fill): boolean {
  if (!isOrdinal(a.slot) || !isOrdinal(b.slot)) return false;
  const bothSignatures = typeof a.signature === "string" && a.signature.length > 0
    && typeof b.signature === "string" && b.signature.length > 0;
  const sameSignature = bothSignatures && a.signature === b.signature;
  if (a.slot !== b.slot) return !sameSignature;
  if (isOrdinal(a.transactionIndex) && isOrdinal(b.transactionIndex)) {
    if (a.transactionIndex !== b.transactionIndex) return !sameSignature;
    // Equal numeric positions prove transaction identity unless the signatures contradict.
    if (bothSignatures && !sameSignature) return false;
  } else if (isOrdinal(a.transactionIndex) || isOrdinal(b.transactionIndex) || !sameSignature) {
    return false;
  }
  // The same transaction can also be identified by its signature if both positions are absent.
  // Occurrence ordinals from different event sources are not comparable.
  return typeof a.source === "string" && a.source.length > 0 && a.source === b.source
    && isOrdinal(a.index) && isOrdinal(b.index) && a.index !== b.index;
}

/**
 * Computes a position from fills, oldest first.
 *
 * Use chain order where slots are available throughout the history. For legacy or mixed histories,
 * use timestamps and chain order within each timestamp. Unresolved ties get a deterministic fallback
 * for reproducible estimates, not evidence of chronology. Timestamp fallback is provisional
 * if it reverses known slot/transaction/occurrence order, or leaves order within a slot unknown.
 *
 * Fills quoted in more than one denomination are refused: cost in one asset cannot be subtracted
 * from proceeds in another, and no conversion is attempted here.
 */
export function computePosition(fills: Fill[], wallet: string, mint: string): Position {
  const relevant = fills.filter((fill) => fill.wallet === wallet && fill.mint === mint);
  if (relevant.some((fill) => !Number.isFinite(fill.at) || fill.at < 0)) {
    throw new PnlError("fill timestamp must be a finite nonnegative number");
  }
  if (relevant.some((fill) => fill.side !== "buy" && fill.side !== "sell")) {
    throw new PnlError("fill side must be buy or sell");
  }
  // A Fill is complete by contract. Event extraction diagnoses and excludes unknown amounts;
  // direct callers cannot bypass that validation by passing an incomplete object.
  for (const fill of relevant) {
    if (typeof fill.baseSize !== "bigint") throw new PnlError("fill " + fill.id + " has an unknown base amount");
    if (typeof fill.quoteSize !== "bigint") throw new PnlError("fill " + fill.id + " has an unknown quote amount");
    if (fill.baseSize <= 0n) throw new PnlError("fill " + fill.id + " has a non-positive size");
    if (fill.quoteSize < 0n) throw new PnlError("fill " + fill.id + " has a negative quote amount");
    if (fill.quoteMint === "unknown") throw new PnlError("fill " + fill.id + " has an unknown quote denomination");
  }
  // One position has one unit. A result netted across quote assets would be a number in no unit,
  // so it is refused like an unknown denomination, not returned with a flag.
  const mixed = relevant.find((fill) => hasOtherQuote(fill, relevant[0]!));
  if (mixed !== undefined) {
    throw new PnlError("fill " + mixed.id + " has a different quote denomination from fill " + relevant[0]!.id
      + "; mixed quote denominations cannot be netted into one position");
  }
  const useSlots = relevant.every((fill) => isOrdinal(fill.slot));
  relevant.sort((a, b) => (useSlots ? 0 : a.at - b.at) || compareChainOrder(a, b) || compareProvisional(a, b));
  let lastKnown: Fill | undefined;
  const orderUnknown = relevant.some((fill, index) => {
    if (isOrdinal(fill.slot)) {
      // Do not lose the authoritative sequence at a legacy record without a slot.
      // Checking the known subsequence is linear and does not mix clock and slot order
      // into a pairwise comparator (which can be non-transitive).
      if (lastKnown !== undefined
        && (!hasKnownOrder(lastKnown, fill) || compareChainOrder(lastKnown, fill) >= 0)) return true;
      lastKnown = fill;
    }
    if (index === 0) return false;
    const previous = relevant[index - 1]!;
    return (useSlots || previous.at === fill.at) && !hasKnownOrder(previous, fill);
  });

  const lots: Lot[] = [];
  // Index of the oldest lot still open. Every lot before it is spent and holds zero base and zero cost.
  let firstOpen = 0;
  let realized = 0n;
  let oversold = false;

  for (const fill of relevant) {
    if (fill.side === "buy") {
      lots.push({ baseSize: fill.baseSize, quoteCost: fill.quoteSize });
      continue;
    }

    let remaining = fill.baseSize;
    while (remaining > 0n && firstOpen < lots.length) {
      const lot = lots[firstOpen]!;
      const take = remaining < lot.baseSize ? remaining : lot.baseSize;
      // cost released pro rata; the last slice takes the remainder so no lamport is lost to floor
      const costReleased =
        take === lot.baseSize
          ? lot.quoteCost
          : (lot.quoteCost * take) / lot.baseSize;
      realized -= costReleased;
      lot.baseSize -= take;
      lot.quoteCost -= costReleased;
      remaining -= take;
      if (lot.baseSize === 0n) firstOpen += 1;
    }

    // Round proceeds once per fill, not once per lot, and credit only the matched base units.
    realized += (fill.quoteSize * (fill.baseSize - remaining)) / fill.baseSize;

    if (remaining > 0n) {
      // a sell larger than recorded holdings means the history is incomplete; the honest answer is
      // to flag it rather than invent a cost basis
      oversold = true;
    }
  }

  const baseHeld = lots.reduce((sum, lot) => sum + lot.baseSize, 0n);
  const costBasis = lots.reduce((sum, lot) => sum + lot.quoteCost, 0n);

  return {
    mint,
    wallet,
    baseHeld,
    costBasis,
    realizedPnl: realized,
    averageCost: baseHeld === 0n ? 0n : costBasis / baseHeld,
    oversold,
    orderUnknown,
  };
}

export interface Valuation {
  /** Quote units the holding would fetch at the given price. */
  marketValue: bigint;
  unrealizedPnl: bigint;
}

/**
 * Values a position at a price expressed as a rational. The arithmetic stays exact.
 *
 * Zero is a valid price. A negative one is refused, since a holding cannot be worth less than nothing.
 */
export function valuePosition(position: Position, price: { numerator: bigint; denominator: bigint }): Valuation {
  if (price.denominator <= 0n) throw new PnlError("price denominator must be positive");
  if (price.numerator < 0n) throw new PnlError("price numerator must not be negative");
  const marketValue = (position.baseHeld * price.numerator) / price.denominator;
  return { marketValue, unrealizedPnl: marketValue - position.costBasis };
}

export interface Portfolio {
  wallet: string;
  positions: Position[];
  realizedPnl: bigint;
  /** Absent when no price was supplied for a mint. */
  unrealizedPnl: bigint;
  /** Mints that could not be valued, so the total is visibly incomplete. */
  unvalued: string[];
}

/**
 * Aggregates per-mint positions into a portfolio.
 *
 * A mint with no price is reported as unvalued rather than valued at zero: a portfolio that silently
 * prices an asset at nothing will happily report a total loss. Only an own key of `prices` is a price. A mint
 * can carry any name, and a plain object inherits values under names such as "constructor" and "toString".
 *
 * The totals are single numbers, so the wallet's fills must share one quote denomination. A wallet
 * whose mints are quoted in different assets is refused instead of summed into a total in no unit.
 */
export function portfolio(
  fills: Fill[],
  wallet: string,
  prices: Record<string, { numerator: bigint; denominator: bigint }> = {},
): Portfolio {
  const mints = [...new Set(fills.filter((fill) => fill.wallet === wallet).map((fill) => fill.mint))].sort();
  const own = fills.filter((fill) => fill.wallet === wallet);
  // Sorted by mint, the fills form one run per mint, in the same order as `mints`: < orders strings the way
  // sort() does. The sort is stable, so a run keeps the input order, which decides the error a bad fill
  // raises first. Only strings are ordered this way. If an untyped caller passes any other mint, each mint
  // filters `own` instead, so no fill can be left out of its position.
  const sortable = own.every((fill) => typeof fill.mint === "string");
  const byMint = sortable ? own.slice().sort((a, b) => (a.mint < b.mint ? -1 : a.mint > b.mint ? 1 : 0)) : own;
  let end = 0;
  const positions = mints.map((mint) => {
    if (!sortable) return computePosition(own, wallet, mint);
    const start = end;
    while (end < byMint.length && byMint[end]!.mint === mint) end += 1;
    return computePosition(byMint.slice(start, end), wallet, mint);
  });
  const first = fills.find((fill) => fill.wallet === wallet);
  if (first !== undefined && own.some((fill) => hasOtherQuote(fill, first))) {
    throw new PnlError("portfolio for " + wallet + " spans more than one quote denomination;"
      + " its totals cannot be summed as one unit");
  }
  let realized = 0n;
  let unrealized = 0n;
  const unvalued: string[] = [];
  for (const position of positions) {
    realized += position.realizedPnl;
    // Looked up once, so a held mint is either in the total or in `unvalued`, never both or neither.
    const price = Object.hasOwn(prices, position.mint) ? prices[position.mint] : undefined;
    if (position.baseHeld === 0n) continue;
    if (price === undefined) unvalued.push(position.mint);
    else unrealized += valuePosition(position, price).unrealizedPnl;
  }
  return { wallet, positions, realizedPnl: realized, unrealizedPnl: unrealized, unvalued };
}

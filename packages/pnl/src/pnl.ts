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

/** Legacy fills may omit denomination evidence. Supplied fields must be well formed. */
export function validQuoteMint(value: unknown): value is string | undefined {
  return value === undefined || (typeof value === "string" && value !== "unknown"
    && value.length > 0 && value.trim() === value);
}

export function validQuoteDecimals(value: unknown): value is number | undefined | null {
  return value === undefined || value === null
    || (typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 255);
}

/** Match both quote mint and precision. Only native SOL implies a precision. */
export function hasOtherQuote(a: Fill, b: Fill): boolean {
  if (a.quoteMint !== b.quoteMint) return true;
  const implied = a.quoteMint === NATIVE_SOL_MINT ? 9 : null;
  return (a.quoteDecimals ?? implied) !== (b.quoteDecimals ?? implied);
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

/** A mixed position can be omitted from rankings only after every fill passed validation. */
export class MixedQuoteError extends PnlError {}

/** Copy FIFO inputs explicitly to include non-enumerable fields. */
export function copyFill(fill: Fill, wallet: string, mint: string): Fill {
  const { id, side, baseSize, quoteSize, quoteMint, quoteDecimals, at, slot, transactionIndex,
    index, signature, source, reportSequence } = fill;
  return { id, wallet, mint, side, baseSize, quoteSize, quoteMint, quoteDecimals, at, slot, transactionIndex,
    index, signature, source, reportSequence };
}

function checkQuote(fill: Fill, first: Fill): void {
  if (hasOtherQuote(fill, first)) {
    throw new MixedQuoteError("fill " + fill.id + " has a different quote denomination from fill " + first.id
      + "; mixed quote denominations cannot be netted into one position");
  }
}

function checkTime(fill: Fill): void {
  if (!Number.isFinite(fill.at) || fill.at < 0) throw new PnlError("fill timestamp must be a finite nonnegative number");
}

function checkSide(fill: Fill): void {
  if (fill.side !== "buy" && fill.side !== "sell") throw new PnlError("fill side must be buy or sell");
}

function checkAmounts(fill: Fill): void {
  if (typeof fill.baseSize !== "bigint") throw new PnlError("fill " + fill.id + " has an unknown base amount");
  if (typeof fill.quoteSize !== "bigint") throw new PnlError("fill " + fill.id + " has an unknown quote amount");
  if (fill.baseSize <= 0n) throw new PnlError("fill " + fill.id + " has a non-positive size");
  if (fill.quoteSize < 0n) throw new PnlError("fill " + fill.id + " has a negative quote amount");
  if (fill.quoteMint === "unknown") throw new PnlError("fill " + fill.id + " has an unknown quote denomination");
  if (!validQuoteMint(fill.quoteMint)) {
    throw new PnlError("fill " + fill.id + " quote mint must be a non-empty trimmed string");
  }
  if (!validQuoteDecimals(fill.quoteDecimals)) {
    throw new PnlError("fill " + fill.id + " quote decimals must be an integer from 0 to 255");
  }
}

function checkedFills(fills: readonly Fill[], wallet: string, mint: string): Fill[] {
  const relevant: Fill[] = [];
  fills.forEach(fill => {
    if (typeof fill !== "object" || fill === null) throw new PnlError("expected a fill");
    if (fill.wallet === wallet && fill.mint === mint) relevant.push(copyFill(fill, wallet, mint));
  });
  // Keep batch error precedence independent of the order used for matching.
  relevant.forEach(checkTime);
  relevant.forEach(checkSide);
  relevant.forEach(checkAmounts);
  for (const fill of relevant) checkQuote(fill, relevant[0]!);
  return relevant;
}

function compareBySlot(a: Fill, b: Fill): number {
  return compareChainOrder(a, b) || compareProvisional(a, b);
}

function compareByTime(a: Fill, b: Fill): number {
  return a.at - b.at || compareBySlot(a, b);
}

function emptyBook() {
  return {
    lots: [] as Lot[], firstOpen: 0, baseHeld: 0n, costBasis: 0n, realizedPnl: 0n, unmatchedBase: 0n,
    previous: undefined as Fill | undefined, lastKnown: undefined as Fill | undefined, orderUnknown: false,
  };
}

/**
 * In-memory FIFO for one wallet and mint. Other positions are ignored as in computePosition.
 * Accepts both batches and individual fills. Snapshots take constant time.
 * Ordered updates visit new fills and the lots they consume.
 *
 * A late fill can change any earlier match. Keep private copies for replay.
 * The first slotless observation switches the position to timestamp order.
 */
export class IncrementalFifo {
  readonly #wallet: string;
  readonly #mint: string;
  #history: Fill[] = [];
  #first: Fill | undefined;
  #useSlots = true;
  #book = emptyBook();

  constructor(wallet: string, mint: string, fills: readonly Fill[] = []) {
    this.#wallet = wallet;
    this.#mint = mint;
    this.#append(checkedFills(fills, wallet, mint));
  }

  /** Refusal leaves the previous position intact. */
  add(fill: Fill): void {
    if (typeof fill !== "object" || fill === null) throw new PnlError("expected a fill");
    const { wallet, mint } = fill;
    if (typeof wallet !== "string" || typeof mint !== "string") throw new PnlError("expected a wallet and mint");
    if (wallet !== this.#wallet || mint !== this.#mint) return;
    const next = copyFill(fill, wallet, mint);
    checkTime(next);
    checkSide(next);
    checkAmounts(next);
    if (this.#first) checkQuote(next, this.#first);
    this.#append([next]);
  }

  snapshot(): Position {
    const { baseHeld, costBasis, realizedPnl, unmatchedBase, orderUnknown } = this.#book;
    return {
      mint: this.#mint, wallet: this.#wallet, baseHeld, costBasis, realizedPnl,
      averageCost: baseHeld === 0n ? 0n : costBasis / baseHeld,
      oversold: unmatchedBase > 0n, orderUnknown,
    };
  }

  /** The cumulative shortfall can change in either direction when order changes. */
  get unmatchedBase(): bigint {
    return this.#book.unmatchedBase;
  }

  /** Sort each validated batch together. Rebuild at most once per boundary. */
  #append(batch: Fill[]): void {
    if (batch.length === 0) return;
    this.#first ??= batch[0];
    const useSlots = this.#useSlots && batch.every(fill => isOrdinal(fill.slot));
    const compare = useSlots ? compareBySlot : compareByTime;
    if (batch.length > 1) batch.sort(compare);
    const previous = this.#book.previous;
    const rebuild = previous !== undefined && (useSlots !== this.#useSlots || compare(previous, batch[0]!) > 0);
    this.#useSlots = useSlots;
    if (previous === undefined) {
      this.#history = batch;
    } else {
      for (const fill of batch) this.#history.push(fill);
    }
    if (rebuild) {
      this.#book = emptyBook();
      this.#history.sort(compare);
    }
    for (const fill of rebuild ? this.#history : batch) this.#take(fill);
  }

  #take(fill: Fill): void {
    const book = this.#book;
    // Keep checking chain order across intervening legacy rows.
    if (isOrdinal(fill.slot)) {
      const known = book.lastKnown;
      if (known && (!hasKnownOrder(known, fill) || compareChainOrder(known, fill) >= 0)) book.orderUnknown = true;
      book.lastKnown = fill;
    }
    if (book.previous?.at === fill.at && !hasKnownOrder(book.previous, fill)) book.orderUnknown = true;
    book.previous = fill;

    if (fill.side === "buy") {
      book.lots.push({ baseSize: fill.baseSize, quoteCost: fill.quoteSize });
      book.baseHeld += fill.baseSize;
      book.costBasis += fill.quoteSize;
      return;
    }

    let remaining = fill.baseSize;
    while (remaining > 0n && book.firstOpen < book.lots.length) {
      const lot = book.lots[book.firstOpen]!;
      const take = remaining < lot.baseSize ? remaining : lot.baseSize;
      // Floor against the remaining lot. Its last slice releases every remaining quote unit.
      const cost = take === lot.baseSize ? lot.quoteCost : (lot.quoteCost * take) / lot.baseSize;
      book.costBasis -= cost;
      book.realizedPnl -= cost;
      lot.baseSize -= take;
      lot.quoteCost -= cost;
      remaining -= take;
      if (lot.baseSize === 0n) book.firstOpen++;
    }
    if (book.firstOpen === book.lots.length) {
      book.lots.length = 0;
      book.firstOpen = 0;
    }
    // Credit only matched base, rounding proceeds once across all lots.
    const matched = fill.baseSize - remaining;
    book.baseHeld -= matched;
    book.realizedPnl += (fill.quoteSize * matched) / fill.baseSize;
    book.unmatchedBase += remaining;
  }

  /**
   * Prefixes strictly before each nondecreasing instant, plus the whole history.
   * Validate in input order before assigning fills to intervals.
   */
  static atBoundaries(fills: readonly Fill[], wallet: string, mint: string, instants: readonly number[]) {
    const byTime = checkedFills(fills, wallet, mint).sort(compareByTime);
    const fifo = new IncrementalFifo(wallet, mint);
    let count = 0;
    let largestSlot = -1;
    let timestampConflict = false;
    let orderUnknown = false;

    function advance(instant: number): void {
      const start = count;
      const previousMax = largestSlot;
      while (count < byTime.length && byTime[count]!.at < instant) {
        const { slot } = byTime[count++]!;
        if (!isOrdinal(slot)) continue;
        // Across intervals slots must strictly increase. A split slot is also a conflict.
        if (slot <= previousMax) timestampConflict = true;
        if (slot > largestSlot) largestSlot = slot;
      }
      if (count > start) fifo.#append(byTime.slice(start, count));
      orderUnknown ||= fifo.#book.orderUnknown;
    }

    const boundaries = [];
    let previous = -Infinity;
    for (const instant of instants) {
      if (!Number.isFinite(instant) || instant < previous) {
        throw new PnlError("FIFO boundaries must be finite and nondecreasing");
      }
      advance(instant);
      previous = instant;
      boundaries.push({ fills: count, realizedPnl: fifo.#book.realizedPnl, unmatchedBase: fifo.unmatchedBase });
    }
    advance(Infinity);
    return { boundaries, whole: fifo.snapshot(), orderUnknown, timestampConflict };
  }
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
export function computePosition(fills: readonly Fill[], wallet: string, mint: string): Position {
  return new IncrementalFifo(wallet, mint, fills).snapshot();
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
  fills: readonly Fill[],
  wallet: string,
  prices: Record<string, { numerator: bigint; denominator: bigint }> = {},
): Portfolio {
  // Group in input order. Use the same observed denomination for matching and aggregation.
  const byMint = new Map<string, Fill[]>();
  let first: Fill | undefined;
  let mixed = false;
  for (let i = 0; i < fills.length; i++) {
    // Preserve legacy sparse input behaviour. Only holes after the first match were skipped.
    if (first && !(i in fills)) continue;
    const fill = fills[i]!;
    if (fill.wallet !== wallet) continue;
    const row = copyFill(fill, wallet, fill.mint);
    first ??= row;
    mixed ||= hasOtherQuote(row, first);
    const group = byMint.get(row.mint);
    if (group) group.push(row);
    else byMint.set(row.mint, [row]);
  }
  // Report position errors before refusing a mixed total.
  const positions = [...byMint.keys()].sort().map(mint => computePosition(byMint.get(mint)!, wallet, mint));
  if (mixed) {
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

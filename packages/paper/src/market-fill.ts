/** Ends a paper market order at once: filled at a quote that the host holds, or rejected with the reason.
 *
 *   const order = fillPaperMarketOrder(records, intent, quoteFor); // "filled" or "rejected"
 *
 * Simulated only. Nothing here asks a venue, waits, signs or sends, and no fee is added. `quoteFor` answers from
 * what the host already knows. So no reader ever sees the order open.
 *
 * The reasons of a rejection:
 *   unavailable-quote           no answer, or `quoteFor` failed
 *   unknown-quote               the host does not know
 *   quote-mismatch              a quote for another order, account, asset, side or size
 *   invalid-quote               too old, dated ahead, or without a usable amount
 *   insufficient-paper-balance  the account cannot pay
 *
 * Paper accounts settle in US cents. A quote in SOL therefore needs an observed SOL price. A missing, unknown or
 * old price rejects the order for the same reason as such a quote. No price is ever assumed. */
import type { PaperOrderIntent, PaperOrderRecord, PaperRecords } from "./records.js";
import { PAPER_BRIDGE_QUOTE_MAX_AGE_MS } from "./simulated-bridge-choice.js";
import type { PaperQuote, PaperQuoteInput } from "./simulator.js";
import type { PaperObservation, ReturnRatio } from "./types.js";
import { validTime } from "./validation.js";

/** The same limit as the paper bridge. A quote or SOL price of exactly this age still fills an order. */
export const PAPER_MARKET_QUOTE_MAX_AGE_MS = PAPER_BRIDGE_QUOTE_MAX_AGE_MS;

/** How far a quote or SOL price may be dated after its order. A server clock that counts whole seconds is up to
 * 999 ms behind a quote in milliseconds. */
export const PAPER_MARKET_QUOTE_MAX_LEAD_MS = 1_000;

const LAMPORTS_PER_SOL = 1_000_000_000n;
const CENTS_PER_DOLLAR = 100n;

export interface PaperSolPrice {
  /** US dollars for one SOL as an exact fraction. 187.25 is `{ numerator: 18725n, denominator: 100n }`. */
  readonly usdPerSol: ReturnRatio;
  /** Unix milliseconds. */
  readonly observedAtMs: number;
}

/** A `PaperQuote` whose total is in SOL. */
export interface PaperSolQuote extends Omit<PaperQuote, "allInQuoteUnits"> {
  /** Lamports for the whole order, with all quoted costs. */
  readonly allInLamports: bigint;
  readonly solPrice: PaperObservation<PaperSolPrice>;
}

export type PaperMarketQuoteInput = PaperObservation<PaperQuote | PaperSolQuote>;

/** The host's quote for exactly this order, or null when it has none. */
export type PaperMarketQuoteSource = (order: PaperOrderRecord) => PaperMarketQuoteInput | null;

const MISSING: PaperQuoteInput = Object.freeze({ status: "unavailable", reason: "nothing supplied" });
/** The simulator rejects an observation without a value as `invalid-quote`. */
const UNUSABLE: PaperQuoteInput = Object.freeze({ status: "observed", value: null as never });

/** Passes an observed value on. Any other state is kept. */
function whenObserved<T>(given: PaperObservation<T> | null | undefined, use: (value: T) => PaperQuoteInput): PaperQuoteInput {
  if (given == null) return MISSING;
  const { status } = given;
  if (status === "unknown") return { status };
  if (status === "unavailable") return MISSING;
  const value = status === "observed" ? given.value : null;
  return value == null ? UNUSABLE : use(value);
}

function isCurrent(observedAtMs: number, atMs: number): boolean {
  return validTime(observedAtMs) && atMs - observedAtMs <= PAPER_MARKET_QUOTE_MAX_AGE_MS &&
    observedAtMs - atMs <= PAPER_MARKET_QUOTE_MAX_LEAD_MS;
}

function isPositive(value: unknown): value is bigint {
  return typeof value === "bigint" && value > 0n;
}

/** The answer as a quote in cents. Each field is read once. Whether it fits the order is for the simulator to say. */
function toCents(answer: PaperMarketQuoteInput | null, atMs: number): PaperQuoteInput {
  return whenObserved(answer, given => {
    const { mode, accountId, orderId, requestId, baseAssetId, side, baseUnits, quotedAtMs } = given;
    const { allInQuoteUnits, allInLamports, solPrice }: Partial<PaperQuote & PaperSolQuote> = given;
    const quote = (cents: bigint, knownAtMs: number): PaperQuoteInput => ({ status: "observed", value: {
      mode, accountId, orderId, requestId, baseAssetId, side, baseUnits, allInQuoteUnits: cents, quotedAtMs: knownAtMs,
    } });
    if (!isCurrent(quotedAtMs, atMs)) return UNUSABLE;
    if (allInLamports === undefined) return allInQuoteUnits === undefined ? UNUSABLE : quote(allInQuoteUnits, quotedAtMs);
    // Two totals could disagree. So a quote with both is unusable.
    if (allInQuoteUnits !== undefined || !isPositive(allInLamports)) return UNUSABLE;
    return whenObserved(solPrice, ({ usdPerSol, observedAtMs }) => {
      const { numerator, denominator } = usdPerSol;
      if (!isCurrent(observedAtMs, atMs) || !isPositive(numerator) || !isPositive(denominator)) return UNUSABLE;
      const dividend = allInLamports * numerator * CENTS_PER_DOLLAR;
      const divisor = LAMPORTS_PER_SOL * denominator;
      // Whole cents, rounded against the trader. A sale worth under one cent becomes 0 and never fills.
      const cents = side === "buy" ? (dividend + divisor - 1n) / divisor : dividend / divisor;
      // The total is known only once both parts are, so that the fill never comes before its SOL price.
      return quote(cents, Math.max(quotedAtMs, observedAtMs));
    });
  });
}

/** Records the market order and ends it in one step. `createdAtMs` counts as now.
 *
 * An invalid intent throws and records nothing. Limit intents belong in `records.createOrder`. Here one is kept as an
 * open record, and the call throws `limit-unavailable`. */
export function fillPaperMarketOrder(
  records: Pick<PaperRecords, "createOrder" | "simulate">, intent: PaperOrderIntent, quoteFor: PaperMarketQuoteSource,
): PaperOrderRecord {
  const order = records.createOrder(intent);
  const { accountId, id, createdAtMs } = order;
  let quote: PaperQuoteInput;
  try { quote = toCents(quoteFor(order), createdAtMs); }
  catch { quote = MISSING; } // The order exists by now, so a failed source must still end it.
  return records.simulate(accountId, id, quote, createdAtMs);
}

/**
 * One exact-input sell of a launchpad token. The host resolves the listed mint,
 * supplies devnet observations and reads its clock in Unix seconds.
 * Start a new review after each requote or edit.
 * This module has no wallet, transport or signing authority.
 */
export interface MarketSellRequest {
  readonly network: "devnet";
  readonly side: "sell";
  readonly requestId: string;
  readonly tokenMint: string;
  readonly quoteMint: string;
  /** Token base units. */
  readonly amount: bigint;
  /** Bark's entire share, separate from venue and network costs. */
  readonly barkFeeBps: number | bigint;
}

type Missing = { readonly state: "unknown" | "unavailable" } | null;

/** Normalized venue observation for this request. All amounts are base units. */
export type MarketSellQuote = Missing | {
  readonly state: "observed";
  readonly network: "devnet";
  readonly side: "sell";
  readonly requestId: string;
  readonly quoteId: string;
  readonly inputMint: string;
  readonly outputMint: string;
  readonly inAmount: bigint;
  readonly expectedOutput: bigint;
  readonly worstOutput: bigint;
  readonly barkFeeBps: number | bigint;
  readonly quotedAt: number;
  /** First invalid second, supplied by the source. */
  readonly expiresAt: number;
};

/** The seller's spendable balance at ticket preparation, in token base units. */
export type MarketSellBalance = Missing | {
  readonly state: "observed";
  readonly network: "devnet";
  readonly tokenMint: string;
  readonly available: bigint;
  /** Unix second of this observation. */
  readonly observedAt: number;
};

/** Host limits in whole seconds. Each defaults to 30. */
export interface MarketSellLimits {
  readonly maxQuoteLifetimeSeconds?: number;
  readonly maxBalanceAgeSeconds?: number;
}

/** Marketplace consumers read integer base units as decimal text. */
interface SellTerms extends Omit<MarketSellRequest, "amount" | "barkFeeBps"> {
  readonly amount: string;
  readonly barkFeeBps: 0;
  readonly quote: {
    readonly state: "observed";
    readonly quoteId: string;
    readonly expectedOutput: string;
    readonly worstOutput: string;
    readonly quotedAt: number;
    readonly expiresAt: number;
  };
}

export interface MarketSellPreview extends SellTerms {
  readonly previewedAt: number;
}

export interface MarketSellTicket extends SellTerms {
  readonly unsigned: true;
  readonly preview: MarketSellPreview;
}

export type MarketSellRefusal =
  | "invalid-request" | "network-not-devnet" | "not-sell" | "invalid-mint" | "invalid-amount"
  | "bark-fee-unknown" | "bark-fee-not-zero"
  | "quote-unknown" | "quote-unavailable" | "quote-mismatch" | "invalid-output"
  | "invalid-clock" | "quote-expired" | "preview-mismatch"
  | "balance-unknown" | "balance-unavailable" | "balance-mismatch" | "insufficient-balance";

type Refused = { readonly ok: false; readonly reason: MarketSellRefusal };
export type MarketSellReview = Refused | {
  readonly ok: true;
  readonly preview: MarketSellPreview;
  readonly prepareTicket: (shown: MarketSellPreview, balance: MarketSellBalance, now: number) =>
    Refused | { readonly ok: true; readonly ticket: MarketSellTicket };
};

const refused = (reason: MarketSellRefusal): Refused => ({ ok: false, reason });
const DEFAULT_MAX_QUOTE_LIFETIME_SECONDS = 30;
const DEFAULT_MAX_BALANCE_AGE_SECONDS = 30;
const U64_MAX = (1n << 64n) - 1n;
const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

function units(value: unknown, minimum: 0n | 1n = 1n): value is bigint {
  return typeof value === "bigint" && value >= minimum && value <= U64_MAX;
}

function second(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function identifier(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value);
}

/** Leading '1' digits encode zero bytes. Reject the all-zero system program. */
function mint(value: unknown): value is string {
  if (typeof value !== "string" || value.length < 32 || value.length > 44) return false;
  let zeros = 0;
  while (value[zeros] === "1") zeros++;
  const bytes: number[] = [];
  for (let i = zeros; i < value.length; i++) {
    let carry = BASE58.indexOf(value[i]);
    if (carry < 0) return false;
    for (let j = 0; j < bytes.length; j++) {
      carry += bytes[j] * 58;
      bytes[j] = carry & 255;
      carry >>= 8;
    }
    if (carry) bytes.push(carry);
  }
  return bytes.length > 0 && zeros + bytes.length === 32;
}

/** Snapshot only plain data. Reject accessors and unexpected fields, including other fee or signing inputs. */
function snapshot(value: unknown, allowed: readonly string[]): Record<string, unknown> | null {
  if (value === null || typeof value !== "object") return null;
  try {
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) return null;
    const copy: Record<string, unknown> = Object.create(null);
    for (const key of Reflect.ownKeys(value)) {
      if (typeof key !== "string" || !allowed.includes(key)) return null;
      const field = Object.getOwnPropertyDescriptor(value, key);
      if (!field?.enumerable || !Object.hasOwn(field, "value")) return null;
      copy[key] = field.value;
    }
    return copy;
  } catch {
    return null;
  }
}

function feeProblem(value: unknown): MarketSellRefusal | null {
  if (value === 0n || value === 0) return null;
  return typeof value === "bigint" || Number.isFinite(value) ? "bark-fee-not-zero" : "bark-fee-unknown";
}

/**
 * Display the frozen preview. Pass that same object back to prepareTicket.
 * Each review has its own identity, even with identical prices.
 * Supply nondecreasing Unix seconds. Expiry permanently closes this review.
 * A ticket records the terms only. It grants no consent.
 */
export function previewMarketSell(
  request: MarketSellRequest,
  quote: MarketSellQuote,
  now: number,
  limits: MarketSellLimits = {},
): MarketSellReview {
  if (!second(now)) return refused("invalid-clock");
  const intent = snapshot(request, ["network", "side", "requestId", "tokenMint", "quoteMint", "amount", "barkFeeBps"]);
  if (!intent || !identifier(intent.requestId)) return refused("invalid-request");
  const { requestId, tokenMint, quoteMint, amount } = intent;
  if (intent.network !== "devnet") return refused("network-not-devnet");
  if (intent.side !== "sell") return refused("not-sell");
  if (!mint(tokenMint) || !mint(quoteMint) || tokenMint === quoteMint) return refused("invalid-mint");
  if (!units(amount)) return refused("invalid-amount");
  const requestFee = feeProblem(intent.barkFeeBps);
  if (requestFee) return refused(requestFee);

  const observation = snapshot(quote, [
    "state", "network", "side", "requestId", "quoteId", "inputMint", "outputMint", "inAmount",
    "expectedOutput", "worstOutput", "barkFeeBps", "quotedAt", "expiresAt",
  ]);
  if (observation?.state === "unavailable") return refused("quote-unavailable");
  if (observation?.state !== "observed") return refused("quote-unknown");
  const { quoteId, quotedAt, expiresAt, expectedOutput, worstOutput } = observation;
  if (observation.network !== "devnet") return refused("network-not-devnet");
  if (observation.side !== "sell") return refused("not-sell");
  if (observation.requestId !== requestId || observation.inputMint !== tokenMint ||
      observation.outputMint !== quoteMint || observation.inAmount !== amount) return refused("quote-mismatch");
  const quoteFee = feeProblem(observation.barkFeeBps);
  if (quoteFee) return refused(quoteFee);

  const policy = snapshot(limits, ["maxQuoteLifetimeSeconds", "maxBalanceAgeSeconds"]);
  if (!policy) return refused("invalid-request");
  const maxQuoteLifetime = Object.hasOwn(policy, "maxQuoteLifetimeSeconds")
    ? policy.maxQuoteLifetimeSeconds : DEFAULT_MAX_QUOTE_LIFETIME_SECONDS;
  const maxBalanceAge = Object.hasOwn(policy, "maxBalanceAgeSeconds")
    ? policy.maxBalanceAgeSeconds : DEFAULT_MAX_BALANCE_AGE_SECONDS;
  if (!identifier(quoteId) || !second(quotedAt) || !second(expiresAt) ||
      quotedAt > now || expiresAt <= quotedAt ||
      !second(maxQuoteLifetime) || expiresAt - quotedAt > maxQuoteLifetime) return refused("quote-unknown");
  if (now >= expiresAt) return refused("quote-expired");
  if (!second(maxBalanceAge)) return refused("balance-unknown");
  if (!units(expectedOutput) || !units(worstOutput) || worstOutput > expectedOutput) return refused("invalid-output");

  const terms: SellTerms = {
    network: "devnet", side: "sell", requestId, tokenMint, quoteMint, amount: String(amount), barkFeeBps: 0,
    quote: Object.freeze({
      state: "observed", quoteId, quotedAt, expiresAt,
      expectedOutput: String(expectedOutput), worstOutput: String(worstOutput),
    }),
  };
  return reviewTerms(terms, amount, now, maxBalanceAge);
}

function reviewTerms(terms: SellTerms, amount: bigint, previewedAt: number, maxBalanceAge: number): MarketSellReview {
  const preview = Object.freeze({ ...terms, previewedAt });
  let latest = previewedAt;

  // Clock rollback cannot revive expired terms or refresh stale balances.
  function checkClock(current: number): Refused | null {
    if (second(current) && current > latest) latest = current;
    if (latest >= terms.quote.expiresAt) return refused("quote-expired");
    return current === latest ? null : refused("invalid-clock");
  }

  return Object.freeze({
    ok: true,
    preview,
    prepareTicket(shown: MarketSellPreview, balance: MarketSellBalance, current: number) {
      const clockFailure = checkClock(current);
      if (clockFailure) return clockFailure;
      if (shown !== preview) return refused("preview-mismatch");
      const reading = snapshot(balance, ["state", "network", "tokenMint", "available", "observedAt"]);
      // Proxy traps can re-enter this review while snapshotting the balance.
      const advanced = checkClock(current);
      if (advanced) return advanced;
      if (reading?.state === "unavailable") return refused("balance-unavailable");
      if (reading?.state !== "observed" || !units(reading.available, 0n) ||
          !second(reading.observedAt) || reading.observedAt > current ||
          current - reading.observedAt > maxBalanceAge) return refused("balance-unknown");
      if (reading.network !== "devnet" || reading.tokenMint !== terms.tokenMint) return refused("balance-mismatch");
      if (amount > reading.available) return refused("insufficient-balance");
      return { ok: true as const, ticket: Object.freeze({ ...terms, preview, unsigned: true }) };
    },
  });
}

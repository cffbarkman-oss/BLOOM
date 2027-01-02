import { profile } from "@bark/frontier-gates/profile";

import { payoutUnits, PrincipalShortfall, verifyPrefixes, type Binding, type Checkpoint, type Prefix } from "./controller.synthetic.js";

/**
 * Decides whether a marketplace sell preview may be shown, from the liquidity behind it.
 *
 * The controller verifies that custody still holds the pool's sealed principal. The same bank read must show a
 * quote vault that covers the output the preview promises. Only `sufficient` is allowed:
 *
 * | State | When |
 * | --- | --- |
 * | sufficient | all principal is in custody, and the quote vault covers the expected output |
 * | insufficient | the quote vault holds less than that |
 * | withdrawn | the newest read shows that principal left custody |
 * | partial | custody verified, but the quote vault did not |
 * | stale | the reading is too old or was overtaken, or the quote has expired |
 * | unknown | there is no reading, no usable age, or evidence that does not verify |
 *
 * A stale reading is never called withdrawn or sufficient, because the pool may have changed since.
 *
 * The controller covers only its synthetic localnet fixture, so every result carries those labels. A pass is no
 * statement about a live pool and no permission to trade. The module is pure, without wallet or transport. It
 * never builds, signs or sends a transaction.
 */
export type SellLiquidityLabel = "sufficient" | "insufficient" | "withdrawn" | "partial" | "stale" | "unknown";

/** The fields read from a preview. A `MarketSellPreview` of the launch package fits. Amounts are base units as decimal text. */
export interface GuardedSellPreview {
  readonly network: "devnet" | "localnet";
  readonly side: "sell";
  readonly requestId: string;
  readonly tokenMint: string;
  readonly quoteMint: string;
  readonly amount: string;
  readonly barkFeeBps: 0;
  readonly previewedAt: number;
  readonly quote: {
    readonly state: "observed";
    readonly quoteId: string;
    readonly expectedOutput: string;
    readonly worstOutput: string;
    readonly quotedAt: number;
    /** First second at which the quote no longer holds. */
    readonly expiresAt: number;
  };
}

/** The host's own record of the pool that trades this pair. Never fill it from the reading. */
export interface SellMarket {
  readonly tokenMint: string;
  readonly quoteMint: string;
  /** The pool's controller. `binding.state` names the pool. */
  readonly binding: Binding;
  /** The token account that pays sellers, and the authority that must own it. */
  readonly quoteVault: { readonly address: string; readonly owner: string };
}

/** One observation of the pool. The last prefix is the newest bank read, and it must also hold the quote vault. */
export type SellLiquidityReading = { readonly state: "unknown" | "unavailable" } | null | {
  readonly state: "observed";
  /** Unix second of the newest bank read, not of its delivery. */
  readonly observedAt: number;
  /** The effects that the host admitted, as `verifyPrefixes` expects them. */
  readonly expected: readonly Checkpoint[];
  readonly prefixes: readonly Prefix[];
};

export interface MarketplaceSellGuardInput {
  readonly preview: GuardedSellPreview;
  readonly market: SellMarket;
  readonly reading: SellLiquidityReading;
  /** Unix seconds. */
  readonly now: number;
  /** Explicit host policy. An older reading is stale. */
  readonly maxAgeSeconds: number;
  /** `newestSlot` from this pool's last result, or null before the first. An older read is stale. */
  readonly newestSlot: number | null;
}

const REASONS = Object.freeze({
  "preview-malformed": ["unknown", "The sell preview is incomplete or malformed."],
  "other-market": ["unknown", "This liquidity data belongs to another market."],
  "age-unknown": ["unknown", "Bark cannot tell how old this data is."],
  "liquidity-unknown": ["unknown", "The pool's liquidity is unknown."],
  "liquidity-unavailable": ["unknown", "Bark cannot read the pool's liquidity right now."],
  "custody-unverified": ["unknown", "The pool's liquidity could not be verified."],
  "quote-expired": ["stale", "The quote expired. Review a new one."],
  "reading-too-old": ["stale", "The liquidity data is too old."],
  "reading-behind": ["stale", "The liquidity data is older than an earlier reading."],
  "vault-unverified": ["partial", "Only part of the pool's liquidity could be verified."],
  "principal-withdrawn": ["withdrawn", "Liquidity was withdrawn from this pool."],
  "vault-too-small": ["insufficient", "The pool holds less than this quote would pay."],
} as const satisfies Record<string, readonly [Exclude<SellLiquidityLabel, "sufficient">, string]>);
export type SellGuardReason = keyof typeof REASONS;

/** The preview that a result belongs to, in base units. */
export interface GuardedSell {
  readonly requestId: string;
  readonly quoteId: string;
  readonly tokenMint: string;
  readonly quoteMint: string;
  readonly amount: bigint;
  readonly expectedOutput: bigint;
}

/** Verified facts of a fresh reading, in base units. */
export interface SellPoolFacts {
  readonly pool: string;
  readonly slot: number;
  readonly observedAt: number;
  readonly principal: bigint;
  /** At most `principal`. Units that others sent into custody are not counted. */
  readonly principalInCustody: bigint;
  /** What the quote vault holds. Null when it was not verified. That is not zero. */
  readonly quoteReserve: bigint | null;
}
type VerifiedPool = SellPoolFacts & { readonly quoteReserve: bigint };

interface CheckFacts {
  readonly kind: "marketplace-sell-preview-check";
  readonly synthetic: true;
  readonly profile: typeof profile;
  readonly cluster: "localnet";
  readonly coverage: "partial";
  /** Always false. Nothing was signed or sent. */
  readonly sent: false;
  readonly message: string;
  /** The newest verified slot of this pool. Keep it and pass it to the next check. */
  readonly newestSlot: number | null;
}
export interface AllowedMarketplaceSell extends CheckFacts {
  readonly allowed: true;
  readonly state: "sufficient";
  readonly reason: null;
  readonly sell: GuardedSell;
  readonly pool: VerifiedPool;
}
export interface RefusedMarketplaceSell extends CheckFacts {
  readonly allowed: false;
  readonly state: Exclude<SellLiquidityLabel, "sufficient">;
  readonly reason: SellGuardReason;
  /** Null when the preview is malformed. */
  readonly sell: GuardedSell | null;
  /** Null when the state is unknown or stale. */
  readonly pool: SellPoolFacts | null;
}
export type MarketplaceSellCheck = AllowedMarketplaceSell | RefusedMarketplaceSell;

const U64_MAX = (1n << 64n) - 1n;
const labels = { kind: "marketplace-sell-preview-check", synthetic: true, profile, cluster: "localnet", coverage: "partial", sent: false } as const;

/** A whole number of seconds or slots. */
const whole = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;

/** Reads a caller's field once, into plain data. A field that throws or holds code is missing. */
function copied<T>(field: () => T): T | undefined {
  try {
    return structuredClone(field());
  } catch {
    return undefined;
  }
}

/** Positive u64 base units, or null. */
function units(text: unknown): bigint | null {
  if (typeof text !== "string" || !/^[1-9][0-9]{0,19}$/.test(text)) return null;
  const value = BigInt(text);
  return value <= U64_MAX ? value : null;
}

/** The terms and two times of a well-formed preview, else null. */
function readSell(preview: GuardedSellPreview | undefined): { sell: GuardedSell; previewedAt: number; expiresAt: number } | null {
  const quote = preview?.quote;
  if (!preview || !quote || (preview.network !== "devnet" && preview.network !== "localnet") || preview.side !== "sell" ||
      preview.barkFeeBps !== 0 || quote.state !== "observed") return null;
  const { requestId, tokenMint, quoteMint, previewedAt } = preview;
  const { quoteId, quotedAt, expiresAt } = quote;
  if (![requestId, quoteId, tokenMint, quoteMint].every(name => typeof name === "string" && name !== "") || tokenMint === quoteMint ||
      ![quotedAt, previewedAt, expiresAt].every(whole) || quotedAt > previewedAt || previewedAt >= expiresAt) return null;
  const amount = units(preview.amount), expectedOutput = units(quote.expectedOutput), worstOutput = units(quote.worstOutput);
  if (amount === null || expectedOutput === null || worstOutput === null || worstOutput > expectedOutput) return null;
  return { sell: Object.freeze({ requestId, quoteId, tokenMint, quoteMint, amount, expectedOutput }), previewedAt, expiresAt };
}

type PoolFinding = { readonly newestSlot: number | null } & (
  { readonly reason: SellGuardReason; readonly pool: SellPoolFacts | null } | { readonly reason: null; readonly pool: VerifiedPool });

/** What the reading says about the pool, whatever the preview asks. Only verified custody moves the newest slot. */
function judgePool(market: SellMarket | undefined, reading: SellLiquidityReading | undefined, now: unknown, maxAgeSeconds: unknown,
  before: number | null): PoolFinding {
  const nothing = (reason: SellGuardReason, newestSlot = before): PoolFinding => ({ reason, newestSlot, pool: null });
  if (reading?.state === "unavailable") return nothing("liquidity-unavailable");
  if (reading?.state !== "observed") return nothing("liquidity-unknown");
  const { expected, prefixes, observedAt } = reading;
  if (!market || ![expected, prefixes].every(Array.isArray)) return nothing("custody-unverified");
  const { binding, quoteMint, quoteVault } = market;
  let shortfall: bigint | null = null;
  try {
    verifyPrefixes(binding, expected, prefixes);
  } catch (error) {
    // A shortfall that a later read follows, or that only moved between custody vaults, contradicts the controller.
    if (!(error instanceof PrincipalShortfall) || error.index !== prefixes.length - 1 || error.units >= binding.principal)
      return nothing("custody-unverified");
    shortfall = error.units;
  }
  const newest = prefixes[prefixes.length - 1], { slot } = newest;
  if (before !== null && slot < before) return nothing("reading-behind");
  if (!whole(now) || !whole(maxAgeSeconds) || !whole(observedAt) || observedAt > now) return nothing("age-unknown", slot);
  if (now - observedAt > maxAgeSeconds) return nothing("reading-too-old", slot);
  const facts = { pool: binding.state, slot, observedAt, principal: binding.principal, principalInCustody: shortfall ?? binding.principal };
  const unpaid = (reason: SellGuardReason): PoolFinding =>
    ({ reason, newestSlot: slot, pool: Object.freeze({ ...facts, quoteReserve: null }) });
  if (shortfall !== null) return unpaid("principal-withdrawn");
  try {
    const quoteReserve = payoutUnits(newest, quoteVault.address, quoteMint, quoteVault.owner);
    return { reason: null, newestSlot: slot, pool: Object.freeze({ ...facts, quoteReserve }) };
  } catch {
    return unpaid("vault-unverified");
  }
}

/**
 * Checks one sell preview against one liquidity reading. Show the preview only when `allowed` is true. The result
 * is only for the request and quote in `sell`. Every problem with the preview, the market or the reading is a refusal.
 * A malformed `newestSlot` throws. A refusal would make the host lose its place, and an older read could then pass.
 */
export function guardMarketplaceSell(input: MarketplaceSellGuardInput): MarketplaceSellCheck {
  const before = input.newestSlot;
  if (before !== null && !whole(before)) throw new TypeError("newestSlot must be a slot or null");
  const now = copied(() => input.now);
  const market = copied(() => input.market);
  const terms = readSell(copied(() => input.preview));
  // Judged first and always, so that a problem with the preview cannot hide a newer slot.
  const found = judgePool(market, copied(() => input.reading), now, copied(() => input.maxAgeSeconds), before);
  const facts = { ...labels, sell: terms?.sell ?? null, newestSlot: found.newestSlot };
  const refuse = (reason: SellGuardReason, pool: SellPoolFacts | null = null): RefusedMarketplaceSell => {
    const [state, message] = REASONS[reason];
    return Object.freeze({ ...facts, allowed: false, state, reason, message, pool });
  };

  if (terms === null) return refuse("preview-malformed");
  const { sell, previewedAt, expiresAt } = terms;
  if (!whole(now) || previewedAt > now) return refuse("age-unknown");
  if (now >= expiresAt) return refuse("quote-expired");
  if (market && (sell.tokenMint !== market.tokenMint || sell.quoteMint !== market.quoteMint)) return refuse("other-market");
  if (found.reason !== null) return refuse(found.reason, found.pool);
  if (found.pool.quoteReserve < sell.expectedOutput) return refuse("vault-too-small", found.pool);
  return Object.freeze({ ...facts, allowed: true, state: "sufficient", reason: null, sell, pool: found.pool,
    message: "The pool could pay this quote when it was last read." });
}

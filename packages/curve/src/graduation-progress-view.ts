/**
 * How far one launch's bonding curve is from graduating, and which state the curve is in.
 *
 * A read-only view for the M2 launch cycle. It judges one reading of the curve account. It builds no transaction,
 * signs nothing, calls no network and grants no permission. Devnet and localnet only.
 *
 * The state is the one the curve account itself reports. The reserves never create a state. When they
 * contradict the reported one, the state is unknown.
 *
 * - funding: the curve still takes trades. The token has not graduated.
 * - awaiting-migration: the curve is complete, but it has not migrated. The token has not graduated.
 * - graduated: the curve has migrated into its pool. That is final once finalized, so this state does not expire.
 * - unknown: no whole, finalized and current reading of this curve exists. `reason` says what is wrong.
 *
 * Progress is the quote raised against the launch's own target, in bigint base units. It never decides the state:
 * a curve that sells out is complete too, and rounding can leave its raise below the target. The target comes
 * from the launch's `CurveParams`. `ConfigurationA` cannot supply it: those are planning values in whole units.
 *
 * For a recorded M2 run, `network` is the recording's target. Its launch step names the `mint`, and names the `curve`
 * as the pool. `asOfSlot` is the newest finalized slot of the recording. @bark/lifecycle keeps the history of a launch.
 * This view has no memory, so pass it the newest reading.
 */
import { isFrontierPending } from "@bark/frontier";
import { StubCurveEngine, type CurveEngine } from "./engine.js";
import type { CurveParams, CurveState, ExactRational } from "./types.js";

/** There is no way to name another network. */
export type GraduationNetwork = "devnet" | "localnet";

/** An older reading is stale. That is about a minute. The migration view of @bark/launch has the same limit. */
export const GRADUATION_STALE_AFTER_SLOTS = 150;

const LABELS = {
  // Every devnet record carries this exact text (owner rule R4, 8 Dec 2026).
  devnet: "devnet-scaled: not Config A",
  localnet: "localnet: synthetic",
} as const;

/** The launch that the view is about. */
export interface GraduationLaunch {
  readonly network: GraduationNetwork;
  readonly mint: string;
  /** The address of the launch's curve account. */
  readonly curve: string;
  /** Resolved to base units by the host. */
  readonly params: CurveParams;
}

/** One reading of a curve account, as the host decoded it. */
export interface GraduationReading {
  readonly network: string;
  readonly mint: string;
  readonly curve: string;
  readonly slot: number;
  /** Only a finalized reading counts. */
  readonly commitment: "processed" | "confirmed" | "finalized";
  /** The account's own status, in the words of `CurveStatus` (@bark/venues). */
  readonly status: "funding" | "awaiting-migration" | "migrated" | "unknown";
  /** Null for an amount that the host could not read. Never fill in 0. */
  readonly reserves: { readonly [Name in keyof CurveState]: bigint | null } | null;
}

export interface GraduationProgressRequest {
  readonly launch: GraduationLaunch;
  /** Null while the host has no reading. */
  readonly reading: GraduationReading | null;
  /** The newest finalized slot that the host has seen, the reading's own slot included. Null when unknown. */
  readonly asOfSlot: number | null;
  /** Only for the estimate in `buyBudget`. The default is this package's own engine, which is still pending. */
  readonly engine?: Pick<CurveEngine, "graduationThreshold">;
}

export interface GraduationRaise {
  /** What `ratio` measures. @bark/market ranks only this basis. */
  readonly basis: "quote-raised";
  /** Raised / target. Exact, not reduced, and never above 1. */
  readonly ratio: ExactRational;
  /**
   * The ratio in basis points, cut and not rounded. So 10,000 means that the target is reached. The state says whether
   * the curve is complete: a sold-out curve can end at 9,999, and an open one can show 10,000 while tokens are still left.
   */
  readonly bps: number;
  /** The quote that backs the curve. A complete raise can exceed the target. */
  readonly raisedUnits: bigint;
  readonly targetUnits: bigint;
  /** Target minus raised, and 0 once the target is reached. A sold-out curve can keep a small rest, which nobody will ever pay. */
  readonly remainingUnits: bigint;
  readonly tokensSold: bigint;
  readonly tokensForSale: bigint;
}

/**
 * What buyers would still have to pay, fees included. The curve engine calculates it. It is neither an offer nor a fill.
 * Rounding can put it just below `remainingUnits`. It is above 0 even at the target, because tokens are left to sell.
 */
export type GraduationBuyBudget =
  | { readonly status: "simulated"; readonly grossUnits: bigint }
  /** "engine-pending": the engine is not implemented yet (F1). "engine-refused": it gave no usable answer. */
  | { readonly status: "unavailable"; readonly reason: "engine-pending" | "engine-refused" };

export type GraduationDoubt =
  | "no-reading"
  /** A field is missing or is no possible value. */
  | "malformed-reading"
  /** The reading is about another network, mint or curve. */
  | "other-entity"
  | "not-finalized"
  /** The host cannot name the account's status, for example after a venue upgrade. */
  | "status-unknown"
  /** At least one reserve is unknown. */
  | "partial-reading"
  /** `asOfSlot` is missing, or is older than the reading. */
  | "age-unknown"
  | "stale-reading"
  /** The launch's params name no usable sale inventory and quote target. */
  | "targets-unknown"
  /** The status and the reserves cannot both be true. */
  | "contradictory-reading";

interface GraduationFacts {
  readonly ok: true;
  /** Shown with the view: it is not production data. */
  readonly label: (typeof LABELS)[GraduationNetwork];
  readonly network: GraduationNetwork;
  readonly mint: string;
  readonly curve: string;
  /** Slot of the finalized reading that was judged. Null when none could be judged. */
  readonly readingSlot: number | null;
  /** Null when the age cannot be measured. */
  readonly ageSlots: number | null;
}

export type GraduationProgressView = GraduationFacts & (
  | { readonly state: "funding"; readonly raise: GraduationRaise; readonly buyBudget: GraduationBuyBudget; readonly reason: null }
  | { readonly state: "awaiting-migration"; readonly raise: GraduationRaise; readonly buyBudget: null; readonly reason: null }
  /** The migration emptied the curve, so its reserves no longer describe the raise. */
  | { readonly state: "graduated"; readonly raise: null; readonly buyBudget: null; readonly reason: null }
  | { readonly state: "unknown"; readonly raise: null; readonly buyBudget: null; readonly reason: GraduationDoubt }
);

export type GraduationProgressResult =
  | GraduationProgressView
  | { readonly ok: false; readonly reason: "network-not-allowed" | "launch-malformed" };

/** Token balances are u64 on chain. No account can hold more. */
const U64_MAX = 18_446_744_073_709_551_615n;
/** Checks the shape only. */
const ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

type Loose<T> = { readonly [Name in keyof T]?: unknown };

/**
 * A plain copy of untrusted input. Every field is read once, and nothing that the caller does later can change
 * what was judged. Input that cannot be read has no fields.
 */
function copyOf<T extends object>(read: () => T | null): Loose<T> | null {
  try {
    const copy: unknown = structuredClone(read());
    return copy === null || copy === undefined ? null : Object(copy) as Loose<T>;
  } catch {
    return {};
  }
}

function isAddress(value: unknown): value is string {
  return typeof value === "string" && ADDRESS.test(value);
}

function isSlot(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function isBalance(value: unknown, least: bigint): value is bigint {
  return typeof value === "bigint" && value >= least && value <= U64_MAX;
}

/** All four amounts, or why they cannot be used. Pricing reserves include virtual offsets, so only their sign is checked. */
function readReserves(value: unknown): CurveState | "partial-reading" | "malformed-reading" {
  const { tokensSold, virtualTokenReserve, virtualQuoteReserve, actualQuoteReserve } = Object(value) as Loose<CurveState>;
  if ([tokensSold, virtualTokenReserve, virtualQuoteReserve, actualQuoteReserve].some(amount => amount === undefined || amount === null)) {
    return "partial-reading";
  }
  return isBalance(tokensSold, 0n) && isBalance(actualQuoteReserve, 0n) &&
      typeof virtualTokenReserve === "bigint" && virtualTokenReserve > 0n &&
      typeof virtualQuoteReserve === "bigint" && virtualQuoteReserve > 0n
    ? { tokensSold, virtualTokenReserve, virtualQuoteReserve, actualQuoteReserve }
    : "malformed-reading";
}

function measureRaise(reserves: CurveState, targetUnits: bigint, tokensForSale: bigint): GraduationRaise {
  const raisedUnits = reserves.actualQuoteReserve;
  const counted = raisedUnits < targetUnits ? raisedUnits : targetUnits;
  return Object.freeze({
    basis: "quote-raised",
    ratio: Object.freeze({ numerator: counted, denominator: targetUnits }),
    bps: Number((counted * 10_000n) / targetUnits),
    raisedUnits, targetUnits, remainingUnits: targetUnits - counted,
    tokensSold: reserves.tokensSold, tokensForSale,
  });
}

/** Asks the engine for its one read-only estimate. Its answer never changes the state or the raise. */
function estimateBuyBudget(request: GraduationProgressRequest, params: CurveParams, reserves: CurveState): GraduationBuyBudget {
  try {
    const { engine = new StubCurveEngine() } = request;
    const grossUnits: unknown = engine.graduationThreshold(params, reserves);
    // An open curve has tokens left, and they are never free. The rest of the raise is no lower limit: see `soldOut` below.
    if (isBalance(grossUnits, 1n)) return Object.freeze({ status: "simulated", grossUnits });
    return Object.freeze({ status: "unavailable", reason: "engine-refused" });
  } catch (error) {
    return Object.freeze({ status: "unavailable", reason: isFrontierPending(error) ? "engine-pending" : "engine-refused" });
  }
}

/**
 * Builds the view of one launch. No input makes it throw. A launch that cannot be named is refused.
 * A reading that cannot be trusted leaves the state unknown. Unknown is never shown as zero progress.
 */
export function buildGraduationProgressView(request: GraduationProgressRequest): GraduationProgressResult {
  const { network, mint, curve, params } = copyOf(() => request.launch) ?? {};
  if (network !== "devnet" && network !== "localnet") return Object.freeze({ ok: false, reason: "network-not-allowed" });
  if (!isAddress(mint) || !isAddress(curve) || mint === curve) return Object.freeze({ ok: false, reason: "launch-malformed" });
  const facts = { ok: true, label: LABELS[network], network, mint, curve } as const;
  const doubt = (reason: GraduationDoubt, readingSlot: number | null = null, ageSlots: number | null = null) =>
    Object.freeze({ ...facts, readingSlot, ageSlots, state: "unknown", raise: null, buyBudget: null, reason } as const);

  const reading = copyOf(() => request.reading);
  if (reading === null) return doubt("no-reading");
  const { slot, status } = reading;
  if (![reading.network, reading.mint, reading.curve].every(name => typeof name === "string")) return doubt("malformed-reading");
  if (reading.network !== network || reading.mint !== mint || reading.curve !== curve) return doubt("other-entity");
  if (reading.commitment !== "finalized") return doubt("not-finalized");
  if (!isSlot(slot)) return doubt("malformed-reading");

  const { asOfSlot } = copyOf(() => ({ asOfSlot: request.asOfSlot })) ?? {};
  const age = isSlot(asOfSlot) && asOfSlot >= slot ? asOfSlot - slot : null;
  if (status !== "funding" && status !== "awaiting-migration" && status !== "migrated") return doubt("status-unknown", slot, age);
  const reserves = readReserves(reading.reserves);
  if (typeof reserves === "string") return doubt(reserves, slot, age);
  // Finalized and irreversible, so its age does not matter: no later reading can be anything else.
  if (status === "migrated") {
    return Object.freeze({ ...facts, readingSlot: slot, ageSlots: age, state: "graduated", raise: null, buyBudget: null, reason: null });
  }
  if (age === null) return doubt("age-unknown", slot);
  if (age > GRADUATION_STALE_AFTER_SLOTS) return doubt("stale-reading", slot, age);

  const { saleInventory, netQuoteTarget } = Object(params) as Loose<CurveParams>;
  if (!isBalance(saleInventory, 1n) || !isBalance(netQuoteTarget, 1n)) return doubt("targets-unknown", slot, age);
  const reached = reserves.actualQuoteReserve >= netQuoteTarget;
  const soldOut = reserves.tokensSold >= saleInventory;
  // Selling out completes a curve, whatever it raised. A finalized LaunchLab curve on devnet sold out with 1,999,999
  // of 2,000,000 raised. Rounding can also reach the target while tokens are left, and then the curve is still open.
  if (reserves.tokensSold > saleInventory || (status === "funding" ? soldOut : !reached && !soldOut)) {
    return doubt("contradictory-reading", slot, age);
  }
  const raise = measureRaise(reserves, netQuoteTarget, saleInventory);
  const current = { ...facts, readingSlot: slot, ageSlots: age, raise, reason: null };
  return status === "funding"
    ? Object.freeze({ ...current, state: status, buyBudget: estimateBuyBudget(request, params as CurveParams, reserves) })
    : Object.freeze({ ...current, state: status, buyBudget: null });
}

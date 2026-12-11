/**
 * Fee routes: who owns which stream, and how a claim reaches them.
 *
 * Competitors split a trade fee several ways - protocol, creator, referrer, sometimes a holder
 * pool or locked liquidity (F27, F35, F36). Each split is an account-model decision, not a maths
 * one, and the decision that matters is ownership: an address that can claim, and a destination
 * that cannot be redirected.
 *
 * This module turns a policy into a plan: the shares, the destinations, and the claim rules that
 * make each stream collectable exactly once by the right party.
 */

import type { ClaimPolicy, FeeBucket } from "./claims.js";

const BPS = 10_000;

export type RouteId = "protocol" | "creator" | "referral" | "holders" | "liquidity";

export interface Destination {
  /** A wallet may receive; a pda is a program-derived account with seeds. */
  kind: "wallet" | "pda";
  /** Present when kind is wallet. */
  address?: string;
  /** Present when kind is pda; symbolic, resolved by the program. */
  seeds?: string[];
}

export interface FeeRoute {
  id: RouteId;
  /** Share of the platform fee, in basis points. */
  bps: number;
  destination: Destination;
  /** Whether any payer may trigger collection; the destination is never caller-supplied. */
  permissionless: boolean;
  /** Claim bucket this route credits. */
  bucket: FeeBucket;
}

export type RouteErrorCode =
  | "duplicate-route"
  | "negative-bps"
  | "routes-do-not-sum"
  | "missing-protocol"
  | "destination-unspecified"
  | "holder-pool-must-be-pda"
  | "liquidity-must-be-locked";

export interface RouteError {
  code: RouteErrorCode;
  message: string;
}

export function validateRoutes(routes: FeeRoute[]): RouteError[] {
  const errors: RouteError[] = [];
  const seen = new Set<string>();
  let total = 0;

  for (const route of routes) {
    if (seen.has(route.id)) {
      errors.push({ code: "duplicate-route", message: "duplicate route: " + route.id });
    }
    seen.add(route.id);

    if (route.bps < 0) {
      errors.push({ code: "negative-bps", message: route.id + " has a negative share" });
    }
    total += route.bps;

    const specified =
      (route.destination.kind === "wallet" && (route.destination.address ?? "").length > 0) ||
      (route.destination.kind === "pda" && (route.destination.seeds ?? []).length > 0);
    if (!specified) {
      errors.push({ code: "destination-unspecified", message: route.id + " has no destination" });
    }

    if (route.id === "holders" && route.destination.kind !== "pda") {
      errors.push({
        code: "holder-pool-must-be-pda",
        message: "a holder reward pool must be a program-derived account, not a wallet",
      });
    }
    if (route.id === "liquidity" && !route.permissionless) {
      errors.push({
        code: "liquidity-must-be-locked",
        message: "liquidity fees must accrue to a locked position that anyone may collect",
      });
    }
  }

  if (total !== BPS) {
    errors.push({
      code: "routes-do-not-sum",
      message: "routes sum to " + total + " bps; they must sum to exactly 10000 so no fee is unowned",
    });
  }
  if (!seen.has("protocol")) {
    errors.push({ code: "missing-protocol", message: "a protocol route is required to absorb rounding dust" });
  }

  return errors;
}

export function assertRoutes(routes: FeeRoute[]): void {
  const errors = validateRoutes(routes);
  if (errors.length > 0) {
    throw new Error("invalid fee routes - " + errors.map((e) => e.code + ": " + e.message).join("; "));
  }
}

export interface RoutedAmount {
  id: RouteId;
  amount: bigint;
  /** Fraction this route earned but has not been paid, in ten-thousandths of a base unit. */
  carry: bigint;
}

/**
 * Splits a fee across routes.
 *
 * Every non-protocol route is paid in whole units and the protocol receives what is left. That
 * keeps the parts summing exactly to the whole and makes the rounding direction a documented
 * choice instead of an accident.
 *
 * The fraction a route earns below one unit is not dropped: it is returned as that route's
 * `carry`. Pass the carries, keyed by route id, into the next payout and each route is paid a
 * unit as soon as its fractions add up to one, so repeated payouts pay exactly the whole units
 * earned. Until then the protocol amount holds the fraction; it is owed to the route, not
 * protocol revenue. A payout made without carries pays the same amounts as before.
 *
 * One exception, by owner decision (Charlie, 10 Dec 2026): a protocol route with a 0 bps share
 * receives nothing, not what is left. What the other routes are not paid now is then paid to
 * nobody. The amounts sum to less than the fee by exactly that much, it stays where the fee is
 * held, and each route's `carry` records what that route is still owed. A payout never pays more
 * than its own fee, so a later payout does not release that amount; with the carries passed in
 * it stays below one unit per other route. Above 0 bps nothing changes.
 */
export function routePayout(fee: bigint, routes: FeeRoute[], carry: Partial<Record<RouteId, bigint>> = {}): RoutedAmount[] {
  if (fee < 0n) throw new Error("fee cannot be negative");
  assertRoutes(routes);
  if ((carry.protocol ?? 0n) !== 0n) throw new Error("the protocol route takes the remainder and carries nothing");

  const amounts: RoutedAmount[] = [];
  let distributed = 0n;
  for (const route of routes) {
    if (route.id === "protocol") continue;
    const carried = carry[route.id] ?? 0n;
    if (typeof carried !== "bigint" || carried < 0n) throw new Error("a carry must be a non-negative bigint");
    const owed = carried + fee * BigInt(route.bps);
    // never pay out more than this fee; a unit that cannot be paid now stays in the carry
    const whole = owed / BigInt(BPS);
    const amount = whole > fee - distributed ? fee - distributed : whole;
    distributed += amount;
    amounts.push({ id: route.id, amount, carry: owed - amount * BigInt(BPS) });
  }
  // the protocol takes what the other routes are not paid now, so the parts always sum exactly
  // Owner decision (Charlie, 10 Dec 2026): only a protocol share above 0 bps takes it. At 0 bps the
  // protocol takes nothing and that amount stays unpaid, owed to the other routes in their carries.
  const protocolBps = routes.find((route) => route.id === "protocol")?.bps ?? 0;
  amounts.push({ id: "protocol", amount: protocolBps > 0 ? fee - distributed : 0n, carry: 0n });
  return amounts;
}

/** Converts routes into the claim policies the ledger enforces. */
export function toClaimPolicies(routes: FeeRoute[]): Map<FeeBucket, ClaimPolicy> {
  assertRoutes(routes);
  const policies = new Map<FeeBucket, ClaimPolicy>();
  for (const route of routes) {
    policies.set(route.bucket, {
      claimer: route.destination.address ?? route.destination.seeds?.join("/") ?? "",
      permissionless: route.permissionless,
      canonicalDestination: route.destination.address ?? route.destination.seeds?.join("/") ?? "",
    });
  }
  return policies;
}

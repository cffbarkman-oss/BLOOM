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
}

/**
 * Splits a fee across routes.
 *
 * Every route floors; the protocol receives the remainder. That keeps the parts summing exactly to
 * the whole and makes the rounding direction a documented choice instead of an accident.
 */
export function routePayout(fee: bigint, routes: FeeRoute[]): RoutedAmount[] {
  if (fee < 0n) throw new Error("fee cannot be negative");
  assertRoutes(routes);

  const protocol = routes.find((r) => r.id === "protocol")!;
  const amounts: RoutedAmount[] = [];
  let distributed = 0n;
  for (const route of routes) {
    if (route.id === "protocol") continue;
    const amount = (fee * BigInt(route.bps)) / BigInt(BPS);
    distributed += amount;
    amounts.push({ id: route.id, amount });
  }
  // the protocol takes its own share plus every rounding remainder, so the parts always sum exactly
  const protocolBase = (fee * BigInt(protocol.bps)) / BigInt(BPS);
  amounts.push({ id: "protocol", amount: protocolBase + (fee - distributed - protocolBase) });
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

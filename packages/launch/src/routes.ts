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
  /** Present when kind is wallet, and only then. */
  address?: string;
  /** Present when kind is pda, and only then; symbolic, resolved by the program. Each seed is non-empty text. */
  seeds?: string[];
}

export interface FeeRoute {
  id: RouteId;
  /** Share of the platform fee, in whole basis points. 0 is a valid share. */
  bps: number;
  destination: Destination;
  /** Whether any payer may trigger collection; the destination is never caller-supplied. */
  permissionless: boolean;
  /** Claim bucket this route credits. It is the bucket named after the route, and no other route credits it. */
  bucket: FeeBucket;
}

export type RouteErrorCode =
  | "route-malformed"
  | "unknown-route"
  | "duplicate-route"
  | "invalid-bps"
  | "negative-bps"
  | "routes-do-not-sum"
  | "missing-protocol"
  | "bucket-mismatch"
  | "duplicate-bucket"
  | "destination-unspecified"
  | "destination-malformed"
  | "permissionless-not-boolean"
  | "holder-pool-must-be-pda"
  | "liquidity-must-be-locked";

export interface RouteError {
  code: RouteErrorCode;
  message: string;
}

/** Every route id, keyed so the compiler refuses a missing or an extra one. */
const ROUTE_IDS: Record<RouteId, true> = { protocol: true, creator: true, referral: true, holders: true, liquidity: true };

function isRouteId(value: unknown): value is RouteId {
  return typeof value === "string" && Object.hasOwn(ROUTE_IDS, value);
}

/** Starts the text form of a program-derived destination. A wallet address may not start with it. */
const PDA_PREFIX = "pda:";

/**
 * A program-derived destination as one text value, for the text fields of a claim policy.
 *
 * Each seed is written as its length, a colon and the seed, and the seeds are separated by commas.
 * The lengths make the list readable in exactly one way: ["a/b"] is "pda:3:a/b" and ["a", "b"] is
 * "pda:1:a,1:b". Joining the seeds with "/" gave both lists the same text.
 */
function pdaDestination(seeds: string[]): string {
  return PDA_PREFIX + seeds.map((seed) => String(seed.length) + ":" + seed).join(",");
}

/**
 * Why a destination cannot be used, or null when it can.
 *
 * A wallet has an address and no seeds. A pda has at least one seed, each non-empty text, and no
 * address. Anything else is refused: a destination that carried both was read as its address.
 */
function destinationDefect(destination: Destination): "destination-unspecified" | "destination-malformed" | null {
  if (typeof destination !== "object" || destination === null) return "destination-unspecified";
  const { kind, address, seeds } = destination;
  if (kind === "wallet") {
    if (seeds !== undefined) return "destination-malformed";
    if (address === undefined || address === "") return "destination-unspecified";
    return typeof address === "string" && !address.startsWith(PDA_PREFIX) ? null : "destination-malformed";
  }
  if (kind === "pda") {
    if (address !== undefined) return "destination-malformed";
    if (seeds === undefined) return "destination-unspecified";
    if (!Array.isArray(seeds)) return "destination-malformed";
    const count = seeds.length;
    if (count === 0) return "destination-unspecified";
    for (let i = 0; i < count; i++) {
      if (!Object.hasOwn(seeds, i)) return "destination-malformed";
      const seed = seeds[i];
      if (typeof seed !== "string" || seed.length === 0) return "destination-malformed";
    }
    return null;
  }
  return "destination-malformed";
}

/**
 * Lists every reason a route table cannot be used. An empty list means it is valid.
 *
 * Each share is a whole number of basis points, 0 included: a route may be listed with a 0 bps
 * share. Each route credits the bucket named after it, so no two routes credit one bucket and no
 * claim policy can replace another.
 */
export function validateRoutes(routes: FeeRoute[]): RouteError[] {
  const errors: RouteError[] = [];
  const seen = new Set<string>();
  let total = 0;
  // Buckets a route already credits. Only the five route ids are kept, so the list stays short.
  const credited: RouteId[] = [];

  if (!Array.isArray(routes)) {
    errors.push({ code: "route-malformed", message: "fee routes must be a list" });
    return errors;
  }

  for (const route of routes) {
    if (typeof route !== "object" || route === null) {
      errors.push({ code: "route-malformed", message: "every fee route must state its id, share, destination and bucket" });
      continue;
    }
    const label = String(route.id);
    if (!isRouteId(route.id)) {
      errors.push({ code: "unknown-route", message: "unknown route: " + label });
    }
    if (seen.has(route.id)) {
      errors.push({ code: "duplicate-route", message: "duplicate route: " + label });
    }
    seen.add(route.id);

    if (!Number.isSafeInteger(route.bps)) {
      errors.push({ code: "invalid-bps", message: label + " share must be a whole number of basis points" });
    } else if (route.bps < 0) {
      errors.push({ code: "negative-bps", message: label + " has a negative share" });
    }
    total += typeof route.bps === "number" ? route.bps : NaN;

    if (route.bucket !== route.id) {
      errors.push({
        code: "bucket-mismatch",
        message: label + " must credit the bucket of the same name, not " + String(route.bucket),
      });
    }
    if (isRouteId(route.bucket)) {
      if (credited.includes(route.bucket)) {
        errors.push({ code: "duplicate-bucket", message: "more than one route credits the " + route.bucket + " bucket" });
      } else {
        credited.push(route.bucket);
      }
    }

    const defect = destinationDefect(route.destination);
    if (defect === "destination-unspecified") {
      errors.push({ code: defect, message: label + " has no destination" });
    } else if (defect !== null) {
      errors.push({
        code: defect,
        message: label + " needs either a wallet address or pda seeds, each seed non-empty text, and not both",
      });
    }
    if (typeof route.permissionless !== "boolean") {
      errors.push({
        code: "permissionless-not-boolean",
        message: label + " must state true or false for permissionless collection",
      });
    }

    const kind = typeof route.destination === "object" && route.destination !== null ? route.destination.kind : undefined;
    if (route.id === "holders" && kind !== "pda") {
      errors.push({
        code: "holder-pool-must-be-pda",
        message: "a holder reward pool must be a program-derived account, not a wallet",
      });
    }
    if (route.id === "liquidity" && route.permissionless !== true) {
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

// Read only the fields we validate. Preserve malformed inputs for the existing diagnostics.
function snapshotDestination(destination: Destination): Destination {
  if (typeof destination !== "object" || destination === null) return destination;
  const { kind, address, seeds } = destination;
  if (!Array.isArray(seeds)) return { kind, address, seeds };
  const copy = new Array<string>(seeds.length);
  for (let i = 0; i < copy.length; i++) {
    // Preserve holes instead of copying inherited values.
    if (!Object.hasOwn(seeds, i)) break;
    copy[i] = seeds[i];
  }
  return { kind, address, seeds: copy };
}

/** Both consumers use exactly the values that passed validation. */
function checkedRoutes(routes: FeeRoute[]): FeeRoute[] {
  const table = Array.isArray(routes) ? Array.from({ length: routes.length }, (_, i) => {
    const route = routes[i];
    if (typeof route !== "object" || route === null) return route;
    const { id, bps, bucket, permissionless, destination } = route;
    return { id, bps, bucket, permissionless, destination: snapshotDestination(destination) };
  }) : routes;
  assertRoutes(table);
  return table;
}

/** Check supplied keys, including routes absent from this payout. Read each amount once. */
function checkedCarries(carry: Partial<Record<RouteId, bigint>>, routes: FeeRoute[]): Map<RouteId, bigint> {
  const prototype = typeof carry === "object" && carry !== null ? Object.getPrototypeOf(carry) : undefined;
  if (prototype !== Object.prototype && prototype !== null) throw new TypeError("carry must be a route record");

  const amounts = new Map<RouteId, bigint>();
  for (const id of Reflect.ownKeys(carry)) {
    if (!isRouteId(id)) throw new Error("unknown carry route");
    const amount = carry[id];
    if (id === "protocol" && amount !== 0n) throw new Error("the protocol route takes the remainder and carries nothing");
    if (typeof amount !== "bigint" || amount < 0n) throw new Error("a carry must be a non-negative bigint");
    if (amount !== 0n && !routes.some(route => route.id === id)) throw new Error("non-zero carry for absent route: " + id);
    amounts.set(id, amount);
  }
  return amounts;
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
 * Supply carries as a plain record keyed by route id. Only zero may remain for an absent route.
 * A listed route can still collect prior earnings at zero weight.
 *
 * One exception, by owner decision (Charlie, 10 Dec 2026): a protocol route with a 0 bps share
 * receives nothing, not what is left. What the other routes are not paid now is then paid to
 * nobody. The amounts sum to less than the fee by exactly that much, it stays where the fee is
 * held, and each route's `carry` records what that route is still owed. A payout never pays more
 * than its own fee, so a later payout does not release that amount; with the carries passed in
 * it stays below one unit per other route. Above 0 bps nothing changes.
 */
export function routePayout(fee: bigint, routes: FeeRoute[], carry: Partial<Record<RouteId, bigint>> = {}): RoutedAmount[] {
  if (typeof fee !== "bigint") throw new TypeError("fee must be a bigint");
  if (fee < 0n) throw new Error("fee cannot be negative");
  const table = checkedRoutes(routes);
  const carries = checkedCarries(carry, table);

  const amounts: RoutedAmount[] = [];
  let distributed = 0n;
  for (const route of table) {
    if (route.id === "protocol") continue;
    const carried = carries.get(route.id) ?? 0n;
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
  const protocolBps = table.find((route) => route.id === "protocol")?.bps ?? 0;
  amounts.push({ id: "protocol", amount: protocolBps > 0 ? fee - distributed : 0n, carry: 0n });
  return amounts;
}

/**
 * Converts routes into the claim policies the ledger enforces.
 *
 * A valid table has one route per bucket, so each policy is set once and none replaces another. A
 * wallet's policy names its address. A program-derived account has no address here (its seeds are
 * symbolic), so its policy names the seed list in the one-way-readable form of `pdaDestination`,
 * which no wallet address can equal.
 */
export function toClaimPolicies(routes: FeeRoute[]): Map<FeeBucket, ClaimPolicy> {
  const table = checkedRoutes(routes);
  const policies = new Map<FeeBucket, ClaimPolicy>();
  for (const route of table) {
    // assertRoutes left a wallet with an address and no seeds, and a pda with seeds and no address.
    const destination = route.destination.kind === "pda"
      ? pdaDestination(route.destination.seeds ?? [])
      : route.destination.address ?? "";
    policies.set(route.bucket, {
      claimer: destination,
      permissionless: route.permissionless,
      canonicalDestination: destination,
    });
  }
  return policies;
}

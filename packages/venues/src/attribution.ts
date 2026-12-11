/**
 * How each venue lets a frontend take a fee, as data.
 *
 * F63 found four mechanisms and one absence. The differences are material enough that a product
 * showing one rate everywhere would be wrong on at least three venues, so the mechanism belongs in
 * code rather than in prose: an order-entry screen should be able to refuse a fee the venue cannot
 * honour, before the user signs anything.
 *
 * Every number here is from the venue's own documentation (2026-11-19) and is cited in F63.
 */

export type AttributionMechanism =
  /** Parameters carried by the order request; the platform keeps a share. */
  | { kind: "referral"; minBps: number; maxBps: number; platformCutBps: number }
  /** Paid automatically to a referrer embedded in a link. One fixed rate. */
  | { kind: "link"; bps: number }
  /** On-chain vault splitting fees across a fixed recipient set. */
  | { kind: "vault"; minRecipients: number; maxRecipients: number }
  /** Carried by the order as an app id plus a rate the user approved in advance. */
  | { kind: "builder"; unit: "tenth-basis-points"; requiresPreApproval: true }
  /** No attribution field exists. A frontend cannot charge through the program. */
  | { kind: "none" };

export const VENUE_ATTRIBUTION: Record<string, AttributionMechanism> = {
  jupiter: { kind: "referral", minBps: 50, maxBps: 255, platformCutBps: 2_000 },
  raydiumLaunchLab: { kind: "link", bps: 10 },
  meteoraDbc: { kind: "vault", minRecipients: 2, maxRecipients: 5 },
  velocity: { kind: "builder", unit: "tenth-basis-points", requiresPreApproval: true },
  pumpfun: { kind: "none" },
};

export type FeeCheck = { ok: true; netBps: number } | { ok: false; reason: string };

/**
 * Checks a proposed fee against what the venue can actually charge.
 *
 * netBps is what Bark would keep after any platform cut, because a headline rate that ignores the
 * platform's share is the same class of error as an all-in price that hides rent.
 */
export function checkFee(venue: string, requestedBps: number): FeeCheck {
  if (!Number.isInteger(requestedBps) || requestedBps < 0) {
    return { ok: false, reason: "a fee must be a non-negative integer number of basis points" };
  }
  const mechanism = VENUE_ATTRIBUTION[venue];
  if (mechanism === undefined) {
    return { ok: false, reason: "venue " + venue + " has no declared attribution mechanism" };
  }

  switch (mechanism.kind) {
    case "none":
      return {
        ok: false,
        reason: "this venue has no attribution field; charging requires a separate approved instruction",
      };
    case "link":
      return requestedBps === mechanism.bps
        ? { ok: true, netBps: mechanism.bps }
        : { ok: false, reason: "this venue pays a fixed " + mechanism.bps + " bps through its link mechanism" };
    case "referral": {
      if (requestedBps < mechanism.minBps || requestedBps > mechanism.maxBps) {
        return {
          ok: false,
          reason:
            "this venue accepts " + mechanism.minBps + "-" + mechanism.maxBps + " bps, not " + requestedBps,
        };
      }
      const cut = Math.floor((requestedBps * mechanism.platformCutBps) / 10_000);
      return { ok: true, netBps: requestedBps - cut };
    }
    case "vault":
      return requestedBps === 0
        ? { ok: false, reason: "a vault splits a funded balance; a zero share has nothing to distribute" }
        : { ok: true, netBps: requestedBps };
    case "builder":
      return requestedBps === 0
        ? { ok: false, reason: "a builder fee must be approved in advance and be non-zero" }
        : { ok: true, netBps: requestedBps };
  }
}

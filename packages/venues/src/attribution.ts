/**
 * How each venue lets a frontend take a fee, as data.
 *
 * F63 found four mechanisms and one absence. The differences are material enough that a product
 * showing one rate everywhere would be wrong on at least three venues, so the mechanism belongs in
 * code rather than in prose: an order-entry screen should be able to refuse a fee the venue cannot
 * honour, before the user signs anything.
 *
 * Every number here is from the venue's own documentation (2026-11-19) and is cited in F63.
 *
 * Zero is not a fee (owner decision F3, 8 Dec 2026; zero-fee SPEC row Z37): checkFee(venue, 0) is
 * ok with netBps 0 on every declared venue and means "attach no attribution". It says nothing about
 * what the user pays: venue, creator-minimum, LP and network fees stay and are disclosed elsewhere
 * (F2), and an unreported venue fee is unknown, never 0 (F5).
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

/**
 * The venue's own config fields through which the launching platform (Bark) could take something,
 * each with the value at which Bark takes nothing (C3: any such share is a Bark fee, 0 by default).
 *
 * Data only. No code reads it to compute, check or build a fee; checkFee ignores it. The values are
 * a desk reading of public source and docs (res-launch-venue-fee-config, 9 Dec 2026), not an
 * observed run and not a complete venue config. A field's name is the venue's, in the venue's units.
 */
type ConfigLevers = {
  readonly source: string;
  readonly fields: readonly {
    readonly field: string;
    readonly zeroBark: number | string;
    readonly note?: string;
  }[];
};

export const VENUE_ATTRIBUTION: Record<
  string,
  AttributionMechanism & { readonly levers?: ConfigLevers }
> = {
  jupiter: { kind: "referral", minBps: 50, maxBps: 255, platformCutBps: 2_000 },
  // The 10 bps link is the per-trade share_fee_rate (1,000 of 1,000,000), added to the user's cost.
  // It is capped by GlobalConfig.max_share_fee_rate, which read 0 on 683 of 686 mainnet configs
  // (res-venue-fee-mainnet-read M12, 10 Dec 2026), so 10 bps holds only where that cap allows it.
  // checkFee does not check the cap per config.
  raydiumLaunchLab: {
    kind: "link",
    bps: 10,
    levers: {
      source: "res-launch-venue-fee-config section 2.6 (PlatformParams / PlatformConfig, per-trade args)",
      fields: [
        { field: "fee_rate", zeroBark: 0, note: "platform fee; that the program accepts 0 is unverified" },
        { field: "creator_fee_rate", zeroBark: 0, note: "creator fee default (F2), not a Bark take" },
        { field: "migrate_nft_info.platform_scale", zeroBark: 0 },
        { field: "migrate_nft_info.creator_scale", zeroBark: 0, note: "the venue requires 0" },
        { field: "migrate_nft_info.burn_scale", zeroBark: 1_000_000, note: "full burn, no Fee Key" },
        { field: "platform_vesting_scale", zeroBark: 0 },
        { field: "platform_cp_creator", zeroBark: "default", note: "the launch creator, never Bark" },
        { field: "transfer_fee_extension_auth", zeroBark: "default", note: "no transfer fee" },
        { field: "share_fee_rate", zeroBark: 0, note: "per trade; the link rate above, added on top" },
      ],
    },
  },
  meteoraDbc: {
    kind: "vault",
    minRecipients: 2,
    maxRecipients: 5,
    levers: {
      source: "res-launch-venue-fee-config section 1.4 (ConfigParameters, create_config)",
      fields: [
        { field: "creator_trading_fee_percentage", zeroBark: 100, note: "partner fee and surplus 0" },
        { field: "partner_liquidity_percentage", zeroBark: 0 },
        { field: "partner_permanent_locked_liquidity_percentage", zeroBark: 0 },
        { field: "partner_liquidity_vesting_info.vesting_percentage", zeroBark: 0 },
        { field: "pool_creation_fee", zeroBark: 0 },
        { field: "migration_fee.fee_percentage", zeroBark: 0, note: "its creator share is then 0 too" },
        { field: "fee_claimer", zeroBark: "creator", note: "a leftover LP position can go here" },
        { field: "leftover_receiver", zeroBark: "creator" },
        { field: "transfer_fee_parameters", zeroBark: "none", note: "no Token-2022 transfer fee" },
      ],
    },
  },
  velocity: { kind: "builder", unit: "tenth-basis-points", requiresPreApproval: true },
  pumpfun: { kind: "none" },
};

export type FeeCheck = { ok: true; netBps: number } | { ok: false; reason: string };

/**
 * Checks a proposed fee against what the venue can actually charge.
 *
 * netBps is what Bark would keep after any platform cut, because a headline rate that ignores the
 * platform's share is the same class of error as an all-in price that hides rent.
 *
 * Zero on a declared venue is ok with netBps 0: attach no attribution (F3). The integer check and
 * the undeclared-venue refusal come first, and every non-zero rule below is unchanged.
 */
export function checkFee(venue: string, requestedBps: number): FeeCheck {
  if (!Number.isInteger(requestedBps) || requestedBps < 0) {
    return { ok: false, reason: "a fee must be a non-negative integer number of basis points" };
  }
  // Own keys only: a name inherited from Object.prototype ("toString") is not a declared venue.
  const mechanism = Object.hasOwn(VENUE_ATTRIBUTION, venue) ? VENUE_ATTRIBUTION[venue] : undefined;
  if (mechanism === undefined) {
    return { ok: false, reason: "venue " + venue + " has no declared attribution mechanism" };
  }
  if (requestedBps === 0) return { ok: true, netBps: 0 };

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

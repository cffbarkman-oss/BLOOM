import assert from "node:assert/strict";
import { test } from "node:test";
import { checkFee, VENUE_ATTRIBUTION } from "../src/attribution.js";

test("Jupiter accepts a rate inside its range and reports the platform cut", () => {
  const result = checkFee("jupiter", 100);
  assert.equal(result.ok, true);
  if (result.ok) assert.equal(result.netBps, 80, "Jupiter keeps 20% of a 100 bps fee");
});

test("Jupiter refuses rates outside 50-255 bps", () => {
  const below = checkFee("jupiter", 10);
  const above = checkFee("jupiter", 300);
  assert.equal(below.ok, false);
  assert.equal(above.ok, false);
  if (!below.ok) assert.match(below.reason, /50-255/);
  // F3 is the zero case only: every other rate under the minimum is still refused.
  assert.equal(checkFee("jupiter", 1).ok, false, "only 0 means no attribution, not every rate below 50");
  assert.equal(checkFee("jupiter", 49).ok, false);
});

test("the boundaries are inclusive", () => {
  assert.equal(checkFee("jupiter", 50).ok, true);
  assert.equal(checkFee("jupiter", 255).ok, true);
  assert.deepEqual(checkFee("jupiter", 50), { ok: true, netBps: 40 }, "the 20% cut is unchanged");
  assert.deepEqual(checkFee("jupiter", 255), { ok: true, netBps: 204 }, "the 20% cut is unchanged");
});

test("a venue with no attribution field refuses any fee", () => {
  const result = checkFee("pumpfun", 100);
  assert.equal(result.ok, false);
  if (!result.ok) assert.match(result.reason, /no attribution field/);
  assert.equal(checkFee("pumpfun", 1).ok, false, "the smallest fee is still a fee");
  // Zero is not a fee (F3): nothing is attached, so there is nothing for the venue to refuse.
  assert.deepEqual(checkFee("pumpfun", 0), { ok: true, netBps: 0 });
});

test("a link venue pays one fixed rate, not a range", () => {
  assert.equal(checkFee("raydiumLaunchLab", 10).ok, true);
  const wrong = checkFee("raydiumLaunchLab", 50);
  assert.equal(wrong.ok, false);
  if (!wrong.ok) assert.match(wrong.reason, /fixed 10 bps/);
  assert.deepEqual(checkFee("raydiumLaunchLab", 10), { ok: true, netBps: 10 });
  assert.equal(checkFee("raydiumLaunchLab", 9).ok, false);
  assert.deepEqual(checkFee("raydiumLaunchLab", 0), { ok: true, netBps: 0 }, "0 attaches no referrer (F3)");
});

test("a vault has nothing to distribute at zero, and a builder fee needs approval", () => {
  // Owner decision F3 (8 Dec 2026, zero-fee SPEC row Z37): 0 is valid and means "attach no
  // attribution". The two zero assertions below were `false` before F3 and are `true` on purpose.
  assert.equal(checkFee("meteoraDbc", 0).ok, true);
  assert.equal(checkFee("meteoraDbc", 30).ok, true);
  assert.equal(checkFee("velocity", 0).ok, true);
  assert.equal(checkFee("velocity", 5).ok, true);
  for (const venue of ["jupiter", "raydiumLaunchLab", "meteoraDbc", "velocity", "pumpfun"]) {
    assert.deepEqual(checkFee(venue, 0), { ok: true, netBps: 0 }, venue + " at 0 attaches no attribution");
    assert.deepEqual(checkFee(venue, -0), { ok: true, netBps: 0 }, venue + " at -0 is the same zero");
  }
  assert.deepEqual(checkFee("meteoraDbc", 30), { ok: true, netBps: 30 }, "a non-zero vault share is unchanged");
  assert.deepEqual(checkFee("velocity", 5), { ok: true, netBps: 5 }, "a non-zero builder fee is unchanged");
});

test("negative and non-integer fees are refused before the venue is consulted", () => {
  assert.equal(checkFee("jupiter", -1).ok, false);
  assert.equal(checkFee("jupiter", 10.5).ok, false);
  // The zero rule sits after the integer check: nothing near zero slips through as "no attribution".
  for (const venue of ["jupiter", "raydiumLaunchLab", "meteoraDbc", "velocity", "pumpfun", "unknownVenue"]) {
    for (const bad of [-1, 0.5, -0.5, Number.NaN, Number.MIN_VALUE]) {
      const result = checkFee(venue, bad);
      assert.equal(result.ok, false, venue + " " + bad);
      if (!result.ok) assert.match(result.reason, /non-negative integer/);
    }
  }
});

test("an undeclared venue is an error, not a silent success", () => {
  const result = checkFee("unknown-venue", 100);
  assert.equal(result.ok, false);
  if (!result.ok) assert.match(result.reason, /no declared attribution/);
  // F3 accepts 0 on declared venues only. Zero on an unknown venue is still refused, and so is a
  // name the table only inherits from Object.prototype.
  for (const venue of ["unknownVenue", "unknown-venue", "", "toString", "constructor", "__proto__"]) {
    for (const bps of [0, 5, 100]) {
      const refused = checkFee(venue, bps);
      assert.equal(refused?.ok, false, JSON.stringify(venue) + " at " + bps);
      if (refused?.ok === false) assert.match(refused.reason, /no declared attribution/);
    }
  }
});

test("every declared mechanism is one of the five documented kinds", () => {
  const kinds = new Set(Object.values(VENUE_ATTRIBUTION).map((m) => m.kind));
  for (const kind of kinds) {
    assert.ok(["referral", "link", "vault", "builder", "none"].includes(kind));
  }
  assert.equal(Object.keys(VENUE_ATTRIBUTION).length, 5);

  // The mechanism numbers checkFee reads are the ones F63 cited; the levers are extra data beside them.
  const mechanisms = Object.fromEntries(
    Object.entries(VENUE_ATTRIBUTION).map(([venue, { levers: _levers, ...mechanism }]) => [venue, mechanism]),
  );
  assert.deepEqual(mechanisms, {
    jupiter: { kind: "referral", minBps: 50, maxBps: 255, platformCutBps: 2_000 },
    raydiumLaunchLab: { kind: "link", bps: 10 },
    meteoraDbc: { kind: "vault", minRecipients: 2, maxRecipients: 5 },
    velocity: { kind: "builder", unit: "tenth-basis-points", requiresPreApproval: true },
    pumpfun: { kind: "none" },
  });

  // Config levers (res-launch-venue-fee-config 1.4 and 2.6): the venue fields that could give Bark a
  // take, each at its zero-Bark value. Only the two launch venues carry them.
  const withLevers = Object.keys(VENUE_ATTRIBUTION).filter((venue) => VENUE_ATTRIBUTION[venue]?.levers);
  assert.deepEqual(withLevers, ["raydiumLaunchLab", "meteoraDbc"]);
  const zeroBark = (venue: string): Record<string, number | string> =>
    Object.fromEntries((VENUE_ATTRIBUTION[venue]?.levers?.fields ?? []).map((l) => [l.field, l.zeroBark]));
  assert.deepEqual(zeroBark("meteoraDbc"), {
    creator_trading_fee_percentage: 100,
    partner_liquidity_percentage: 0,
    partner_permanent_locked_liquidity_percentage: 0,
    "partner_liquidity_vesting_info.vesting_percentage": 0,
    pool_creation_fee: 0,
    "migration_fee.fee_percentage": 0,
    fee_claimer: "creator",
    leftover_receiver: "creator",
    transfer_fee_parameters: "none",
  });
  assert.deepEqual(zeroBark("raydiumLaunchLab"), {
    fee_rate: 0,
    creator_fee_rate: 0,
    "migrate_nft_info.platform_scale": 0,
    "migrate_nft_info.creator_scale": 0,
    "migrate_nft_info.burn_scale": 1_000_000,
    platform_vesting_scale: 0,
    platform_cp_creator: "default",
    transfer_fee_extension_auth: "default",
    share_fee_rate: 0,
  });
  assert.match(VENUE_ATTRIBUTION.meteoraDbc?.levers?.source ?? "", /res-launch-venue-fee-config section 1\.4/);
  assert.match(VENUE_ATTRIBUTION.raydiumLaunchLab?.levers?.source ?? "", /res-launch-venue-fee-config section 2\.6/);
  for (const venue of withLevers) {
    const fields = VENUE_ATTRIBUTION[venue]?.levers?.fields ?? [];
    assert.equal(new Set(fields.map((l) => l.field)).size, fields.length, venue + " lists a field once");
  }
});

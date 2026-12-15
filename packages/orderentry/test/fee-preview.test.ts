import assert from "node:assert/strict";
import { test } from "node:test";
// Imported through the package root: on a trunk without the fee preview these names do not exist.
import { FeePreviewError, feePreview, type FeePreviewInput, type FeePreviewRefusal } from "../src/index.js";

// Synthetic devnet buy. Every number is an illustrative fixture, not an observation or a quote.
function input(overrides: Partial<FeePreviewInput> = {}): FeePreviewInput {
  return {
    cluster: "devnet",
    barkFee: { bps: 0n, asset: "lamports", source: "synthetic zero-fee profile v1" },
    venueFees: [
      { label: "Venue fee", recipient: "venue program", asset: "lamports", cost: { status: "observed", units: 2_500_000n }, source: "synthetic venue response feeBps" },
      { label: "Pool (LP) fee", recipient: "liquidity providers", asset: "lamports", cost: { status: "configured", units: 0n }, source: "synthetic pool config" },
    ],
    networkFee: { status: "observed", units: 15_000n },
    priorityFee: { status: "observed", units: 10_000n },
    rentDeposit: { status: "observed", units: 2_039_280n },
    transactionSource: "synthetic built message",
    ...overrides,
  };
}

function refusedWith(reason: FeePreviewRefusal, pattern: RegExp) {
  return (error: unknown) => {
    assert.ok(error instanceof FeePreviewError, "a typed FeePreviewError");
    assert.ok(error instanceof Error);
    assert.equal(error.name, "FeePreviewError");
    assert.equal(error.reason, reason);
    assert.match(error.message, pattern);
    return true;
  };
}

test("a fully known devnet buy itemises every cost and totals it", () => {
  const preview = feePreview(input());
  assert.equal(preview.cluster, "devnet");
  assert.equal(preview.barkFeeBps, 0n);
  assert.deepEqual(preview.rows.map(row => [row.label, row.counted]), [
    ["Bark fee", "in-total"],
    ["Venue fee", "in-total"],
    ["Pool (LP) fee", "in-total"],
    ["Network fee", "in-total"],
    ["Priority fee", "within-network-fee"],
    ["Rent deposit", "in-total"],
  ]);
  const bark = preview.rows[0]!;
  assert.deepEqual(bark, {
    label: "Bark fee", recipient: "Bark", asset: "lamports", cost: { status: "configured", units: 0n },
    source: "synthetic zero-fee profile v1", counted: "in-total",
  });
  // 2,500,000 venue + 0 LP + 15,000 network (priority inside) + 2,039,280 rent; the priority fee is not added again.
  assert.deepEqual(preview.total, { complete: true, byAsset: [{ asset: "lamports", units: 4_554_280n }] });
  assert.equal(preview.sentence,
    "all-in cost: Bark fee 0 lamports (0 bps); Venue fee 2500000 lamports; Pool (LP) fee 0 lamports; " +
    "Network fee 15000 lamports, including Priority fee 10000 lamports; Rent deposit 2039280 lamports; " +
    "total 4554280 lamports");

  // A preview is plain data: changing the returned rows cannot reach the caller's input.
  const given = input();
  const again = feePreview(given);
  assert.notEqual(again.rows[1]!.cost, given.venueFees[0]!.cost);
});

test("costs in different assets are totalled per asset and never summed", async (t) => {
  const preview = feePreview(input({
    venueFees: [
      { label: "Venue fee", recipient: "venue program", asset: "fixture-mint", cost: { status: "observed", units: 7_000n }, source: "synthetic venue response" },
      { label: "Venue creator fee", recipient: "token creator", asset: "fixture-mint", cost: { status: "observed", units: 500n }, source: "synthetic curve account" },
    ],
  }));
  assert.deepEqual(preview.total, {
    complete: true,
    byAsset: [{ asset: "lamports", units: 2_054_280n }, { asset: "fixture-mint", units: 7_500n }],
  });
  assert.match(preview.sentence, /; total 2054280 lamports and 7500 fixture-mint$/);

  await t.test("a localnet preview is served too and carries its cluster", () => {
    assert.equal(feePreview(input({ cluster: "localnet" })).cluster, "localnet");
  });
});

test("an unknown or unavailable cost makes the total explicitly incomplete", async (t) => {
  await t.test("an unreported venue fee stays unknown and never reads as zero", () => {
    const preview = feePreview(input({
      venueFees: [{ label: "Venue fee", recipient: "unknown", asset: "lamports", cost: { status: "unknown", reason: "venue did not report feeBps" }, source: "none" }],
    }));
    const venue = preview.rows[1]!;
    assert.deepEqual(venue.cost, { status: "unknown", reason: "venue did not report feeBps" });
    assert.equal("units" in venue.cost, false, "no amount, not even 0");
    assert.equal(preview.total.complete, false);
    assert.equal("byAsset" in preview.total, false, "an incomplete total offers no total figure");
    assert.deepEqual(preview.total, {
      complete: false,
      missing: [{ label: "Venue fee", status: "unknown", reason: "venue did not report feeBps" }],
      atLeast: [{ asset: "lamports", units: 2_054_280n }],
    });
    assert.equal(preview.sentence,
      "all-in cost: Bark fee 0 lamports (0 bps); Venue fee unknown (venue did not report feeBps); " +
      "Network fee 15000 lamports, including Priority fee 10000 lamports; Rent deposit 2039280 lamports; " +
      "total incomplete (Venue fee unknown), at least 2054280 lamports");
  });

  await t.test("a null message fee leaves the network fee unknown", () => {
    const preview = feePreview(input({ networkFee: { status: "unknown", reason: "getFeeForMessage returned null" } }));
    assert.deepEqual(preview.total, {
      complete: false,
      missing: [{ label: "Network fee", status: "unknown", reason: "getFeeForMessage returned null" }],
      atLeast: [{ asset: "lamports", units: 4_539_280n }],
    });
    assert.match(preview.sentence, /Network fee unknown \(getFeeForMessage returned null\), including Priority fee 10000 lamports/);
  });

  await t.test("an unknown priority fee inside the network fee still marks the total incomplete", () => {
    const preview = feePreview(input({ priorityFee: { status: "unknown", reason: "compute budget not read" } }));
    assert.equal(preview.total.complete, false);
    assert.deepEqual(preview.total.complete ? [] : preview.total.missing.map(item => item.label), ["Priority fee"]);
  });

  await t.test("unavailable stays distinct from unknown, and every missing row is listed", () => {
    const preview = feePreview(input({
      venueFees: [
        { label: "Venue fee", recipient: "unknown", asset: "fixture-mint", cost: { status: "unavailable", reason: "fee computation not built" }, source: "none" },
        { label: "Pool (LP) fee", recipient: "liquidity providers", asset: "lamports", cost: { status: "observed", units: 3_000n }, source: "synthetic pool account" },
      ],
      rentDeposit: { status: "unknown", reason: "rent exemption minimum not read" },
    }));
    assert.deepEqual(preview.total, {
      complete: false,
      missing: [
        { label: "Venue fee", status: "unavailable", reason: "fee computation not built" },
        { label: "Rent deposit", status: "unknown", reason: "rent exemption minimum not read" },
      ],
      atLeast: [{ asset: "lamports", units: 18_000n }, { asset: "fixture-mint", units: 0n }],
    });
    assert.match(preview.sentence, /total incomplete \(Venue fee unavailable, Rent deposit unknown\), at least 18000 lamports and 0 fixture-mint$/);
  });

  await t.test("a known zero venue fee keeps the total complete", () => {
    const preview = feePreview(input({
      venueFees: [{ label: "Venue fee", recipient: "venue program", asset: "lamports", cost: { status: "observed", units: 0n }, source: "synthetic venue response feeBps 0" }],
    }));
    assert.deepEqual(preview.total, { complete: true, byAsset: [{ asset: "lamports", units: 2_054_280n }] });
  });
});

test("any Bark fee above zero bps is refused with a typed error", async (t) => {
  for (const bps of [1n, 68n, 10_000n]) {
    assert.throws(() => feePreview(input({ barkFee: { bps, asset: "lamports", source: "synthetic under-review profile" } })),
      refusedWith("bark-fee-not-zero", new RegExp("must be 0 bps .*refused " + bps.toString() + " bps$")));
  }

  await t.test("a negative Bark fee is refused the same way", () => {
    assert.throws(() => feePreview(input({ barkFee: { bps: -1n, asset: "lamports", source: "synthetic" } })),
      refusedWith("bark-fee-not-zero", /refused -1 bps$/));
  });

  await t.test("an untyped Bark fee rate fails closed, never read as zero", () => {
    for (const bps of [0, undefined, null, "0"]) {
      const barkFee = { bps, asset: "lamports", source: "synthetic" } as unknown as FeePreviewInput["barkFee"];
      assert.throws(() => feePreview(input({ barkFee })), refusedWith("invalid-input", /bigint number of bps/));
    }
    const missing = { ...input(), barkFee: undefined } as unknown as FeePreviewInput;
    assert.throws(() => feePreview(missing), refusedWith("invalid-input", /bigint number of bps/));
  });

  await t.test("a venue row named after or paid to Bark must be a known zero", () => {
    const venueRow = (label: string, recipient: string, cost: FeePreviewInput["venueFees"][number]["cost"]) =>
      input({ venueFees: [{ label, recipient, asset: "lamports", cost, source: "synthetic venue response" }] });
    const refusedCases: [string, string, FeePreviewInput["venueFees"][number]["cost"], RegExp][] = [
      // A platform share paid to Bark.
      ["Platform fee", "Bark", { status: "observed", units: 1_000_000n }, /refused Platform fee to Bark: 1000000 lamports$/],
      // A Bark-named charge under any other label.
      ["Bark service fee", "venue program", { status: "observed", units: 1_000_000n }, /refused Bark service fee to venue program: 1000000 lamports$/],
      // A no-break space must not dodge the check or show a second, non-zero Bark fee.
      ["Bark fee", "venue program", { status: "observed", units: 1n }, /: 1 lamports$/],
      ["B​ark fee", "venue program", { status: "configured", units: 1n }, /: 1 lamports$/],
      ["Ｂａｒｋ fee", "venue program", { status: "observed", units: 1n }, /: 1 lamports$/],
      ["BarkFee", "venue program", { status: "observed", units: 1n }, /: 1 lamports$/],
      ["Partner fee", "  BARK treasury ", { status: "observed", units: 1n }, /: 1 lamports$/],
      // Bark's share must be known: an unknown or unavailable one could be non-zero.
      ["Bark referral share", "venue program", { status: "unknown", reason: "not reported" }, /: unknown$/],
      ["Platform fee", "Bark", { status: "unavailable", reason: "not built" }, /: unavailable$/],
    ];
    for (const [label, recipient, cost, pattern] of refusedCases) {
      assert.throws(() => feePreview(venueRow(label, recipient, cost)),
        refusedWith("bark-fee-not-zero", new RegExp("named after or paid to Bark is a Bark fee and must be a known 0 .*" + pattern.source)));
    }

    // A known zero share paid to Bark is shown as such and adds nothing.
    const zero = feePreview(venueRow("Platform fee", "Bark", { status: "configured", units: 0n }));
    assert.deepEqual(zero.total, { complete: true, byAsset: [{ asset: "lamports", units: 2_054_280n }] });
    assert.match(zero.sentence, /^all-in cost: Bark fee 0 lamports \(0 bps\); Platform fee 0 lamports; /);
  });

  await t.test("the Bark fee refusal comes before any other check", () => {
    const both = input({ cluster: "mainnet-beta" as "devnet", barkFee: { bps: 5n, asset: "lamports", source: "synthetic" } });
    assert.throws(() => feePreview(both), refusedWith("bark-fee-not-zero", /refused 5 bps$/));
  });
});

test("malformed, mainnet or inconsistent input is refused", () => {
  for (const cluster of ["mainnet-beta", "testnet", undefined]) {
    assert.throws(() => feePreview(input({ cluster: cluster as "devnet" })),
      refusedWith("cluster-not-allowed", /devnet and localnet only/));
  }
  assert.throws(() => feePreview(input({ venueFees: [] })), refusedWith("invalid-input", /state every venue fee/));
  assert.throws(() => feePreview(input({ priorityFee: { status: "observed", units: 15_001n } })),
    refusedWith("inconsistent-network-fee", /priority fee \(15001 lamports\) exceeds the full message fee \(15000 lamports\)/));
  // A priority fee equal to the whole message fee is allowed (a zero signature fee is not checked here).
  assert.equal(feePreview(input({ priorityFee: { status: "observed", units: 15_000n } })).total.complete, true);
  assert.throws(() => feePreview(input({ networkFee: { status: "observed", units: -1n } })),
    refusedWith("invalid-input", /Network fee needs a non-negative bigint amount/));
  assert.throws(() => feePreview(input({ rentDeposit: { status: "observed", units: 5 } as unknown as FeePreviewInput["rentDeposit"] })),
    refusedWith("invalid-input", /Rent deposit needs a non-negative bigint amount/));
  assert.throws(() => feePreview(input({ networkFee: { status: "estimated", units: 1n } as unknown as FeePreviewInput["networkFee"] })),
    refusedWith("invalid-input", /Network fee has an unrecognised status/));
  assert.throws(() => feePreview(input({ networkFee: undefined as unknown as FeePreviewInput["networkFee"] })),
    refusedWith("invalid-input", /Network fee needs a status/));
  assert.throws(() => feePreview(input({ priorityFee: { status: "unknown", reason: " " } })),
    refusedWith("invalid-input", /Priority fee reason must be a non-empty string/));
  assert.throws(() => feePreview(input({ transactionSource: "" })), refusedWith("invalid-input", /transaction source/));
  for (const label of ["Bark fee", " bark FEE ", "Network fee", "Network fee", "Priority\t fee", "Rent deposit"]) {
    const venueFees = [{ label, recipient: "venue program", asset: "lamports", cost: { status: "observed" as const, units: 0n }, source: "synthetic" }];
    assert.throws(() => feePreview(input({ venueFees })), refusedWith("invalid-input", /a venue fee cannot be labelled/));
  }
  const unnamed = [{ label: "Venue fee", recipient: "", asset: "lamports", cost: { status: "observed" as const, units: 0n }, source: "synthetic" }];
  assert.throws(() => feePreview(input({ venueFees: unnamed })), refusedWith("invalid-input", /Venue fee recipient/));
});

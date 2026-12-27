import { describe, test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { scoreCrossChainRoutes } from "../src/crosschain-route-score.js";
import type {
  CrossChainRouteCandidate, RouteRefusal, RouteScoreResult, ScoredRoute,
} from "../src/crosschain-route-score.js";
import type { AssetAmount, AssetIdentity, FeeAmount, FeeWaterfall } from "../src/types.js";

// Synthetic routes only: no provider, network, clock or key. Chains, assets and amounts are made up.
const paid: AssetIdentity = { chain: "synthetic-chain-a", assetId: "synthetic-usd", decimals: 6 };
const wanted: AssetIdentity = { chain: "synthetic-chain-b", assetId: "synthetic-usd", decimals: 6 };
const gasA: AssetIdentity = { chain: "synthetic-chain-a", assetId: "synthetic-gas", decimals: 18 };
const gasB: AssetIdentity = { chain: "synthetic-chain-b", assetId: "synthetic-gas", decimals: 9 };

const of = (asset: AssetIdentity, units: bigint): AssetAmount => ({ asset, units });
const fee = (units: bigint, asset = wanted): FeeAmount =>
  ({ amount: of(asset, units), exactUnits: { numerator: units, denominator: 1n } });

const barkFees = ["service", "restrictedSupport"] as const;
const otherFees = ["creator", "venueOrLp", "provider", "gas", "bridge", "spreadOrImpact", "financing"] as const;

/** Every category known. The Bark ones are zero, the others are not. */
function waterfall(overrides: Partial<FeeWaterfall> = {}): FeeWaterfall {
  return {
    service: fee(0n), creator: fee(0n), restrictedSupport: fee(0n), venueOrLp: fee(30n), provider: fee(20n),
    gas: fee(7n, gasA), bridge: fee(50n), spreadOrImpact: fee(4n), financing: fee(0n), ...overrides,
  };
}

/** A ranked, cost-complete route, unless an override says otherwise. */
function route(routeId: string, receipt: bigint, overrides: Partial<CrossChainRouteCandidate> = {}): CrossChainRouteCandidate {
  return {
    routeId, request: { input: of(paid, 1_000_000n), outputAsset: wanted }, input: of(paid, 1_000_000n),
    minimumReceipt: of(wanted, receipt), waterfall: waterfall(), integratorFeeBps: 0, additionalDebits: [], ...overrides,
  };
}

/** Provider data that does not fit the types. */
function untyped(value: unknown): CrossChainRouteCandidate {
  return value as CrossChainRouteCandidate;
}

const ids = (routes: readonly { readonly routeId: string | null }[]): (string | null)[] => routes.map(({ routeId }) => routeId);

/** The refusal of the only candidate. */
function refusedAlone(candidate: CrossChainRouteCandidate): RouteRefusal {
  const { ranked, refused } = scoreCrossChainRoutes([candidate]);
  assert.deepEqual(ranked, []);
  assert.equal(refused.length, 1);
  return refused[0];
}

/** The scored form of the only candidate. */
function rankedAlone(candidate: CrossChainRouteCandidate): ScoredRoute {
  const { ranked, refused } = scoreCrossChainRoutes([candidate]);
  assert.deepEqual(refused, []);
  assert.equal(ranked.length, 1);
  return ranked[0];
}

function permutations<T>(items: readonly T[]): T[][] {
  if (items.length < 2) return [[...items]];
  return items.flatMap((item, at) =>
    permutations([...items.slice(0, at), ...items.slice(at + 1)]).map(rest => [item, ...rest]));
}

function assertDeepFrozen(value: unknown, path = "result"): void {
  if (value === null || typeof value !== "object") return;
  assert.ok(Object.isFrozen(value), path + " is frozen");
  for (const [key, child] of Object.entries(value)) assertDeepFrozen(child, path + "." + key);
}

describe("invariant 1: every Bark-controlled fee is a known zero", () => {
  test("a known zero in all three fields is ranked", () => {
    assert.deepEqual(scoreCrossChainRoutes([route("a", 900n)]), {
      ranked: [{
        routeId: "a", minimumReceipt: of(wanted, 900n), costComplete: true, unknownFees: [], additionalDebits: [],
      }],
      refused: [],
    });
  });

  for (const name of barkFees) {
    const withFee = (value: unknown): CrossChainRouteCandidate =>
      route("a", 900n, { waterfall: waterfall({ [name]: value as FeeAmount }) });

    test(name + " above zero is refused, even one unit", () => {
      assert.deepEqual(refusedAlone(withFee(fee(1n))), { routeId: "a", reason: "bark-fee-nonzero", fields: [name] });
    });

    test(name + " that only rounds down to zero units is refused as charged", () => {
      const rounded: FeeAmount = { amount: of(wanted, 0n), exactUnits: { numerator: 1n, denominator: 10_000n } };
      assert.equal(refusedAlone(withFee(rounded)).reason, "bark-fee-nonzero");
      const charged: FeeAmount = { amount: of(wanted, 1n), exactUnits: "unknown" };
      assert.equal(refusedAlone(withFee(charged)).reason, "bark-fee-nonzero");
    });

    test(name + " without proof of zero is refused as unknown", () => {
      const cases: Record<string, unknown> = {
        unknown: "unknown",
        "zero units, unknown fraction": { amount: of(wanted, 0n), exactUnits: "unknown" },
        missing: undefined, null: null, "number zero": 0, "bigint zero": 0n, "empty object": {},
        "amount without fraction": { amount: of(wanted, 0n) },
        "zero denominator": { amount: of(wanted, 0n), exactUnits: { numerator: 0n, denominator: 0n } },
        "negative units": { amount: of(wanted, -1n), exactUnits: { numerator: 0n, denominator: 1n } },
        "number units": { amount: { asset: wanted, units: 0 }, exactUnits: { numerator: 0n, denominator: 1n } },
      };
      for (const [label, value] of Object.entries(cases)) {
        assert.deepEqual(refusedAlone(withFee(value)), { routeId: "a", reason: "bark-fee-unknown", fields: [name] }, label);
      }
    });
  }

  test("integratorFeeBps must be the number zero", () => {
    const reasonFor = (bps: unknown): RouteRefusal =>
      refusedAlone(route("a", 900n, { integratorFeeBps: bps as number }));
    for (const bps of [1, 0.01, 68, 10_000, -1, Number.MIN_VALUE]) {
      assert.deepEqual(reasonFor(bps), { routeId: "a", reason: "bark-fee-nonzero", fields: ["integratorFeeBps"] }, String(bps));
    }
    for (const bps of ["unknown", undefined, null, "0", "", 0n, false, Number.NaN, Number.POSITIVE_INFINITY]) {
      assert.deepEqual(reasonFor(bps), { routeId: "a", reason: "bark-fee-unknown", fields: ["integratorFeeBps"] }, String(bps));
    }
  });

  test("every Bark fee at fault is named, and a known charge is reported before an unknown one", () => {
    const all = route("a", 900n, {
      waterfall: waterfall({ service: fee(2n), restrictedSupport: fee(3n) }), integratorFeeBps: 5,
    });
    assert.deepEqual(refusedAlone(all).fields, ["service", "restrictedSupport", "integratorFeeBps"]);
    const mixed = route("a", 900n, {
      waterfall: waterfall({ service: "unknown", restrictedSupport: fee(3n) }), integratorFeeBps: "unknown",
    });
    assert.deepEqual(refusedAlone(mixed), { routeId: "a", reason: "bark-fee-nonzero", fields: ["restrictedSupport"] });
  });

  test("a missing waterfall never passes as free", () => {
    assert.deepEqual(refusedAlone(untyped({ ...route("a", 900n), waterfall: undefined })),
      { routeId: "a", reason: "bark-fee-unknown", fields: ["service", "restrictedSupport"] });
  });

  test("the best receipt does not buy a Bark fee a place in the ranking", () => {
    const result = scoreCrossChainRoutes([route("rich", 10n ** 30n, { integratorFeeBps: 1 }), route("plain", 1n)]);
    assert.deepEqual(ids(result.ranked), ["plain"]);
    assert.deepEqual(ids(result.refused), ["rich"]);
  });
});

describe("invariant 2: ranking order", () => {
  test("a cost-complete route ranks above an incomplete one with a far higher receipt", () => {
    const result = scoreCrossChainRoutes([
      route("incomplete", 10n ** 24n, { waterfall: waterfall({ bridge: "unknown" }) }), route("complete", 1n),
    ]);
    assert.deepEqual(result.ranked.map(entry => [entry.routeId, entry.costComplete]), [["complete", true], ["incomplete", false]]);
  });

  test("the higher receipt wins, exactly, beyond the safe integer range", () => {
    const base = 2n ** 64n;
    assert.equal(Number(base), Number(base + 1n), "a float comparison would call these equal");
    const result = scoreCrossChainRoutes([route("a", base), route("b", base + 1n), route("c", base + 2n)]);
    assert.deepEqual(ids(result.ranked), ["c", "b", "a"]);
  });

  test("incomplete routes are ranked by receipt among themselves, not by how much is unknown", () => {
    const result = scoreCrossChainRoutes([
      route("one-unknown", 10n, { waterfall: waterfall({ gas: "unknown" }) }),
      route("two-unknown", 11n, { waterfall: waterfall({ gas: "unknown", bridge: "unknown" }) }),
    ]);
    assert.deepEqual(ids(result.ranked), ["two-unknown", "one-unknown"]);
  });

  test("equal receipts fall back to the route id by code unit, not by locale or code point", () => {
    // Code units: "B" 0042, "a" 0061, "\u00e4" 00e4, the emoji d83d, "\uff5e" ff5e.
    const expected = ["B", "a", "a1", "a10", "a2", "\u00e4", "\u{1f600}", "\uff5e"];
    const result = scoreCrossChainRoutes([...expected].reverse().map(id => route(id, 5n)));
    assert.deepEqual(ids(result.ranked), expected);
    assert.ok("a".localeCompare("B", "en") < 0, "a locale order would differ");
    assert.ok("\u{1f600}".codePointAt(0)! > "\uff5e".codePointAt(0)!, "a code point order would differ");
  });
});

describe("invariant 3: an unknown fee is named and never counts as zero", () => {
  for (const name of otherFees) {
    test("unknown " + name + " is listed and makes the route incomplete", () => {
      const scored = rankedAlone(route("a", 900n, { waterfall: waterfall({ [name]: "unknown" }) }));
      assert.deepEqual(scored.unknownFees, [name]);
      assert.equal(scored.costComplete, false);
      // With a proven zero there, the same route is complete and ranks first.
      const known = route("z", 900n, { waterfall: waterfall({ [name]: fee(0n) }) });
      const unknown = route("a", 900n, { waterfall: waterfall({ [name]: "unknown" }) });
      assert.deepEqual(ids(scoreCrossChainRoutes([unknown, known]).ranked), ["z", "a"]);
    });
  }

  test("unknown additional debits are listed too, and never turn into an empty list", () => {
    const scored = rankedAlone(route("a", 900n, { additionalDebits: "unknown" }));
    assert.deepEqual(scored.unknownFees, ["additionalDebits"]);
    assert.equal(scored.costComplete, false);
    assert.equal(scored.additionalDebits, "unknown");
  });

  test("all unknown costs are listed in a fixed order, whatever the key order of the waterfall", () => {
    const unknown = Object.fromEntries(otherFees.map(name => [name, "unknown"])) as Partial<FeeWaterfall>;
    const forward = waterfall(unknown);
    const backward = Object.fromEntries(Object.entries(forward).reverse()) as unknown as FeeWaterfall;
    for (const each of [forward, backward]) {
      assert.deepEqual(rankedAlone(route("a", 900n, { waterfall: each, additionalDebits: "unknown" })).unknownFees,
        [...otherFees, "additionalDebits"]);
    }
  });

  test("a known charge is a known cost, even when its exact fraction is unknown", () => {
    const provider: FeeAmount = { amount: of(wanted, 12n), exactUnits: "unknown" };
    const scored = rankedAlone(route("a", 900n, { waterfall: waterfall({ provider }) }));
    assert.deepEqual([scored.costComplete, scored.unknownFees], [true, []]);
  });
});

describe("invariant 4: a deducted fee is not subtracted again", () => {
  test("the receipt is returned as quoted, even when it is smaller than the fees deducted from it", () => {
    const heavy = waterfall({ bridge: fee(5_000n), provider: fee(4_000n), venueOrLp: fee(3_000n) });
    assert.deepEqual(rankedAlone(route("a", 900n, { waterfall: heavy })).minimumReceipt, of(wanted, 900n));
  });

  test("the net receipt decides, not the receipt minus the disclosed fees", () => {
    const heavy = waterfall({ bridge: fee(400n), provider: fee(300n) });
    const light = waterfall({ bridge: fee(1n), provider: fee(1n), venueOrLp: fee(1n) });
    // Subtracting again would leave far less of the first route than of the second.
    const result = scoreCrossChainRoutes([
      route("light", 900n, { waterfall: light }), route("heavy", 901n, { waterfall: heavy }),
    ]);
    assert.deepEqual(ids(result.ranked), ["heavy", "light"]);
    const tied = scoreCrossChainRoutes([
      route("b-light", 900n, { waterfall: light }), route("a-heavy", 900n, { waterfall: heavy }),
    ]);
    assert.deepEqual(ids(tied.ranked), ["a-heavy", "b-light"], "with equal receipts only the id decides");
  });
});

describe("invariant 5: assets match on chain, id and decimals", () => {
  const changes: Record<string, Partial<AssetIdentity>> = {
    chain: { chain: "synthetic-chain-c" }, id: { assetId: "synthetic-usd.e" },
    "letter case of the id": { assetId: "SYNTHETIC-USD" }, decimals: { decimals: 18 },
  };
  for (const [label, change] of Object.entries(changes)) {
    test("another " + label + " is refused on either side, and the other routes stay ranked", () => {
      const result = scoreCrossChainRoutes([
        route("a-in", 999n, { input: of({ ...paid, ...change }, 1_000_000n) }),
        route("b-out", 999n, { minimumReceipt: of({ ...wanted, ...change }, 999n) }),
        route("good", 5n),
      ]);
      assert.deepEqual(result.refused, [
        { routeId: "a-in", reason: "input-asset-mismatch", fields: ["input"] },
        { routeId: "b-out", reason: "output-asset-mismatch", fields: ["minimumReceipt"] },
      ]);
      assert.deepEqual(ids(result.ranked), ["good"]);
    });
  }

  test("the same id on another chain is another asset", () => {
    assert.equal(paid.assetId, wanted.assetId);
    assert.equal(refusedAlone(route("a", 9n, { minimumReceipt: of(paid, 9n) })).reason, "output-asset-mismatch");
  });

  test("a ticker neither makes nor breaks a match, and is not in the result", () => {
    const named = (asset: AssetIdentity, symbol: string): AssetIdentity => ({ ...asset, symbol } as AssetIdentity);
    const request = { input: of(named(paid, "USDC"), 1_000_000n), outputAsset: named(wanted, "USDC") };
    const impostor = named({ ...wanted, assetId: "synthetic-other" }, "USDC");
    assert.equal(refusedAlone(route("a", 9n, { request, minimumReceipt: of(impostor, 9n) })).reason, "output-asset-mismatch");
    const renamed = rankedAlone(route("a", 9n, { request, minimumReceipt: of(named(wanted, "USDC.e"), 9n) }));
    assert.deepEqual(renamed.minimumReceipt, of(wanted, 9n));
  });

  test("a route that takes another input amount is not comparable", () => {
    const result = scoreCrossChainRoutes([
      route("less", 999n, { input: of(paid, 999_999n) }), route("more", 9_999n, { input: of(paid, 2_000_000n) }), route("same", 5n),
    ]);
    assert.deepEqual(ids(result.ranked), ["same"]);
    assert.deepEqual(result.refused.map(({ reason }) => reason), ["input-amount-mismatch", "input-amount-mismatch"]);
  });

  test("candidates that answer different requests have no common reference, so none is ranked", () => {
    const requests: Record<string, CrossChainRouteCandidate["request"]> = {
      "input asset": { input: of(gasA, 1_000_000n), outputAsset: wanted },
      "input amount": { input: of(paid, 2n), outputAsset: wanted },
      "output asset": { input: of(paid, 1_000_000n), outputAsset: gasB },
    };
    for (const [label, request] of Object.entries(requests)) {
      const odd = route("odd", 9n, { request, input: request.input, minimumReceipt: of(request.outputAsset, 9n) });
      assert.deepEqual(ids(scoreCrossChainRoutes([odd]).ranked), ["odd"], "it is fine on its own");
      for (const order of permutations([route("a", 5n), route("b", 6n), odd])) {
        assert.deepEqual(scoreCrossChainRoutes(order), {
          ranked: [],
          refused: ["a", "b", "odd"].map(routeId => ({ routeId, reason: "request-mismatch", fields: ["request"] })),
        }, label);
      }
    }
  });

  test("a candidate that is refused for itself does not disturb the common request", () => {
    const request = { input: of(paid, 2n), outputAsset: gasB };
    const result = scoreCrossChainRoutes([route("a", 5n), route("b", 6n, { request, integratorFeeBps: 1 })]);
    assert.deepEqual([ids(result.ranked), ids(result.refused)], [["a"], ["b"]]);
  });
});

describe("invariant 6: additional debits are reported in their own assets", () => {
  test("each debit keeps its asset, units and place, and nothing is added up", () => {
    const debits = [of(gasB, 3n), of(gasA, 2n ** 70n), of(gasA, 5n), of(paid, 0n)];
    const scored = rankedAlone(route("a", 900n, { additionalDebits: debits }));
    assert.deepEqual(scored.additionalDebits, debits);
    assert.deepEqual([scored.costComplete, scored.minimumReceipt], [true, of(wanted, 900n)]);
  });

  test("debits do not move a route, whatever asset they are in", () => {
    for (const asset of [gasA, gasB, paid, wanted]) {
      const result = scoreCrossChainRoutes([
        route("free", 900n), route("costly", 901n, { additionalDebits: [of(asset, 10n ** 20n)] }),
      ]);
      assert.deepEqual(ids(result.ranked), ["costly", "free"], asset.assetId);
      assert.deepEqual(result.ranked[0].additionalDebits, [of(asset, 10n ** 20n)]);
    }
  });
});

/** One candidate for each outcome, plus ties and a duplicated id. */
function mixedCandidates(): CrossChainRouteCandidate[] {
  return [
    route("tie-b", 50n), route("tie-a", 50n),
    route("partial", 90n, { waterfall: waterfall({ provider: "unknown" }), additionalDebits: [of(gasA, 4n)] }),
    route("charged", 99n, { integratorFeeBps: 68 }),
    route("twice", 70n), route("twice", 71n),
    untyped({ minimumReceipt: null }),
  ];
}

describe("invariant 7: complete, order-free and frozen", () => {
  test("every input order gives the same result, with each candidate in it once", () => {
    const expected: RouteScoreResult = {
      ranked: [
        { routeId: "tie-a", minimumReceipt: of(wanted, 50n), costComplete: true, unknownFees: [], additionalDebits: [] },
        { routeId: "tie-b", minimumReceipt: of(wanted, 50n), costComplete: true, unknownFees: [], additionalDebits: [] },
        {
          routeId: "partial", minimumReceipt: of(wanted, 90n), costComplete: false, unknownFees: ["provider"],
          additionalDebits: [of(gasA, 4n)],
        },
      ],
      refused: [
        { routeId: "charged", reason: "bark-fee-nonzero", fields: ["integratorFeeBps"] },
        { routeId: "twice", reason: "duplicate-route", fields: ["routeId"] },
        { routeId: "twice", reason: "duplicate-route", fields: ["routeId"] },
        { routeId: null, reason: "malformed", fields: ["routeId"] },
      ],
    };
    const orders = permutations(mixedCandidates());
    assert.equal(orders.length, 5_040);
    for (const order of orders) assert.deepEqual(scoreCrossChainRoutes(order), expected);
  });

  test("the result is frozen at every level", () => {
    const result = scoreCrossChainRoutes(mixedCandidates());
    assertDeepFrozen(result);
    assert.throws(() => (result.ranked as ScoredRoute[]).push(result.ranked[0]), TypeError);
    assertDeepFrozen(scoreCrossChainRoutes([]));
  });

  test("the input is neither changed nor frozen, and later changes to it do not reach the result", () => {
    const debit = { asset: { ...gasA }, units: 4n };
    const receipt = { asset: { ...wanted }, units: 900n };
    const debits = [debit];
    const candidates = [route("b", 1n), route("a", 900n, { minimumReceipt: receipt, additionalDebits: debits })];
    const before = structuredClone(candidates);
    const result = scoreCrossChainRoutes(candidates);
    assert.deepEqual(candidates, before);
    const copy = structuredClone(result);
    receipt.units = 0n;
    receipt.asset.chain = "changed";
    debit.units = 0n;
    debit.asset.decimals = 0;
    debits.length = 0;
    candidates.length = 0;
    assert.deepEqual(result, copy);
  });

  test("no candidates give an empty result", () => {
    assert.deepEqual(scoreCrossChainRoutes([]), { ranked: [], refused: [] });
  });
});

describe("duplicate route ids", () => {
  test("every holder of an id is refused, whether the copies agree or not", () => {
    const refusal = { routeId: "a", reason: "duplicate-route", fields: ["routeId"] };
    const others: CrossChainRouteCandidate[] = [
      route("a", 900n), route("a", 901n), route("a", 900n, { integratorFeeBps: 5 }), untyped({ routeId: "a" }),
    ];
    for (const other of others) {
      for (const order of permutations([route("a", 900n), other, route("b", 1n)])) {
        const result = scoreCrossChainRoutes(order);
        assert.deepEqual(result.refused, [refusal, refusal]);
        assert.deepEqual(ids(result.ranked), ["b"]);
      }
    }
    assert.equal(scoreCrossChainRoutes([route("a", 1n), route("a", 2n), route("a", 3n)]).refused.length, 3);
  });

  test("ids that only look alike are different routes", () => {
    const near = ["a", "A", "a ", "\u00e9", "e\u0301"];
    assert.equal(scoreCrossChainRoutes(near.map(id => route(id, 5n))).ranked.length, near.length);
  });
});

describe("data that does not fit the contract", () => {
  test("a route that guarantees nothing is refused", () => {
    assert.deepEqual(refusedAlone(route("a", 0n)), { routeId: "a", reason: "no-minimum-receipt", fields: ["minimumReceipt"] });
  });

  test("an unusable route id is refused without inventing one", () => {
    const { routeId: _dropped, ...anonymous } = route("a", 9n);
    const bad = [null, undefined, "a", 7, [], {}, anonymous, ...[null, 7, "", " \t"].map(routeId => ({ ...anonymous, routeId }))];
    const result = scoreCrossChainRoutes([...bad.map(untyped), route("a", 9n)]);
    assert.deepEqual(result.refused, bad.map(() => ({ routeId: null, reason: "malformed", fields: ["routeId"] })));
    assert.deepEqual(ids(result.ranked), ["a"]);
  });

  test("each malformed field is named", () => {
    const badAmounts: unknown[] = [
      undefined, null, "unknown", 5n, {}, { asset: wanted }, { units: 5n }, { asset: wanted, units: 5 },
      { asset: wanted, units: "5" }, { asset: wanted, units: -5n }, { asset: { ...wanted, chain: "" }, units: 5n },
      { asset: { ...wanted, assetId: " " }, units: 5n }, { asset: { ...wanted, decimals: 1.5 }, units: 5n },
      { asset: { ...wanted, decimals: -1 }, units: 5n }, { asset: { ...wanted, decimals: "6" }, units: 5n },
    ];
    const expectMalformed = (override: Record<string, unknown>, name: string, label: string): void =>
      assert.deepEqual(refusedAlone(untyped({ ...route("a", 9n), ...override })),
        { routeId: "a", reason: "malformed", fields: [name] }, name + " " + label);
    badAmounts.forEach((bad, at) => {
      const label = "case " + at;
      expectMalformed({ input: bad }, "input", label);
      expectMalformed({ minimumReceipt: bad }, "minimumReceipt", label);
      expectMalformed({ request: { input: bad, outputAsset: wanted } }, "request", label);
      expectMalformed({ additionalDebits: [of(gasA, 1n), bad] }, "additionalDebits", label);
      for (const name of otherFees) {
        const broken = { amount: bad, exactUnits: "unknown" };
        expectMalformed({ waterfall: { ...waterfall(), [name]: broken } }, name, label);
      }
    });
    for (const outputAsset of [undefined, "synthetic-usd", { chain: "synthetic-chain-b" }]) {
      expectMalformed({ request: { input: of(paid, 1_000_000n), outputAsset } }, "request", String(outputAsset));
    }
    for (const debits of [undefined, null, {}, "none", new Array(1)]) {
      expectMalformed({ additionalDebits: debits }, "additionalDebits", String(debits));
    }
  });

  test("a category missing from the waterfall is malformed, not zero", () => {
    for (const name of otherFees) {
      const { [name]: _dropped, ...rest } = waterfall();
      assert.deepEqual(refusedAlone(untyped({ ...route("a", 9n), waterfall: rest })),
        { routeId: "a", reason: "malformed", fields: [name] });
    }
  });

  test("a bad exact fraction is malformed", () => {
    for (const exactUnits of [undefined, null, {}, { numerator: -1n, denominator: 1n }, { numerator: 1n, denominator: 0n },
      { numerator: 1n, denominator: -1n }, { numerator: 1, denominator: 1n }]) {
      const gas = { amount: of(gasA, 1n), exactUnits } as unknown as FeeAmount;
      assert.deepEqual(refusedAlone(route("a", 9n, { waterfall: waterfall({ gas }) })).fields, ["gas"]);
    }
  });

  test("a fee category this scorer does not know refuses the route instead of vanishing", () => {
    for (const key of ["solverTip", Symbol("tip")]) {
      const foreign = { ...waterfall(), [key]: fee(1n) };
      assert.deepEqual(refusedAlone(route("a", 9n, { waterfall: foreign })),
        { routeId: "a", reason: "malformed", fields: ["waterfall"] });
    }
  });

  test("several malformed fields are all named, in a fixed order", () => {
    const broken = { ...route("a", 9n), request: 1, input: 1, minimumReceipt: 1, additionalDebits: 1,
      waterfall: { ...waterfall(), financing: 1, creator: 1, extra: 1 } };
    assert.deepEqual(refusedAlone(untyped(broken)).fields,
      ["request", "input", "minimumReceipt", "creator", "financing", "additionalDebits", "waterfall"]);
  });

  test("a candidate list that is not an array throws instead of looking empty", () => {
    for (const bad of [undefined, null, {}, "routes", { length: 0 }]) {
      assert.throws(() => scoreCrossChainRoutes(bad as unknown as CrossChainRouteCandidate[]), TypeError);
    }
  });

  test("a field that changes between reads is judged and reported by one reading", () => {
    const reads: Record<string, number> = {};
    const shifting = (name: string, first: unknown, later: unknown): PropertyDescriptor => ({
      enumerable: true,
      get() {
        reads[name] = (reads[name] ?? 0) + 1;
        return reads[name] === 1 ? first : later;
      },
    });
    const receipt = Object.defineProperties({}, {
      asset: shifting("asset", wanted, gasB), units: shifting("units", 900n, 0n),
    });
    const fees = Object.defineProperties(waterfall(), {
      service: shifting("service", fee(0n), fee(9n)), bridge: shifting("bridge", "unknown", fee(0n)),
    });
    const candidate = Object.defineProperties(route("a", 1n), {
      routeId: shifting("routeId", "a", "b"), minimumReceipt: shifting("minimumReceipt", receipt, null),
      waterfall: shifting("waterfall", fees, null), integratorFeeBps: shifting("integratorFeeBps", 0, 68),
      additionalDebits: shifting("additionalDebits", "unknown", []),
    });
    assert.deepEqual(rankedAlone(candidate), {
      routeId: "a", minimumReceipt: of(wanted, 900n), costComplete: false,
      unknownFees: ["bridge", "additionalDebits"], additionalDebits: "unknown",
    });
    assert.deepEqual(reads, {
      routeId: 1, waterfall: 1, service: 1, integratorFeeBps: 1, minimumReceipt: 1, asset: 1, units: 1, bridge: 1,
      additionalDebits: 1,
    });
  });
});

describe("property: agreement with an independent rule", () => {
  // The oracle reads this plain recipe instead of the candidate. It shares no code with the scorer.
  interface Recipe {
    readonly id: string; readonly receipt: bigint; readonly bark: "zero" | "charged" | "unknown";
    readonly unknown: readonly (typeof otherFees)[number][]; readonly wrongAsset: boolean; readonly debits: bigint | null;
  }
  const recipe: fc.Arbitrary<Recipe> = fc.record({
    id: fc.constantFrom("a", "b", "B", "c", "d", "e", "f"),
    // A narrow band just above the safe integer range: ties are common and floats cannot tell them apart.
    receipt: fc.bigInt({ min: 2n ** 53n, max: 2n ** 53n + 3n }),
    bark: fc.constantFrom("zero", "zero", "zero", "zero", "charged", "unknown"),
    unknown: fc.oneof(fc.constant([]), fc.subarray([...otherFees])),
    wrongAsset: fc.integer({ min: 0, max: 5 }).map(roll => roll === 0),
    debits: fc.oneof(fc.bigInt({ min: 0n, max: 2n ** 80n }), fc.constant(null)),
  });

  function build(from: Recipe): CrossChainRouteCandidate {
    const unknown = Object.fromEntries(from.unknown.map(name => [name, "unknown"])) as Partial<FeeWaterfall>;
    const service: FeeAmount = from.bark === "unknown" ? "unknown" : fee(from.bark === "charged" ? 1n : 0n);
    return route(from.id, from.receipt, {
      minimumReceipt: of(from.wrongAsset ? gasB : wanted, from.receipt),
      waterfall: waterfall({ ...unknown, service }),
      additionalDebits: from.debits === null ? "unknown" : [of(gasA, from.debits)],
    });
  }

  function expectedReason(from: Recipe, all: readonly Recipe[]): RouteRefusal["reason"] | null {
    if (all.filter(({ id }) => id === from.id).length > 1) return "duplicate-route";
    if (from.bark !== "zero") return from.bark === "charged" ? "bark-fee-nonzero" : "bark-fee-unknown";
    return from.wrongAsset ? "output-asset-mismatch" : null;
  }

  test("ranks, reasons and unknown costs match for shuffled candidates", () => {
    let ranks = 0;
    let refusals = 0;
    fc.assert(fc.property(
      fc.array(recipe, { maxLength: 7 }).chain(recipes =>
        fc.tuple(fc.constant(recipes), fc.shuffledSubarray(recipes, { minLength: recipes.length }))),
      ([recipes, shuffled]) => {
        const result = scoreCrossChainRoutes(recipes.map(build));
        assert.deepEqual(scoreCrossChainRoutes(shuffled.map(build)), result);
        assert.deepEqual([...ids(result.ranked), ...ids(result.refused)].sort(), recipes.map(({ id }) => id).sort());

        const good = recipes.filter(each => expectedReason(each, recipes) === null);
        const complete = (each: Recipe): boolean => each.unknown.length === 0 && each.debits !== null;
        const beats = (a: Recipe, b: Recipe): boolean => complete(a) !== complete(b) ? complete(a)
          : a.receipt !== b.receipt ? a.receipt > b.receipt : a.id < b.id;
        // Place each route by counting the routes that beat it, instead of sorting.
        assert.equal(result.ranked.length, good.length);
        for (const each of good) {
          assert.deepEqual(result.ranked[good.filter(other => beats(other, each)).length], {
            routeId: each.id, minimumReceipt: of(wanted, each.receipt), costComplete: complete(each),
            unknownFees: [...otherFees.filter(name => each.unknown.includes(name)), ...(each.debits === null ? ["additionalDebits"] : [])],
            additionalDebits: each.debits === null ? "unknown" : [of(gasA, each.debits)],
          });
        }
        for (const { routeId, reason } of result.refused) {
          assert.equal(reason, expectedReason(recipes.find(({ id }) => id === routeId)!, recipes));
        }
        ranks += result.ranked.length;
        refusals += result.refused.length;
      },
    ), { seed: 1613, numRuns: 500 });
    assert.ok(ranks > 300 && refusals > 300, "both outcomes are well covered: " + ranks + " ranked, " + refusals + " refused");
  });
});

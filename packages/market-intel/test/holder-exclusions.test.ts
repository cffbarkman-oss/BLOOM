import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  HOLDER_EXCLUSION_CLASSES,
  TRADE_NET_CAVEAT,
  analyseHolderExclusions,
  shareLabel,
  type BasisShare,
  type DenominatorKind,
  type HolderDenominator,
  type HolderExclusionClaim,
  type HolderExclusionInput,
  type HolderExclusionReport,
} from "../src/holder-exclusions.js";
import { analyseConcentration, type HolderBalance } from "../src/holders.js";

// Synthetic data only: no network, no recorded rows, no clock.

const SUPPLY = 1_000n;
const BALANCES: HolderBalance[] = [
  { owner: "pool", amount: 400n },
  { owner: "whale", amount: 250n },
  { owner: "curve", amount: 150n },
  { owner: "mid", amount: 100n },
  { owner: "small", amount: 50n },
];
const POOL: HolderExclusionClaim = {
  owner: "pool", identity: "owner", classification: "pool", source: "bark-read:pool-vault", observedAt: 1_700_000_000,
};
const CURVE: HolderExclusionClaim = { owner: "curve", identity: "owner", classification: "curve", source: "bark-read:curve-pda" };
const SUPPLY_DENOMINATOR: HolderDenominator = { kind: "total-supply", amount: SUPPLY, label: "of total supply" };

const balances = (exclusions: HolderExclusionClaim[], holders: HolderBalance[] = BALANCES, totalSupply: bigint | null = SUPPLY) =>
  analyseHolderExclusions({ basis: "balances", holders, totalSupply, exclusions });
const owners = (rows: readonly { owner: string }[]) => rows.map(row => row.owner);
const exact = (numerator: bigint, denominator: bigint, of: DenominatorKind = "total-supply"): BasisShare =>
  ({ numerator, denominator, of });
const supplyOf = (amount: bigint): HolderDenominator => ({ kind: "total-supply", amount, label: "of total supply" });

function allShares(report: HolderExclusionReport): (BasisShare | null)[] {
  return [
    report.raw.share, report.afterExclusion.share,
    ...[report.raw, report.afterExclusion].flatMap(view => [
      ...view.top.map(row => row.share), ...view.topCuts.map(cut => cut.share),
    ]),
    ...report.exclusions.map(exclusion => exclusion.share),
  ];
}

test("raw view keeps excluded holders, marked; the after-exclusion view drops them", () => {
  const report = analyseHolderExclusions(
    { basis: "balances", holders: BALANCES, totalSupply: SUPPLY, exclusions: [POOL, CURVE] }, { topCuts: [1, 3] });

  assert.equal(report.basis, "balances");
  assert.deepEqual(report.denominator, SUPPLY_DENOMINATOR);
  assert.deepEqual(owners(report.raw.top), ["pool", "whale", "curve", "mid", "small"]);
  assert.deepEqual(report.raw.top.map(row => row.excludedAs), ["pool", null, "curve", null, null]);
  assert.deepEqual(report.raw.top.map(row => row.rank), [1, 2, 3, 4, 5]);
  assert.deepEqual(owners(report.afterExclusion.top), ["whale", "mid", "small"]);
  assert.deepEqual(report.afterExclusion.top.map(row => row.rank), [1, 2, 3]);
  assert.equal(report.raw.holderCount, 5);
  assert.equal(report.afterExclusion.holderCount, 3);

  assert.deepEqual(report.raw.topCuts, [
    { n: 1, holders: 1, amount: 400n, share: exact(400n, SUPPLY) },
    { n: 3, holders: 3, amount: 800n, share: exact(800n, SUPPLY) },
  ]);
  assert.deepEqual(report.afterExclusion.topCuts, [
    { n: 1, holders: 1, amount: 250n, share: exact(250n, SUPPLY) },
    { n: 3, holders: 3, amount: 400n, share: exact(400n, SUPPLY) },
  ]);
  assert.equal(report.raw.amount, 950n);
  assert.equal(report.afterExclusion.amount, 400n);

  assert.deepEqual(report.exclusions, [
    { owner: "pool", identity: "owner", classification: "pool", amount: 400n, share: exact(400n, SUPPLY),
      sources: [{ source: "bark-read:pool-vault", observedAt: 1_700_000_000 }] },
    { owner: "curve", identity: "owner", classification: "curve", amount: 150n, share: exact(150n, SUPPLY),
      sources: [{ source: "bark-read:curve-pda", observedAt: null }] },
  ]);
  assert.deepEqual(report.refused, []);
});

test("exclusions never shrink the denominator: after-exclusion shares stay of total supply", () => {
  const report = balances([POOL, CURVE]);
  const top = report.afterExclusion.top[0]!;
  // 250 of 1000 supply, not 250 of the 400 left after exclusions.
  assert.deepEqual(top.share, exact(250n, SUPPLY));
  assert.equal(shareLabel(top.share, report.denominator), "25.00% of total supply");
  assert.deepEqual(report.afterExclusion.share, exact(400n, SUPPLY));
  assert.equal(shareLabel(report.afterExclusion.share, report.denominator), "40.00% of total supply");
  for (const share of allShares(report)) assert.equal(share?.denominator, SUPPLY);
});

test("unevidenced exclusions are refused and those holders stay included", () => {
  const claims: HolderExclusionClaim[] = [
    { owner: "pool", identity: "owner" },
    { owner: "pool", identity: "owner", classification: "  ", source: "bark-read:pool-vault" },
    { owner: "whale", identity: "owner", classification: "exchange", source: "provider:labels" },
    { owner: "curve", identity: "owner", classification: "curve" },
    { owner: "curve", identity: "owner", classification: "curve", source: "   " },
    { owner: "mid", identity: "owner", classification: "Pool", source: "provider:labels" },
    { owner: "small", identity: "owner", classification: null, source: null, observedAt: null },
    { owner: "small", identity: "owner", classification: "burn", source: null },
  ];
  const report = balances(claims);
  assert.deepEqual(report.refused.map(item => [item.index, item.owner, item.reason]), [
    [0, "pool", "missing-class"],
    [1, "pool", "missing-class"],
    [2, "whale", "unknown-class"],
    [3, "curve", "missing-source"],
    [4, "curve", "missing-source"],
    [5, "mid", "unknown-class"],
    [6, "small", "missing-class"],
    [7, "small", "missing-source"],
  ]);
  assert.deepEqual(report.exclusions, []);
  assert.deepEqual(report.raw.top.map(row => row.excludedAs), [null, null, null, null, null]);
  const stripped = report.raw.top.map(({ excludedAs: _ignored, ...row }) => row);
  assert.deepEqual(report.afterExclusion.top, stripped);
  assert.deepEqual(report.afterExclusion.topCuts, report.raw.topCuts);
});

test("conflicting classes for one holder are refused (S-8) while other claims still apply", () => {
  const report = balances([
    { ...POOL, classification: "pool", source: "venue:registry" },
    { ...POOL, classification: "burn", source: "provider:labels" },
    CURVE,
  ]);
  assert.deepEqual(report.refused.map(item => [item.index, item.owner, item.reason]), [
    [0, "pool", "conflicting-class"],
    [1, "pool", "conflicting-class"],
  ]);
  assert.deepEqual(report.exclusions.map(item => item.owner), ["curve"]);
  assert.equal(report.raw.top[0]!.excludedAs, null);
  assert.deepEqual(owners(report.afterExclusion.top), ["pool", "whale", "mid", "small"]);
});

test("agreeing sources combine into one exclusion, deduplicated and ordered by source then time", () => {
  const claim = (source: string, observedAt: number | null): HolderExclusionClaim =>
    ({ owner: "pool", identity: "owner", classification: "pool", source, observedAt });
  const report = balances([
    claim("venue:registry", 20), claim("bark-read:vault", null), claim("venue:registry", 10),
    claim("bark-read:vault", null), claim("venue:registry", 20), claim("bark-read:vault", 3),
  ]);
  assert.equal(report.exclusions.length, 1);
  assert.deepEqual(report.exclusions[0]!.sources, [
    { source: "bark-read:vault", observedAt: null },
    { source: "bark-read:vault", observedAt: 3 },
    { source: "venue:registry", observedAt: 10 },
    { source: "venue:registry", observedAt: 20 },
  ]);
  assert.deepEqual(report.refused, []);
});

test("a claim on the wrong identity, a zero balance or an absent key is refused as no-balance", () => {
  const holders: HolderBalance[] = [
    { owner: "pool-vault", identity: "token-account", amount: 400n },
    { owner: "w1-ata", identity: "token-account", amount: 100n },
    { owner: "burn-ata", identity: "token-account", amount: 0n },
  ];
  const wrong = balances([
    { owner: "pool-vault", identity: "owner", classification: "pool", source: "bark-read:pool" },
    { owner: "burn-ata", identity: "token-account", classification: "burn", source: "bark-read:burn" },
    { owner: "ghost", identity: "token-account", classification: "pool", source: "bark-read:pool" },
  ], holders);
  assert.deepEqual(wrong.refused.map(item => [item.index, item.reason]), [[0, "no-balance"], [1, "no-balance"], [2, "no-balance"]]);
  assert.deepEqual(owners(wrong.afterExclusion.top), ["pool-vault", "w1-ata"]);
  assert.equal(wrong.raw.identity, "token-account");

  const right = balances([{ owner: "pool-vault", identity: "token-account", classification: "pool", source: "bark-read:pool" }], holders);
  assert.deepEqual(right.refused, []);
  assert.deepEqual(owners(right.afterExclusion.top), ["w1-ata"]);
  assert.deepEqual(right.raw.top[0], {
    rank: 1, owner: "pool-vault", identity: "token-account", amount: 400n, share: exact(400n, SUPPLY), excludedAs: "pool",
  });
});

test("cuts larger than a view sum what exists; the row limit trims rows, never cuts", () => {
  const report = analyseHolderExclusions(
    { basis: "balances", holders: BALANCES, totalSupply: SUPPLY, exclusions: [POOL] }, { limit: 2, topCuts: [10, 1] });
  assert.equal(report.raw.top.length, 2);
  assert.equal(report.afterExclusion.top.length, 2);
  assert.deepEqual(report.raw.topCuts, [
    { n: 10, holders: 5, amount: 950n, share: exact(950n, SUPPLY) },
    { n: 1, holders: 1, amount: 400n, share: exact(400n, SUPPLY) },
  ]);
  assert.deepEqual(report.afterExclusion.topCuts, [
    { n: 10, holders: 4, amount: 550n, share: exact(550n, SUPPLY) },
    { n: 1, holders: 1, amount: 250n, share: exact(250n, SUPPLY) },
  ]);
  assert.equal(report.afterExclusion.holderCount, 4);
});

test("trade-net basis: every share is of net bought in observed trades, never of supply", () => {
  const report = analyseHolderExclusions({
    basis: "trade-net",
    holders: [{ owner: "t1", amount: 600n }, { owner: "router", amount: 100n }, { owner: "t2", amount: 300n }],
    exclusions: [{ owner: "router", identity: "owner", classification: "known-program-account", source: "bark-read:program" }],
  }, { topCuts: [1, 2] });

  assert.deepEqual(report.denominator, {
    kind: "trade-net-holdings", amount: 1_000n, label: "of net bought in observed trades", caveat: TRADE_NET_CAVEAT,
  });
  assert.doesNotMatch(report.denominator.label, /supply/i);
  assert.match(TRADE_NET_CAVEAT, /not a share of supply/);
  const shares = allShares(report);
  assert.ok(shares.length > 8);
  for (const share of shares) {
    assert.ok(share !== null);
    assert.equal(share.of, "trade-net-holdings");
    assert.equal(share.denominator, 1_000n);
    assert.doesNotMatch(shareLabel(share, report.denominator), /supply/i);
  }
  assert.equal(shareLabel(report.raw.top[0]!.share, report.denominator), "60.00% of net bought in observed trades");
  // After exclusion, t2 is still 300 of the 1000 net bought, not 300 of the 900 left.
  assert.deepEqual(report.afterExclusion.topCuts[1], { n: 2, holders: 2, amount: 900n, share: exact(900n, 1_000n, "trade-net-holdings") });
  assert.deepEqual(owners(report.afterExclusion.top), ["t1", "t2"]);

  // A trade-net share cannot be printed against a supply denominator, even with an equal amount.
  assert.throws(() => shareLabel(report.raw.top[0]!.share, supplyOf(1_000n)), TypeError);
  assert.throws(() => shareLabel(exact(600n, 1_000n), report.denominator), TypeError);
});

test("trade-net input carrying a supply, a token account or a negative net is rejected", () => {
  const nets: HolderBalance[] = [{ owner: "t1", amount: 600n }];
  for (const totalSupply of [1_000n, null]) {
    assert.throws(
      () => analyseHolderExclusions({ basis: "trade-net", holders: nets, totalSupply } as unknown as HolderExclusionInput),
      { name: "TypeError", message: /no supply denominator/ });
  }
  assert.throws(() => analyseHolderExclusions({
    basis: "trade-net", holders: [{ owner: "t1-ata", identity: "token-account", amount: 5n }],
  }), { name: "TypeError", message: /owner identity only/ });
  assert.throws(() => analyseHolderExclusions({ basis: "trade-net", holders: [{ owner: "t1", amount: -5n }] }), RangeError);
});

test("share labels round half up, and never print a nonzero share as 0% or a partial one as 100%", () => {
  const cases: [bigint, bigint, string][] = [
    [1n, 3n, "33.33%"],
    [2n, 3n, "66.67%"],
    [1n, 8n, "12.50%"],
    [1n, 20_000n, "0.01%"],
    [1n, 20_001n, "<0.01%"],
    [0n, 7n, "0.00%"],
    [19_999n, 20_000n, ">99.99%"],
    [3n, 3n, "100.00%"],
    [2n ** 63n, 2n ** 64n, "50.00%"],
  ];
  for (const [numerator, denominator, percent] of cases) {
    assert.equal(shareLabel(exact(numerator, denominator), supplyOf(denominator)), percent + " of total supply");
  }
  assert.throws(() => shareLabel(exact(4n, 3n), supplyOf(3n)), RangeError);
  assert.throws(() => shareLabel(exact(-1n, 3n), supplyOf(3n)), RangeError);
  assert.throws(() => shareLabel(exact(1n, 3n), supplyOf(4n)), TypeError);
});

test("null shares say why; a missing share against an observed denominator is rejected", () => {
  const unknown = balances([POOL], BALANCES, null);
  assert.deepEqual(unknown.denominator, { kind: "total-supply", amount: null, label: "of total supply" });
  for (const share of allShares(unknown)) assert.equal(share, null);
  assert.deepEqual(owners(unknown.raw.top), ["pool", "whale", "curve", "mid", "small"]);
  assert.deepEqual(owners(unknown.afterExclusion.top), ["whale", "curve", "mid", "small"]);
  assert.equal(unknown.raw.amount, 950n);
  assert.equal(shareLabel(null, unknown.denominator), "share unavailable: total supply not observed");

  const zero = balances([], [], 0n);
  assert.equal(zero.raw.holderCount, 0);
  assert.deepEqual(zero.raw.topCuts[0], { n: 1, holders: 0, amount: 0n, share: null });
  assert.equal(shareLabel(null, zero.denominator), "share unavailable: total supply is zero");

  const noBuys = analyseHolderExclusions({ basis: "trade-net", holders: [{ owner: "t1", amount: 0n }] });
  assert.equal(noBuys.denominator.amount, 0n);
  assert.equal(shareLabel(null, noBuys.denominator), "share unavailable: no net buys observed");

  assert.throws(() => shareLabel(null, SUPPLY_DENOMINATOR), TypeError);
});

test("malformed input fails closed instead of producing a distribution", () => {
  const claim = (extra: Record<string, unknown>) => balances([{ ...POOL, ...extra } as unknown as HolderExclusionClaim]);
  const cases: [string, () => unknown, RegExp][] = [
    ["balances above supply", () => balances([], BALANCES, 900n), /exceed total supply/],
    ["negative balance", () => balances([], [{ owner: "a", amount: -1n }]), /nonnegative bigint/],
    ["number balance", () => balances([], [{ owner: "a", amount: 5 as unknown as bigint }]), /nonnegative bigint/],
    ["missing totalSupply", () => analyseHolderExclusions({ basis: "balances", holders: BALANCES } as unknown as HolderExclusionInput), /needs totalSupply/],
    ["unknown basis", () => analyseHolderExclusions({ basis: "circulating", holders: [] } as unknown as HolderExclusionInput), /basis must be/],
    ["null input", () => analyseHolderExclusions(null as unknown as HolderExclusionInput), /must be an object/],
    ["holders not an array", () => balances([], {} as unknown as HolderBalance[]), /must be an array/],
    ["null holder row", () => balances([], [null as unknown as HolderBalance]), /must be objects/],
    ["blank holder", () => balances([], [{ owner: " ", amount: 1n }]), /missing holder identity/],
    ["bad holder identity", () => balances([], [{ owner: "a", identity: "wallet" as never, amount: 1n }]), /invalid holder identity/],
    ["duplicate token account", () => balances([], [
      { owner: "ata", identity: "token-account", amount: 1n }, { owner: "ata", identity: "token-account", amount: 2n },
    ]), /duplicate token account/],
    ["exclusions not an array", () => analyseHolderExclusions({
      basis: "balances", holders: BALANCES, totalSupply: SUPPLY, exclusions: {} as unknown as HolderExclusionClaim[],
    }), /exclusions must be an array/],
    ["null claim", () => balances([null as unknown as HolderExclusionClaim]), /must be objects/],
    ["claim without identity", () => claim({ identity: undefined }), /identity must be/],
    ["claim with unknown identity", () => claim({ identity: "wallet" }), /identity must be/],
    ["claim with blank owner", () => claim({ owner: "" }), /non-blank string/],
    ["numeric class", () => claim({ classification: 7 }), /classification must be a string/],
    ["numeric source", () => claim({ source: 42 }), /exclusion source/],
    ["multi-line source", () => claim({ source: "a\nb" }), /exclusion source/],
    ["padded source", () => claim({ source: " bark-read" }), /exclusion source/],
    ["long source", () => claim({ source: "s".repeat(129) }), /exclusion source/],
    ["negative time", () => claim({ observedAt: -1 }), /observedAt/],
    ["fractional time", () => claim({ observedAt: 1.5 }), /observedAt/],
    ["NaN time", () => claim({ observedAt: Number.NaN }), /observedAt/],
    ["bad time on an unevidenced claim", () => claim({ classification: undefined, observedAt: "soon" }), /observedAt/],
    ["zero limit", () => analyseHolderExclusions({ basis: "balances", holders: BALANCES, totalSupply: SUPPLY }, { limit: 0 }), /limit/],
    ["zero cut", () => analyseHolderExclusions({ basis: "balances", holders: BALANCES, totalSupply: SUPPLY }, { topCuts: [0] }), /topCuts/],
    ["fractional cut", () => analyseHolderExclusions({ basis: "balances", holders: BALANCES, totalSupply: SUPPLY }, { topCuts: [1.5] }), /topCuts/],
    ["repeated cut", () => analyseHolderExclusions({ basis: "balances", holders: BALANCES, totalSupply: SUPPLY }, { topCuts: [5, 5] }), /repeat/],
  ];
  for (const [name, run, message] of cases) {
    assert.throws(run, (error: unknown) => error instanceof Error && message.test(error.message), name);
  }
  assert.equal(claim({ source: "s".repeat(128) }).exclusions.length, 1);
});

test("the class list matches the exclusion slot of the evidence layer, and each class applies", () => {
  const source = readFileSync(new URL("../../../evidence/src/holders.ts", import.meta.url), "utf8");
  const listed = /EXCLUSION_CLASSES = \[([^\]]*)\] as const/.exec(source);
  assert.ok(listed, "evidence EXCLUSION_CLASSES declaration not found");
  const evidenceClasses = [...listed[1]!.matchAll(/"([^"]+)"/g)].map(match => match[1]);
  assert.deepEqual([...HOLDER_EXCLUSION_CLASSES], evidenceClasses);
  for (const classification of HOLDER_EXCLUSION_CLASSES) {
    const report = balances([{ owner: "whale", identity: "owner", classification, source: "bark-read:test" }]);
    assert.equal(report.exclusions[0]?.classification, classification);
    assert.equal(report.raw.top[1]!.excludedAs, classification);
  }
});

test("prototype names are plain keys: such owners exclude normally and such classes are refused", () => {
  const holders: HolderBalance[] = [
    { owner: "__proto__", amount: 400n },
    { owner: "constructor", amount: 300n },
    { owner: "toString", identity: "token-account", amount: 200n },
    { owner: "hasOwnProperty", amount: 100n },
  ];
  const report = balances([
    { owner: "__proto__", identity: "owner", classification: "pool", source: "bark-read:pool" },
    { owner: "constructor", identity: "owner", classification: "curve", source: "__proto__" },
    { owner: "constructor", identity: "owner", classification: "curve", source: "constructor", observedAt: 4 },
    { owner: "toString", identity: "token-account", classification: "toString", source: "bark-read:x" },
    { owner: "hasOwnProperty", identity: "owner", classification: "__proto__", source: "bark-read:x" },
    { owner: "hasOwnProperty", identity: "owner", classification: "constructor", source: "bark-read:x" },
    { owner: "valueOf", identity: "owner", classification: "burn", source: "bark-read:x" },
  ], holders);
  assert.deepEqual(report.exclusions.map(item => [item.owner, item.classification, item.amount]), [
    ["__proto__", "pool", 400n], ["constructor", "curve", 300n],
  ]);
  assert.deepEqual(report.exclusions[1]!.sources, [
    { source: "__proto__", observedAt: null }, { source: "constructor", observedAt: 4 },
  ]);
  assert.deepEqual(report.refused.map(item => [item.index, item.reason]), [
    [3, "unknown-class"], [4, "unknown-class"], [5, "unknown-class"], [6, "no-balance"],
  ]);
  assert.deepEqual(owners(report.raw.top), ["__proto__", "constructor", "toString", "hasOwnProperty"]);
  assert.deepEqual(owners(report.afterExclusion.top), ["toString", "hasOwnProperty"]);
  assert.throws(() => balances([], [{ owner: "a", identity: "constructor" as never, amount: 1n }]), /invalid holder identity/);
  assert.throws(() => balances([{ ...POOL, identity: "__proto__" as never }]), /identity must be/);
});

test("ordering is deterministic: input order is irrelevant, ties break by identity then key", () => {
  const holders: HolderBalance[] = [
    { owner: "b", amount: 100n },
    { owner: "a", identity: "token-account", amount: 100n },
    { owner: "a", amount: 60n },
    { owner: "c", amount: 300n },
    { owner: "a", amount: 40n },
  ];
  const claims: HolderExclusionClaim[] = [{ owner: "c", identity: "owner", classification: "curve", source: "bark-read:curve" }];
  const forward = balances(claims, holders);
  const backward = balances(claims, [...holders].reverse());
  assert.deepEqual(forward, backward);
  assert.deepEqual(forward.raw.top.map(row => [row.identity, row.owner, row.amount]), [
    ["owner", "c", 300n], ["owner", "a", 100n], ["owner", "b", 100n], ["token-account", "a", 100n],
  ]);
  assert.equal(forward.raw.identity, "mixed");
  assert.deepEqual(owners(forward.afterExclusion.top), ["a", "b", "a"]);
});

test("exact integers past 2^53 keep every unit", () => {
  const supply = 2n ** 64n;
  const big = 2n ** 63n + 1n;
  const report = balances(
    [{ owner: "pool", identity: "owner", classification: "pool", source: "bark-read:pool" }],
    [{ owner: "pool", amount: big }, { owner: "w", amount: 2n ** 62n + 3n }, { owner: "v", amount: 2n ** 62n - 7n }],
    supply,
  );
  assert.equal(report.raw.amount, big + 2n ** 63n - 4n);
  assert.deepEqual(report.afterExclusion.topCuts.find(cut => cut.n === 5), {
    n: 5, holders: 2, amount: 2n ** 63n - 4n, share: exact(2n ** 63n - 4n, supply),
  });
  assert.equal(shareLabel(report.exclusions[0]!.share, report.denominator), "50.00% of total supply");
});

test("both views agree with analyseConcentration without and with the same exclusions", () => {
  const cuts = [1, 3, 10];
  const report = analyseHolderExclusions(
    { basis: "balances", holders: BALANCES, totalSupply: SUPPLY, exclusions: [POOL, CURVE] }, { topCuts: cuts });
  const legacyRaw = analyseConcentration(BALANCES, SUPPLY, { topCuts: cuts });
  const legacyAfter = analyseConcentration(BALANCES, SUPPLY, { topCuts: cuts, exclude: ["pool", "curve"] });
  for (const [view, legacy] of [[report.raw, legacyRaw], [report.afterExclusion, legacyAfter]] as const) {
    assert.equal(view.holderCount, legacy.holderCount);
    assert.deepEqual(owners(view.top), owners(legacy.top));
    for (const cut of view.topCuts) {
      assert.ok(Math.abs(Number(cut.amount) / Number(SUPPLY) - legacy.topShares[String(cut.n)]!) < 1e-12);
    }
  }
});

test("the report is frozen, so the two views cannot be merged after the fact", () => {
  const report = balances([POOL]);
  assert.ok(Object.isFrozen(report) && Object.isFrozen(report.raw) && Object.isFrozen(report.afterExclusion));
  assert.ok(Object.isFrozen(report.raw.top) && Object.isFrozen(report.raw.top[0]) && Object.isFrozen(report.raw.top[0]!.share));
  assert.ok(Object.isFrozen(report.exclusions[0]!.sources[0]) && Object.isFrozen(report.denominator));
  assert.throws(() => { (report.afterExclusion.top as unknown[]).push(report.raw.top[0]); }, TypeError);
  assert.throws(() => { (report.raw.top[0] as { excludedAs: unknown }).excludedAs = null; }, TypeError);
});

test("seeded sweep: each claim is applied or refused once, and the views partition the holders", () => {
  let seed = 0x2545f491;
  const next = () => (seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0);
  const pick = <T>(items: readonly T[]): T => items[next() % items.length]!;
  const keys = ["a", "b", "c", "d", "e"];
  const classes = [...HOLDER_EXCLUSION_CLASSES, "exchange", undefined];
  const outcomes = new Map<string, number>();
  const count = (outcome: string) => outcomes.set(outcome, (outcomes.get(outcome) ?? 0) + 1);
  for (let round = 0; round < 300; round += 1) {
    const holders: HolderBalance[] = [];
    const tokenAccounts = new Set<string>();
    for (let i = next() % 8; i > 0; i -= 1) {
      const owner = pick(keys);
      const identity = pick(["owner", "token-account"] as const);
      if (identity === "token-account" && tokenAccounts.has(owner)) continue;
      if (identity === "token-account") tokenAccounts.add(owner);
      holders.push({ owner, identity, amount: BigInt(next() % 4) * 100n });
    }
    const held = holders.reduce((sum, holder) => sum + holder.amount, 0n);
    const totalSupply = next() % 4 === 0 ? null : held + BigInt(next() % 3) * 50n;
    const claims: HolderExclusionClaim[] = [];
    for (let i = next() % 7; i > 0; i -= 1) {
      claims.push({
        owner: pick([...keys, "ghost"]), identity: pick(["owner", "token-account"] as const),
        classification: pick(classes), source: pick(["s1", "s2", undefined, " "]), observedAt: pick([null, 5, 9]),
      });
    }
    const report = balances(claims, holders, totalSupply);

    // Reference model, written independently of the module.
    const balance = new Map<string, bigint>();
    for (const holder of holders) {
      const key = (holder.identity ?? "owner") + ":" + holder.owner;
      balance.set(key, (balance.get(key) ?? 0n) + holder.amount);
    }
    const evidenced = claims.filter(item => HOLDER_EXCLUSION_CLASSES.includes(item.classification as never) &&
      typeof item.source === "string" && item.source.trim() !== "");
    const expected = new Set<string>();
    for (const item of evidenced) {
      const key = item.identity + ":" + item.owner;
      const kinds = new Set(evidenced.filter(other => other.identity + ":" + other.owner === key).map(other => other.classification));
      if (kinds.size === 1 && (balance.get(key) ?? 0n) > 0n) expected.add(key);
    }
    const applied = new Map(report.exclusions.map(item => [item.identity + ":" + item.owner, item]));
    assert.deepEqual(new Set(applied.keys()), expected);

    const refusedIndexes = report.refused.map(item => item.index);
    assert.deepEqual(refusedIndexes, [...new Set(refusedIndexes)].sort((x, y) => x - y));
    claims.forEach((item, index) => {
      const exclusion = applied.get(item.identity + ":" + item.owner);
      if (refusedIndexes.includes(index)) return;
      assert.ok(exclusion, "unrefused claim " + index + " must be applied");
      assert.equal(exclusion.classification, item.classification);
      assert.ok(exclusion.sources.some(s => s.source === item.source && s.observedAt === (item.observedAt ?? null)));
    });

    let positive = 0n;
    for (const amount of balance.values()) if (amount > 0n) positive += amount;
    const excluded = report.exclusions.reduce((sum, item) => sum + item.amount, 0n);
    assert.equal(report.raw.amount, positive);
    assert.equal(report.afterExclusion.amount, positive - excluded);
    assert.equal(report.afterExclusion.holderCount, report.raw.holderCount - report.exclusions.length);
    for (const row of report.afterExclusion.top) assert.ok(!applied.has(row.identity + ":" + row.owner));
    for (const row of report.raw.top) assert.equal(row.excludedAs !== null, applied.has(row.identity + ":" + row.owner));
    for (const view of [report.raw, report.afterExclusion]) {
      view.top.forEach((row, index) => {
        assert.equal(row.rank, index + 1);
        if (index > 0) assert.ok(view.top[index - 1]!.amount >= row.amount);
      });
    }
    for (const share of allShares(report)) {
      if (totalSupply === null || totalSupply === 0n) assert.equal(share, null);
      else assert.equal(share?.denominator, totalSupply);
    }
    for (const item of report.refused) count(item.reason);
    for (let i = report.exclusions.length; i > 0; i -= 1) count("applied");
  }
  // The sweep is not vacuous: every outcome occurs.
  for (const outcome of ["applied", "missing-class", "unknown-class", "missing-source", "conflicting-class", "no-balance"]) {
    assert.ok((outcomes.get(outcome) ?? 0) > 0, outcome + " never occurred");
  }
});

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  AUTHORITY_FLAG_IDS,
  assessAuthorityFlags,
  type AddressSlot,
  type AuthorityFacts,
  type AuthorityFlagId,
  type Fact,
  type FactSource,
  type FlagReason,
  type SourcedAuthorityFacts,
  type TransferFeeFacts,
  type TransferHookFacts,
} from "../src/authority-flags.js";
import {
  AUTHORITY_FLAG_TIERS,
  CONCENTRATION_MEASURE_IDS,
  CONCENTRATION_THRESHOLDS_BPS,
  HOLDER_RISK_SIGNAL_TIERS,
  summarizeHolderConcentrationRisk,
  type ConcentrationMeasureId,
  type ConcentrationSignal,
  type HolderConcentrationRiskInput,
  type HolderConcentrationRiskSummary,
  type HolderRiskGap,
  type HolderRiskSignalTier,
} from "../src/concentration-risk-audit.js";
import type { HolderBalance } from "../src/holders.js";

// SYNTHETIC only: made-up balances and base58-shaped addresses. No real mint or wallet, no key, no signing,
// no network. Expected values are worked by hand in comments, not copied from the code.

const MINT = "Mint" + "1".repeat(40);
const AUTHORITY = "HoLdA" + "2".repeat(39);
const HOOK_PROGRAM = "Hook" + "4".repeat(40);
const POOL = "PooL" + "5".repeat(40);
const AT = 1_797_206_400; // 2026-12-14T00:00:00.000Z
const BARK: FactSource = { kind: "bark-read", source: "bark-rpc", observedAt: AT, slot: 380_000_000, commitment: "finalized" };
const GOPLUS: FactSource = { kind: "provider", source: "GoPlus", observedAt: AT + 60 };
const RUGCHECK: FactSource = { kind: "provider", source: "RugCheck", observedAt: AT + 120 };
const BARK_SCOPE = "Bark read via bark-rpc at slot 380000000 (finalized, 2026-12-14T00:00:00.000Z)";
const GOPLUS_SCOPE = "GoPlus (provider view, fetched 2026-12-14T00:01:00.000Z)";

function seen<T>(value: T): Fact<T> {
  return { status: "observed", value };
}
const revoked: AddressSlot = { present: false };
const held: AddressSlot = { present: true, address: AUTHORITY };

/** A classic SPL mint: every authority revoked, no Token-2022 extension. */
function facts(overrides: Partial<AuthorityFacts> = {}): AuthorityFacts {
  return {
    mintAuthority: seen(revoked),
    freezeAuthority: seen(revoked),
    metadataUpdateAuthority: seen(revoked),
    permanentDelegate: seen(revoked),
    transferFee: seen({ extension: false }),
    transferHook: seen({ extension: false }),
    ...overrides,
  };
}
function from(source: FactSource, overrides: Partial<AuthorityFacts> = {}): SourcedAuthorityFacts {
  return { mint: MINT, source, facts: facts(overrides) };
}

/** `count` owners with `amount` each. Zero-padded names keep the tie-break order equal to the build order. */
function equalHolders(count: number, amount: bigint, prefix = "owner"): HolderBalance[] {
  return Array.from({ length: count }, (_, index) => ({ owner: prefix + String(index).padStart(5, "0"), amount }));
}
// 256 holders of 1,000 units: each share is 2^-8, so every displayed double below is exact.
const DISPERSED = equalHolders(256, 1_000n);
const DISPERSED_SUPPLY = 256_000n;

type Assessed = Extract<HolderConcentrationRiskSummary, { status: "assessed" }>;
type Refused = Extract<HolderConcentrationRiskSummary, { status: "refused" }>;

function summarize(overrides: Partial<HolderConcentrationRiskInput> = {}): HolderConcentrationRiskSummary {
  return summarizeHolderConcentrationRisk({
    mint: MINT, holders: DISPERSED, totalSupply: DISPERSED_SUPPLY, authoritySources: [from(BARK)], ...overrides,
  });
}
function assessed(overrides: Partial<HolderConcentrationRiskInput> = {}): Assessed {
  const summary = summarize(overrides);
  assert.ok(summary.status === "assessed", "expected an assessed summary, got " + summary.status);
  return summary;
}
function refused(overrides: Partial<HolderConcentrationRiskInput>): Refused {
  const summary = summarize(overrides);
  assert.ok(summary.status === "refused", "expected a refused summary, got " + summary.status);
  return summary;
}
function measured(summary: Assessed): NonNullable<Assessed["concentration"]> {
  assert.ok(summary.concentration !== null, "expected measured concentration");
  return summary.concentration;
}
function holderSignals(summary: Assessed): [ConcentrationMeasureId, HolderRiskSignalTier, bigint][] {
  return summary.signals.flatMap((signal) =>
    signal.from === "holders" ? [[signal.id, signal.tier, signal.thresholdBps] as [ConcentrationMeasureId, HolderRiskSignalTier, bigint]] : []);
}
function gap(code: HolderRiskGap["code"], flag: AuthorityFlagId | null = null, reason: FlagReason | null = null): HolderRiskGap {
  return { code, flag, reason };
}
/** A linear congruential generator, so every run draws the same distributions. */
function generator(start: number): (bound: number) => number {
  let word = start;
  return (bound) => {
    word = (Math.imul(word, 1_103_515_245) + 12_345) >>> 0;
    return (word >>> 8) % bound;
  };
}
function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null) {
    for (const inner of Object.values(value)) deepFreeze(inner);
    Object.freeze(value);
  }
  return value;
}

// --- Concentration tiers ---

test("dispersed holders with every authority revoked: none-observed, and the whole summary is pinned", () => {
  assert.deepEqual(summarize(), {
    status: "assessed",
    mint: MINT,
    tier: "none-observed",
    signals: [],
    gaps: [],
    concentration: {
      report: {
        identity: "owner",
        holderCount: 256,
        snapshotSupply: 256_000n,
        observedSupply: 256_000n,
        totalSupply: 256_000n,
        top: DISPERSED.slice(0, 50).map(({ owner }) => ({ owner, identity: "owner", amount: 1_000n, share: 0.00390625 })),
        topShares: { 1: 0.00390625, 5: 0.01953125, 10: 0.0390625, 20: 0.078125 },
        hhi: 0.00390625,
        effectiveHolders: 256,
        gini: 0,
        whaleThreshold: 2_560n,
        whaleCount: 0,
      },
      // HHI: 256 * 1,000^2 over 256,000^2. Gini: 0 over 256 * 256,000.
      measures: {
        "top-holder-share": { numerator: 1_000n, denominator: 256_000n },
        "top-10-share": { numerator: 10_000n, denominator: 256_000n },
        hhi: { numerator: 256_000_000n, denominator: 65_536_000_000n },
        gini: { numerator: 0n, denominator: 65_536_000n },
      },
      unobservedSupply: 0n,
      excluded: [],
      refusedExclusions: [],
    },
    authority: assessAuthorityFlags(MINT, [from(BARK)]),
  });
});

test("whale with 60% of supply: critical, with each measure pinned", () => {
  const summary = assessed({
    holders: [...equalHolders(400, 1_000n), { owner: "whale", amount: 600_000n }], totalSupply: 1_000_000n,
  });
  assert.equal(summary.tier, "critical");
  assert.deepEqual(summary.gaps, []);
  // Top 10: 600,000 + 9 * 1,000. HHI: 600,000^2 + 400 * 1,000^2 = 360,400,000,000 over 10^12.
  assert.deepEqual(summary.signals, [
    { from: "holders", id: "top-holder-share", tier: "critical", thresholdBps: 2_500n, measured: { numerator: 600_000n, denominator: 1_000_000n } },
    { from: "holders", id: "top-10-share", tier: "high", thresholdBps: 5_000n, measured: { numerator: 609_000n, denominator: 1_000_000n } },
    { from: "holders", id: "hhi", tier: "critical", thresholdBps: 1_000n, measured: { numerator: 360_400_000_000n, denominator: 1_000_000_000_000n } },
  ]);
  // Gini: ranks 1..400 sum to 80,200, so W = 80,200,000 + 401 * 600,000 = 320,800,000.
  // 2W - 402 * 1,000,000 = 239,600,000, over 401 * 1,000,000: 0.5975, under the 0.9 threshold.
  const { measures, report } = measured(summary);
  assert.deepEqual(measures.gini, { numerator: 239_600_000n, denominator: 401_000_000n });
  assert.deepEqual(report.top[0], { owner: "whale", identity: "owner", amount: 600_000n, share: 0.6 });
  assert.equal(report.whaleCount, 1);
});

test("HHI alone sets the tier when no single holder or top ten does", () => {
  // 25 holders of 4%: top holder 4% (no signal), top ten 40% (elevated), HHI 25 * 0.04^2 = 0.04 (high).
  const even = assessed({ holders: equalHolders(25, 4_000n), totalSupply: 100_000n });
  assert.deepEqual(holderSignals(even), [["top-10-share", "elevated", 2_000n], ["hhi", "high", 400n]]);
  assert.equal(even.tier, "high");
  // 24% + 5 * 10% + 260 * 0.1%: top ten 74.4%, HHI 0.0576 + 0.05 + 0.00026 = 0.10786.
  const cluster = assessed({
    holders: [{ owner: "lead", amount: 24_000n }, ...equalHolders(5, 10_000n, "big"), ...equalHolders(260, 100n)], totalSupply: 100_000n,
  });
  assert.deepEqual(holderSignals(cluster), [["top-holder-share", "high", 1_000n], ["top-10-share", "high", 5_000n], ["hhi", "critical", 1_000n]]);
  assert.equal(cluster.tier, "critical");
});

test("dust-padded holder count: Gini alone raises elevated, never more", () => {
  // 200 holders of 5,000 plus 3,800 of 1 unit. W = 3,800 * 3,801 / 2 + 5,000 * 780,100 = 3,907,721,900.
  // 2W - 4,001 * 1,003,800 = 3,799,240,000, over 4,000 * 1,003,800: about 0.946.
  const summary = assessed({
    holders: [...equalHolders(200, 5_000n), ...equalHolders(3_800, 1n, "dust")], totalSupply: 1_003_800n,
  });
  assert.deepEqual(summary.signals, [{
    from: "holders", id: "gini", tier: "elevated", thresholdBps: 9_000n,
    measured: { numerator: 3_799_240_000n, denominator: 4_015_200_000n },
  }]);
  assert.equal(summary.tier, "elevated");
  assert.equal(measured(summary).report.holderCount, 4_000);

  // The same list as part of a token with 3,000 more owners of 5,000. Gini falls from 0.946 to about 0.543
  // once they are seen, so the partial value must not raise a tier that the complete list takes back.
  const known = [...equalHolders(200, 5_000n), ...equalHolders(3_800, 1n, "dust")];
  const partial = assessed({ holders: known, totalSupply: 16_003_800n });
  assert.deepEqual(measured(partial).measures.gini, { numerator: 3_799_240_000n, denominator: 4_015_200_000n });
  assert.deepEqual(partial.signals, []);
  assert.equal(partial.tier, "undetermined");
  assert.deepEqual(partial.gaps, [gap("supply-partly-observed")]);
  const complete = assessed({ holders: [...known, ...equalHolders(3_000, 5_000n, "late")], totalSupply: 16_003_800n });
  assert.ok(Math.abs(measured(complete).report.gini - 0.543) < 0.001);
  assert.equal(complete.tier, "none-observed");
});

test("every threshold is inclusive and exact, and one base unit less drops a tier", () => {
  const supply = 10_000_000_000_000_000_000n; // Ten quintillion units, within u64.
  const share = (bps: bigint): bigint => (supply * bps) / 10_000n;
  /** Ten equal holders with `total` units in all, less `short`, plus one holder of a single unit. */
  const topTen = (total: bigint, short: bigint): HolderBalance[] =>
    [...equalHolders(9, total / 10n), { owner: "tenth", amount: total / 10n - short }, { owner: "eleventh", amount: 1n }];
  /** `count` equal holders, or the same with one unit moved to a new holder, which lowers HHI. */
  const split = (count: number, short: bigint): HolderBalance[] =>
    [...equalHolders(count - 1, supply / BigInt(count)), { owner: "last", amount: supply / BigInt(count) - short }, { owner: "new", amount: short }];

  const cases: [ConcentrationMeasureId, HolderRiskSignalTier, bigint, (short: bigint) => HolderBalance[]][] = [
    ["top-holder-share", "critical", 2_500n, (short) => [{ owner: "one", amount: share(2_500n) - short }]],
    ["top-holder-share", "high", 1_000n, (short) => [{ owner: "one", amount: share(1_000n) - short }]],
    ["top-holder-share", "elevated", 500n, (short) => [{ owner: "one", amount: share(500n) - short }]],
    ["top-10-share", "critical", 8_000n, (short) => topTen(share(8_000n), short)],
    ["top-10-share", "high", 5_000n, (short) => topTen(share(5_000n), short)],
    ["top-10-share", "elevated", 2_000n, (short) => topTen(share(2_000n), short)],
    ["hhi", "critical", 1_000n, (short) => split(10, short)],
    ["hhi", "high", 400n, (short) => split(25, short)],
    ["hhi", "elevated", 100n, (short) => split(100, short)],
  ];
  const below = { critical: "high", high: "elevated", elevated: undefined } as const;
  for (const [id, tier, thresholdBps, build] of cases) {
    const signalAt = (short: bigint): ConcentrationSignal | undefined =>
      assessed({ holders: build(short), totalSupply: supply }).signals.find((signal): signal is ConcentrationSignal => signal.id === id);
    const label = id + " at " + thresholdBps + " bps";
    assert.equal(signalAt(0n)?.tier, tier, label);
    assert.equal(signalAt(0n)?.thresholdBps, thresholdBps, label);
    assert.equal(signalAt(1n)?.tier, below[tier], label + ", one unit short");
  }

  // The displayed double cannot tell the two apart: it reads 0.25 one unit under the critical threshold.
  const oneShort = assessed({ holders: [{ owner: "one", amount: share(2_500n) - 1n }], totalSupply: supply });
  assert.equal(measured(oneShort).report.topShares["1"], 0.25);
  assert.equal(oneShort.tier, "high");

  // Gini with one holder of w and 19 of 1 unit is 19(w - 1) / (20(19 + w)): exactly 0.9 at w = 361.
  const giniSignals = (whale: bigint) =>
    holderSignals(assessed({ holders: [{ owner: "whale", amount: whale }, ...equalHolders(19, 1n)], totalSupply: whale + 19n }))
      .filter(([id]) => id === "gini");
  assert.deepEqual(giniSignals(361n), [["gini", "elevated", 9_000n]]);
  assert.deepEqual(giniSignals(360n), []);
});

test("exact measures agree with a pairwise oracle and the displayed doubles", () => {
  const next = generator(20_261_222);
  let merged = 0;
  let empty = 0;
  for (let round = 0; round < 200; round += 1) {
    const holders: HolderBalance[] = Array.from({ length: 1 + next(40) }, () => ({
      owner: "w" + next(30), amount: next(8) === 0 ? 0n : BigInt(next(1_000_000)) ** 2n,
    }));
    const totals: Record<string, bigint> = {};
    for (const { owner, amount } of holders) totals[owner] = (totals[owner] ?? 0n) + amount;
    if (Object.keys(totals).length < holders.length) merged += 1;
    const amounts = Object.values(totals).filter((amount) => amount > 0n);
    const observed = amounts.reduce((sum, amount) => sum + amount, 0n);
    if (amounts.length === 0) empty += 1;
    const supply = observed + BigInt(next(1_000_000)) + 1n;

    const { measures, report, unobservedSupply } = measured(assessed({ holders, totalSupply: supply }));
    const count = BigInt(amounts.length);
    let differences = 0n;
    amounts.forEach((a, i) => amounts.slice(i + 1).forEach((b) => { differences += a > b ? a - b : b - a; }));
    assert.deepEqual(measures.gini, count === 0n
      ? { numerator: 0n, denominator: 1n }
      : { numerator: differences, denominator: count * observed });
    assert.deepEqual(measures.hhi, {
      numerator: amounts.reduce((sum, amount) => sum + amount * amount, 0n), denominator: supply * supply,
    });
    const ranked = amounts.slice().sort((a, b) => (a > b ? -1 : a < b ? 1 : 0));
    assert.equal(measures["top-holder-share"].numerator, ranked[0] ?? 0n);
    assert.equal(measures["top-10-share"].numerator, ranked.slice(0, 10).reduce((sum, amount) => sum + amount, 0n));
    assert.equal(unobservedSupply, supply - observed);

    const displayed: Record<ConcentrationMeasureId, number | undefined> = {
      "top-holder-share": report.topShares["1"], "top-10-share": report.topShares["10"], hhi: report.hhi, gini: report.gini,
    };
    for (const id of CONCENTRATION_MEASURE_IDS) {
      const exact = Number(measures[id].numerator) / Number(measures[id].denominator);
      assert.ok(Math.abs(exact - displayed[id]!) < 1e-12, id + " in round " + round);
    }
  }
  assert.ok(merged > 50, "too few rounds merged a repeated owner: " + merged);
  assert.ok(empty > 0, "no round had only zero balances");
});

// --- Authority signals ---

test("each live authority raises its own tier with its provenance, over a dispersed distribution", () => {
  const fee = (basisPoints: number, authority: AddressSlot): Fact<TransferFeeFacts> =>
    seen({ extension: true, current: { basisPoints, maximumFee: 5_000n }, scheduled: seen(null), authority: seen(authority) });
  const hook = (program: AddressSlot, authority: AddressSlot): Fact<TransferHookFacts> =>
    seen({ extension: true, program, authority: seen(authority) });
  const cases: [AuthorityFlagId, HolderRiskSignalTier, Partial<AuthorityFacts>, string, string[]][] = [
    ["mint-authority", "high", { mintAuthority: seen(held) }, "Mint authority present, held by " + AUTHORITY, [AUTHORITY]],
    ["freeze-authority", "high", { freezeAuthority: seen(held) }, "Freeze authority present, held by " + AUTHORITY, [AUTHORITY]],
    ["metadata-authority", "elevated", { metadataUpdateAuthority: seen(held) }, "Metadata update authority present, held by " + AUTHORITY, [AUTHORITY]],
    ["balance-authority", "critical", { permanentDelegate: seen(held) }, "Permanent delegate present, held by " + AUTHORITY, [AUTHORITY]],
    ["transfer-fee", "high", { transferFee: fee(100, revoked) },
      "Transfer fee now 100 bps, capped at 5000 base units" + " per transfer; fee authority revoked", []],
    // A fee of 0 bps that its authority can still raise is not a settled zero (risk-state spec S-17).
    ["transfer-fee-authority", "high", { transferFee: fee(0, held) }, "Transfer fee authority present, held by " + AUTHORITY, [AUTHORITY]],
    ["transfer-hook", "high", { transferHook: hook({ present: true, address: HOOK_PROGRAM }, revoked) },
      "Transfers run hook program " + HOOK_PROGRAM + "; hook authority revoked", [HOOK_PROGRAM]],
    ["transfer-hook-authority", "high", { transferHook: hook(revoked, held) }, "Transfer hook authority present, held by " + AUTHORITY, [AUTHORITY]],
  ];
  assert.deepEqual(cases.map(([id]) => id), [...AUTHORITY_FLAG_IDS]);
  for (const [id, tier, overrides, statement, addresses] of cases) {
    const summary = assessed({ authoritySources: [from(BARK, overrides)] });
    assert.deepEqual(summary.signals, [
      { from: "authority", id, tier, text: statement + ". " + BARK_SCOPE + ".", basis: [BARK], addresses },
    ], id);
    assert.equal(summary.tier, tier, id);
    assert.deepEqual(summary.gaps, [], id);
  }
});

test("the tier is the highest signal, never a sum, and signals keep a fixed id order", () => {
  const whales = { holders: equalHolders(25, 4_000n), totalSupply: 100_000n };
  const live = { freezeAuthority: seen(held), mintAuthority: seen(held), metadataUpdateAuthority: seen(held) };
  const high = assessed({ ...whales, authoritySources: [from(BARK, live)] });
  assert.deepEqual(high.signals.map(({ from: origin, id, tier }) => [origin, id, tier]), [
    ["holders", "top-10-share", "elevated"],
    ["holders", "hhi", "high"],
    ["authority", "mint-authority", "high"],
    ["authority", "freeze-authority", "high"],
    ["authority", "metadata-authority", "elevated"],
  ]);
  assert.equal(high.tier, "high");
  const critical = assessed({ ...whales, authoritySources: [from(BARK, { ...live, permanentDelegate: seen(held) })] });
  assert.equal(critical.signals.length, 6);
  assert.equal(critical.tier, "critical");
});

test("no authority evidence: undetermined with one gap per flag, never none-observed", () => {
  const summary = assessed({ authoritySources: [] });
  assert.equal(summary.tier, "undetermined");
  assert.deepEqual(summary.signals, []);
  assert.deepEqual(summary.gaps, AUTHORITY_FLAG_IDS.map((id) => gap("flag-not-observed", id, "not-integrated")));
});

test("an unknown or unavailable flag keeps its own reason and leaves the tier open", () => {
  const summary = assessed({
    authoritySources: [from(BARK, {
      mintAuthority: { status: "unknown", reason: "field-missing" },
      freezeAuthority: { status: "unavailable", reason: "mainnet-read-off" },
    })],
  });
  assert.equal(summary.tier, "undetermined");
  assert.deepEqual(summary.gaps, [
    gap("flag-not-observed", "mint-authority", "field-missing"),
    gap("flag-not-observed", "freeze-authority", "mainnet-read-off"),
  ]);
  // With a signal elsewhere the gaps stay listed: the tier is then a floor.
  const floor = assessed({
    authoritySources: [from(BARK, { mintAuthority: { status: "unknown", reason: "ambiguous" }, metadataUpdateAuthority: seen(held) })],
  });
  assert.equal(floor.tier, "elevated");
  assert.deepEqual(floor.gaps, [gap("flag-not-observed", "mint-authority", "ambiguous")]);
});

test("provider views: absence leaves a gap, presence raises a signal, disagreement is unknown", () => {
  const absent = assessed({ authoritySources: [from(GOPLUS)] });
  assert.equal(absent.tier, "undetermined");
  assert.deepEqual(absent.gaps, AUTHORITY_FLAG_IDS.map((id) => gap("flag-provider-only", id)));

  const present = assessed({ authoritySources: [from(GOPLUS, { mintAuthority: seen(held) })] });
  assert.equal(present.tier, "high");
  assert.deepEqual(present.signals, [{
    from: "authority", id: "mint-authority", tier: "high", basis: [GOPLUS], addresses: [AUTHORITY],
    text: "Mint authority present, held by " + AUTHORITY + ". " + GOPLUS_SCOPE + ".",
  }]);

  const split = assessed({ authoritySources: [from(GOPLUS, { mintAuthority: seen(held) }), from(RUGCHECK)] });
  assert.equal(split.tier, "undetermined");
  assert.deepEqual(split.signals, []);
  assert.deepEqual(split.gaps[0], gap("flag-not-observed", "mint-authority", "sources-disagree"));
});

test("Bark's own read wins over a provider, and the provider's reading stays in the authority report", () => {
  const summary = assessed({ authoritySources: [from(GOPLUS, { mintAuthority: seen(held) }), from(BARK)] });
  assert.equal(summary.tier, "none-observed");
  assert.deepEqual(summary.gaps, []);
  const mintFlag = summary.authority.flags[0];
  assert.equal(mintFlag?.id, "mint-authority");
  assert.deepEqual(mintFlag?.disagreements.map(({ source, status }) => [source, status]), [[GOPLUS, "observed-true"]]);
});

test("zero transfer fee with an unread schedule is a gap: a scheduled fee outlives its authority", () => {
  const zeroFee = (scheduled: (TransferFeeFacts & { extension: true })["scheduled"]) => assessed({
    authoritySources: [from(BARK, {
      transferFee: seen({ extension: true, current: { basisPoints: 0, maximumFee: 0n }, scheduled, authority: seen(revoked) }),
    })],
  });
  const unread = zeroFee({ status: "unknown", reason: "field-missing" });
  assert.equal(unread.tier, "undetermined");
  assert.deepEqual(unread.gaps, [gap("fee-schedule-not-observed", "transfer-fee", "field-missing")]);
  const settled = zeroFee(seen(null));
  assert.equal(settled.tier, "none-observed");
  assert.deepEqual(settled.gaps, []);
  const coming = zeroFee(seen({ basisPoints: 500, maximumFee: 9n, epoch: 900 }));
  assert.equal(coming.tier, "high");
  assert.deepEqual(coming.signals.map(({ id }) => id), ["transfer-fee"]);
});

// --- Holder evidence gaps and exclusions ---

test("partly observed supply: no signal is undetermined, and a signal is a floor", () => {
  // The same 256 holders against a supply with one more unit: that unit's holder is unknown.
  const oneUnit = assessed({ totalSupply: DISPERSED_SUPPLY + 1n });
  assert.equal(oneUnit.tier, "undetermined");
  assert.deepEqual(oneUnit.gaps, [gap("supply-partly-observed")]);
  assert.equal(measured(oneUnit).unobservedSupply, 1n);

  const sample = assessed({ holders: [{ owner: "one", amount: 600n }], totalSupply: 10_000n });
  assert.equal(sample.tier, "elevated");
  assert.deepEqual(holderSignals(sample), [["top-holder-share", "elevated", 500n]]);
  assert.deepEqual(sample.gaps, [gap("supply-partly-observed")]);
  assert.equal(measured(sample).unobservedSupply, 9_400n);
});

test("with one Bark read and no exclusions, the complete owner-keyed list never lowers a tier with gaps", () => {
  const next = generator(16);
  const rank = (summary: Assessed): number => ["elevated", "high", "critical"].indexOf(summary.tier) + 1;
  const raised = [0, 0, 0, 0];
  let lower = 0;
  for (let round = 0; round < 150; round += 1) {
    // Large owners, then dust owners, with one to three token accounts for each.
    const large = 1 + next(300);
    const accounts = Array.from({ length: large + next(200) }, (_, index) => ({ owner: "w" + index, dust: index >= large }))
      .flatMap(({ owner, dust }) => Array.from({ length: 1 + next(3) }, (_, part) => ({
        owner, account: owner + "/" + part, amount: BigInt(1 + next(dust ? 3 : 100_000)),
      })));
    const totalSupply = accounts.reduce((sum, { amount }) => sum + amount, 0n);
    const complete = assessed({ holders: accounts.map(({ owner, amount }) => ({ owner, amount })), totalSupply });
    assert.deepEqual(complete.gaps, []);
    const some = accounts.filter(() => next(4) > 0);
    const byOwner = assessed({ holders: some.map(({ owner, amount }) => ({ owner, amount })), totalSupply });
    const byAccount = assessed({ holders: some.map(({ account, amount }) => ({ owner: account, identity: "token-account", amount })), totalSupply });
    for (const partial of [byOwner, byAccount]) {
      assert.ok(rank(partial) <= rank(complete), "round " + round + ": " + partial.tier + " fell to " + complete.tier);
      if (rank(partial) < rank(complete)) lower += 1;
    }
    raised[rank(complete)]! += 1;
  }
  assert.ok(raised.every((rounds) => rounds > 0), "a tier never occurred: " + raised.join(", "));
  assert.ok(lower > 0, "partial evidence never read lower");
});

test("floor exception, authority sources: a new source can close a gap and still lower a provider-only tier", () => {
  const unread = { status: "unknown", reason: "field-missing" } as const;
  // Bark's own read overrules the provider (risk-state spec S-7).
  const goplus = from(GOPLUS, { mintAuthority: seen(held), freezeAuthority: unread });
  const before = assessed({ authoritySources: [goplus] });
  assert.equal(before.tier, "high");
  assert.deepEqual(before.gaps[0], gap("flag-not-observed", "freeze-authority", "field-missing"));
  const after = assessed({ authoritySources: [goplus, from(BARK)] });
  assert.equal(after.tier, "none-observed");
  assert.deepEqual(after.gaps, []);

  // A second provider answers the freeze flag, but disagrees about the delegate (S-8).
  const delegate = from(GOPLUS, { permanentDelegate: seen(held), freezeAuthority: unread });
  assert.equal(assessed({ authoritySources: [delegate] }).tier, "critical");
  const disputed = assessed({ authoritySources: [delegate, from(RUGCHECK, { freezeAuthority: seen(held) })] });
  assert.equal(disputed.tier, "high");
  assert.deepEqual(disputed.signals.map(({ id }) => id), ["freeze-authority"]);
  assert.deepEqual(disputed.gaps.find(({ flag }) => flag === "balance-authority"),
    gap("flag-not-observed", "balance-authority", "sources-disagree"));
});

test("floor exception, holder keying: owner keys let a refused exclusion apply and lower the tier", () => {
  // One pool token account holds half of supply. The claim names the owner of that account.
  const exclusions = [{ owner: POOL, identity: "owner" as const, classification: "pool", source: "venue registry" }];
  const byAccount = assessed({
    holders: [{ owner: "pool-vault", amount: 256_000n }, ...DISPERSED].map((holder) => ({ ...holder, identity: "token-account" as const })),
    totalSupply: 512_000n, exclusions,
  });
  assert.equal(byAccount.tier, "critical");
  assert.deepEqual(byAccount.gaps, [gap("holders-not-owner-keyed")]);
  assert.deepEqual(measured(byAccount).refusedExclusions, [{ index: 0, owner: POOL, identity: "owner", reason: "no-balance" }]);

  const byOwner = assessed({ holders: [{ owner: POOL, amount: 256_000n }, ...DISPERSED], totalSupply: 512_000n, exclusions });
  assert.equal(byOwner.tier, "none-observed");
  assert.deepEqual(byOwner.gaps, []);
  assert.deepEqual(measured(byOwner).excluded.map(({ owner, amount }) => [owner, amount]), [[POOL, 256_000n]]);
});

test("token-account balances leave ownership open: one owner may hold several accounts", () => {
  const accounts = DISPERSED.map((holder) => ({ ...holder, identity: "token-account" as const }));
  const keyed = assessed({ holders: accounts });
  assert.equal(keyed.tier, "undetermined");
  assert.deepEqual(keyed.gaps, [gap("holders-not-owner-keyed")]);
  const mixed = assessed({ holders: [accounts[0]!, ...DISPERSED.slice(1)] });
  assert.equal(measured(mixed).report.identity, "mixed");
  assert.deepEqual(mixed.gaps, [gap("holders-not-owner-keyed")]);
});

test("no holders is missing evidence, not a perfectly spread token", () => {
  const none = assessed({ holders: [] });
  assert.equal(none.tier, "undetermined");
  assert.deepEqual(none.gaps, [gap("supply-partly-observed"), gap("no-holders-measured")]);
  assert.equal(measured(none).unobservedSupply, DISPERSED_SUPPLY);

  const allInPool = assessed({
    holders: [{ owner: POOL, amount: 1_000n }], totalSupply: 1_000n,
    exclusions: [{ owner: POOL, identity: "owner", classification: "pool", source: "venue registry" }],
  });
  assert.equal(allInPool.tier, "undetermined");
  assert.deepEqual(allInPool.gaps, [gap("no-holders-measured")]);
  assert.equal(measured(allInPool).report.snapshotSupply, 1_000n);
});

test("unknown and zero supply measure nothing, and authority signals still count", () => {
  const unknown = assessed({ totalSupply: null });
  assert.equal(unknown.concentration, null);
  assert.equal(unknown.tier, "undetermined");
  assert.deepEqual(unknown.gaps, [gap("supply-unknown")]);

  const zero = assessed({ holders: [{ owner: "one", amount: 0n }], totalSupply: 0n });
  assert.equal(zero.concentration, null);
  assert.equal(zero.tier, "undetermined");
  assert.deepEqual(zero.gaps, [gap("supply-zero")]);

  const mintable = assessed({ totalSupply: null, authoritySources: [from(BARK, { mintAuthority: seen(held) })] });
  assert.equal(mintable.tier, "high");
  assert.deepEqual(mintable.gaps, [gap("supply-unknown")]);
});

test("a pool leaves the distribution only on evidence, and its balance stays supply", () => {
  // The pool holds 256,000 of 512,000 units; the other half is the dispersed set, at 2^-9 each.
  const holders = [{ owner: POOL, amount: 256_000n }, ...DISPERSED];
  const claim = { owner: POOL, identity: "owner" as const, classification: "pool", source: "venue registry", observedAt: AT };
  const evidenced = assessed({ holders, totalSupply: 512_000n, exclusions: [claim] });
  assert.equal(evidenced.tier, "none-observed");
  const { report, measures, excluded, refusedExclusions, unobservedSupply } = measured(evidenced);
  assert.equal(report.holderCount, 256);
  assert.equal(report.snapshotSupply, 512_000n);
  assert.equal(report.observedSupply, 256_000n);
  assert.equal(report.topShares["1"], 0.001953125);
  assert.deepEqual(measures["top-holder-share"], { numerator: 1_000n, denominator: 512_000n });
  assert.equal(unobservedSupply, 0n);
  assert.deepEqual(excluded, [{
    owner: POOL, identity: "owner", classification: "pool", sources: [{ source: "venue registry", observedAt: AT }],
    amount: 256_000n, share: { numerator: 256_000n, denominator: 512_000n, of: "total-supply" },
  }]);
  assert.deepEqual(refusedExclusions, []);

  // Without a source the claim is refused and the pool counts as a holder.
  const bare = assessed({ holders, totalSupply: 512_000n, exclusions: [{ ...claim, source: null }] });
  assert.equal(bare.tier, "critical");
  assert.deepEqual(measured(bare).excluded, []);
  assert.deepEqual(measured(bare).refusedExclusions, [{ index: 0, owner: POOL, identity: "owner", reason: "missing-source" }]);
});

// --- Refusals and malformed input ---

test("balances one unit over supply: refused without a tier, and the live mint authority stays visible", () => {
  const sources = [from(BARK, { mintAuthority: seen(held) })];
  const holders = [{ owner: "a", amount: 600n }, { owner: "b", amount: 401n }];
  assert.deepEqual(summarize({ holders, totalSupply: 1_000n, authoritySources: sources }), {
    status: "refused",
    mint: MINT,
    tier: null,
    refusal: { code: "balances-exceed-supply", detail: "holder balances exceed total supply", excess: 1n },
    authority: assessAuthorityFlags(MINT, sources),
  });
  // The same holders exactly fill a supply of 1,001.
  assert.equal(assessed({ holders, totalSupply: 1_001n }).tier, "critical");
});

test("excluding a holder cannot rescue balances that exceed supply", () => {
  const over = refused({
    holders: [{ owner: POOL, amount: 900n }, { owner: "a", amount: 200n }], totalSupply: 1_000n,
    exclusions: [{ owner: POOL, identity: "owner", classification: "pool", source: "venue registry" }],
  });
  assert.deepEqual(over.refusal, { code: "balances-exceed-supply", detail: "holder balances exceed total supply", excess: 100n });
  const zero = refused({ holders: [{ owner: "a", amount: 7n }], totalSupply: 0n });
  assert.deepEqual([zero.refusal.code, zero.refusal.excess], ["balances-exceed-supply", 7n]);
});

test("invalid balances and supplies are refused by cause, even when the sum would fit", () => {
  const badBalance = { code: "invalid-balance", detail: "holder amounts must be nonnegative bigint units", excess: null };
  const badSupply = { code: "invalid-supply", detail: "total supply must be nonnegative bigint units", excess: null };
  // 1,100 - 200 = 900 fits a supply of 1,000, so a check on the sum alone would let this pass.
  const negative = [{ owner: "a", amount: 1_100n }, { owner: "a", amount: -200n }];
  assert.deepEqual(refused({ holders: negative, totalSupply: 1_000n }).refusal, badBalance);
  assert.deepEqual(refused({ holders: negative, totalSupply: null }).refusal, badBalance);
  const rounded = [{ owner: "a", amount: 5 as unknown as bigint }];
  assert.deepEqual(refused({ holders: rounded, totalSupply: 1_000n }).refusal, badBalance);
  assert.deepEqual(refused({ totalSupply: -1n }).refusal, badSupply);
  assert.deepEqual(refused({ totalSupply: 256_000 as unknown as bigint }).refusal, badSupply);
  assert.deepEqual(refused({ totalSupply: undefined as unknown as bigint }).refusal, badSupply);
});

test("malformed input throws, with or without a known supply", () => {
  const account = { owner: "a", identity: "token-account" as const, amount: 1n };
  for (const totalSupply of [10n, 0n, null]) {
    const balance = totalSupply === 0n ? 0n : 1n;
    assert.throws(() => summarize({ totalSupply, holders: [{ owner: " ", amount: balance }] }), /missing holder identity/);
    assert.throws(() => summarize({ totalSupply, holders: [{ ...account, amount: balance }, { ...account, amount: balance }] }),
      /duplicate token account/);
    assert.throws(() => summarize({ totalSupply, holders: [], exclusions: [null as never] }), /exclusion claims must be objects/);
  }
  assert.throws(() => summarize({ holders: [null as never] }), /holder rows must be objects/);
  assert.throws(() => summarize({ holders: {} as never }), /holders must be an array/);
  assert.throws(() => summarize({ mint: "not a mint" }), /mint must be a base58 address/);
  assert.throws(() => summarize({ authoritySources: [{ ...from(BARK), mint: AUTHORITY }] }), /describes another mint/);
  assert.throws(() => summarizeHolderConcentrationRisk(null as never), /input must be an object/);
});

// --- Determinism and published tables ---

test("row order and split owner rows do not change the summary, and the input is not modified", () => {
  const holders: HolderBalance[] = [
    { owner: "whale", amount: 300n }, ...equalHolders(20, 30n), { owner: "whale", amount: 100n }, { owner: "empty", amount: 0n },
  ];
  const input = deepFreeze({
    mint: MINT, holders, totalSupply: 1_000n, authoritySources: [from(BARK, { freezeAuthority: seen(held) })],
    exclusions: [{ owner: "owner00003", identity: "owner" as const, classification: "burn", source: "bark read" }],
  });
  const first = summarizeHolderConcentrationRisk(input);
  assert.deepEqual(summarizeHolderConcentrationRisk({ ...input, holders: holders.slice().reverse() }), first);
  assert.ok(first.status === "assessed");
  assert.deepEqual(measured(first).measures["top-holder-share"], { numerator: 400n, denominator: 1_000n });
  assert.equal(measured(first).report.holderCount, 20);
});

test("the tier tables are pinned and frozen", () => {
  assert.deepEqual([...HOLDER_RISK_SIGNAL_TIERS], ["critical", "high", "elevated"]);
  assert.deepEqual(CONCENTRATION_THRESHOLDS_BPS, {
    "top-holder-share": { critical: 2_500n, high: 1_000n, elevated: 500n },
    "top-10-share": { critical: 8_000n, high: 5_000n, elevated: 2_000n },
    hhi: { critical: 1_000n, high: 400n, elevated: 100n },
    gini: { elevated: 9_000n },
  });
  assert.deepEqual(Object.keys(AUTHORITY_FLAG_TIERS), [...AUTHORITY_FLAG_IDS]);
  const tables = [
    HOLDER_RISK_SIGNAL_TIERS, CONCENTRATION_MEASURE_IDS, AUTHORITY_FLAG_TIERS, CONCENTRATION_THRESHOLDS_BPS,
    ...Object.values(CONCENTRATION_THRESHOLDS_BPS),
  ];
  for (const table of tables) assert.ok(Object.isFrozen(table));
});

test("B1: mixed-source transfer-fee and transfer-hook signals preserve independent controlling-authority provenance", () => {
  const feeBark: TransferFeeFacts = {
    extension: true,
    current: { basisPoints: 100, maximumFee: 10_000n },
    scheduled: seen(null),
    authority: { status: "unknown", reason: "field-missing" },
  };
  const feeProvider: TransferFeeFacts = {
    extension: true,
    current: null,
    scheduled: { status: "unknown", reason: "field-missing" },
    authority: seen(revoked),
  };
  const feeSummary = assessed({
    authoritySources: [from(BARK, { transferFee: seen(feeBark) }), from(GOPLUS, { transferFee: seen(feeProvider) })],
  });
  const feeSig = feeSummary.signals.find((s) => s.from === "authority" && s.id === "transfer-fee");
  assert.ok(feeSig !== undefined && feeSig.from === "authority");
  assert.ok(feeSig.basis.some((b) => b.kind === "bark-read"), "keeps Bark basis for fee");
  assert.ok(feeSig.basis.some((b) => b.kind === "provider" && b.source === "GoPlus"), "preserves provider basis for fee authority");
  assert.match(feeSig.text, /GoPlus/);

  const hookBark: TransferHookFacts = {
    extension: true,
    program: { present: true, address: HOOK_PROGRAM },
    authority: { status: "unknown", reason: "field-missing" },
  };
  const hookProvider: TransferHookFacts = {
    extension: true,
    program: { present: false },
    authority: seen(revoked),
  };
  const hookSummary = assessed({
    authoritySources: [from(BARK, { transferHook: seen(hookBark) }), from(GOPLUS, { transferHook: seen(hookProvider) })],
  });
  const hookSig = hookSummary.signals.find((s) => s.from === "authority" && s.id === "transfer-hook");
  assert.ok(hookSig !== undefined && hookSig.from === "authority");
  assert.ok(hookSig.basis.some((b) => b.kind === "bark-read"), "keeps Bark basis for hook");
  assert.ok(hookSig.basis.some((b) => b.kind === "provider" && b.source === "GoPlus"), "preserves provider basis for hook authority");
  assert.match(hookSig.text, /GoPlus/);
});

test("B2: establishing exclusion evidence can lower tier from critical to none-observed with same authority & owner keying", () => {
  const before = assessed({
    holders: [{ owner: POOL, amount: 200n }, ...equalHolders(199, 1n)],
    totalSupply: 400n,
  });
  assert.equal(before.tier, "critical");
  assert.ok(before.gaps.some((g) => g.code === "supply-partly-observed"));

  const after = assessed({
    holders: [{ owner: POOL, amount: 200n }, ...equalHolders(200, 1n)],
    totalSupply: 400n,
    exclusions: [{ owner: POOL, identity: "owner", classification: "pool", source: "venue registry" }],
  });
  assert.equal(after.tier, "none-observed");
  assert.deepEqual(after.gaps, []);
});

test("R1: live transfer fee with unknown schedule preserves fee-schedule-not-observed gap", () => {
  const liveFeeUnknownSched: TransferFeeFacts = {
    extension: true,
    current: { basisPoints: 100, maximumFee: 10_000n },
    scheduled: { status: "unknown", reason: "field-missing" },
    authority: seen(revoked),
  };
  const summary = assessed({ authoritySources: [from(BARK, { transferFee: seen(liveFeeUnknownSched) })] });
  assert.equal(summary.tier, "high");
  assert.ok(summary.gaps.some((g) => g.code === "fee-schedule-not-observed" && g.flag === "transfer-fee"));
});

test("B1b: overlapping providers (GoPlus + RugCheck) preserve distinct controlling-authority provenance for fees and hooks", () => {
  const rugCheck: FactSource = { ...GOPLUS, source: "RugCheck" };
  // Transfer fee: both GoPlus and RugCheck report the fee, only one reports revocation.
  const feeWithRevoked: TransferFeeFacts = {
    extension: true,
    current: { basisPoints: 100, maximumFee: 10_000n },
    scheduled: seen(null),
    authority: seen(revoked),
  };
  const feeUnknownAuth: TransferFeeFacts = {
    extension: true,
    current: { basisPoints: 100, maximumFee: 10_000n },
    scheduled: seen(null),
    authority: { status: "unknown", reason: "field-missing" },
  };
  const feeGoPlusAuth = assessed({
    authoritySources: [from(GOPLUS, { transferFee: seen(feeWithRevoked) }), from(rugCheck, { transferFee: seen(feeUnknownAuth) })],
  }).signals.find((s) => s.from === "authority" && s.id === "transfer-fee");
  const feeRugCheckAuth = assessed({
    authoritySources: [from(GOPLUS, { transferFee: seen(feeUnknownAuth) }), from(rugCheck, { transferFee: seen(feeWithRevoked) })],
  }).signals.find((s) => s.from === "authority" && s.id === "transfer-fee");
  assert.ok(feeGoPlusAuth !== undefined && feeGoPlusAuth.from === "authority");
  assert.ok(feeRugCheckAuth !== undefined && feeRugCheckAuth.from === "authority");
  assert.deepEqual(feeGoPlusAuth.authorityBasis, [GOPLUS]);
  assert.deepEqual(feeRugCheckAuth.authorityBasis, [rugCheck]);
  assert.match(feeGoPlusAuth.text, /controlling authority provenance \(transfer-fee-authority\): provider GoPlus/);
  assert.match(feeRugCheckAuth.text, /controlling authority provenance \(transfer-fee-authority\): provider RugCheck/);
  assert.notEqual(feeGoPlusAuth.text, feeRugCheckAuth.text);

  // Transfer hook: both GoPlus and RugCheck report the hook, only one reports revocation.
  const hookWithRevoked: TransferHookFacts = {
    extension: true,
    program: { present: true, address: HOOK_PROGRAM },
    authority: seen(revoked),
  };
  const hookUnknownAuth: TransferHookFacts = {
    extension: true,
    program: { present: true, address: HOOK_PROGRAM },
    authority: { status: "unknown", reason: "field-missing" },
  };
  const hookGoPlusAuth = assessed({
    authoritySources: [from(GOPLUS, { transferHook: seen(hookWithRevoked) }), from(rugCheck, { transferHook: seen(hookUnknownAuth) })],
  }).signals.find((s) => s.from === "authority" && s.id === "transfer-hook");
  const hookRugCheckAuth = assessed({
    authoritySources: [from(GOPLUS, { transferHook: seen(hookUnknownAuth) }), from(rugCheck, { transferHook: seen(hookWithRevoked) })],
  }).signals.find((s) => s.from === "authority" && s.id === "transfer-hook");
  assert.ok(hookGoPlusAuth !== undefined && hookGoPlusAuth.from === "authority");
  assert.ok(hookRugCheckAuth !== undefined && hookRugCheckAuth.from === "authority");
  assert.deepEqual(hookGoPlusAuth.authorityBasis, [GOPLUS]);
  assert.deepEqual(hookRugCheckAuth.authorityBasis, [rugCheck]);
  assert.match(hookGoPlusAuth.text, /controlling authority provenance \(transfer-hook-authority\): provider GoPlus/);
  assert.match(hookRugCheckAuth.text, /controlling authority provenance \(transfer-hook-authority\): provider RugCheck/);
  assert.notEqual(hookGoPlusAuth.text, hookRugCheckAuth.text);
});

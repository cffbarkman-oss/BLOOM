import assert from "node:assert/strict";
import { test } from "node:test";
import { composeTokenPage, fairnessVerdict, graduationPhase, launchPhase, type Phase, type TokenPageInput } from "../src/page.js";
import { buildCandles, type Trade } from "@bark/chart";

function trade(timestamp: number, price: number): Trade {
  return { timestamp, price, baseSize: 10n, quoteSize: 10n };
}

function input(overrides: Partial<TokenPageInput> = {}): TokenPageInput {
  const candles = buildCandles([trade(60, 1), trade(120, 2), trade(180, 3)], "1m");
  return {
    identity: { mint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", symbol: "BONK", name: "Bonk", decimals: 5 },
    tradeSubject: { mint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", chain: "solana" },
    candles,
    markers: [
      { time: 180, kind: "graduation", label: "graduated" },
      { time: 60, kind: "launch", label: "launch" },
      { time: 9_999, kind: "fee-change", label: "far future" },
    ],
    cost: { platformFeeBps: 95, priorityLamports: 1_000n, rentLamports: 2_000n, totalLamports: 3_000n },
    risks: [
      { id: "mint-authority", severity: "medium", sentence: "mint authority is live" },
      { id: "top10", severity: "high", sentence: "top ten wallets hold 41% of supply" },
      { id: "lookalike", severity: "low", sentence: "symbol collides with an older token" },
    ],
    concentration: { holders: 1_020_153, top10Bps: 4_100, hhi: 0.08 },
    flow: { lateBuyerNetLamports: -5_000n, earlyBuyerNetLamports: 12_000n, topClusterVolumeBps: 1_800 },
    launch: { targetLamports: 85_000_000_000n, raisedLamports: 85_500_000_000n, reservedReleasedBps: 2_000 },
    authenticity: { verified: false, warnings: ["creator claim not signed"] },
    now: 1_700_000_000,
    ...overrides,
  };
}

test("the page composes, and a full raise without evidence is target-reached", () => {
  const page = composeTokenPage(input());
  assert.equal(page.phase, "target-reached");
  assert.equal(page.identity.symbol, "BONK");
  assert.equal(page.generatedAt, 1_700_000_000);
});

test("a launch below its target is still on the curve", () => {
  const page = composeTokenPage(
    input({ launch: { targetLamports: 85_000_000_000n, raisedLamports: 40_000_000_000n, reservedReleasedBps: 0 } }),
  );
  assert.equal(page.phase, "curve");
});

test("one base unit decides between curve and target-reached, and no amount gives graduated", () => {
  const u64Max = (1n << 64n) - 1n;
  // The last two targets are above 2^53, where a float would lose the unit.
  for (const targetLamports of [1n, 85_000_000_000n, 9_007_199_254_740_993n, u64Max]) {
    for (const [raisedLamports, phase] of [
      [0n, "curve"], [targetLamports - 1n, "curve"], [targetLamports, "target-reached"], [targetLamports + 1n, "target-reached"],
      [targetLamports * 1_000n, "target-reached"],
    ] as const) {
      const launch = { targetLamports, raisedLamports, reservedReleasedBps: 10_000 };
      const label = raisedLamports + " of " + targetLamports;
      assert.equal(launchPhase(launch), phase, label);
      assert.equal(composeTokenPage(input({ launch })).phase, phase, label);
    }
  }
});

test("the launch amounts are read once, so the compared values are the checked ones", () => {
  const reads = { raisedLamports: 0, targetLamports: 0 };
  // Each later read gives another value, which would flip the answer.
  const launch = {
    get raisedLamports() { reads.raisedLamports += 1; return reads.raisedLamports === 1 ? 99n : 100n; },
    get targetLamports() { reads.targetLamports += 1; return reads.targetLamports === 1 ? 100n : 1n; },
  };
  assert.equal(launchPhase(launch), "curve");
  assert.deepEqual(reads, { raisedLamports: 1, targetLamports: 1 });
});

test("a section gives its own phase, and graduated needs the migration beside it", () => {
  const migration = { curve: "SyntheticCurve", pool: "SyntheticPool", signature: "synthetic", slot: 1, source: "synthetic" };
  const expected = { "on-curve": "curve", "target-reached": "target-reached", graduated: "graduated", unknown: "unknown", refused: "unknown" } as const;
  for (const [state, phase] of Object.entries(expected) as [keyof typeof expected, Phase][]) {
    assert.equal(graduationPhase({ state, migration: state === "graduated" ? migration : null }), phase, state);
  }
  // A cached or edited section that claims a graduation but names no migration.
  for (const missing of [null, undefined, true, "synthetic"]) {
    assert.equal(graduationPhase({ state: "graduated", migration: missing } as never), "unknown", String(missing));
  }
  // A claim on the prototype is not part of the section.
  for (const section of [Object.create({ state: "graduated", migration }), { state: "Graduated", migration }, { state: "toString", migration },
    { state: ["graduated"], migration }, {}, [], null, undefined, "graduated"]) {
    assert.equal(graduationPhase(section as never), "unknown");
  }
});

test("markers are windowed to the candles and sorted", () => {
  const page = composeTokenPage(input());
  assert.deepEqual(page.markers.map((m) => m.kind), ["launch", "graduation"]);
});

test("risks are ordered by severity and the highest is surfaced", async (t) => {
  const page = composeTokenPage(input());
  assert.deepEqual(page.risks.map((r) => r.severity), ["high", "medium", "low"]);
  assert.equal(page.highestRisk?.id, "top10");

  await t.test("a result without a rating is refused, not sorted, dropped or coerced (Q28 A, F7)", () => {
    const rated = input().risks;
    // The shapes @bark/simulate's honeypotFactor returns: a revert is rated high; a sell that ran with
    // proceeds unchecked, or a check without an answer, has severity null.
    const revert = { id: "honeypot", severity: "high" as const, sentence: "the sell simulation reverted for an unattributed reason" };
    const ran = { id: "honeypot", severity: null, sentence: "the sell ran in simulation at slot 412331207; proceeds not checked" };
    const withRevert = composeTokenPage(input({ risks: [...rated, revert] }));
    assert.deepEqual(withRevert.risks.map((r) => r.id), ["top10", "honeypot", "mint-authority", "lookalike"]);
    for (const severity of [null, undefined, "critical", "HIGH", "toString", "__proto__", 3]) {
      const unrated = { ...ran, severity } as unknown as TokenPageInput["risks"][number];
      assert.throws(() => composeTokenPage(input({ risks: [...rated, unrated] })), /needs a severity of low, medium or high/);
      assert.throws(() => composeTokenPage(input({ risks: [unrated] })), /result without a rating is not a risk factor/);
    }
    assert.throws(() => composeTokenPage(input({ risks: [null as unknown as TokenPageInput["risks"][number]] })), /needs a severity/);
  });
});

test("a page with no risks has no highest risk", () => {
  const page = composeTokenPage(input({ risks: [] }));
  assert.equal(page.highestRisk, null);
});

test("invalid candles are refused before composition", () => {
  const broken = buildCandles([trade(60, 1)], "1m");
  const impossible = [{ ...broken[0]!, high: 0, low: 10 }];
  assert.throws(() => composeTokenPage(input({ candles: impossible })), /high is below its low/);
});

test("impossible costs are refused", () => {
  assert.throws(
    () => composeTokenPage(input({ cost: { platformFeeBps: 20_000, priorityLamports: 1n, rentLamports: 1n, totalLamports: 2n } })),
    /platform fee/,
  );
});

test("negative priority cost is refused even when rent offsets it", () => {
  const cost = { ...input().cost, priorityLamports: -1n };
  assert.throws(() => composeTokenPage(input({ cost })), /cost components cannot be negative/);
});

test("negative rent is refused even when priority cost offsets it", () => {
  const cost = { ...input().cost, rentLamports: -1n };
  assert.throws(() => composeTokenPage(input({ cost })), /cost components cannot be negative/);
});

test("negative total cost is refused", () => {
  const cost = { ...input().cost, totalLamports: -1n };
  assert.throws(() => composeTokenPage(input({ cost })), /total/);
});

test("total cost cannot be below the sum of its known components", () => {
  const cost = { ...input().cost, totalLamports: 2_999n };
  assert.throws(() => composeTokenPage(input({ cost })), /total/);
});

test("platform fee must be a finite integer within the basis-point range", () => {
  for (const platformFeeBps of [NaN, 95.5, Infinity, -Infinity, -1, 10_001]) {
    const cost = { ...input().cost, platformFeeBps };
    assert.throws(() => composeTokenPage(input({ cost })), /platform fee/, String(platformFeeBps));
  }
});

test("valid cost boundaries and totals above the known components are preserved", () => {
  const zero = { platformFeeBps: 0, priorityLamports: 0n, rentLamports: 0n, totalLamports: 0n };
  const extra = { ...input().cost, platformFeeBps: 10_000, totalLamports: 4_000n };
  assert.deepEqual(composeTokenPage(input({ cost: zero })).cost, zero);
  assert.deepEqual(composeTokenPage(input({ cost: extra })).cost, extra);
});

test("the fairness verdict states the flow instead of scoring it", () => {
  const page = composeTokenPage(input());
  assert.equal(fairnessVerdict(page), "late buyers are net down 5000 lamports");
  const flat = composeTokenPage(input({ flow: { lateBuyerNetLamports: 0n, earlyBuyerNetLamports: 0n, topClusterVolumeBps: 0 } }));
  assert.equal(fairnessVerdict(flat), "no late-buyer flow recorded yet");
});

test("AUD-171: page composition requires one exact trade and identity subject", () => {
  const base = {
    ...input({ candles: [] }), synthetic: true,
    identity: { mint: "synthetic-mint", symbol: "TST", name: "Synthetic", decimals: 6 },
  };
  const matching = { ...base, tradeSubject: { mint: base.identity.mint, chain: "solana" } };
  assert.equal(composeTokenPage(matching).identity.mint, base.identity.mint);
  for (const tradeSubject of [
    { mint: "synthetic-other-mint", chain: "solana" },
    { mint: base.identity.mint, chain: "ethereum" },
    { mint: "", chain: "solana" },
  ]) {
    const candidate = { ...matching, tradeSubject };
    assert.throws(() => composeTokenPage(candidate), /identity-mismatch/);
  }
  const { tradeSubject: _unused, ...unscoped } = matching;
  assert.throws(() => composeTokenPage(unscoped as unknown as TokenPageInput), /identity-mismatch/);
  for (const candidate of [
    { ...matching, tradeSubject: null },
    { ...matching, identity: null },
  ]) {
    assert.throws(() => composeTokenPage(candidate as unknown as TokenPageInput), /identity-mismatch/);
  }
});

test("AUD-172: the complete page composer rejects absent or invalid launch evidence", () => {
  const ordinary = { ...input(), synthetic: true };
  for (const [launch, field] of [
    [{ ...ordinary.launch, targetLamports: 0n }, "targetLamports"],
    [{ ...ordinary.launch, targetLamports: 100 }, "targetLamports"],
    [{ ...ordinary.launch, raisedLamports: undefined }, "raisedLamports"],
    [{ ...ordinary.launch, raisedLamports: -1n }, "raisedLamports"],
    [{ ...ordinary.launch, raisedLamports: "0" }, "raisedLamports"],
    [{ ...ordinary.launch, reservedReleasedBps: -1 }, "reservedReleasedBps"],
    [{ ...ordinary.launch, reservedReleasedBps: 10_001 }, "reservedReleasedBps"],
    [{ ...ordinary.launch, reservedReleasedBps: NaN }, "reservedReleasedBps"],
  ] as const) {
    assert.throws(
      () => composeTokenPage({ ...ordinary, launch } as unknown as TokenPageInput),
      new RegExp(field),
    );
  }
  const positive = { ...ordinary, launch: { targetLamports: 100n, raisedLamports: 0n, reservedReleasedBps: 10_000 } };
  assert.equal(composeTokenPage(positive).phase, "curve");
});

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { assessRisk, type RiskFactor, type RiskInput } from "../src/risk.js";
import { explainRisk, type RiskComponentExplanation } from "../src/risk-explain.js";
import { analyseConcentration } from "../src/holders.js";
import { detectBundles, type BundleReport, type WalletBuy } from "../src/bundles.js";
import { buildDevProfile, type DevProfile, type LaunchRecord } from "../src/dev.js";

// Missing evidence never implies safety. Inputs that measured nothing add no
// factor at all, and they are explained as "unavailable", never as a benign zero.

function buy(wallet: string, slot: number, txIndex: number, funder?: string): WalletBuy {
  return { wallet, slot, txIndex, tokens: 100n, sol: 1n, ...(funder === undefined ? {} : { funder }) };
}

function launch(mint: string, peak: bigint, current: bigint, graduated?: boolean | null): LaunchRecord {
  return { mint, createdAt: 0, peakMarketCap: peak, currentMarketCap: current, ...(graduated === undefined ? {} : { graduated }) };
}

function factorOf(input: RiskInput, id: string): RiskFactor | undefined {
  return assessRisk(input).factors.find((entry) => entry.id === id);
}

function explained(input: RiskInput, id: string): RiskComponentExplanation {
  const found = explainRisk(input).components.find((entry) => entry.component === id);
  assert.ok(found, id);
  return found;
}

/** Two buys far apart in time: examined, nothing bundled. */
const cleanBuys = (): BundleReport => detectBundles([buy("a", 1, 1), buy("b", 500, 1, "f")]);

describe("bundle reports count every examined buy", () => {
  test("an empty buy set reports zero examined buys", () => {
    const report = detectBundles([]);
    assert.equal(report.buysExamined, 0);
    assert.equal(report.withoutFunder, 0);
    assert.equal(report.bundledTokenShare, 0);
  });

  test("buys without a funder are counted and still examined", () => {
    const report = detectBundles([
      buy("a", 1, 1),
      buy("b", 1, 2),
      buy("c", 9, 1, "f"),
      buy("d", 9, 2, "f"),
      buy("a", 20, 1),
    ]);
    assert.equal(report.buysExamined, 5);
    assert.equal(report.withoutFunder, 3);
    // The funderless pair is still bundled by the same-slot pass.
    assert.deepEqual(report.bundles.map((bundle) => bundle.wallets), [["c", "d"], ["a", "b"]]);
    assert.equal(report.bundledWallets, 4);
    assert.equal(report.bundledTokenShare, 0.8);
  });

  test("repeated buys from one wallet each count as examined", () => {
    const report = detectBundles([buy("a", 1, 1, "f"), buy("a", 1, 2, "f"), buy("a", 1, 3)]);
    assert.equal(report.buysExamined, 3);
    assert.equal(report.withoutFunder, 1);
    assert.equal(report.bundledWallets, 0);
  });
});

describe("bundled entry needs at least one examined buy", () => {
  test("zero examined buys add no factor", () => {
    const bundles = detectBundles([]);
    assert.equal(factorOf({ bundles }, "bundled-entry"), undefined);
    assert.deepEqual(assessRisk({ bundles }).factors, []);
    // The empty report no longer pulls a bad liquidity reading down.
    assert.equal(assessRisk({ bundles, liquidityUsd: 0 }).score, 100);
    const entry = explained({ bundles }, "bundled-entry");
    assert.equal(entry.state, "unavailable");
    assert.equal(entry.key, "market-intel.risk.bundled-entry.unavailable");
    assert.deepEqual([entry.weight, entry.severity, entry.points], [null, null, null]);
    assert.deepEqual(entry.evidence, {
      "bundles.bundledTokenShare": 0,
      "bundles.bundledWallets": 0,
      "bundles.buysExamined": 0,
      "bundles.withoutFunder": 0,
    });
    assert.equal(explainRisk({ bundles }).score, null);
  });

  test("examined buys with nothing bundled keep a zero severity", () => {
    const bundles = cleanBuys();
    const factor = factorOf({ bundles }, "bundled-entry");
    assert.equal(factor?.severity, 0);
    assert.equal(factor?.detail, "0 wallets bundled for 0.0% of observed tokens");
    const entry = explained({ bundles }, "bundled-entry");
    assert.equal(entry.state, "observed");
    assert.equal(entry.key, "market-intel.risk.bundled-entry.none-detected");
    assert.equal(entry.evidence["bundles.buysExamined"], 2);
    assert.equal(entry.evidence["bundles.withoutFunder"], 1);
  });

  test("a report without buysExamined is scored only on what it found", () => {
    const { buysExamined: _examined, withoutFunder: _withoutFunder, ...empty } = detectBundles([]);
    assert.equal(factorOf({ bundles: empty }, "bundled-entry"), undefined);
    assert.deepEqual(explained({ bundles: empty }, "bundled-entry").evidence, {
      "bundles.bundledTokenShare": 0,
      "bundles.bundledWallets": 0,
      "bundles.buysExamined": null,
      "bundles.withoutFunder": null,
    });
    const found = { ...empty, bundledWallets: 2, bundledTokenShare: 0.5 };
    assert.equal(factorOf({ bundles: found }, "bundled-entry")?.severity, 1);
    const shareOnly = { ...empty, bundledTokenShare: 0.25 };
    assert.equal(factorOf({ bundles: shareOnly }, "bundled-entry")?.severity, 0.5);
  });

  test("invalid or contradictory buy counts are rejected", () => {
    const bundles = cleanBuys();
    for (const field of ["buysExamined", "withoutFunder"] as const) {
      for (const value of [NaN, Infinity, -Infinity, -1, 0.5]) {
        assert.throws(() => assessRisk({ bundles: { ...bundles, [field]: value } }),
          { name: "RangeError", message: new RegExp("bundles\\." + field) }, field + " = " + value);
      }
    }
    assert.throws(() => assessRisk({ bundles: { ...bundles, buysExamined: 1, bundledWallets: 2 } }),
      { name: "RangeError", message: /bundledWallets must not exceed bundles\.buysExamined/ });
    assert.throws(() => assessRisk({ bundles: { ...bundles, buysExamined: 1, withoutFunder: 2 } }),
      { name: "RangeError", message: /withoutFunder must not exceed bundles\.buysExamined/ });
    assert.throws(() => assessRisk({ bundles: { ...detectBundles([]), bundledTokenShare: 0.5 } }),
      { name: "RangeError", message: /bundledTokenShare must be 0 when bundles\.buysExamined is 0/ });
  });
});

describe("creator history needs a launch with an observed outcome", () => {
  test("zero launches add no factor", () => {
    const dev = buildDevProfile("creator", []);
    assert.equal(dev.launches, 0);
    assert.equal(factorOf({ dev }, "creator-history"), undefined);
    assert.equal(assessRisk({ dev, liquidityUsd: 0 }).score, 100);
    const entry = explained({ dev }, "creator-history");
    assert.equal(entry.state, "unavailable");
    assert.equal(entry.key, "market-intel.risk.creator-history.unavailable");
    assert.deepEqual(entry.evidence, {
      "dev.collapseRate": 0,
      "dev.collapsed": 0,
      "dev.launches": 0,
      "dev.outcomeUnknown": 0,
    });
  });

  test("launches below the minimum peak leave no history", () => {
    const dev = buildDevProfile("creator", [launch("a", 10n, 1n, false)], { minPeakMarketCap: 100n });
    assert.equal(dev.launches, 0);
    assert.equal(factorOf({ dev }, "creator-history"), undefined);
  });

  test("launches without an observed peak are unknown, not survivors", () => {
    const dev = buildDevProfile("creator", [launch("a", 0n, 0n), launch("b", 0n, 5n), launch("c", 0n, 0n)]);
    assert.deepEqual(
      [dev.launches, dev.collapsed, dev.outcomeUnknown, dev.collapseRate, dev.medianPeakMarketCap],
      [3, 0, 3, 0, null],
    );
    assert.ok(!dev.flags.includes("high-collapse-rate"));
    assert.equal(factorOf({ dev }, "creator-history"), undefined);
    const entry = explained({ dev }, "creator-history");
    assert.equal(entry.state, "unavailable");
    assert.equal(entry.evidence["dev.outcomeUnknown"], 3);
    // A negative peak passes only a negative minimum, and is unknown as well.
    const negative = buildDevProfile("creator", [launch("d", -5n, 0n)], { minPeakMarketCap: -10n });
    assert.deepEqual([negative.launches, negative.outcomeUnknown, negative.collapsed], [1, 1, 0]);
    assert.ok(!negative.flags.includes("single-collapsed-launch"));
    assert.equal(factorOf({ dev: negative }, "creator-history"), undefined);
  });

  test("a partly observed history rates only the judged launches", () => {
    const dev = buildDevProfile("creator", [
      launch("collapsed", 1_000n, 10n),
      launch("survived", 1_000n, 900n),
      launch("unseen-1", 0n, 0n),
      launch("unseen-2", 0n, 0n),
      launch("unseen-3", 0n, 0n),
    ]);
    assert.deepEqual([dev.launches, dev.collapsed, dev.outcomeUnknown, dev.collapseRate], [5, 1, 3, 0.5]);
    assert.equal(dev.medianPeakMarketCap, 1_000);
    assert.deepEqual(dev.flags, ["serial-launcher", "high-collapse-rate"]);
    const factor = factorOf({ dev }, "creator-history");
    assert.equal(factor?.severity, 0.5);
    assert.equal(factor?.weight, 0.2);
    assert.equal(factor?.detail, "1 of 2 prior launches collapsed; 3 more had no observed peak market cap");
    const entry = explained({ dev }, "creator-history");
    assert.equal(entry.key, "market-intel.risk.creator-history.observed-partial");
    assert.deepEqual(entry.params, { collapsed: 1, judged: 2, unobserved: 3 });
  });

  test("one judged launch beside an unknown one is scored", () => {
    const dev = buildDevProfile("creator", [launch("collapsed", 1_000n, 1n), launch("unseen", 0n, 0n)]);
    assert.equal(dev.collapseRate, 1);
    assert.ok(!dev.flags.includes("high-collapse-rate"), "one judged launch is not a rate");
    assert.equal(factorOf({ dev }, "creator-history")?.severity, 1);
  });

  test("invalid or contradictory outcome counts are rejected", () => {
    const dev = buildDevProfile("creator", [launch("a", 100n, 1n), launch("b", 0n, 0n)]);
    for (const value of [NaN, Infinity, -Infinity, -1, 0.5]) {
      assert.throws(() => assessRisk({ dev: { ...dev, outcomeUnknown: value } }),
        { name: "RangeError", message: /dev\.outcomeUnknown/ }, "outcomeUnknown = " + value);
    }
    const { outcomeUnknown: _unknown, ...legacy } = dev;
    assert.throws(() => assessRisk({ dev: legacy as DevProfile }), { name: "RangeError", message: /dev\.outcomeUnknown/ });
    assert.throws(() => assessRisk({ dev: { ...dev, outcomeUnknown: 3 } }),
      { name: "RangeError", message: /dev\.outcomeUnknown must not exceed dev\.launches/ });
    // The explanation also checks the counts against the judged launches.
    assert.throws(() => explainRisk({ dev: { ...dev, collapsed: 2, collapseRate: 1 } }),
      { name: "RangeError", message: /dev\.collapsed must not exceed dev\.launches - dev\.outcomeUnknown/ });
    assert.throws(() => explainRisk({ dev: { ...dev, collapseRate: 0.5 } }),
      { name: "RangeError", message: /dev\.collapseRate must equal/ });
  });
});

describe("unknown graduation never reads as no graduation", () => {
  test("null or absent graduation does not fire no-graduations", () => {
    for (const graduated of [null, undefined]) {
      const dev = buildDevProfile("creator", [1, 2, 3].map((i) => launch("m" + i, 100n, 90n, graduated)));
      assert.equal(dev.graduated, 0);
      assert.equal(dev.graduationUnknown, 3);
      assert.ok(!dev.flags.includes("no-graduations"), String(graduated));
    }
  });

  test("one unknown among observed non-graduations withholds the flag", () => {
    const dev = buildDevProfile("creator", [
      launch("a", 100n, 90n, false),
      launch("b", 100n, 90n, false),
      launch("c", 100n, 90n, false),
      launch("d", 100n, 90n, null),
    ]);
    assert.deepEqual([dev.graduated, dev.graduationUnknown], [0, 1]);
    assert.ok(!dev.flags.includes("no-graduations"));
  });

  test("three observed non-graduations still fire the flag", () => {
    const dev = buildDevProfile("creator", [1, 2, 3].map((i) => launch("m" + i, 100n, 90n, false)));
    assert.deepEqual([dev.graduated, dev.graduationUnknown], [0, 0]);
    assert.deepEqual(dev.flags, ["no-graduations"]);
  });

  test("only true counts as graduated; other values are unknown", () => {
    const odd = { ...launch("odd", 100n, 90n), graduated: "false" as unknown as boolean };
    const dev = buildDevProfile("creator", [launch("a", 100n, 90n, true), launch("b", 100n, 90n, null), odd]);
    assert.deepEqual([dev.graduated, dev.graduationUnknown], [1, 2]);
  });
});

describe("per-account distributions name token accounts", () => {
  const accounts = analyseConcentration(
    [
      { owner: "acct-1", amount: 600n, identity: "token-account" },
      { owner: "acct-2", amount: 300n, identity: "token-account" },
    ],
    1_000n,
  );
  const owners = analyseConcentration([{ owner: "o-1", amount: 600n }, { owner: "o-2", amount: 300n }], 1_000n);

  test("token-account reports say token accounts, not wallets or holders", () => {
    assert.equal(factorOf({ concentration: accounts }, "holder-concentration")?.detail,
      "Top 10 token accounts hold 90.0% of supply");
    assert.equal(factorOf({ concentration: accounts }, "holder-base")?.detail, "2 token accounts");
    const mixed = analyseConcentration([{ owner: "o", amount: 1n }, { owner: "t", amount: 1n, identity: "token-account" }], 2n);
    assert.equal(mixed.identity, "mixed");
    assert.equal(factorOf({ concentration: mixed }, "holder-concentration")?.detail,
      "Top 10 token accounts hold 100.0% of supply");
    assert.equal(factorOf({ concentration: mixed }, "holder-base")?.detail, "2 token accounts");
    const empty = analyseConcentration([], 1n);
    assert.equal(empty.identity, "unknown");
    assert.equal(factorOf({ concentration: empty }, "holder-base")?.detail, "0 token accounts");
  });

  test("a report without an identity is not called wallets", () => {
    const { identity: _identity, ...unlabelled } = accounts;
    const concentration = unlabelled as typeof accounts;
    assert.equal(factorOf({ concentration }, "holder-concentration")?.detail, "Top 10 token accounts hold 90.0% of supply");
    assert.equal(factorOf({ concentration }, "holder-base")?.detail, "2 token accounts");
  });

  test("owner-keyed reports and explicit counts keep their wording", () => {
    assert.equal(factorOf({ concentration: owners }, "holder-concentration")?.detail, "Top 10 wallets hold 90.0% of supply");
    assert.equal(factorOf({ concentration: owners }, "holder-base")?.detail, "2 holders");
    assert.equal(factorOf({ concentration: accounts, holderCount: 75 }, "holder-base")?.detail, "75 holders");
  });

  test("the wording changes, the severities do not", () => {
    const byAccount = assessRisk({ concentration: accounts });
    const byOwner = assessRisk({ concentration: owners });
    assert.deepEqual(
      byAccount.factors.map(({ id, weight, severity }) => [id, weight, severity]),
      byOwner.factors.map(({ id, weight, severity }) => [id, weight, severity]),
    );
    assert.equal(byAccount.score, byOwner.score);
  });
});

describe("observed inputs keep their factor values", () => {
  // Values pinned from main before this change: observed evidence still scores exactly as it did there.
  const snapshots: [string, RiskInput, number, string, [string, number, number, string][]][] = [
    [
      "everything bad",
      {
        concentration: analyseConcentration(
          [{ owner: "insider-1", amount: 400n }, { owner: "insider-2", amount: 300n }, { owner: "retail", amount: 300n }],
          1_000n,
        ),
        bundles: detectBundles([
          { wallet: "insider-1", slot: 1, txIndex: 1, tokens: 800n, sol: 1n, funder: "f" },
          { wallet: "insider-2", slot: 1, txIndex: 2, tokens: 200n, sol: 1n, funder: "f" },
        ]),
        dev: buildDevProfile("creator", [0, 1, 2, 3, 4].map((i) => launch("mint" + i, 1_000_000n, 1n))),
        liquidityUsd: 500,
        holderCount: 12,
        ageMinutes: 2,
      },
      99,
      "critical",
      [
        ["holder-concentration", 0.25, 1, "Top 10 wallets hold 100.0% of supply"],
        ["bundled-entry", 0.25, 1, "2 wallets bundled for 100.0% of observed tokens"],
        ["creator-history", 0.2, 1, "5 of 5 prior launches collapsed"],
        ["liquidity", 0.15, 0.98, "Liquidity is $500"],
        ["holder-base", 0.1, 0.94, "12 holders"],
        ["age", 0.05, 0.9666666666666667, "Launched 2 minutes ago"],
      ],
    ],
    [
      "mixed evidence",
      {
        concentration: analyseConcentration(
          Array.from({ length: 30 }, (_, i) => ({ owner: "w" + i, amount: BigInt(i + 1) })),
          10_000n,
        ),
        bundles: detectBundles([
          { wallet: "a", slot: 7, txIndex: 1, tokens: 300n, sol: 1n, funder: "a" },
          { wallet: "b", slot: 7, txIndex: 2, tokens: 100n, sol: 1n, funder: "b" },
          { wallet: "c", slot: 9, txIndex: 1, tokens: 600n, sol: 1n },
        ]),
        dev: buildDevProfile("creator", [
          launch("a", 100n, 1n),
          launch("b", 100n, 90n, true),
          launch("c", 100n, 2n, false),
        ]),
        liquidityUsd: 1_234_567.5,
        ageMinutes: 59.6,
      },
      42,
      "medium",
      [
        ["holder-concentration", 0.25, 0, "Top 10 wallets hold 2.6% of supply"],
        ["bundled-entry", 0.25, 0.8, "2 wallets bundled for 40.0% of observed tokens"],
        ["creator-history", 0.2, 0.6666666666666666, "2 of 3 prior launches collapsed"],
        ["liquidity", 0.15, 0, "Liquidity is $1,234,568"],
        ["holder-base", 0.1, 0.85, "30 holders"],
        ["age", 0.05, 0.006666666666666599, "Launched 60 minutes ago"],
      ],
    ],
    [
      "observed zeros",
      {
        bundles: cleanBuys(),
        dev: buildDevProfile("creator", [launch("a", 100n, 90n, false), launch("b", 100n, 50n, false)]),
        holderCount: 3,
      },
      18,
      "low",
      [
        ["bundled-entry", 0.25, 0, "0 wallets bundled for 0.0% of observed tokens"],
        ["creator-history", 0.2, 0, "0 of 2 prior launches collapsed"],
        ["holder-base", 0.1, 0.985, "3 holders"],
      ],
    ],
  ];

  for (const [name, input, score, level, factors] of snapshots) {
    test(name, () => {
      const assessment = assessRisk(input);
      assert.equal(assessment.score, score);
      assert.equal(assessment.level, level);
      assert.deepEqual(
        assessment.factors.map(({ id, weight, severity, detail }) => [id, weight, severity, detail]),
        factors,
      );
    });
  }
});

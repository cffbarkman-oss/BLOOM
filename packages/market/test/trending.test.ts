import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";
import {
  DEFAULT_TRENDING_POLICY, TRENDING_DISCLOSURE, TRENDING_FORMULA, TRENDING_PPM, TrendingInputError,
  rankTrending, scoreTrendingToken,
  type TrendingPolicy, type TrendingTokenStats,
} from "../src/index.js";

const DAY = 86_400;
const asOf = 10 * DAY;
const mint = "synthetic-quote";

type Over = {
  firstObservedAt?: number | null;
  current?: Partial<TrendingTokenStats["current"]>;
  previous?: Partial<TrendingTokenStats["previous"]>;
  chain?: string;
};
/** Synthetic window stats: 1000 raw quote units now and before, 25 buyers, one day old. */
function token(address: string, over: Over = {}): TrendingTokenStats {
  return {
    asset: { chain: over.chain ?? "simulation", address },
    firstObservedAt: over.firstObservedAt === undefined ? asOf - DAY : over.firstObservedAt,
    current: { volumeQuote: 1_000n, largestWalletVolumeQuote: 100n, quoteMint: mint, trades: 40, uniqueBuyers: 25,
      ...over.current },
    previous: { volumeQuote: 1_000n, largestWalletVolumeQuote: 100n, quoteMint: mint, ...over.previous },
  };
}

test("score exposes each component, the weights and the basis", () => {
  const score = scoreTrendingToken(token("flat"), asOf);
  assert.equal(score.status, "scored");
  if (score.status !== "scored") return;
  // growth 1000/(1000+1000), buyers 25/50, decay 1 day / (1 day + 1 day); (0.5 + 0.5) / 2 * 0.5.
  assert.deepEqual(score.components, { volumeGrowthPpm: 500_000, uniqueBuyersPpm: 500_000, ageDecayPpm: 500_000 });
  assert.equal(score.scorePpm, 250_000);
  assert.deepEqual(score.basis, {
    currentVolumeQuote: 1_000n, currentEffectiveVolumeQuote: 1_000n,
    previousVolumeQuote: 1_000n, previousEffectiveVolumeQuote: 1_000n,
    quoteMint: mint, uniqueBuyers: 25, trades: 40, ageSeconds: DAY,
  });

  const list = rankTrending([token("flat")], asOf);
  assert.deepEqual(list.policy, DEFAULT_TRENDING_POLICY);
  assert.deepEqual(list.policy.weights, { volumeGrowth: 1, uniqueBuyers: 1 });
  assert.equal(list.formula, TRENDING_FORMULA);
  assert.equal(list.placement, "organic");
  assert.equal(list.disclosure, TRENDING_DISCLOSURE);
  assert.deepEqual(list.current, { from: asOf - 3_600, to: asOf });
  assert.deepEqual(list.previous, { from: asOf - 7_200, to: asOf - 3_600 });
  assert.deepEqual(list.entries[0], { rank: 1, asset: score.asset, scorePpm: 250_000,
    components: score.components, basis: score.basis });
});

test("weights change the blend and are reported", () => {
  const policy: TrendingPolicy = { ...DEFAULT_TRENDING_POLICY, weights: { volumeGrowth: 3, uniqueBuyers: 1 } };
  const stats = token("growth", { current: { volumeQuote: 3_000n, largestWalletVolumeQuote: 100n } });
  const score = scoreTrendingToken(stats, asOf, policy);
  assert.equal(score.status, "scored");
  if (score.status !== "scored") return;
  assert.equal(score.components.volumeGrowthPpm, 750_000);
  // (3 * 750000 + 1 * 500000) / 4 * 0.5, rounded down.
  assert.equal(score.scorePpm, 343_750);
  assert.deepEqual(rankTrending([stats], asOf, policy).policy.weights, { volumeGrowth: 3, uniqueBuyers: 1 });
});

test("components follow growth, buyer saturation and age decay", () => {
  const fresh = scoreTrendingToken(token("fresh", {
    firstObservedAt: asOf - 600, previous: { volumeQuote: 0n, largestWalletVolumeQuote: 0n, quoteMint: null },
  }), asOf);
  assert.equal(fresh.status, "scored");
  if (fresh.status !== "scored") return;
  assert.equal(fresh.components.volumeGrowthPpm, TRENDING_PPM);
  assert.equal(fresh.components.ageDecayPpm, Math.floor(DAY * TRENDING_PPM / (DAY + 600)));

  const crowd = scoreTrendingToken(token("crowd", { current: { trades: 900, uniqueBuyers: 800 } }), asOf);
  assert.equal(crowd.status === "scored" && crowd.components.uniqueBuyersPpm, TRENDING_PPM);

  const old = scoreTrendingToken(token("old", { firstObservedAt: asOf - 3 * DAY }), asOf);
  assert.equal(old.status === "scored" && old.components.ageDecayPpm, 250_000);
  const born = scoreTrendingToken(token("born", { firstObservedAt: asOf }), asOf);
  assert.equal(born.status === "scored" && born.components.ageDecayPpm, TRENDING_PPM);

  const cooling = scoreTrendingToken(token("cooling", { current: { volumeQuote: 250n, largestWalletVolumeQuote: 50n } }), asOf);
  assert.equal(cooling.status === "scored" && cooling.components.volumeGrowthPpm, 200_000);
});

test("ranking orders by score with a neutral tie-break", () => {
  const list = rankTrending([
    token("b-tie"),
    token("slow", { firstObservedAt: asOf - 5 * DAY }),
    token("hot", { current: { volumeQuote: 4_000n, largestWalletVolumeQuote: 200n } }),
    token("a-tie"),
    token("a-tie", { chain: "other-chain" }),
  ], asOf);
  assert.deepEqual(list.entries.map(entry => [entry.rank, entry.asset.chain, entry.asset.address]), [
    [1, "simulation", "hot"],
    [2, "other-chain", "a-tie"],
    [3, "simulation", "a-tie"],
    [4, "simulation", "b-tie"],
    [5, "simulation", "slow"],
  ]);
  assert.deepEqual(list.excluded, []);
});

test("ranking is independent of input order and leaves input unchanged", () => {
  const tokens = [
    token("one"), token("two", { current: { uniqueBuyers: 30 } }), token("three", { firstObservedAt: null }),
    token("four", { current: { volumeQuote: 2_000n } }), token("five", { current: { uniqueBuyers: 2 } }),
  ];
  const before = structuredClone(tokens);
  const forward = rankTrending(tokens, asOf);
  assert.deepEqual(tokens, before);
  const backward = rankTrending([...tokens].reverse(), asOf);
  assert.deepEqual(backward.entries, forward.entries);
  assert.deepEqual(new Set(backward.excluded.map(row => row.asset.address)),
    new Set(forward.excluded.map(row => row.asset.address)));
});

test("insufficient or unknown data is excluded with every reason", () => {
  const cases: [TrendingTokenStats, string[]][] = [
    [token("no-age", { firstObservedAt: null }), ["unknown-age"]],
    [token("future", { firstObservedAt: asOf + 1 }), ["unknown-age"]],
    [token("no-volume", { current: { volumeQuote: null } }), ["unknown-volume"]],
    [token("no-history", { previous: { largestWalletVolumeQuote: null } }), ["unknown-volume"]],
    [token("no-trades", { current: { trades: null } }), ["unknown-trades"]],
    [token("no-buyers", { current: { uniqueBuyers: null } }), ["unknown-buyers"]],
    [token("no-mint", { current: { quoteMint: null } }), ["unknown-denomination"]],
    [token("no-old-mint", { previous: { quoteMint: null } }), ["unknown-denomination"]],
    [token("mixed", { previous: { quoteMint: "other-quote" } }), ["mixed-denomination"]],
    [token("idle", { current: { volumeQuote: 0n, largestWalletVolumeQuote: 0n, quoteMint: null, trades: 0, uniqueBuyers: 0 } }),
      ["no-current-volume", "too-few-unique-buyers", "too-few-trades"]],
    [token("few-buyers", { current: { uniqueBuyers: 2 } }), ["too-few-unique-buyers"]],
    [token("few-trades", { current: { trades: 4, uniqueBuyers: 4 } }), ["too-few-trades"]],
    [token("all-unknown", { firstObservedAt: null,
      current: { volumeQuote: null, largestWalletVolumeQuote: null, quoteMint: null, trades: null, uniqueBuyers: null },
      previous: { volumeQuote: null, largestWalletVolumeQuote: null, quoteMint: null } }),
      ["unknown-age", "unknown-volume", "unknown-trades", "unknown-buyers"]],
  ];
  for (const [stats, reasons] of cases) {
    const score = scoreTrendingToken(stats, asOf);
    assert.equal(score.status, "excluded", stats.asset.address);
    assert.deepEqual(score.status === "excluded" && score.reasons, reasons, stats.asset.address);
  }
  const list = rankTrending([token("ok"), ...cases.map(([stats]) => stats)], asOf);
  assert.deepEqual(list.entries.map(entry => entry.asset.address), ["ok"]);
  assert.deepEqual(list.excluded.map(row => [row.asset.address, row.reasons]),
    cases.map(([stats, reasons]) => [stats.asset.address, reasons]));
});

test("single-wallet volume never trends", () => {
  // One wallet trades back and forth: all volume is its own.
  const wash = token("wash", { current: { volumeQuote: 10n ** 30n, largestWalletVolumeQuote: 10n ** 30n, trades: 5_000, uniqueBuyers: 1 } });
  assert.deepEqual(scoreTrendingToken(wash, asOf),
    { status: "excluded", asset: wash.asset, reasons: ["concentrated-volume", "too-few-unique-buyers"] });
  // Enough nominal buyers, but every unit of volume is one wallet's.
  const dusted = token("dusted", { current: { volumeQuote: 10n ** 30n, largestWalletVolumeQuote: 10n ** 30n } });
  assert.deepEqual(scoreTrendingToken(dusted, asOf),
    { status: "excluded", asset: dusted.asset, reasons: ["concentrated-volume"] });
  const list = rankTrending([wash, dusted, token("organic")], asOf);
  assert.deepEqual(list.entries.map(entry => entry.asset.address), ["organic"]);
});

test("a dominant wallet counts only as much as all others", () => {
  // Same total volume and buyers; the whale holds 9000 of 10000.
  const organic = token("organic", { current: { volumeQuote: 10_000n, largestWalletVolumeQuote: 500n } });
  const whale = token("whale", { current: { volumeQuote: 10_000n, largestWalletVolumeQuote: 9_000n } });
  const whaleScore = scoreTrendingToken(whale, asOf);
  assert.equal(whaleScore.status, "scored");
  if (whaleScore.status !== "scored") return;
  assert.equal(whaleScore.basis.currentVolumeQuote, 10_000n);
  assert.equal(whaleScore.basis.currentEffectiveVolumeQuote, 2_000n);
  assert.equal(whaleScore.components.volumeGrowthPpm, 666_666);
  const list = rankTrending([whale, organic], asOf);
  assert.deepEqual(list.entries.map(entry => entry.asset.address), ["organic", "whale"]);
  assert.ok(list.entries[0].scorePpm > list.entries[1].scorePpm);
});

test("extra volume from the largest wallet cannot raise the score", () => {
  fc.assert(fc.property(
    fc.bigInt({ min: 1n, max: 10n ** 20n }), fc.bigInt({ min: 0n, max: 10n ** 20n }), fc.bigInt({ min: 0n, max: 10n ** 20n }),
    fc.bigInt({ min: 0n, max: 10n ** 20n }),
    (others, largestExtra, washExtra, previous) => {
      // Largest wallet already at least as big as everyone else together.
      const largest = others + largestExtra;
      const stats = (extra: bigint) => token("pumped", {
        current: { volumeQuote: others + largest + extra, largestWalletVolumeQuote: largest + extra },
        previous: { volumeQuote: previous, largestWalletVolumeQuote: previous === 0n ? 0n : 1n },
      });
      const base = scoreTrendingToken(stats(0n), asOf);
      const pumped = scoreTrendingToken(stats(washExtra), asOf);
      return base.status === "scored" && pumped.status === "scored" && pumped.scorePpm === base.scorePpm &&
        pumped.basis.currentEffectiveVolumeQuote === 2n * others;
    },
  ), { numRuns: 200, seed: 20261215 });
});

test("scores stay within one million", () => {
  fc.assert(fc.property(
    fc.bigInt({ min: 3n, max: 10n ** 30n }), fc.bigInt({ min: 0n, max: 10n ** 30n }),
    fc.integer({ min: 3, max: 10_000 }), fc.integer({ min: 0, max: 50 * 365 * DAY }),
    fc.integer({ min: 0, max: 1_000 }), fc.integer({ min: 1, max: 1_000 }),
    (volume, previous, buyers, age, growthWeight, buyerWeight) => {
      const score = scoreTrendingToken(token("bounded", {
        firstObservedAt: asOf + 50 * 365 * DAY - age,
        current: { volumeQuote: volume, largestWalletVolumeQuote: volume / 3n, trades: buyers + 5, uniqueBuyers: buyers },
        previous: { volumeQuote: previous, largestWalletVolumeQuote: (previous + 2n) / 3n },
      }), asOf + 50 * 365 * DAY, { ...DEFAULT_TRENDING_POLICY, weights: { volumeGrowth: growthWeight, uniqueBuyers: buyerWeight } });
      if (score.status !== "scored") return false;
      const { volumeGrowthPpm, uniqueBuyersPpm, ageDecayPpm } = score.components;
      return [score.scorePpm, volumeGrowthPpm, uniqueBuyersPpm, ageDecayPpm]
        .every(value => Number.isSafeInteger(value) && value >= 0 && value <= TRENDING_PPM);
    },
  ), { numRuns: 300, seed: 20261215 });
});

test("boost, paid or sponsored fields have no effect", () => {
  const plain = [token("plain"), token("other", { current: { uniqueBuyers: 30 } })];
  const boosted = plain.map(stats => ({
    ...stats, boost: 1_000_000, sponsored: true, paidPlacement: { slot: 1 }, rank: 1, scorePpm: TRENDING_PPM,
    current: { ...stats.current, boost: 10n ** 9n },
  })) as unknown as TrendingTokenStats[];
  assert.deepEqual(rankTrending(boosted, asOf), rankTrending(plain, asOf));
  const policy = { ...DEFAULT_TRENDING_POLICY, boosts: { plain: 1_000_000 }, pinned: ["plain"] } as TrendingPolicy;
  const list = rankTrending(plain, asOf, policy);
  assert.deepEqual(list, rankTrending(plain, asOf));
  assert.equal(Object.hasOwn(list.policy, "boosts"), false);
  assert.equal(Object.hasOwn(list.policy, "pinned"), false);
});

test("malformed input and policy are refused", () => {
  const refused: [() => unknown, string][] = [
    [() => scoreTrendingToken(token("neg", { current: { volumeQuote: -1n } }), asOf), "negative volume"],
    [() => scoreTrendingToken(token("num", { current: { volumeQuote: 5 as unknown as bigint } }), asOf), "number volume"],
    [() => scoreTrendingToken(token("wide", { current: { volumeQuote: 10n ** 128n } }), asOf), "over-wide volume"],
    [() => scoreTrendingToken(token("over", { current: { largestWalletVolumeQuote: 1_001n } }), asOf), "wallet over total"],
    [() => scoreTrendingToken(token("zero", { previous: { largestWalletVolumeQuote: 0n } }), asOf), "zero wallet volume"],
    [() => scoreTrendingToken(token("buyers", { current: { trades: 10, uniqueBuyers: 11 } }), asOf), "buyers over trades"],
    [() => scoreTrendingToken(token("trades", { current: { trades: 0, uniqueBuyers: 0 } }), asOf), "volume without trades"],
    [() => scoreTrendingToken(token("frac", { current: { uniqueBuyers: 2.5 } }), asOf), "fractional buyers"],
    [() => scoreTrendingToken(token("time", { firstObservedAt: -1 }), asOf), "negative first observation"],
    [() => scoreTrendingToken(token(" padded"), asOf), "padded address"],
    [() => scoreTrendingToken(token("mint", { current: { quoteMint: "" } }), asOf), "empty mint"],
    [() => scoreTrendingToken(token("early"), 7_199), "asOf before two windows"],
    [() => scoreTrendingToken(token("float"), asOf + 0.5), "fractional asOf"],
    [() => rankTrending([token("dup"), token("dup")], asOf), "duplicate asset"],
    [() => rankTrending({} as unknown as TrendingTokenStats[], asOf), "non-array list"],
  ];
  const policies: Partial<TrendingPolicy>[] = [
    { minUniqueBuyers: 1 }, { minTrades: 0 }, { windowSeconds: 0 }, { ageHalfLifeSeconds: 0 }, { buyerSaturation: 0 },
    { weights: { volumeGrowth: 0, uniqueBuyers: 0 } }, { weights: { volumeGrowth: -1, uniqueBuyers: 1 } },
    { weights: { volumeGrowth: 1_001, uniqueBuyers: 1 } }, { windowSeconds: 1.5 },
  ];
  for (const change of policies)
    refused.push([() => rankTrending([token("p")], asOf, { ...DEFAULT_TRENDING_POLICY, ...change }), JSON.stringify(change)]);
  for (const [run, label] of refused) assert.throws(run, TrendingInputError, label);
  assert.doesNotThrow(() => scoreTrendingToken(token("ok"), asOf));
});

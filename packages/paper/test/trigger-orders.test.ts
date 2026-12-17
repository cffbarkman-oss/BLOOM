import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { referenceDisclosure, type PaperOrder } from "../src/index.js";
import {
  PAPER_TRIGGER_BARK_FEE_BPS, evaluatePaperTrigger,
  type PaperPriceObservation, type PaperTrigger, type PaperTriggerOrder, type PaperTriggerPolicy,
} from "../src/trigger-orders.js";

// Synthetic, offline fixtures only. Order: 1000 base units with a trigger of
// 5000 fictional cents (5 cents per unit). Price points quote 100 base units,
// so 500 cents is exactly the trigger price.
const SEED = 7;
const DELAY = referenceDisclosure(SEED).latencyModel.delayMs;
const CREATED = 1_000;
const ASSET = "synthetic-trigger-asset";

function order(side: PaperOrder["side"], kind: PaperTrigger["kind"], extra: Partial<PaperTriggerOrder> = {}): PaperTriggerOrder {
  return {
    mode: "paper", disclosure: referenceDisclosure(SEED),
    id: `paper:order:trigger-${side}-${kind}`, accountId: "paper:account:synthetic-trigger",
    baseAssetId: ASSET, side, baseUnits: 1000n, quoteRequestId: `synthetic-trigger-${side}-${kind}`,
    createdAtMs: CREATED, trigger: { kind, quoteUnits: 5000n },
    ...extra,
  };
}

function at(quoteUnits: bigint, observedAtMs: number, baseUnits = 100n): PaperPriceObservation {
  return { status: "observed", value: { baseAssetId: ASSET, baseUnits, quoteUnits, observedAtMs, source: "synthetic-feed" } };
}

const fresh: PaperTriggerPolicy = { atMs: 2_000, maxObservationAgeMs: 500 };

function triggered(result: ReturnType<typeof evaluatePaperTrigger>) {
  assert.equal(result.status, "triggered");
  return result.receipt;
}

describe("paper trigger orders (paper only, synthetic price observations)", () => {
  test("direction: limits and stops fire on the documented side", () => {
    const cases = [
      ["buy", "limit", [false, true, true]],
      ["sell", "limit", [true, true, false]],
      ["buy", "stop", [true, true, false]],
      ["sell", "stop", [false, true, true]],
    ] as const;
    for (const [side, kind, expected] of cases) {
      [510n, 500n, 490n].forEach((quote, i) => {
        const result = evaluatePaperTrigger(order(side, kind), [at(quote, 1_800)], fresh);
        assert.equal(result.status === "triggered", expected[i], `${side} ${kind} at ${quote}`);
      });
    }
  });

  test("price tie fires at the trigger with no adverse difference", () => {
    for (const [side, kind] of [["buy", "limit"], ["sell", "stop"], ["buy", "stop"], ["sell", "limit"]] as const) {
      const receipt = triggered(evaluatePaperTrigger(order(side, kind), [at(500n, 1_800)], fresh));
      assert.equal(receipt.crossing, "at-trigger");
      assert.equal(receipt.fill.quoteUnits, 5000n);
      assert.equal(receipt.adverseQuoteUnits, 0n);
      assert.equal(receipt.previousObservedAtMs, null);
    }
  });

  test("sell stop gapped through fills at the observed worse price", () => {
    const o = order("sell", "stop");
    const receipt = triggered(evaluatePaperTrigger(o, [at(520n, 1_200), at(510n, 1_300), at(470n, 1_700)], fresh));
    assert.equal(receipt.crossing, "beyond-trigger");
    assert.equal(receipt.fill.quoteUnits, 4700n);
    assert.equal(receipt.adverseQuoteUnits, 300n);
    assert.equal(receipt.previousObservedAtMs, 1_300);
    assert.equal(receipt.observation.observedAtMs, 1_700);
    assert.equal(receipt.fill.filledAtMs, 1_700 + DELAY);
    assert.deepEqual(
      { id: receipt.fill.id, orderId: receipt.fill.orderId, side: receipt.fill.side, baseUnits: receipt.fill.baseUnits },
      { id: "paper:fill:trigger-sell-stop", orderId: o.id, side: "sell", baseUnits: 1000n },
    );
  });

  test("buy stop and limit gaps use the observed price", () => {
    const stop = triggered(evaluatePaperTrigger(order("buy", "stop"), [at(480n, 1_200), at(560n, 1_300)], fresh));
    assert.equal(stop.fill.quoteUnits, 5600n);
    assert.equal(stop.adverseQuoteUnits, 600n);
    const limit = triggered(evaluatePaperTrigger(order("buy", "limit"), [at(520n, 1_200), at(450n, 1_300)], fresh));
    assert.equal(limit.fill.quoteUnits, 4500n);
    assert.equal(limit.adverseQuoteUnits, -500n);
    assert.equal(limit.crossing, "beyond-trigger");
  });

  test("the first crossing decides, not the best later price", () => {
    const receipt = triggered(evaluatePaperTrigger(
      order("buy", "limit"), [at(510n, 1_200), at(499n, 1_300), at(300n, 1_400), at(200n, 1_500)], fresh));
    assert.equal(receipt.observation.observedAtMs, 1_300);
    assert.equal(receipt.fill.quoteUnits, 4990n);
  });

  test("no trigger while fresh observations stay on the other side", () => {
    const result = evaluatePaperTrigger(order("sell", "stop"), [at(520n, 1_200), at(505n, 1_900)], fresh);
    assert.equal(result.status, "waiting");
    assert.equal(result.reason, "not-crossed");
    assert.equal(result.lastObservedAtMs, 1_900);
    assert.equal(result.longestGapMs, 700);
    assert.equal(result.unknownEntries, 0);
    assert.equal(result.unavailableEntries, 0);
    assert.equal(result.missingSinceLastObservation, 0);
    assert.equal("receipt" in result, false);
  });

  test("stale data is undecided, never reported as not crossed", () => {
    const series = [at(520n, 1_200), at(505n, 1_400)];
    const stale = evaluatePaperTrigger(order("sell", "stop"), series, { atMs: 1_901, maxObservationAgeMs: 500 });
    assert.equal(stale.status, "undecided");
    assert.equal(stale.reason, "stale-price");
    assert.equal(stale.lastObservedAtMs, 1_400);
    const edge = evaluatePaperTrigger(order("sell", "stop"), series, { atMs: 1_900, maxObservationAgeMs: 500 });
    assert.equal(edge.status, "waiting");
    // A crossing in an old observation still fires at its own time and price.
    const old = evaluatePaperTrigger(order("sell", "stop"), [at(480n, 1_200)], { atMs: 9_000, maxObservationAgeMs: 500 });
    assert.equal(triggered(old).fill.filledAtMs, 1_200 + DELAY);
  });

  test("unknown, unavailable and missing prices stay distinct", () => {
    const o = order("buy", "limit");
    const unknown = { status: "unknown" } as const;
    const unavailable = { status: "unavailable", reason: "synthetic feed down" } as const;
    const reasonOf = (series: PaperPriceObservation[]) => {
      const result = evaluatePaperTrigger(o, series, fresh);
      assert.equal(result.status, "undecided");
      return result.reason;
    };
    assert.equal(reasonOf([unknown]), "unknown-price");
    assert.equal(reasonOf([unknown, unavailable]), "unavailable-price");
    assert.equal(reasonOf([]), "no-price");
    // Before creation does not count; exactly at creation does.
    assert.equal(reasonOf([at(100n, CREATED - 1)]), "no-price");
    assert.equal(triggered(evaluatePaperTrigger(o, [at(100n, CREATED)], fresh)).observation.observedAtMs, CREATED);
    // Unknown entries never refresh freshness.
    const stale = evaluatePaperTrigger(o, [at(600n, 1_100), unknown], fresh);
    assert.equal(stale.status === "undecided" && stale.reason, "stale-price");
  });

  test("unknown and unavailable entries are counted once a price was observed", () => {
    const o = order("sell", "stop");
    const unknown = { status: "unknown" } as const;
    const unavailable = { status: "unavailable", reason: "synthetic feed down" } as const;
    const coverageOf = (series: PaperPriceObservation[], policy = fresh) => {
      const result = evaluatePaperTrigger(o, series, policy);
      assert.ok(result.status === "waiting" || (result.status === "undecided" && result.reason === "stale-price"));
      return [result.reason, result.unknownEntries, result.unavailableEntries, result.missingSinceLastObservation];
    };
    assert.deepEqual(coverageOf([at(520n, 1_200), unavailable, at(520n, 1_900), unknown]), ["not-crossed", 1, 1, 1]);
    assert.deepEqual(coverageOf([at(520n, 1_200), at(520n, 1_900), unknown, unknown]), ["not-crossed", 2, 0, 2]);
    assert.deepEqual(coverageOf([unknown, at(520n, 1_900)]), ["not-crossed", 1, 0, 0]);
    assert.deepEqual(coverageOf([at(520n, 1_200), at(520n, 1_900)]), ["not-crossed", 0, 0, 0]);
    // Entries before an observation from before creation predate the order.
    assert.deepEqual(coverageOf([unknown, at(520n, CREATED - 1), unavailable, at(520n, 1_900)]), ["not-crossed", 0, 1, 0]);
    assert.deepEqual(coverageOf([at(520n, 1_200), unavailable], { atMs: 2_000, maxObservationAgeMs: 100 }),
      ["stale-price", 0, 1, 1]);
  });

  test("bad, foreign, unordered or future observations refuse the whole series", () => {
    const o = order("sell", "stop");
    const refusal = (series: unknown[], policy = fresh) => {
      const result = evaluatePaperTrigger(o, series as PaperPriceObservation[], policy);
      assert.equal(result.status, "refused");
      return [result.reason, result.position];
    };
    const good = at(520n, 1_200);
    const point = good.status === "observed" ? good.value : assert.fail();
    assert.deepEqual(refusal([good, { status: "observed", value: { ...point, baseAssetId: "other" } }]), ["asset-mismatch", 1]);
    assert.deepEqual(refusal([good, at(510n, 1_200)]), ["not-ascending", 1]);
    assert.deepEqual(refusal([at(510n, 1_300), good]), ["not-ascending", 1]);
    assert.deepEqual(refusal([good, at(510n, 2_001)]), ["future-observation", 1]);
    for (const bad of [
      null, { status: "observed" }, { status: "live", value: point }, { status: "unavailable", reason: " " },
      { status: "observed", value: { ...point, baseUnits: 0n } },
      { status: "observed", value: { ...point, quoteUnits: 0n } },
      { status: "observed", value: { ...point, quoteUnits: 500 } },
      { status: "observed", value: { ...point, observedAtMs: 1.5 } },
      { status: "observed", value: { ...point, source: "" } },
    ]) {
      assert.deepEqual(refusal([bad]), ["invalid-observation", 0]);
    }
    // A bad entry after a crossing still refuses: the answer does not depend on its position.
    assert.deepEqual(refusal([at(400n, 1_200), null]), ["invalid-observation", 1]);
  });

  test("rounding goes against the user; zero-cent sells are rejected", () => {
    const odd = at(16n, 1_500, 3n); // 5.333... cents per unit
    assert.equal(triggered(evaluatePaperTrigger(order("buy", "stop"), [odd], fresh)).fill.quoteUnits, 5334n);
    assert.equal(triggered(evaluatePaperTrigger(order("sell", "limit"), [odd], fresh)).fill.quoteUnits, 5333n);
    const tiny = order("sell", "stop", { baseUnits: 1n, trigger: { kind: "stop", quoteUnits: 1n } });
    const result = evaluatePaperTrigger(tiny, [at(1n, 1_500, 1000n)], fresh);
    assert.equal(result.status, "rejected");
    assert.equal(result.reason, "rounds-to-zero");
  });

  test("receipt is simulated, zero Bark fee, costs not modelled, deterministic", () => {
    const o = order("sell", "limit");
    const series = [at(520n, 1_500)];
    const result = evaluatePaperTrigger(o, series, fresh);
    const receipt = triggered(result);
    assert.equal(PAPER_TRIGGER_BARK_FEE_BPS, 0);
    assert.equal(receipt.barkFeeBps, 0);
    assert.equal(receipt.otherCosts, "not-modelled");
    assert.equal(result.mode, "paper");
    assert.equal(receipt.fill.mode, "paper");
    assert.deepEqual(receipt.disclosure, referenceDisclosure(SEED));
    assert.equal(receipt.disclosure.simulated, true);
    assert.deepEqual(result, evaluatePaperTrigger(o, series, fresh));
    assert.notEqual(receipt.observation, series[0]!.status === "observed" ? series[0]!.value : null);
  });

  test("invalid orders and policies throw", () => {
    const o = order("buy", "limit");
    const bad: unknown[] = [
      { ...o, trigger: { kind: "trailing", quoteUnits: 5000n } },
      { ...o, trigger: { kind: "limit", quoteUnits: 0n } },
      { ...o, trigger: { kind: "limit", quoteUnits: 5000 } },
      { ...o, trigger: undefined },
      { ...o, mode: "live" },
      { ...o, disclosure: { ...referenceDisclosure(SEED), seed: SEED + 1 } },
      { ...o, baseUnits: 0n },
    ];
    for (const value of bad) {
      assert.throws(() => evaluatePaperTrigger(value as PaperTriggerOrder, [], fresh), TypeError);
    }
    for (const policy of [
      { atMs: CREATED - 1, maxObservationAgeMs: 500 },
      { atMs: 2_000, maxObservationAgeMs: 0 },
      { atMs: 2_000, maxObservationAgeMs: 1.5 },
      { atMs: -1, maxObservationAgeMs: 500 },
    ]) {
      assert.throws(() => evaluatePaperTrigger(o, [], policy), TypeError);
    }
    assert.throws(() => evaluatePaperTrigger(o, "prices" as never, fresh), TypeError);
  });

  test("sweep: fires exactly at the first crossing of a seeded walk", () => {
    let x = 0x2545f491;
    const next = () => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return (x >>> 0) % 41; };
    for (let run = 0; run < 200; run += 1) {
      for (const [side, kind] of [["buy", "limit"], ["sell", "limit"], ["buy", "stop"], ["sell", "stop"]] as const) {
        const prices: bigint[] = [];
        let p = 500n;
        for (let i = 0; i < 12; i += 1) { p += BigInt(next() - 20); if (p < 1n) p = 1n; prices.push(p); }
        const series = prices.map((q, i) => at(q, 1_100 + i * 50));
        const upward = (side === "buy") === (kind === "stop");
        const first = prices.findIndex(q => (upward ? q >= 500n : q <= 500n));
        const result = evaluatePaperTrigger(order(side, kind), series, fresh);
        if (first < 0) {
          assert.equal(result.status, "waiting");
        } else {
          const receipt = triggered(result);
          assert.equal(receipt.observation.observedAtMs, 1_100 + first * 50);
          assert.equal(receipt.fill.quoteUnits, prices[first]! * 10n);
        }
      }
    }
  });

  test("module imports nothing from execution, txbuilder or wallet packages", () => {
    const source = readFileSync(fileURLToPath(new URL("../../src/trigger-orders.ts", import.meta.url)), "utf8");
    const specifiers = [...source.matchAll(/\b(?:from|import)\s*\(?\s*["']([^"']+)["']/gu)].map(m => m[1]);
    assert.deepEqual(specifiers.sort(), ["./types.js", "./validation.js"]);
    // Runtime imports of the compiled module, followed through local files.
    const seen: string[] = [];
    const external: string[] = [];
    const walk = (url: URL) => {
      if (seen.includes(url.href)) return;
      seen.push(url.href);
      for (const m of readFileSync(fileURLToPath(url), "utf8").matchAll(/\b(?:from|import)\s*\(?\s*["']([^"']+)["']/gu)) {
        if (m[1]!.startsWith(".")) walk(new URL(m[1]!, url));
        else external.push(m[1]!);
      }
    };
    walk(new URL("../src/trigger-orders.js", import.meta.url));
    assert.ok(seen.length >= 2);
    assert.equal(external.filter(name => !name.startsWith("node:")).length, 0, external.join(", "));
    assert.equal(/execution|txbuilder|wallet/u.test(external.join(" ")), false);
  });
});

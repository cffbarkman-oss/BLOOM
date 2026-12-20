import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import fc from "fast-check";
import { FrontierPendingError } from "@bark/frontier";
import {
  CalibratedSimulator, loadPaperConfig, paperRank, PaperConfigError, parsePaperConfig,
  PAPER_QUOTE_ASSET, ReferenceSimulator, referenceDisclosure, UnassignedLeaderboard,
  type PaperAccount, type PaperObservation, type PaperOrder, type PaperQuoteInput, type PaperResult,
} from "../src/index.js";
import { checkAccount, checkContext, checkOrder, nonempty, validId, validTime } from "../src/validation.js";
import { rankFixture } from "./fixtures/rank.synthetic.js";
import { simulationOrder, simulationQuote } from "./fixtures/simulator.synthetic.js";

const fixture = {
  synthetic: true, longText: "x".repeat(32_768),
  // These are distinct spellings, not identity aliases.
  paperLike: "pаper", // Cyrillic a
  rankLike: "rоokie", // Cyrillic o
} as const;
const seeds = fc.integer({ min: 0, max: 0xffff_ffff });
const times = fc.integer({ min: 0, max: Number.MAX_SAFE_INTEGER });
const positive = fc.bigInt({ min: 1n, max: 2n ** 120n });
const labels = fc.stringMatching(/^[a-z][a-z-]{0,19}$/)
  .filter(name => name !== "rookie" && name !== "diamond");
const suffix = fc.string({ minLength: 1, maxLength: 48 }).filter(value => value.length > 0 && value === value.trim());
const unknownValue = { status: "unknown" } as const;
const rank = (name: string) => ({ name, threshold: { status: "unknown" } });

function accountFor(seed: number, tail = "synthetic"): PaperAccount {
  return {
    id: `paper:account:${tail}`, mode: "paper", creatorId: "synthetic-creator",
    openedAtMs: 0, resetFrom: null, quoteAsset: PAPER_QUOTE_ASSET, disclosure: referenceDisclosure(seed),
  };
}

function assertReference(value: PaperResult, seed: number): void {
  assert.equal(value.mode, "paper");
  assert.equal(value.disclosure.model, "reference-naive");
  assert.equal(value.disclosure.verification, "not-verified");
  assert.equal(value.disclosure.simulated, true);
  assert.deepEqual(value.disclosure, referenceDisclosure(seed));
}

test("paper config: exact units, provisional labels, detached data", () => {
  fc.assert(fc.property(positive, fc.uniqueArray(labels, { maxLength: 8 }), (units, names) => {
    const input = {
      ...rankFixture.config, foundingAllocationUnits: units.toString(),
      rankQualificationMethod: { status: "unknown" },
      rankThresholds: ["rookie", ...names, "diamond"].map(rank),
    };
    const parsed = parsePaperConfig(input);
    assert.equal(parsed.foundingAllocationUnits, units);
    assert.deepEqual(parsed.rankThresholds.map(r => r.name), ["rookie", ...names, "diamond"]);
    assert.deepEqual(parsed.rankQualificationMethod, unknownValue);
    assert.ok(Object.isFrozen(parsed) && Object.isFrozen(parsed.rankThresholds));
    assert.ok(Object.isFrozen(parsed.rankQualificationMethod));
    for (const item of parsed.rankThresholds) {
      assert.deepEqual(item.threshold, unknownValue);
      assert.ok(Object.isFrozen(item) && Object.isFrozen(item.threshold));
    }
    input.rankThresholds[0]!.name = "synthetic-changed";
    input.rankThresholds[0]!.threshold.status = "unavailable";
    input.rankQualificationMethod.status = "unavailable";
    assert.equal(parsed.rankThresholds[0]!.name, "rookie");
    assert.deepEqual(parsed.rankThresholds[0]!.threshold, unknownValue);
    assert.deepEqual(parsed.rankQualificationMethod, unknownValue);
  }), { seed: 52001, numRuns: 200 });
});

test("paper config rejects malformed base-unit strings rather than rounding or guessing", () => {
  fc.assert(fc.property(positive, units => {
    const raw = units.toString();
    for (const value of [
      "0", "", "+".concat(raw), "-".concat(raw), "0".concat(raw), raw.concat(".0"),
      raw.concat("e0"), raw.concat("\n"), raw.concat(" "), "１".concat(raw), units, Number(raw),
    ]) {
      assert.throws(() => parsePaperConfig({ ...rankFixture.config, foundingAllocationUnits: value }), PaperConfigError);
    }
  }), { seed: 52002, numRuns: 200 });
});

test("paper rank config rejects invalid boundaries, duplicate labels and non-unknown policy states", () => {
  fc.assert(fc.property(labels, label => {
    const { config } = rankFixture;
    const valid = [rank("rookie"), rank(label), rank("diamond")];
    for (const rankThresholds of [
      [rank("rookie"), rank(label), rank(label), rank("diamond")],
      [rank(label), rank("diamond")], [rank("rookie"), rank(label)],
      [rank("rookie"), rank(label.toUpperCase()), rank("diamond")],
      [rank(fixture.rankLike), rank("diamond")],
      [null, rank("diamond")],
      [rank("rookie"), { name: label, threshold: { status: "unknown", value: 0 } }, rank("diamond")],
      [rank("rookie"), { name: label, threshold: { status: "observed" } }, rank("diamond")],
      [rank("rookie"), { name: label, threshold: { status: "unknown" }, other: true }, rank("diamond")],
      [rank("rookie"), , rank("diamond")],
      [],
    ]) assert.throws(() => parsePaperConfig({ ...config, rankThresholds }), PaperConfigError);
    assert.throws(() => parsePaperConfig({ ...config, rankThresholds: valid, rankQualificationMethod: { status: "unavailable" } }), PaperConfigError);
  }), { seed: 52003, numRuns: 200 });
});

test("paper config loader: damaged files and unchanged bytes", () => {
  const dir = mkdtempSync(join(tmpdir(), "bark-paper-config-"));
  try {
    const path = join(dir, "config.synthetic.json");
    fc.assert(fc.property(fc.nat(), size => {
      // A synthetic wrapper with missing delimiters is never a configuration.
      const damaged = JSON.stringify({ synthetic: true, description: "synthetic fixture", size }).slice(0, -1);
      writeFileSync(path, damaged);
      assert.throws(() => loadPaperConfig(path), PaperConfigError);
      assert.equal(readFileSync(path, "utf8"), damaged);
    }), { seed: 52004, numRuns: 200 });
    for (const damaged of ["", "{", "[]", "null", fixture.longText]) {
      writeFileSync(path, damaged);
      assert.throws(() => loadPaperConfig(path), PaperConfigError);
      assert.equal(readFileSync(path, "utf8"), damaged);
    }
    assert.throws(() => loadPaperConfig(join(dir, "absent.synthetic.json")), PaperConfigError);
    assert.equal(loadPaperConfig().quoteAsset, PAPER_QUOTE_ASSET);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("paper config loader rejects repeated JSON members and malformed UTF-8", () => {
  const dir = mkdtempSync(join(tmpdir(), "bark-paper-members-"));
  try {
    const path = join(dir, "config.synthetic.json");
    const config = JSON.stringify(rankFixture.config);
    // A config file has the exact closed embedded schema of the synthetic
    // rank fixture. Identical property names in separate objects are valid.
    writeFileSync(path, config);
    assert.deepEqual(loadPaperConfig(path), parsePaperConfig(rankFixture.config));
    for (const duplicate of [
      config.replace('"quoteAsset":', '"quoteAsset":"paper-usd-cent","quoteAsset":'),
      config.replace('"status":"unknown"', '"status":"unknown","status":"unknown"'),
    ]) {
      writeFileSync(path, duplicate);
      assert.throws(() => loadPaperConfig(path), PaperConfigError);
      assert.equal(readFileSync(path, "utf8"), duplicate);
    }
    const damaged = Buffer.concat([Buffer.from('{"synthetic":"'), Buffer.from([0xc3]), Buffer.from('"}')]);
    writeFileSync(path, damaged);
    assert.throws(() => loadPaperConfig(path), error => {
      assert.ok(error instanceof PaperConfigError);
      assert.ok(error.cause instanceof TypeError);
      return true;
    });
    assert.deepEqual(readFileSync(path), damaged);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("paper primitive validators distinguish exact namespaces, text and typed safe timestamps", () => {
  fc.assert(fc.property(suffix, times, (id, time) => {
    assert.equal(nonempty(id), true);
    assert.equal(validId(`paper:order:${id}`, "paper:order:"), true);
    assert.equal(validId(`${fixture.paperLike}:order:${id}`, "paper:order:"), false);
    assert.equal(validId(`live:order:${id}`, "paper:order:"), false);
    assert.equal(validTime(time), true);
    assert.equal(validTime(time.toString()), false);
    for (const value of ["", " ", "\n\t", "\u00a0", null, {}, 0]) {
      assert.equal(nonempty(value), false);
      assert.equal(validId(value, "paper:order:"), false);
    }
    for (const value of [-1, 1.5, NaN, Infinity, -Infinity, Number.MAX_SAFE_INTEGER + 1, 0n, null]) {
      assert.equal(validTime(value), false);
    }
    assert.equal(validId("paper:order:\u00a0", "paper:order:"), false);
  }), { seed: 52005, numRuns: 200 });
  // No arbitrary cap is imposed on otherwise-valid opaque identifiers.
  assert.equal(validId(`paper:order:${fixture.longText}`, "paper:order:"), true);
});

test("paper simulation disclosure is deterministic, deeply frozen and explicitly unverified for all generated seeds", () => {
  fc.assert(fc.property(seeds, seed => {
    const disclosure = referenceDisclosure(seed);
    assertReference({ mode: "paper", disclosure }, seed);
    assert.equal(disclosure.seed, seed);
    assert.equal(disclosure.latencyModel.kind, "seeded-fixed");
    assert.equal(disclosure.latencyModel.delayMs, 100 + seed % 101);
    assert.equal(disclosure.impactModel, "quote-only-no-additional-impact");
    assert.ok(Object.isFrozen(disclosure) && Object.isFrozen(disclosure.latencyModel));
    assert.throws(() => referenceDisclosure(seed + 0x1_0000_0000), RangeError);
  }), { seed: 52006, numRuns: 200 });
  for (const seed of [-1, NaN, Infinity, 1.25, "42"]) assert.throws(() => referenceDisclosure(seed as number), RangeError);
});

test("paper context and account validators require canonical labels and paper identities", () => {
  fc.assert(fc.property(seeds, suffix, times, (seed, id, time) => {
    const account: PaperAccount = { ...accountFor(seed, id), openedAtMs: time };
    assert.deepEqual(checkContext(account), account.disclosure);
    assert.deepEqual(checkContext(account, seed), account.disclosure);
    assert.deepEqual(checkAccount(account), account.disclosure);
    assert.deepEqual(checkAccount({ ...account, resetFrom: "paper:account:previous" }), account.disclosure);
    for (const bad of [
      { ...account, mode: "live" },
      { ...account, mode: "demo" },
      { ...account, mode: "event" },
      { ...account, disclosure: null },
      { ...account, disclosure: { ...account.disclosure, model: "calibrated" } },
      { ...account, disclosure: { ...account.disclosure, verification: "verified" } },
      { ...account, disclosure: { ...account.disclosure, statement: "" } },
      null,
    ]) assert.throws(() => checkContext(bad as PaperResult), TypeError);
    assert.throws(() => checkContext(account, seed === 0 ? 1 : seed - 1), TypeError);
    for (const bad of [
      { ...account, id: `${fixture.paperLike}:account:${id}` },
      { ...account, creatorId: " " },
      { ...account, quoteAsset: "USD" },
      { ...account, openedAtMs: -1 },
      { ...account, resetFrom: "live:account:previous" },
    ]) assert.throws(() => checkAccount(bad as PaperAccount), TypeError);
  }), { seed: 52007, numRuns: 200 });
});

test("paper order validation: identity and units", () => {
  fc.assert(fc.property(seeds, positive, suffix, times, (seed, units, id, time) => {
    const order: PaperOrder = {
      ...simulationOrder(seed), baseUnits: units, createdAtMs: time,
      id: `paper:order:${id}`,
    };
    assert.doesNotThrow(() => checkOrder(order, seed));
    const simulator = new ReferenceSimulator(seed);
    for (const bad of [
      { ...order, id: "live:order:synthetic" },
      { ...order, accountId: "demo:account:synthetic" },
      { ...order, baseAssetId: "" },
      { ...order, baseAssetId: PAPER_QUOTE_ASSET },
      { ...order, side: "unknown" },
      { ...order, baseUnits: 1 },
      { ...order, baseUnits: 0n },
      { ...order, quoteRequestId: "  " },
      { ...order, createdAtMs: Number.MAX_SAFE_INTEGER + 1 },
    ]) {
      assert.throws(() => checkOrder(bad as PaperOrder, seed), TypeError);
      assert.throws(() => simulator.simulate(bad as PaperOrder, unknownValue), TypeError);
    }
  }), { seed: 52008, numRuns: 200 });
});

test("reference simulator copies supplied fictional facts with deterministic disclosed timestamps and no live result", () => {
  fc.assert(fc.property(
    seeds, fc.constantFrom("buy" as const, "sell" as const), positive, positive,
    fc.nat({ max: 10_000_000 }), fc.nat({ max: 10_000_000 }),
    (seed, side, baseUnits, quoteUnits, orderTime, quoteTime) => {
      const order: PaperOrder = { ...simulationOrder(seed, side), baseUnits, createdAtMs: orderTime };
      const quote = { status: "observed", value: { ...simulationQuote(order, quoteUnits), quotedAtMs: quoteTime } } as const;
      const simulator = new ReferenceSimulator(seed);
      const result = simulator.simulate(order, quote);
      assert.equal(result.status, "filled");
      assertReference(result, seed);
      assertReference(result.fill, seed);
      assert.equal(result.fill.side, side);
      assert.equal(result.fill.baseUnits, baseUnits);
      assert.equal(result.fill.quoteUnits, quoteUnits);
      assert.deepEqual(result.fill.accountId, order.accountId);
      assert.deepEqual(result.fill.orderId, order.id);
      assert.equal(result.fill.filledAtMs, Math.max(orderTime, quoteTime) + result.disclosure.latencyModel.delayMs);
      assert.deepEqual(new ReferenceSimulator(seed).simulate(order, quote), result);
      assert.deepEqual(simulator.simulate(order, quote), result);
    },
  ), { seed: 52009, numRuns: 200 });
});

test("reference simulator retains distinct missing-quote states and declines invalid quote shapes", () => {
  fc.assert(fc.property(seeds, suffix, (seed, reason) => {
    const order = simulationOrder(seed);
    const quote = simulationQuote(order);
    const simulator = new ReferenceSimulator(seed);
    const inputs: readonly [unknown, string][] = [
      [null, "unknown-quote"], [unknownValue, "unknown-quote"],
      [{ status: "unavailable", reason }, "unavailable-quote"],
      [{ status: "observed", value: null }, "invalid-quote"],
      [{ status: "pending" }, "invalid-quote"],
      [{ status: "observed", value: { ...quote, mode: "live" } }, "quote-mismatch"],
      [{ status: "observed", value: { ...quote, baseAssetId: "other-asset" } }, "quote-mismatch"],
      [{ status: "observed", value: { ...quote, allInQuoteUnits: 0n } }, "invalid-quote"],
      [{ status: "observed", value: { ...quote, allInQuoteUnits: 123 } }, "invalid-quote"],
      [{ status: "observed", value: { ...quote, quotedAtMs: -1 } }, "invalid-quote"],
      [{ status: "observed", value: { ...quote, quotedAtMs: Number.MAX_SAFE_INTEGER } }, "invalid-quote"],
    ];
    for (const [input, expected] of inputs) {
      const result = simulator.simulate(order, input as PaperQuoteInput);
      assert.equal(result.status, "rejected");
      assert.equal(result.reason, expected);
      assert.equal("fill" in result, false);
      assertReference(result, seed);
    }
  }), { seed: 52010, numRuns: 200 });
});

test("calibrated simulator never reads its source or returns a result in any quote state", () => {
  fc.assert(fc.property(seeds, seed => {
    let calls = 0;
    const simulator = new CalibratedSimulator({
      describe: () => {
        ++calls;
        return { status: "unknown" };
      },
    });
    const order = simulationOrder(seed);
    const inputs: readonly PaperQuoteInput[] = [
      unknownValue,
      { status: "unavailable", reason: "synthetic source not available" },
      { status: "observed", value: simulationQuote(order) },
    ];
    for (const input of inputs) assert.throws(() => simulator.simulate(order, input), error => {
      assert.ok(error instanceof FrontierPendingError);
      assert.equal(error.item, "F15");
      assert.equal(error.question, "Q09");
      assert.equal(error.site, "@bark/paper.CalibratedSimulator.simulate");
      return true;
    });
    assert.equal(calls, 0);
  }), { seed: 52011, numRuns: 200 });
});

test("paper ranks and leaderboard: disclosed and undecided", () => {
  fc.assert(fc.property(seeds, positive, suffix, (seed, volume, reason) => {
    const account = accountFor(seed);
    const observations: PaperObservation<bigint>[] = [
      { status: "observed", value: volume }, { status: "observed", value: 0n },
      { status: "unavailable", reason }, unknownValue,
    ];
    for (const input of observations) {
      const result = paperRank(account, input);
      assertReference(result, seed);
      assert.deepEqual(result.paperVolume, input);
      assert.notEqual(result.paperVolume, input);
      assert.deepEqual(result.rank, unknownValue);
      assert.deepEqual(result.qualificationMethod, unknownValue);
      assert.ok(result.thresholds.every(tier => tier.threshold.status === "unknown"));
      assert.deepEqual(result.liveEligibility, { rewards: "ineligible", cashback: "ineligible", referralIncome: "ineligible" });
    }
    const leaderboard = new UnassignedLeaderboard().list(account);
    assertReference(leaderboard, seed);
    assert.equal(leaderboard.status, "unassigned");
    assert.equal(leaderboard.reason, "owner-decision");
    assert.deepEqual(leaderboard.rows, []);
    for (const bad of [
      { status: "observed", value: -volume },
      { status: "observed", value: 1 },
      { status: "unavailable", reason: " " },
      { status: "pending" },
    ]) assert.throws(() => paperRank(account, bad as PaperObservation<bigint>), TypeError);
    for (const mode of ["live", "demo", "event"]) {
      const bad = { ...account, mode } as PaperAccount;
      assert.throws(() => paperRank(bad, unknownValue), TypeError);
      assert.throws(() => new UnassignedLeaderboard().list(bad), TypeError);
    }
  }), { seed: 52012, numRuns: 200 });
});

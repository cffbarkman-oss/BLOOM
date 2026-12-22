import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";
import {
  PaperLedger, paperRank, UnassignedLeaderboard, type PaperAccount, type PaperObservation,
} from "../src/index.js";
import { ledgerFixture } from "./fixtures/ledger.synthetic.js";

const ineligible = { rewards: "ineligible", cashback: "ineligible", referralIncome: "ineligible" } as const;
const refusal = { name: "TypeError", message: "Invalid paper volume observation" } as const;

function openAccount(): PaperAccount {
  return new PaperLedger(ledgerFixture.seed).createAccount(ledgerFixture.creatorId, ledgerFixture.openedAtMs);
}

const rankOf = (input: unknown) => paperRank(openAccount(), input as PaperObservation<bigint>);

/** Each shape would be a valid observation if only its fields were inspected. */
function disguised(fields: Record<string, unknown>): [string, unknown][] {
  class Forged {
    constructor() { Object.assign(this, fields); }
  }
  return [
    ["array", Object.assign([], fields)],
    ["array with the object prototype", Object.setPrototypeOf(Object.assign([], fields), Object.prototype)],
    ["function", Object.assign(() => undefined, fields)],
    ["class instance", new Forged()],
    ["inherited fields", Object.create(fields)],
    ["boxed string", Object.assign(new String("x"), fields)],
    ["date", Object.assign(new Date(0), fields)],
    ["map", Object.assign(new Map(), fields)],
  ];
}

test("primitive and array paper volumes are refused", () => {
  for (const input of ["", "bad", "unknown", 0, 1, NaN, true, false, 5n, Symbol("unknown"), [], ["unknown"]]) {
    assert.throws(() => rankOf(input), refusal, String(typeof input));
  }
});

test("non-plain objects are refused for every observation status", () => {
  for (const fields of [
    { status: "unknown" }, { status: "observed", value: 1n }, { status: "unavailable", reason: "gap" },
  ]) {
    for (const [label, input] of disguised(fields)) {
      assert.throws(() => rankOf(input), refusal, `${label}: ${fields.status}`);
    }
  }
});

test("malformed plain observations are refused", () => {
  for (const input of [
    {}, { status: "pending" }, { status: "Unknown" }, { status: ["unknown"] },
    { status: "observed" }, { status: "observed", value: -1n }, { status: "observed", value: -(1n << 128n) },
    { status: "observed", value: 0 }, { status: "observed", value: "1" }, { status: "observed", value: Object(1n) },
    { status: "unavailable" }, { status: "unavailable", reason: "" }, { status: "unavailable", reason: " \t\r\n" },
    { status: "unavailable", reason: "\u00a0\u2028\ufeff" }, { status: "unavailable", reason: 1 },
    { status: "unavailable", reason: new String("gap") },
  ]) assert.throws(() => rankOf(input), refusal);
});

test("valid observations are copied exactly, including null-prototype records", () => {
  const inputs: PaperObservation<bigint>[] = [
    { status: "unknown" }, { status: "observed", value: 0n }, { status: "observed", value: 1n << 200n },
    { status: "unavailable", reason: "  history incomplete  " },
  ];
  for (const input of inputs) {
    for (const supplied of [input, Object.assign(Object.create(null), input) as PaperObservation<bigint>]) {
      const result = rankOf(supplied);
      assert.deepEqual(result.paperVolume, input);
      assert.notEqual(result.paperVolume, supplied);
    }
  }
});

test("an omitted paper volume stays unknown", () => {
  for (const input of [null, undefined]) assert.deepEqual(rankOf(input).paperVolume, { status: "unknown" });
});

test("accessor fields are read once, so the checked value is the returned value", () => {
  const shifting = (status: string, key: string, first: unknown, later: unknown) => {
    const reads = { status: 0, field: 0 };
    const input = {
      get status() { return reads.status++ === 0 ? status : "forged"; },
      get [key]() { return reads.field++ === 0 ? first : later; },
    };
    return { input, reads };
  };
  const observed = shifting("observed", "value", 7n, -7n);
  assert.deepEqual(rankOf(observed.input).paperVolume, { status: "observed", value: 7n });
  assert.deepEqual(observed.reads, { status: 1, field: 1 });
  const unavailable = shifting("unavailable", "reason", "gap", " ");
  assert.deepEqual(rankOf(unavailable.input).paperVolume, { status: "unavailable", reason: "gap" });
  assert.deepEqual(unavailable.reads, { status: 1, field: 1 });
});

test("no supplied field or earlier mutation can change live eligibility", () => {
  const forged = { status: "observed", value: 1n << 100n, liveEligibility: { rewards: "eligible" }, rank: "diamond" };
  const first = rankOf(forged);
  assert.deepEqual(first.paperVolume, { status: "observed", value: 1n << 100n });
  assert.deepEqual(first.rank, { status: "unknown" });
  assert.deepEqual(first.liveEligibility, ineligible);
  Object.assign(first.liveEligibility, { rewards: "eligible", cashback: "eligible", referralIncome: "eligible" });
  assert.deepEqual(rankOf(forged).liveEligibility, ineligible);
});

test("any input is either refused or ranked as ineligible", () => {
  const account = openAccount();
  const field = fc.oneof(fc.anything(), fc.bigInt(), fc.string());
  const status = fc.oneof(fc.constantFrom("observed", "unknown", "unavailable"), fc.anything());
  const input = fc.oneof(fc.anything(), fc.record({ status, value: field, reason: field }, { requiredKeys: [] }));
  fc.assert(fc.property(input, (supplied) => {
    let result;
    try {
      result = paperRank(account, supplied as PaperObservation<bigint>);
    } catch (error) {
      assert.ok(error instanceof TypeError);
      return;
    }
    const volume = result.paperVolume;
    if (volume.status === "observed") assert.ok(typeof volume.value === "bigint" && volume.value >= 0n);
    else if (volume.status === "unavailable") assert.ok(volume.reason.trim().length > 0);
    else assert.deepEqual(volume, { status: "unknown" });
    assert.deepEqual(result.liveEligibility, ineligible);
    assert.deepEqual(result.rank, { status: "unknown" });
  }), { seed: 52013, numRuns: 500 });
});

test("the leaderboard stays unassigned and empty after ranking", () => {
  const account = openAccount();
  paperRank(account, { status: "observed", value: 1n << 100n });
  const result = new UnassignedLeaderboard().list(account);
  assert.equal(result.status, "unassigned");
  assert.equal(result.reason, "owner-decision");
  assert.deepEqual(result.rows, []);
});

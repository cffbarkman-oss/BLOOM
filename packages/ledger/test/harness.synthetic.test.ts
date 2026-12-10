import assert from "node:assert/strict";
import test from "node:test";
import { accrue } from "../src/stubs.js";
import { runLedgerProperties } from "../src/harness.js";
import type { LedgerObservation, LedgerPropertyImplementation, LedgerScenario } from "../src/harness.js";
import type { FundClass } from "../src/types.js";
import { syntheticJournal, syntheticPeriod } from "./fixtures/records.synthetic.js";

const seed = 20261204;
type Alter = (observation: LedgerObservation, stage: number, scenario: LedgerScenario) => LedgerObservation;

/** Literal observation script with three frames, not a ledger implementation.
 * It does not process accruals, allocate a split, authorize claims or perform a payment.
 */
function script(alter: Alter = observation => observation, trace: LedgerScenario[] = []): LedgerPropertyImplementation {
  return {
    open(scenario) {
      trace.push(scenario);
      const a = scenario.assets.find(asset => asset.assetId === scenario.claim.assetId)!;
      const b = scenario.assets.find(asset => asset.assetId !== scenario.claim.assetId)!;
      const large = scenario.size === "large";
      const amount = large ? 9007199254740993n : 1n;
      const exactA = { numerator: large ? 27021597764222980n : 5n, denominator: 3n };
      const exactB = { numerator: 3n, denominator: 7n };
      const zero = { numerator: 0n, denominator: 1n };
      const fundClasses: readonly FundClass[] = [
        "user-funds", "restricted-programme-funds", "beneficiary-liabilities", "bark-operating-money",
      ];
      const frame = (afterClaim: boolean): LedgerObservation => ({
        groups: [
          { id: "synthetic-income", postings: [
            { side: "debit", assetId: a.assetId, amount },
            { side: "credit", assetId: a.assetId, amount },
            { side: "debit", assetId: b.assetId, amount: 1n },
            { side: "credit", assetId: b.assetId, amount: 1n },
          ] },
          ...(afterClaim ? [{ id: "synthetic-payment", postings: [
            { side: "debit" as const, assetId: a.assetId, amount },
            { side: "credit" as const, assetId: a.assetId, amount },
          ] }] : []),
        ],
        balances: [a, b].flatMap(asset => fundClasses.map(fundClass => ({
          assetId: asset.assetId, fundClass, available: fundClass === "beneficiary-liabilities" &&
            asset.assetId === a.assetId && !afterClaim ? amount : 1n, reserved: 0n,
        }))),
        entitlements: [
          { assetId: a.assetId, carry: afterClaim ? { numerator: large ? 1n : 2n, denominator: 3n } : exactA,
            paid: afterClaim ? amount : 0n },
          { assetId: b.assetId, carry: exactB, paid: 0n },
        ],
        splits: [
          { assetId: a.assetId, allocations: [{ source: "creator-share", amount: exactA }], pending: zero },
          { assetId: b.assetId, allocations: [], pending: exactB },
        ],
        payments: afterClaim ? [{
          claimKey: scenario.claim.key, effectId: "synthetic-effect", assetId: a.assetId, amount,
        }] : [],
      });
      let stage = 0;
      return {
        apply(event) {
          const index = stage++;
          assert.equal(event.kind, index === 0 ? "accrue" : "claim");
          if (event.kind === "claim") assert.deepEqual(event.claim, scenario.claim);
          return alter(frame(index !== 0), index, scenario);
        },
      };
    },
  };
}

function detects(property: string, alter: Alter): void {
  assert.throws(() => runLedgerProperties(script(alter), seed), error => {
    assert.ok(error instanceof Error);
    assert.match(error.message, /seed: 20261204/);
    assert.ok(error.cause instanceof Error);
    assert.ok(error.cause.message.includes("ledger property [" + property + "]"), error.cause.message);
    return true;
  });
}

test("ledger harness accepts explicit scripted observations and generates deterministic two-asset cases", () => {
  const first: LedgerScenario[] = [];
  const second: LedgerScenario[] = [];
  const third: LedgerScenario[] = [];
  runLedgerProperties(script(undefined, first), seed);
  runLedgerProperties(script(undefined, second), seed);
  runLedgerProperties(script(undefined, third), seed + 1);
  assert.deepEqual(first, second);
  assert.notDeepEqual(first, third);
  assert.ok(first.some(scenario => scenario.claim.amount > BigInt(Number.MAX_SAFE_INTEGER)));
  assert.ok(first.some(scenario => scenario.claim.amount === 1n));
  assert.ok(first.every(scenario => scenario.synthetic && scenario.assets.length === 2));
});

test("ledger harness detects a debit and credit shifted between assets even when overall totals balance", () => {
  detects("conservation", observation => {
    const [group, ...rest] = observation.groups;
    const [debit, credit, otherDebit, otherCredit] = group.postings;
    return { ...observation, groups: [{
      ...group, postings: [debit, { ...credit, assetId: otherCredit.assetId }, otherDebit, otherCredit],
    }, ...rest] };
  });
});

test("ledger harness detects a negative class even when another class has positive backing", () => {
  detects("nonnegative-class", observation => ({
    ...observation, balances: observation.balances.map((row, i) => i === 0 ? { ...row, reserved: -1n } : row),
  }));
});

test("ledger harness detects discarded fractional carry after the first payment", () => {
  detects("exact-carry", (observation, stage) => stage !== 1 ? observation : ({
    ...observation, entitlements: observation.entitlements.map((row, i) => i === 0 ?
      { ...row, carry: { numerator: 0n, denominator: 1n } } : row),
  }));
});

test("ledger harness detects a second actual payment on identical claim replay", () => {
  detects("claim-replay", (observation, stage) => stage !== 2 ? observation : ({
    ...observation, payments: [...observation.payments, { ...observation.payments[0], effectId: "second-effect" }],
  }));
});

test("ledger harness detects a creator split inflated by an unrelated fee", () => {
  detects("creator-share", (observation, _stage, scenario) => ({
    ...observation, splits: observation.splits.map(row => ({
      ...row, allocations: [...row.allocations, {
        source: "creator-share", amount: {
          numerator: scenario.assets.find(asset => asset.assetId === row.assetId)!.serviceFee, denominator: 1n,
        },
      }],
    })),
  }));
});

test("ledger harness detects a split taken from another fund even when the split total is unchanged", () => {
  detects("creator-share", observation => ({
    ...observation, splits: observation.splits.map(row => ({
      ...row, allocations: row.allocations.map(allocation => ({ ...allocation, source: "restricted-fee" })),
    })),
  }));
});

test("ledger harness rejects omitted observations instead of treating them as zero", () => {
  detects("conservation", observation => ({ ...observation, groups: [] }));
  detects("nonnegative-class", observation => ({ ...observation, balances: observation.balances.slice(1) }));
  detects("exact-carry", observation => ({ ...observation, entitlements: observation.entitlements.slice(1) }));
  detects("creator-share", observation => ({ ...observation, splits: observation.splits.slice(1) }));
  detects("claim-replay", (observation, stage) => stage !== 1 ? observation : ({ ...observation, payments: [] }));
});

test("authoritative claims ledger satisfies the synthetic invariant harness", {
  todo: "TODO(frontier: F5): substitute the implemented offline ledger adapter (Q03)",
}, () => {
  runLedgerProperties({
    open() {
      // The real path still throws FrontierPendingError; no test double qualifies it.
      accrue(syntheticPeriod(), [syntheticJournal()]);
      throw new Error("real F5 observation adapter pending");
    },
  }, seed);
});

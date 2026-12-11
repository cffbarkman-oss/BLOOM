import assert from "node:assert/strict";
import test from "node:test";
import { evaluateF3OutcomeVector, f3OutcomeVectors } from "../src/f3-outcomes.synthetic.js";

// Literal expectations for §5a C. Do not use the oracle to calculate these.
const cell = (party: string, asset: string, amount: bigint) => ({ party, asset, amount });
const input = (gross: bigint, fee: bigint) => ({
  gross: [cell("payer-A", "X", gross)],
  principal: [cell("payer-A", "X", gross === 1000n ? 992n : 496n)],
  fee: { ...cell("payer-A", "X", fee), bearer: "payer" },
});
const receipt = (gross: bigint, withheld: bigint, net: bigint) => ({
  recipient: "recipient-R", asset: "Y", gross, withheld, net,
});
const gas = { ...cell("sponsor-B", "G", 10n), bearer: "payer" };
const outputFee = (amount: bigint) => ({ ...cell("recipient-R", "Y", amount), bearer: "proceeds" });
const reserve = cell("sponsor-B", "G", 30n);
const before = {
  id: "pre-dispatch", kind: "pre-dispatch-no-effect", debit: [], principal: [],
  receipts: [], expense: [], reserve: [],
};
const failure = {
  id: "failure", kind: "executed-failure", debit: [cell("sponsor-B", "G", 10n)],
  principal: [], receipts: [], expense: [gas], reserve: [],
};
const full = {
  id: "full-existing", kind: "full",
  debit: [...input(1000n, 8n).gross, cell("sponsor-B", "G", 10n)],
  principal: input(1000n, 8n).principal,
  receipts: [receipt(2000n, 5n, 1995n)],
  expense: [input(1000n, 8n).fee, outputFee(5n), gas], reserve: [],
};
const fullNew = {
  ...full, id: "full-new",
  debit: [cell("payer-A", "X", 1000n), cell("sponsor-B", "G", 40n)],
  reserve: [reserve],
};
const partial = {
  id: "partial-new", kind: "partial",
  debit: [cell("payer-A", "X", 500n), cell("sponsor-B", "G", 40n)],
  principal: input(500n, 4n).principal,
  receipts: [receipt(1000n, 3n, 997n)],
  expense: [input(500n, 4n).fee, outputFee(3n), gas], reserve: [reserve],
};
const caps = {
  status: "projected", branches: [before, failure, full, fullNew, partial],
  debit: [cell("payer-A", "X", 1000n), cell("sponsor-B", "G", 40n)],
  expense: [input(1000n, 8n).fee, outputFee(5n), gas],
  reserve: [reserve], incurredExpense: null,
};
const refused = (reason: string) => ({ status: "refused", reason });
const expected: Readonly<Record<string, unknown>> = {
  "f3.c.table": caps,
  "f3.c.pre-dispatch": {
    status: "projected", branches: [before], debit: [], expense: [], reserve: [], incurredExpense: null,
  },
  "f3.c.executed-failure": {
    status: "projected", branches: [failure], debit: failure.debit, expense: [gas], reserve: [], incurredExpense: null,
  },
  "f3.c.full-existing": {
    status: "projected", branches: [full], debit: full.debit, expense: full.expense, reserve: [], incurredExpense: null,
  },
  "f3.c.full-new": {
    status: "projected", branches: [fullNew], debit: fullNew.debit, expense: fullNew.expense, reserve: [reserve], incurredExpense: null,
  },
  "f3.c.partial-new": {
    status: "projected", branches: [partial], debit: partial.debit, expense: partial.expense, reserve: [reserve], incurredExpense: null,
  },
  "f3.c.partial-short": refused("recipient-minimum"),
  "f3.c.partial-unreviewed": refused("unreviewed-partial"),
  "f3.c.two-recipient-short": refused("recipient-minimum"),
  "f3.c.unknown-gas": refused("unknown-input"),
  "f3.c.unknown-minimum": refused("unknown-input"),
  "f3.c.overlap": refused("outcome-exclusivity"),
  "f3.c.recovery-change": refused("recovery-binding"),
  "f3.c.recovery-unknown": refused("recovery-binding"),
  "f3.c.effect-alias": refused("duplicate-effect"),
  "f3.c.negative-fee": refused("invalid-amount"),
  "f3.c.withholding-over-gross": refused("invalid-amount"),
};

for (const vector of f3OutcomeVectors) {
  test(`F3 Table C independent synthetic vector ${vector.id}`, () => {
    assert.equal(vector.synthetic, true);
    assert.ok(Object.hasOwn(expected, vector.id));
    assert.deepEqual(evaluateF3OutcomeVector(structuredClone(vector.input)), expected[vector.id]);
  });
}

test("F3 Table C fixed vector and literal expected IDs match", () => {
  assert.deepEqual(f3OutcomeVectors.map(v => v.id).sort(), Object.keys(expected).sort());
});

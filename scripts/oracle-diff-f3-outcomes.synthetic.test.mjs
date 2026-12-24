import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { mock, test } from "node:test";
import { evaluateF3OutcomeVector, f3OutcomeVectors } from "../docs/oracles/staged/dist/src/f3-outcomes.synthetic.js";
import { outcome as realOutcome } from "../packages/frontier-fees/dist/src/outcome.js";
import { evaluateImplementationOutcome as evaluate } from "./oracle-diff-f3-outcomes.mjs";
import { buildReport } from "./oracle-diff.mjs";

const max = (1n << 64n) - 1n;
const sheet = (...branches) => ({ synthetic: true, mutuallyExclusive: true, branches });
const receipt = (recipient, asset, gross, minimum, ...fees) => ({
  recipient, asset, gross: { id: `gross-${recipient}-${asset}`, amount: gross }, minimum,
  withheld: fees.map((amount, i) => ({ id: `fee-${recipient}-${asset}-${i}`, amount })),
});
const full = (...receipts) => ({
  id: "fill", kind: "full", partialReviewed: false,
  trades: [{ party: "Z", asset: "X", principal: { id: "principal", amount: 97n },
    withheld: [{ id: "input-fee", amount: 3n }] }],
  charges: [], reserves: [], receipts,
});
const ordinary = receipt("R", "Y", 10n, 9n, 1n);
const multiple = receipt("R", "Y", 10n, 7n, 1n, 2n);
const profileError = { name: "Error", message: "F3 outcome differential accepts synthetic test profile only" };

test("only unset and exact test profiles allow synthetic projection", () => {
  const saved = process.env.BARK_FRONTIER_PROFILE;
  const input = sheet(full(ordinary));
  try {
    delete process.env.BARK_FRONTIER_PROFILE;
    const unset = evaluate(input);
    assert.equal(unset.status, "projected");
    process.env.BARK_FRONTIER_PROFILE = "test";
    assert.deepEqual(evaluate(input), unset);
    for (const profile of ["", " ", "test ", " test", "TEST", "undefined", "devnet", "localnet", "mainnet", "other"]) {
      process.env.BARK_FRONTIER_PROFILE = profile;
      assert.throws(() => evaluate(input), profileError, profile);
      assert.throws(() => evaluate(sheet(full(multiple))), profileError, profile);
    }
  } finally {
    if (saved === undefined) delete process.env.BARK_FRONTIER_PROFILE;
    else process.env.BARK_FRONTIER_PROFILE = saved;
  }
});

test("the sheet must explicitly declare synthetic input", () => {
  const input = sheet(full(ordinary));
  for (const synthetic of [undefined, null, false, 1, "true"]) {
    assert.throws(() => evaluate({ ...input, synthetic }), profileError);
  }
  assert.throws(() => evaluate(Object.create(input)), profileError);
  assert.throws(() => evaluate({ ...input, get synthetic() { throw new Error("unexpected getter"); } }), profileError);
  assert.throws(() => evaluate(null), profileError);
});

test("multiple withholding effects make the entire sheet unsupported", () => {
  const unsupported = { status: "unsupported", reason: "multiple receipt withholding effects" };
  assert.deepEqual(evaluate(sheet(full(multiple))), unsupported);
  const first = { ...full(ordinary), id: "first" };
  const other = receipt("A", "Y", 2n, 2n);
  for (const row of [multiple, receipt("R", "Y", 10n, 9n, 1n, 0n)]) {
    assert.deepEqual(evaluate(sheet(first, full(other, row))), unsupported);
  }
  // Even an earlier shortfall must not hide an unsupported translation.
  const short = { ...first, receipts: [{ ...ordinary, minimum: 10n }] };
  assert.deepEqual(evaluate(sheet(short, full(multiple))), unsupported);
});

test("receipts preserve input order and conserve exact units per destination", () => {
  const branch = full(
    receipt("Z", "X", max, max - 1n, 1n),
    receipt("A", "Y", 7n, 0n, 7n),
    receipt("A", "X", 13n, 13n),
    receipt("B", "Y", 0n, 0n, 0n),
  );
  branch.charges = [{ id: "gas", party: "A", asset: "G", amount: 2n }];
  branch.reserves = [["Z", 8n], ["A", 5n]].map(([party, amount]) => ({
    id: "rent-" + party, party, asset: "G", amount,
    approvedRecoveryRecipient: party, recoveryRecipient: party, recoveryVerified: true,
  }));
  const input = sheet(branch);
  const original = structuredClone(input);
  const result = evaluate(input);
  assert.equal(result.status, "projected");
  assert.equal(result.branches.length, 1);
  const [projected] = result.branches;
  assert.deepEqual(projected.receipts, evaluateF3OutcomeVector(input).branches[0].receipts);
  assert.deepEqual(projected.receipts, [
    { recipient: "Z", asset: "X", gross: max, withheld: 1n, net: max - 1n },
    { recipient: "A", asset: "Y", gross: 7n, withheld: 7n, net: 0n },
    { recipient: "A", asset: "X", gross: 13n, withheld: 0n, net: 13n },
    { recipient: "B", asset: "Y", gross: 0n, withheld: 0n, net: 0n },
  ]);
  for (const row of projected.receipts) {
    assert.equal(row.gross - row.withheld, row.net, row.recipient + "/" + row.asset);
  }
  assert.deepEqual(projected.debit, [
    { party: "A", asset: "G", amount: 7n },
    { party: "Z", asset: "G", amount: 8n },
    { party: "Z", asset: "X", amount: 100n },
  ]);
  assert.deepEqual(projected.expense, [
    { party: "A", asset: "G", amount: 2n, bearer: "payer" },
    { party: "A", asset: "Y", amount: 7n, bearer: "proceeds" },
    { party: "Z", asset: "X", amount: 3n, bearer: "payer" },
    { party: "Z", asset: "X", amount: 1n, bearer: "proceeds" },
  ]);
  assert.deepEqual(projected.reserve, [
    { party: "A", asset: "G", amount: 5n },
    { party: "Z", asset: "G", amount: 8n },
  ]);
  assert.deepEqual(result.debit, projected.debit);
  assert.deepEqual(result.expense, projected.expense);
  assert.deepEqual(result.reserve, projected.reserve);
  assert.deepEqual(input, original);
  assert.deepEqual(evaluate(original), result);
  assert.deepEqual(evaluate(sheet({ ...branch, reserves: branch.reserves.toReversed() })), result);
});

test("recipient minima and duplicate destinations are checked independently", () => {
  const excess = receipt("A", "Y", max, 0n);
  const short = { status: "refused", reason: "recipient-minimum" };
  assert.deepEqual(evaluate(sheet(full(excess, { ...ordinary, minimum: 10n }))), short);
  assert.deepEqual(evaluate(sheet(full(receipt("R", "Y", 2n, 0n, 3n)))), short);
  assert.deepEqual(evaluate(sheet(full(ordinary, ordinary))), { status: "refused", reason: "duplicate-effect" });
});

test("unknown and out-of-range amounts cannot become zero", () => {
  const invalid = { status: "refused", reason: "invalid-amount" };
  for (const value of [null, undefined, "1", 1, -1n, max + 1n]) {
    for (const row of [receipt("R", "Y", value, 0n), receipt("R", "Y", max, 0n, value),
      receipt("R", "Y", max, value)]) {
      assert.deepEqual(evaluate(sheet(full(row))), invalid);
    }
  }
});

// Only the isolated adapter import resolves its fee implementation here.
export const outcome = mock.fn(realOutcome);

test("unexpected outcome evidence throws and cannot produce agreement", async () => {
  const entry = new URL("./oracle-diff-f3-outcomes.mjs?evidence", import.meta.url);
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (context.parentURL === entry.href && specifier === "../packages/frontier-fees/dist/src/outcome.js") {
        return { url: import.meta.url, shortCircuit: true };
      }
      return next(specifier, context);
    },
  });
  try {
    const { evaluateImplementationOutcome: probe } = await import(entry.href);
    const input = sheet(full(ordinary));
    const expected = evaluate(input);
    assert.equal(expected.status, "projected");
    assert.deepEqual(probe(input), expected);
    assert.equal(outcome.mock.callCount(), 1);
    const valid = outcome.mock.calls[0].result;
    const error = { name: "Error", message: "unexpected non-synthetic outcome result" };
    for (const patch of [
      { synthetic: false }, { synthetic: "true" }, { synthetic: undefined },
      { profile: "devnet" }, { profile: "TEST" }, { profile: undefined },
      { feeSheetStatus: "approved" }, { feeSheetStatus: undefined },
    ]) {
      outcome.mock.mockImplementationOnce(() => ({ ...valid, ...patch }));
      assert.throws(() => probe(input), error);
    }
    outcome.mock.mockImplementationOnce(() => null);
    assert.throws(() => probe(input), error);
    outcome.mock.mockImplementationOnce(() => ({
      ...valid, get profile() { throw new RangeError("recipient shortfall"); },
    }));
    assert.throws(() => probe(input), error);
    outcome.mock.mockImplementation(() => Object.create(valid));
    assert.throws(() => probe(input), error);
    const [row] = await buildReport([{ id: "f3.c.inherited", synthetic: true, input }], () => expected, probe);
    assert.deepEqual(row.implementation, { $evaluation: "threw" });
    assert.equal(row.verdict, "disagree");
  } finally {
    hooks.deregister();
    outcome.mock.restore();
  }
});

test("Table C retains every committed projection and verdict", async () => {
  const report = JSON.parse(readFileSync(new URL("../docs/oracles/f3-diffs.synthetic.json", import.meta.url), "utf8"));
  const expected = report.filter(row => row.id.startsWith("f3.c."));
  assert.ok(expected.length > 0);
  assert.deepEqual(await buildReport(f3OutcomeVectors, evaluateF3OutcomeVector, evaluate), expected);
});

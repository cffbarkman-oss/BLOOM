import assert from "node:assert/strict";
import test from "node:test";
import { ScriptedMockProvider } from "../src/index.js";
import {
  quoteRequest, scriptedQuote, scriptedReceipt, syntheticPolicy, SYNTHETIC_LAUNCH, SYNTHETIC_PROVIDER,
} from "./fixtures/provider.synthetic.js";

test("scripted provider drafts and plans are metadata-only, synthetic and non-broadcastable", async () => {
  const provider = new ScriptedMockProvider({ providerId: SYNTHETIC_PROVIDER, policy: syntheticPolicy });
  for (const path of ["curve", "direct-pool"] as const) {
    const draft = await provider.draft({ path, launchId: SYNTHETIC_LAUNCH });
    assert.equal(draft.synthetic, true);
    const plan = await provider.plan({
      ...draft, ...{ instructions: ["SYNTHETIC-extra"], broadcastable: true, transaction: "SYNTHETIC-extra" },
    });
    assert.deepEqual(plan, {
      ...draft, kind: "metadata-only", unsigned: true, broadcastable: false, execution: "TODO(frontier: F6)",
    });
    await assert.rejects(provider.plan({ ...draft, providerId: "SYNTHETIC-other-provider" }));
  }
  for (const name of ["build", "sign", "send", "broadcast", "execute"]) {
    assert.equal(name in provider, false);
  }
});

test("scripted observations preserve explicit evidence states, order and launch scoping", async () => {
  const first = scriptedReceipt();
  const other = scriptedReceipt("SYNTHETIC-other");
  const next = { synthetic: true, launchId: first.launchId, step: { status: "unknown" } } as const;
  const provider = new ScriptedMockProvider({
    providerId: SYNTHETIC_PROVIDER, policy: syntheticPolicy, receipts: [first, other, next, first],
  });
  const before = structuredClone(first);
  // Mutation after construction cannot affect the stored script.
  Reflect.set(first.step, "status", "unavailable");
  const observation = await provider.observe(SYNTHETIC_LAUNCH);
  assert.equal(observation.synthetic, true);
  assert.deepEqual(observation.step, before.step);
  if (observation.step.status !== "observed") assert.fail("expected scripted observation");
  assert.equal(observation.step.value.confirmation.status, "observed");
  assert.equal(observation.step.value.finality.status, "unknown");
  assert.equal(observation.step.value.amountsSpent.status, "unknown");
  const debit = observation.step.value.receipts.sourceDebit;
  if (debit.status !== "observed") assert.fail("expected scripted source-debit receipt");
  assert.equal(debit.value.amount.units, 9_007_199_254_740_993n);
  assert.equal((await provider.observe("SYNTHETIC-missing")).step.status, "unavailable");
  assert.deepEqual((await provider.observe("SYNTHETIC-other")).step, other.step);
  assert.deepEqual((await provider.observe(SYNTHETIC_LAUNCH)).step, next.step);
  Reflect.set(observation.step.value, "stepId", "SYNTHETIC-mutated");
  assert.deepEqual((await provider.observe(SYNTHETIC_LAUNCH)).step, before.step);
  assert.equal((await provider.observe(SYNTHETIC_LAUNCH)).step.status, "unavailable");
});

test("quote source returns only detached scripted synthetic records and explicit misses", async () => {
  const record = scriptedQuote();
  const request = quoteRequest(record.quote);
  const expected = structuredClone(record);
  const provider = new ScriptedMockProvider({
    providerId: SYNTHETIC_PROVIDER, policy: syntheticPolicy, quotes: [record],
  });
  Reflect.set(record.quote, "recipient", "SYNTHETIC-changed");
  const observed = await provider.getQuote(request);
  assert.deepEqual(observed, { status: "synthetic", ...expected });
  if (observed.status !== "synthetic") assert.fail("expected scripted quote");
  Reflect.set(observed.quote, "recipient", "SYNTHETIC-other-change");
  assert.deepEqual(await provider.getQuote(request), { status: "synthetic", ...expected });
  assert.deepEqual(await provider.getQuote({ ...request, idempotencyKey: "SYNTHETIC-missing" }), {
    status: "unavailable", reason: "no scripted synthetic quote for request",
  });
});

test("adapter rejects observations and quotes without an explicit synthetic marker", () => {
  const receipt = scriptedReceipt();
  Reflect.set(receipt, "synthetic", false);
  assert.throws(() => new ScriptedMockProvider({
    providerId: SYNTHETIC_PROVIDER, policy: syntheticPolicy, receipts: [receipt],
  }), /requires explicitly synthetic/);
  const quote = scriptedQuote();
  Reflect.set(quote, "synthetic", false);
  assert.throws(() => new ScriptedMockProvider({
    providerId: SYNTHETIC_PROVIDER, policy: syntheticPolicy, quotes: [quote],
  }), /requires synthetic records/);
});

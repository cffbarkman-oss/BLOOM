import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";
import { ScriptedMockProvider, type ScriptedProviderReceipt } from "../src/index.js";
import {
  quoteRequest, scriptedQuote, scriptedReceipt, syntheticPolicy, SYNTHETIC_PROVIDER,
} from "./fixtures/provider.synthetic.js";

const launch = (n: number) => "SYNTHETIC-launch-" + n;

test("generated mock drafts and plans expose only plain disclosed metadata", async () => {
  await fc.assert(fc.asyncProperty(fc.nat(), fc.constantFrom("curve", "direct-pool"), async (n, path) => {
    const launchId = launch(n);
    const provider = new ScriptedMockProvider({ providerId: SYNTHETIC_PROVIDER, policy: syntheticPolicy });
    const draft = await provider.draft({ launchId, path });
    assert.deepEqual(draft, {
      launchId, path, providerId: SYNTHETIC_PROVIDER, timingPolicy: { status: "unknown" }, synthetic: true,
    });
    const plan = await provider.plan(draft);
    assert.deepEqual(Object.keys(plan).sort(), [
      "broadcastable", "execution", "kind", "launchId", "path", "providerId", "synthetic", "timingPolicy", "unsigned",
    ]);
    assert.deepEqual(plan, {
      ...draft, kind: "metadata-only", unsigned: true, broadcastable: false,
      // Metadata-only plan cannot contain message bytes or signature material.
      execution: "TODO(frontier: F6)",
    });
    const serialized = JSON.parse(JSON.stringify(plan)) as Record<string, unknown>;
    for (const field of ["message", "instructions", "signature", "signatures", "transaction", "serializedTransaction"]) {
      assert.equal(Object.hasOwn(serialized, field), false);
    }
    assert.equal(Object.values(serialized).some(value => Array.isArray(value) || ArrayBuffer.isView(value)), false);
    await assert.rejects(provider.plan({ ...draft, providerId: "SYNTHETIC-other-provider" }), /mismatch/);
  }), { seed: 52111, numRuns: 200 });
});

test("scripted observations consume per-launch queues in input order, not clock order", async () => {
  const script = fc.array(fc.record({
    launch: fc.nat({ max: 3 }),
    state: fc.constantFrom("observed", "unknown", "unavailable"),
    sequence: fc.nat({ max: 1000 }),
  }), { maxLength: 20 });
  await fc.assert(fc.asyncProperty(script, fc.array(fc.nat({ max: 5 }), { maxLength: 30 }), async (rows, queries) => {
    const receipts: ScriptedProviderReceipt[] = rows.map(({ launch: n, state, sequence }) => {
      if (state === "unknown") return { synthetic: true, launchId: launch(n), step: { status: "unknown" } };
      if (state === "unavailable") return { synthetic: true, launchId: launch(n), step: { status: "unavailable", reason: "SYNTHETIC " + sequence } };
      const receipt = scriptedReceipt(launch(n));
      if (receipt.step.status !== "observed") assert.fail("invalid fixture");
      return {
        synthetic: true, launchId: launch(n),
        step: { ...receipt.step, evidence: {
          ...receipt.step.evidence, observedAt: new Date((1_700_000_000 + sequence) * 1000).toISOString(),
        }, value: { ...receipt.step.value, stepId: "SYNTHETIC-sequence-" + sequence } },
      };
    });
    const model = new Map<string, ScriptedProviderReceipt["step"][]>();
    for (const receipt of receipts) model.set(receipt.launchId, [...model.get(receipt.launchId) ?? [], structuredClone(receipt.step)]);
    const provider = new ScriptedMockProvider({ providerId: SYNTHETIC_PROVIDER, policy: syntheticPolicy, receipts });
    for (const receipt of receipts) Reflect.set(receipt.step, "status", "unknown");
    // Promise callers use a single local owner; no cross-process coordination implied.
    const allQueries = [...queries, ...rows.map(row => row.launch), 4, 5];
    const observed = await Promise.all(allQueries.map(n => provider.observe(launch(n))));
    for (let i = 0; i < allQueries.length; i++) {
      const launchId = launch(allQueries[i]!);
      const result = observed[i]!;
      const next = model.get(launchId)?.shift() ?? { status: "unavailable", reason: "mock has no provider observations" };
      assert.equal(result.synthetic, true);
      assert.equal(result.launchId, launchId);
      assert.deepEqual(result.step, next);
      Reflect.set(result.step, "status", "changed");
    }
    for (let i = 0; i < 6; i++) {
      assert.equal((await provider.observe(launch(i))).step.status, "unavailable");
    }
  }), { seed: 52112, numRuns: 200 });
});

test("script constructor rejects malformed fixture markers and blank launch labels", () => {
  fc.assert(fc.property(fc.oneof(fc.constantFrom(false, undefined, 1, "true"), fc.string({ maxLength: 30 })),
    fc.constantFrom("", "  ", "\t", null, 4), (marker, launchId) => {
      const receipt = scriptedReceipt();
      assert.throws(() => new ScriptedMockProvider({
        providerId: SYNTHETIC_PROVIDER, policy: syntheticPolicy,
        receipts: [{ ...receipt, synthetic: marker } as ScriptedProviderReceipt],
      }));
      assert.throws(() => new ScriptedMockProvider({
        providerId: SYNTHETIC_PROVIDER, policy: syntheticPolicy,
        receipts: [{ ...receipt, launchId } as ScriptedProviderReceipt],
      }));
    }), { seed: 52113, numRuns: 200 });
});

test("synthetic quote lookup retains exact keys and detached records on replay", async () => {
  await fc.assert(fc.asyncProperty(
    fc.uniqueArray(fc.nat({ max: 40 }), { maxLength: 12 }),
    fc.array(fc.nat({ max: 45 }), { maxLength: 15 }), async (ids, queries) => {
      const records = ids.map(n => {
        const record = scriptedQuote();
        return { ...record, quote: {
          ...record.quote, id: "SYNTHETIC-quote-" + n, idempotencyKey: "SYNTHETIC-key-" + n,
        } };
      });
      const snapshot = structuredClone(records);
      const provider = new ScriptedMockProvider({ providerId: SYNTHETIC_PROVIDER, policy: syntheticPolicy, quotes: records });
      for (const record of records) Reflect.set(record.quote, "id", "SYNTHETIC-edited");
      for (const n of [...queries, ...ids, ...ids]) {
        const request = { ...quoteRequest(), idempotencyKey: "SYNTHETIC-key-" + n };
        const expected = snapshot.find(record => record.quote.idempotencyKey === request.idempotencyKey);
        const obs = await provider.getQuote(request);
        if (expected === undefined) {
          assert.equal(obs.status, "unavailable");
        } else {
          assert.deepEqual(obs, { ...expected, status: "synthetic" });
          if (obs.status !== "synthetic") assert.fail("missing observation");
          Reflect.set(obs.quote, "id", "SYNTHETIC-mutated");
          assert.deepEqual(await provider.getQuote(request), { ...expected, status: "synthetic" });
        }
      }
      if (records.length > 0) {
        assert.throws(() => new ScriptedMockProvider({
          providerId: SYNTHETIC_PROVIDER, policy: syntheticPolicy, quotes: [records[0]!, records[0]!],
        }), /duplicate synthetic quote key/);
      }
    }), { seed: 52114, numRuns: 200 });
});

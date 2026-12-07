import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import type { TestContext } from "node:test";
import { consumeConsent } from "../src/consent.js";
import { clock, consentPolicy, grant, InMemorySerializableStore, request, reviewQuote } from "./fixtures.synthetic.js";

export async function runRefusalMatrix(t: TestContext) {
  await t.test("stored synthetic review refuses each changed field before consumption", async t => {
    const g = grant("binding");
    const assetAmount = g.review.quote.minimumReceipt;
    const quote = { ...g.review.quote, gas: [assetAmount], minimums: [assetAmount],
      reserve: { recoverable: [assetAmount], graduationFunding: "not-applicable" as const },
      orderEntryPreview: { expectedOut: 2n, minOut: 1n, slippageBps: 1, totalLamports: 2n, sentence: "synthetic" } };
    const reviewed = { ...g, review: reviewQuote(quote, g.review.scope, g.review.terms) };
    // Copy by value at each path. structuredClone alone preserves shared asset references.
    function mutations(node: unknown): [string, unknown][] {
      if (node === null || typeof node !== "object") {
        const replacement = typeof node === "bigint" ? node + 1n : typeof node === "number" ? node + 1 :
          typeof node === "boolean" ? !node : String(node) + "-changed";
        return [["", replacement]];
      }
      if (Array.isArray(node) && !node.length) return [["", [assetAmount]]];
      return Object.entries(node).flatMap(([key, child]) => mutations(child).map(([path, changed]): [string, unknown] => {
        const copy = Array.isArray(node) ? [...node] : { ...node };
        Reflect.set(copy, key, changed);
        return [key + (path && "." + path), copy];
      }));
    }
    const consume = async (stored: typeof reviewed) => {
      const db = new InMemorySerializableStore([stored], g.review.caps, clock);
      return consumeConsent(db, request(reviewed), consentPolicy.matrix);
    };
    assert.equal((await consume(reviewed)).kind, "committed");
    assert.equal(reviewed.review.digest, "0fd5291af5fea45386d473d941781d303649b6c1c58562fde9960c1a9f25e638");
    const matrix = mutations(reviewed.review);
    for (const field of ["cluster", "profile", "sheetHash", "terms.sheet.stages.0.0.bps"])
      assert.ok(matrix.some(([path]) => path === field), field);
    for (const [path, changed] of matrix)
      await assert.rejects(consume({ ...reviewed, review: changed as typeof reviewed.review }), path);

    let reissued = 0;
    for (const [path, changed] of matrix) {
      if (!/^(quote|scope|terms)\./u.test(path)) continue;
      const candidate = changed as typeof reviewed.review;
      let alternate;
      try {
        alternate = reviewQuote(candidate.quote, candidate.scope, candidate.terms);
      } catch {
        continue; // Invalid terms cannot produce a review to present.
      }
      const db = new InMemorySerializableStore([{ ...g, review: alternate }], g.review.caps, clock);
      await assert.rejects(consumeConsent(db, request(reviewed), consentPolicy.matrix), /scope mismatch/, path);
      assert.deepEqual(db.history(), []);
      reissued++;
    }
    assert.ok(reissued > 0);
    t.diagnostic(reissued + " valid alternate reviews refused the original request");
    t.diagnostic(matrix.length + " single-field synthetic refusals");

    // Independent canonical sheet bytes include all metadata carried by the fixture.
    const sheetBytes = '{"profile":"test","provisional":true,"rates":{"creator":"3","restrictedSupport":"5","service":"60","venueOrLp":"12"},"stages":[[{"bps":"60","category":"service"},{"bps":"3","category":"creator"},{"bps":"5","category":"restrictedSupport"},{"bps":"12","category":"venueOrLp"}]],"synthetic":true,"version":"synthetic-v1"}';
    assert.equal(Reflect.get(reviewed.review, "sheetHash"), createHash("sha256").update(sheetBytes).digest("hex"));
  });


  await t.test("pre-binding floor-priced review remains recoverable and requires fresh consent", async () => {
    const g = grant("binding");
    const { cluster, sheetHash, ...old } = g.review;
    const legacy = { ...g, review: { ...old, digest: "fd995406f8b1fa6571a7a589c40ee9e123f1102e7ef5bb758bf5d58ded6c7353" } };
    const db = new InMemorySerializableStore([legacy], g.review.caps, clock);
    await assert.rejects(consumeConsent(db, request(legacy), consentPolicy.matrix), /fresh consent/);
    assert.deepEqual(db.history(), []);
    // Independent V1 checkpoint from the floor-priced fixture, after one reservation.
    const snapshot = { synthetic: true, profile: "test", highTime: 189, events: [{
      synthetic: true as const, profile: "test" as const, feeSheetStatus: "provisional", type: "reserve" as const,
      grant: g.id, operation: "op", ordinal: 1n, idempotencyKey: "command-binding", gross: old.gross,
      fingerprint: "a60a5100c8d2aaabb999ef760fdd800b83301f335c95eebe17983965f8b73a41" }] };
    const anchor = "b46ebc402a49c5fd03d29f6799880d65482ab0a04091708b09c2eec9537ca624";
    const restarted = new InMemorySerializableStore([legacy], g.review.caps, clock);
    restarted.restore(snapshot, anchor);
    assert.deepEqual(restarted.checkpoint(), { snapshot, anchor });
    assert.deepEqual(restarted.projection("op").holds, old.gross);
    await assert.rejects(restarted.replay("command-binding"), /fresh consent/);
  });
}

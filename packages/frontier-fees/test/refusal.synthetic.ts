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
    // The pin moved with the fee rule (owner pick A2): the A66 amounts (service 7, restricted support 0,
    // residual 1) give the earlier pin, 0fd5291a.
    assert.equal(reviewed.review.digest, "794cd0fc0473546f2d540da3ca2558d15d57649164304a5e66e3570553e024bd");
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


  await t.test("pre-binding review remains recoverable and requires fresh consent", async () => {
    const g = grant("binding");
    const { cluster, sheetHash, ...old } = g.review;
    const legacy = { ...g, review: { ...old, digest: "3f5133a3176abb9d639c38f8ab2e5bd475a3ac562338774671dcad86ad518501" } };
    const db = new InMemorySerializableStore([legacy], g.review.caps, clock);
    await assert.rejects(consumeConsent(db, request(legacy), consentPolicy.matrix), /fresh consent/);
    assert.deepEqual(db.history(), []);
    // V1 checkpoint of this fixture after one reservation. The three pins moved with the fee rule (owner pick A2):
    // the same digests over the A66 amounts give the earlier pins fd995406, a60a5100 and b46ebc40.
    const snapshot = { synthetic: true, profile: "test", highTime: 189, events: [{
      synthetic: true as const, profile: "test" as const, feeSheetStatus: "provisional", type: "reserve" as const,
      grant: g.id, operation: "op", ordinal: 1n, idempotencyKey: "command-binding", gross: old.gross,
      fingerprint: "37dbf06041a6d5cf4f477fc2b1cd14aabefff681ce38b56a3d875e7c4b00f94f" }] };
    const anchor = "213394575e724a01743916edfafa1f27fa5d2cebe6a05687bd33f3da9451f580";
    const restarted = new InMemorySerializableStore([legacy], g.review.caps, clock);
    restarted.restore(snapshot, anchor);
    assert.deepEqual(restarted.checkpoint(), { snapshot, anchor });
    assert.deepEqual(restarted.projection("op").holds, old.gross);
    await assert.rejects(restarted.replay("command-binding"), /fresh consent/);
  });
}

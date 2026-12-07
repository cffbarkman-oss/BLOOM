import assert from "node:assert/strict";
import test from "node:test";
import { priceTerms } from "../src/terms.js";
import { consumeConsent } from "../src/consent.js";
import { InMemorySerializableStore, reviewQuote, consentPolicy, clock, fixture, grant, request, sheet } from "./fixtures.synthetic.js";
import { runRefusalMatrix } from "./refusal.synthetic.js";
import { runStoreContract } from "./store-contract.synthetic.js";

test("one-use and shared source races against the store contract", async () => {
  await runStoreContract(async (grants, balances) => {
    const db = new InMemorySerializableStore(grants, balances, clock);
    return { clients: [db], committedCount: async () => db.history().length };
  });
});

test("before and after publication crashes replay from detached committed checkpoints", async () => {
  const g = grant("g"), r = request(g);
  for (const point of ["before", "after"]) {
    const db = new InMemorySerializableStore([g], g.review.caps, clock, where => { if (where === point) throw Error(point); });
    const old = db.checkpoint();
    await assert.rejects(consumeConsent(db, r, consentPolicy.matrix), new RegExp(point));
    const { snapshot, anchor } = db.checkpoint();
    const restarted = new InMemorySerializableStore([g], g.review.caps, clock);
    if (point === "after") assert.throws(() => restarted.restore(old.snapshot, anchor), /continuity/);
    if (point === "after") {
      const corrupt = structuredClone(snapshot);
      Object.assign(corrupt.events[0], { ordinal: "1" });
      assert.throws(() => restarted.restore(corrupt, anchor), /integrity/);
    }
    restarted.restore(structuredClone(snapshot), anchor);
    assert.equal(Boolean(await restarted.replay(r.idempotencyKey)), point === "after");
    assert.equal((await consumeConsent(restarted, r, consentPolicy.matrix)).kind, point === "after" ? "replayed" : "committed");
    assert.deepEqual(restarted.projection("op").holds, g.review.gross);
    assert.equal(restarted.history().length, 1);
  }
});

test("Table D committed-only rebuild, failed gas, no-effects, partial, recovery and breach", async () => {
  for (const trace of ["no-effect", "failed", "over-cap", "partial", "incident"] as const) {
    const a = grant("a"), b = grant("b", "op", 1000n, trace === "over-cap" ? 41n : 40n), c = grant("c");
    const fresh = () => new InMemorySerializableStore([a,b,c], a.review.caps.map(d => ({ ...d, units: 2000n })), clock);
    let db = fresh();
    await db.commitReservation(request(a));
    const settle = (g: typeof a, outcome: "failed" | "no-effect" | "success" | "partial" | "incident", x: bigint, gas: bigint) => {
      const receipt = { ...fixture, type: "terminal" as const, operation: "op", key: request(g).idempotencyKey, outcome,
        actual: g.review.gross.map((d,i) => ({ ...d, units: i === 0 ? x : gas })) };
      db.reconcile(receipt);
      db.reconcile(receipt);
    };
    await assert.rejects(db.commitReservation({ ...request(b), operationVersion: 1n }), /fenced/);
    assert.throws(() => db.reconcile({ ...fixture, type: "terminal", operation: "op", key: request(a).idempotencyKey, outcome: "failed", actual: [] }), /missing actuals/);
    assert.deepEqual(db.projection("op").holds, a.review.gross);
    const x = trace === "partial" ? 500n : trace === "incident" ? 1001n : 0n;
    const gas = trace === "partial" ? 40n : trace === "incident" ? 41n : trace === "no-effect" ? 0n : 10n;
    settle(a, trace === "over-cap" ? "failed" : trace, x, gas);
    const { snapshot, anchor } = db.checkpoint();
    db = fresh();
    db.restore(snapshot, anchor);
    assert.deepEqual(db.projection("op").spent.map(d => d.units), [x, gas]);
    assert.deepEqual(db.projection("op").holds, []);
    if (trace === "no-effect" || trace === "failed") {
      assert.equal((await db.commitReservation(request(b, 2n))).status.ordinal, 2n);
      settle(b, trace === "failed" ? "success" : "no-effect", trace === "failed" ? 1000n : 0n, trace === "failed" ? 40n : 0n);
      assert.equal(db.projection("op").spent.filter(d => d.resource === a.review.gross[1].resource).reduce((sum,d) => sum + d.units, 0n), trace === "failed" ? 50n : 0n);
      await assert.rejects(db.commitReservation(request(c, 4n)), /fenced/);
    } else await assert.rejects(db.commitReservation(request(b, 2n)), /cap|fenced/);
  }
});

test("Table D review scope, hash, independent expiries, last height, rollback and generation", async () => {
  const g = grant("g"), r = request(g);
  const db = (overrides = {}) => new InMemorySerializableStore([g], g.review.caps, () => ({ ...clock(), ...overrides }));
  for (const patch of [{ account: "other" }, { operation: "other" }, { role: "other" }, { digest: "other" }]) {
    await assert.rejects(db().commitReservation({ ...r, ...patch }), /scope/);
  }
  for (const patch of [{ now: 100 }, { now: 190 }, { now: 191 }, { height: null }, { height: 501n }, { validHash: false }, { trusted: false }, { generation: 2n }]) {
    await assert.rejects(db(patch).commitReservation(r));
  }
  for (const field of ["sheetExpiry","operationExpiry","evidenceExpiry"]) {
    const earlier = { ...g, review: reviewQuote(g.review.quote, { ...g.review.scope, [field]: 189 }, { ...g.review.terms, sheetExpiry: field === "sheetExpiry" ? 189 : 220 }) };
    await assert.rejects(new InMemorySerializableStore([earlier], earlier.review.caps, clock).commitReservation(request(earlier)), /expired/);
  }
  const time = clock();
  const rollback = new InMemorySerializableStore([g], g.review.caps, () => time);
  time.now = 190;
  await assert.rejects(rollback.commitReservation(r));
  time.now = 189;
  await assert.rejects(rollback.commitReservation(r), /rollback/);
  // Recover the latest trusted sample even when it came from a refused
  // exposure. A prior reservation still holds both reviewed sources.
  const bound = { ...g, effectDigest: "a".repeat(64) };
  const exposed = () => new InMemorySerializableStore([bound], bound.review.caps, () => time);
  const original = exposed();
  await original.commitReservation(r);
  original.verifyExposure(r, bound.effectDigest);
  const prior = original.checkpoint();
  time.now = 190;
  assert.throws(() => original.verifyExposure(r, bound.effectDigest), /exposure authority expired/);
  const latest = original.checkpoint();
  assert.equal(latest.snapshot.highTime, 190);
  time.now = 189;
  const recovered = exposed();
  assert.throws(() => recovered.restore(prior.snapshot, latest.anchor), /integrity|continuity/);
  recovered.restore(latest.snapshot, latest.anchor);
  assert.throws(() => recovered.verifyExposure(r, bound.effectDigest), /exposure clock/);
  assert.deepEqual(recovered.projection("op").holds, g.review.gross);
  assert.equal(recovered.history().length, 1);
  assert.throws(() => Object.assign(g.review.quote.route, { id: "different" }));
  assert.notEqual(reviewQuote({ ...g.review.quote, recipient: "other" }, g.review.scope, g.review.terms).digest, r.digest);
});

test("conflicting receipts freeze operations and shared funds", async () => {
  const a = grant("a"), b = grant("b", "second"), c = grant("c");
  const db = new InMemorySerializableStore([a,b,c], a.review.caps, clock);
  await db.commitReservation(request(a));
  const receipt = { ...fixture, type: "terminal" as const, operation: "op", key: request(a).idempotencyKey,
    outcome: "failed" as const, actual: a.review.gross.map((d,i) => ({ ...d, units: i ? 10n : 0n })) };
  assert.throws(() => db.reconcile({ ...receipt, actual: a.review.gross }), /contradicts/);
  db.reconcile(receipt);
  const conflict = { ...receipt, outcome: "incident" as const, actual: a.review.gross };
  assert.throws(() => db.reconcile(conflict), /conflicting/);
  assert.throws(() => db.reconcile(conflict), /conflicting/);
  assert.equal(db.history().length,3);
  assert.ok(db.projection("op").closed);
  await assert.rejects(db.commitReservation(request(c,3n)), /fenced/);
  await assert.rejects(db.commitReservation(request(b)), /disputed/);
});

test("conflict recovery preserves explicit and unknown provenance", async () => {
  const g = grant("legacy"), other = grant("other", "second");
  const fresh = () => new InMemorySerializableStore([g, other], g.review.caps, clock);
  const db = fresh();
  await db.commitReservation(request(g));
  const terminal = { ...fixture, type: "terminal" as const, operation: "op", key: request(g).idempotencyKey,
    outcome: "no-effect" as const, actual: g.review.gross.map(d => ({ ...d, units: 0n })) };
  db.reconcile(terminal);
  const disputed = { ...terminal, outcome: "incident" as const, actual: g.review.gross };
  assert.throws(() => db.reconcile(disputed), /conflicting/);
  const current = db.checkpoint();
  const recovered = fresh();
  recovered.restore(current.snapshot, current.anchor);
  assert.deepEqual(recovered.history().at(-1), { ...fixture, type: "conflict", operation: "op", disputed });

  // Original synthetic V1 grants and reservation fingerprint, captured before Q03.
  // Recovery must authenticate the historical pricing, even after the default changes.
  const historicalGrants = [g, other].map((current, i) => {
    const { disclosedResidual, ...review } = current.review;
    const update = (row: typeof review.quote.waterfall.service, units: bigint) => {
      assert.ok(row !== "unknown");
      return { ...row, amount: { ...row.amount, units } };
    };
    const fees = review.quote.waterfall;
    const quote = { ...review.quote, waterfall: { ...fees, service: update(fees.service, 6n),
      restrictedSupport: update(fees.restrictedSupport, 1n) } };
    const digests = ["42babfaf0a0504467e34711db0dcd3d781b316ee48a95109b82764328a3b1606",
      "754bf73c35505b5188a7402cb4e4ecb8665b21aceb3e3d672468ea2ad9db30ca"];
    return { ...current, review: { ...review, quote, digest: digests[i] } };
  });
  const legacy = { ...current.snapshot, events: current.snapshot.events.map(event => event.type === "reserve"
    ? { ...event, fingerprint: "5b6d834c2c711860b627c0d7a6a39357e27ff084725d06c5c8aae430cc48ba67" }
    : event.type === "conflict"
    ? { type: event.type, operation: event.operation, disputed: event.disputed }
    : event) };
  // Independently captured from the pre-A03c writer with the same grants and clock.
  const legacyAnchor = "09f7aca299a26e76124a29f0d11508047ff7275c98a40d90f9fb0a1f3f511136";
  const historicalStore = () => new InMemorySerializableStore(historicalGrants, g.review.caps, clock);
  const restarted = historicalStore();
  await assert.rejects(historicalStore().commitReservation(request(historicalGrants[0])), /fresh consent/);
  assert.throws(() => fresh().restore(legacy, legacyAnchor), /integrity/);
  assert.throws(() => restarted.restore(legacy, current.anchor), /integrity/);
  restarted.restore(legacy, legacyAnchor);
  assert.throws(() => restarted.reconcile(disputed), /conflicting/);
  assert.deepEqual(restarted.history().at(-1), { type: "conflict", operation: "op", disputed, profile: "unknown" });
  assert.deepEqual(restarted.checkpoint(), { snapshot: legacy, anchor: legacyAnchor });
  assert.ok(restarted.projection("op").closed);
  await assert.rejects(restarted.commitReservation(request(historicalGrants[1])), /disputed/);
});

test("every scalar in the synthetic V1 review input binds the original digest", async t => {
  await runRefusalMatrix(t);
  const { review } = grant("binding");
  const input = { quote: review.quote, scope: review.scope, terms: review.terms };
  function copyFields(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(copyFields);
    if (value === null || typeof value !== "object") return value;
    return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, copyFields(child)]));
  }
  const detached = copyFields(input) as typeof input;
  const recompute = () => reviewQuote(detached.quote, detached.scope, detached.terms);
  assert.equal(recompute().digest, review.digest);
  // Walk data, including each array slot, without relying on production field lists.
  function visit(node: object, path: string): number {
    let count = 0;
    for (const [key, original] of Object.entries(node)) {
      const field = path + "." + key;
      if (original !== null && typeof original === "object") {
        count += visit(original, field);
        continue;
      }
      const changed = typeof original === "bigint" ? original + 1n :
        typeof original === "number" ? original + 1 :
        typeof original === "boolean" ? !original : String(original) + "-changed";
      Reflect.set(node, key, changed);
      let result;
      try { result = recompute(); } catch { /* Invalid input is also a refusal to reuse the review. */ }
      assert.notEqual(result?.digest, review.digest, field);
      Reflect.set(node, key, original);
      count++;
    }
    return count;
  }
  for (const [name, node] of Object.entries(detached)) assert.ok(visit(node, name) > 0);
  assert.equal(recompute().digest, review.digest);

  // With zero bps in every row, reversing the stage order preserves every
  // payable amount. Only the reviewed terms distinguish the two schedules.
  const ordered = sheet(true).stages.map(rows => rows.map(row => ({ ...row, bps: 0n })));
  const reviews = [ordered, [...ordered].reverse()].map(stages => {
    const terms = { ...review.terms, sheet: { ...review.terms.sheet, stages } };
    const { waterfall, minimumReceipt, totalPotentialDebit, costs } = priceTerms(terms);
    const quote = { ...review.quote, waterfall, minimumReceipt, totalPotentialDebit, costs };
    return reviewQuote(quote, review.scope, terms);
  });
  assert.deepEqual(reviews[0].gross, reviews[1].gross);
  assert.deepEqual(reviews[0].quote, reviews[1].quote);
  assert.notEqual(reviews[0].digest, reviews[1].digest);
});

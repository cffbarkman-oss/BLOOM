import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import fc from "fast-check";
import { SyntheticTermsReview, checkSyntheticAcceptance, retentionReview } from "../src/review.js";

const fixture = Object.freeze({ synthetic: true, subject: "subject-A",
  terms: Object.freeze({ scope: "simulated-quote-A", hash: "a".repeat(64), version: "V1" }),
  retention: Object.freeze({ matrixVersion: "M1", recordClass: "class-A", purpose: "purpose-A", duration: 30n }),
});

test("consent prerequisite binds the accepted document, version, subject and scope", () => {
  let now = 100n;
  const store = new SyntheticTermsReview(() => now);
  const { terms, subject } = fixture;
  assert.throws(() => store.requireBeforeConsent(subject, terms), /terms-acceptance-required/);
  assert.deepEqual(store.accept(subject, terms, terms), { synthetic: true, lane: "synthetic", profile: "test", subject, ...terms, acceptedAt: 100n });
  store.requireBeforeConsent(subject, terms);
  assert.throws(() => store.requireBeforeConsent("subject-B", terms), /terms-acceptance-required/);
  for (const change of [{ scope: "simulated-quote-B" }, { version: "V2" }, { hash: "b".repeat(64) }]) {
    const current = { ...terms, ...change };
    assert.throws(() => store.accept(subject, terms, current), /terms-mismatch/);
    assert.throws(() => store.requireBeforeConsent(subject, current), /terms-acceptance-required/);
  }
  const next = { ...terms, version: "V2" };
  now++;
  store.accept(subject, next, next);
  store.requireBeforeConsent(subject, next);
  assert.throws(() => store.requireBeforeConsent(subject, terms), /terms-acceptance-required/);
  now--;
  assert.throws(() => store.requireBeforeConsent(subject, next), /clock-unavailable/);
});

test("retention review requires matching schedule, record purpose and known holds", () => {
  const rule = fixture.retention;
  const record = { ...rule, trigger: 100n };
  assert.equal(retentionReview(undefined, record, 130n, false, false), "policy-unavailable");
  for (const change of [{ matrixVersion: "M2" }, { purpose: "purpose-B" }, { recordClass: "class-B" }])
    assert.equal(retentionReview(rule, { ...record, ...change }, 130n, false, false), "policy-unavailable");
  assert.equal(retentionReview(rule, record, 130n, undefined, false), "policy-unavailable");
  assert.equal(retentionReview(rule, record, 130n, false, undefined), "policy-unavailable");
  assert.equal(retentionReview(rule, record, 130n, true, false), "held");
  assert.equal(retentionReview(rule, record, 130n, false, true), "held");
  assert.equal(retentionReview(rule, record, 129n, false, false), "not-due");
  assert.equal(retentionReview(rule, record, 130n, false, false), "disposal-review");
});

test("retention boundary uses exact trigger and elapsed seconds across fixed seeds", () => {
  for (const seed of [13, 29, 20261203, 2147483647]) {
    fc.assert(fc.property(fc.bigInt({ min: 0n, max: 2n ** 96n }), fc.bigInt({ min: 0n, max: 2n ** 96n }),
      fc.constantFrom(-1n, 0n, 1n), (trigger, duration, offset) => {
        const rule = { ...fixture.retention, duration };
        const elapsed = duration + offset;
        const expected = elapsed < 0n ? "policy-unavailable" : offset < 0n ? "not-due" : "disposal-review";
        assert.equal(retentionReview(rule, { ...rule, trigger }, trigger + elapsed, false, false), expected);
      }), { seed, numRuns: 10000 });
  }
});

test("the public F14 entry refuses activation and fixture review is test-only", () => {
  for (const profile of ["test", "localnet", "devnet", "production"]) {
    const childEnvironment = { BARK_FRONTIER_PROFILE: profile, BARK_FRONTIER_F14: profile };
    const run = (body: string) => spawnSync(process.execPath, ["--input-type=module", "-e", body], { env: childEnvironment, encoding: "utf8" });
    const result = run('await import("@bark/frontier-compliance")');
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /OwnerDecisionPending/);
    if (profile !== "test") {
      const file = new URL("../src/review.js", import.meta.url).href;
      const internal = run('const m = await import(' + JSON.stringify(file) + '); new m.SyntheticTermsReview(() => 1n)');
      assert.notEqual(internal.status, 0);
      assert.match(internal.stderr, /OwnerDecisionPending/);
    }
  }
});

test("detached synthetic receipt is immutable and refused by every non-test evaluator", () => {
  const {subject, terms} = fixture;
  const receipt = new SyntheticTermsReview(() => 1n).accept(subject, terms, terms);
  assert.ok(Object.isFrozen(receipt));
  for (const change of [{profile:"devnet"}, {lane:"recorded"}, {synthetic:false}]) {
    assert.throws(() => checkSyntheticAcceptance({...receipt, ...change} as typeof receipt, subject, terms, 1n),
      /terms-acceptance-required/);
  }
  const file = new URL("../src/review.js", import.meta.url).href;
  const wire = JSON.stringify({...receipt, acceptedAt: "1"});
  const body = `const {checkSyntheticAcceptance} = await import(${JSON.stringify(file)});
    const receipt = ${wire}; receipt.acceptedAt = BigInt(receipt.acceptedAt);
    checkSyntheticAcceptance(receipt, receipt.subject, receipt, 1n);`;
  for (const profile of ["test","devnet","localnet","production"]) {
    const run = spawnSync(process.execPath, ["--input-type=module","-e",body], {
      env:{BARK_FRONTIER_PROFILE:profile}, encoding:"utf8"
    });
    if (profile === "test") assert.equal(run.status, 0, run.stderr);
    else { assert.notEqual(run.status, 0); assert.match(run.stderr, /OwnerDecisionPending/); }
  }
});

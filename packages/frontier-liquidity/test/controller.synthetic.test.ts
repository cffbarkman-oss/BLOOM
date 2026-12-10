import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { timerBuckets } from "../src/controller.synthetic.js";

test("SDK cliff partition keeps the full synthetic basis restricted through maturity", () => {
  const basis = (1n << 128n) - 1n;
  const offsets = [86399n,86400n,89999n,90000n,90001n];
  assert.deepEqual(offsets.map(t => {
    const b = timerBuckets(basis,t);
    assert.equal(b.profile,"test");
    assert.equal(b.synthetic,true);
    assert.equal(b.timed+b.controllerOnly,b.restricted);
    assert.equal(b.restricted,basis);
    return 10000n*b.timed/basis;
  }),[1099n,1099n,1099n,0n,0n]);
  assert.throws(()=>timerBuckets(basis+1n,0n));
  assert.throws(()=>timerBuckets(100n,-1n));
});

test("non-test verifier exports require the pending owner decision", () => {
  for (const profile of ["localnet","devnet"]) {
    const result = spawnSync(process.execPath,["--input-type=module","-e",'import "@bark/frontier-liquidity"'],
      {encoding:"utf8",env:{BARK_FRONTIER_PROFILE:profile}});
    assert.equal(result.status,1);
    assert.match(result.stderr,/OwnerDecisionPending/);
  }
});

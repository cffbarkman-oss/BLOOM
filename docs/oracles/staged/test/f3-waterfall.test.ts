import assert from "node:assert/strict";
import test from "node:test";
import { waterfall, inverse, boundedFee, U64_MAX } from "../src/f3-waterfall.js";
import { rational } from "../src/rational.js";
import { common, sequential, q03, waterfallVectors, evaluateWaterfall } from "../src/f3-waterfall.synthetic.js";
import type { Sheet } from "../src/f3-waterfall.js";

for (const vector of waterfallVectors) {
  test("F3 independent printed/synthetic witness " + vector.id, () => {
    assert.deepEqual(evaluateWaterfall(vector.input), vector.expected);
  });
}
test("F3 Table A and Q03 conflict is explicit; no approval or reduced recipient allocation", () => {
  assert.equal(waterfall(common,208n).stages[0].legs[3].payable,1n);
  assert.equal(waterfall(common,209n).stages[0].legs[3].payable,0n);
  assert.throws(()=>waterfall(q03,126n),/outside own allocation/);
  const exact = waterfall(q03,10001n).stages[0];
  assert.equal(exact.roundingResidual,1n);
  assert.deepEqual(exact.legs.map(l=>l.payable),[61n,3n,5n,12n]);
  assert.throws(()=>waterfall({synthetic:true, stages:[{...q03.stages[0],barkMaximum:60n}]},10001n),/outside own allocation/);
  assert.throws(()=>waterfall({...q03, synthetic:false} as unknown as Sheet,10000n),/synthetic/);
});
test("F3 Table A derived exact numerators and Table B derived stage bases",()=>{
  const m = U64_MAX;
  assert.equal(m*80n,1475739525896764129200n);
  assert.deepEqual([60n,3n,5n,12n].map(b=>m*b%10000n),[6900n,4845n,8075n,9380n]);
  assert.deepEqual([60n,3n,5n,12n].map(b=>126n*b),[7560n,378n,630n,1512n]);
  assert.equal(waterfall(common,m-1n).net,18299170121119875201n);
  const before = waterfall(sequential,99999n);
  assert.equal(before.stages[0].net,99319n);
  assert.equal(before.net,99199n);
  assert.equal(inverse({synthetic:true,stages:[sequential.stages[1]]},99200n).gross,99320n);
  const result=waterfall(sequential,100000n);
  assert.equal(result.fee*125n,result.gross);
  assert.deepEqual(result.idealRate,rational(49949n,6250000n));
});
test("F3 explicit invalid synthetic fee domains refuse",()=>{
  assert.throws(()=>waterfall({synthetic:true,stages:[]},1n));
  assert.throws(()=>waterfall({synthetic:true,stages:[{policy:"printed-largest-remainder",legs:[{id:"a",rate:rational(1n)}]}]},1n));
  assert.throws(()=>waterfall({synthetic:true,stages:[{policy:"printed-largest-remainder",legs:[{id:"a",rate:rational(0n)},{id:"a",rate:rational(0n)}]}]},1n));
  assert.throws(()=>boundedFee(1n,rational(1n,3n),2n,1n));
  assert.throws(()=>boundedFee(1n,rational(1n,3n),-1n,1n));
});

// xorshift64: bigint-only reproducible gross sequence, including small and u64-wide values.
function* grosses(seed: bigint) {
  let n=seed;
  for(let i=0;i<2000;i++){
    n ^= (n<<13n)&U64_MAX; n ^= n>>7n; n ^= (n<<17n)&U64_MAX;
    yield i%2===0 ? n%20001n : n%(U64_MAX);
  }
}
for(const seed of [20261207n,1n,42n,314159n,2147483647n]){
  test("F3 seeded gross conservation, monotone total/net, allocation ceilings and inverse "+seed, ()=>{
    let admitted=0, refused=0;
    for(const gross of grosses(seed)){
      for(const sheet of [common,sequential]){
        const w=waterfall(sheet,gross);
        const next=waterfall(sheet,gross+1n);
        assert.ok(next.fee>=w.fee && next.net>=w.net);
        assert.equal(w.net+w.stages.flatMap(s=>s.legs).reduce((a,l)=>a+l.payable,0n),gross);
        for(const stage of w.stages){
          assert.equal(stage.net+stage.fee,stage.base);
          assert.equal(stage.legs.reduce((a,l)=>a+l.payable,0n),stage.fee);
          for(const l of stage.legs) assert.ok(l.payable>=l.lower&&l.payable<=l.ceiling);
        }
        if(w.net>0n){
          const candidate=inverse(sheet,w.net);
          assert.ok(candidate.gross<=gross);
          assert.equal(waterfall(sheet,candidate.gross).net,w.net);
          assert.ok(waterfall(sheet,candidate.gross-1n).net<w.net);
        }
      }
      const printed=waterfall(common,gross).stages[0];
      const required=printed.fee-printed.legs.slice(1).reduce((n,l)=>n+l.lower,0n);
      if(required>printed.legs[0].ceiling){
        assert.throws(()=>waterfall(q03,gross),/outside own allocation/);
        refused++;
      } else {
        const w=waterfall(q03,gross).stages[0];
        assert.equal(w.net+w.legs.reduce((n,l)=>n+l.payable,0n),gross);
        assert.equal(w.legs[0].payable,required);
        assert.deepEqual(w.legs.slice(1).map(l=>l.payable),printed.legs.slice(1).map(l=>l.lower));
        assert.ok(w.legs[0].payable<=w.legs[0].ceiling);
        admitted++;
      }
      const bounded=boundedFee(gross,rational(1n,3n),1n,200n);
      assert.ok(bounded.payable>=1n&&bounded.payable<=200n);
      assert.ok(boundedFee(gross+1n,rational(1n,3n),1n,200n).payable>=bounded.payable);
    }
    assert.ok(admitted>0&&refused>0);
  });
}

test("F3 Table A exhaustive gross 0..20000 uses exact independent integer witness",()=>{
  let priorNet=0n;
  for(let gross=0n; gross<=20000n; gross++){
    const w=waterfall(common,gross);
    const numerators=[60n,3n,5n,12n].map(b=>gross*b);
    const total=(gross*80n+9999n)/10000n;
    const floorSum=numerators.reduce((n,x)=>n+x/10000n,0n);
    const ordered=[0,1,2,3].sort((a,b)=>numerators[a]%10000n>numerators[b]%10000n?-1:numerators[a]%10000n<numerators[b]%10000n?1:a-b);
    const amounts=numerators.map((n,i)=>n/10000n+(BigInt(ordered.indexOf(i))<total-floorSum?1n:0n));
    assert.equal(w.fee,total,"gross "+gross);
    assert.deepEqual(w.stages[0].legs.map(l=>l.payable),amounts,"gross "+gross);
    assert.ok(w.net>=priorNet,"gross "+gross);
    priorNet=w.net;
  }
});

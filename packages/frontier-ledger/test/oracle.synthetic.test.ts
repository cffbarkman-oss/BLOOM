/** Independent mathematical observer: no production fraction helpers, posting or reducers. */
import test from "node:test";
import assert from "node:assert/strict";
import { openSimulation } from "./fixtures.synthetic.js";
import { holderWeights } from "../src/holders.js";
import { chargeCapacity, boostCap, remainingUnits } from "../src/bounds.js";
import { claim, collection, delivery, direction, earning, grant, policy, price } from "./fixtures.synthetic.js";

const profiles = [
  { name: "P", period: 86400n, notice: 604800n, threshold: 500n, charge: 200n, boost: 500n, absolute: 100000n },
  { name: "P2", period: 43200n, notice: 172800n, threshold: 750n, charge: 100n, boost: 250n, absolute: 60000n }
];
for (const p of profiles) for (const seed of [13, 29, 20261203, 104729, 2147483647]) {
  test(`independent accounting prefix and interval oracle ${p.name} seed ${seed}, 2000 cases`, () => {
    let state = BigInt(seed);
    const draw = (n: bigint) => {
      state = (state * 1664525n + 1013904223n) % 4294967296n;
      return state % n;
    };
    for (let i = 0; i < 2000; i++) {
      const C = 1n + draw(5000n);
      const share = draw(1000001n);
      const O = 1n + draw(100n), F = 1n + draw(100n), X = 1n + draw(100n);
      const s = openSimulation({ ...policy([direction("Alice", share), direction("Bob", 1000000n - share)]),
        thresholdCents: p.threshold, noticeSeconds: p.notice, periodSeconds: p.period }, () => 10n);
      let fund = 0n, held = 0n, paid = 0n, operating = 0n, restricted = 0n, referral = 0n;
      let accrued = 0n;
      // Linear independent model in millionths only because all generated split denominators divide 10^6.
      const prefix = () => {
        const snapshot = s.snapshot();
        assert.equal(s.balance("beneficiary-liabilities", "available"), fund - held - paid);
        assert.equal(s.balance("beneficiary-liabilities", "reserved"), held);
        assert.equal(s.balance("beneficiary-liabilities", "referral"), referral);
        assert.equal(s.balance("bark-operating-money", "available"), operating);
        assert.equal(s.balance("restricted-programme-funds", "available"), restricted);
        assert.equal(snapshot.receipts.length, paid > 0n ? 1 : 0);
        for (const [id, multiplier] of [["Alice", share], ["Bob", 1000000n - share]] as const) {
          const lot = snapshot.lots.find(l => l.instruction === id);
          const e = accrued * multiplier;
          const r = e - (id === "Alice" ? paid * 1000000n : 0n);
          const v = id === "Alice" ? held * 1000000n : 0n;
          if (e === 0n) { assert.equal(lot, undefined); continue; }
          assert.ok(lot);
          assert.equal(lot.earned.numerator * 1000000n, e * lot.earned.denominator);
          assert.equal(lot.remaining.numerator * 1000000n, r * lot.remaining.denominator);
          assert.equal(lot.locked.numerator * 1000000n, v * lot.locked.denominator);
        }
      };
      prefix();
      s.accrue(earning(C)); accrued = C; prefix();
      const cash = { ...collection(C), operating: O, restricted: F, referral: X, grossDebit: C + O + F + X };
      assert.equal(s.canClaim(claim(1n), price, grant(claim(1n))), false);
      s.collect(cash); fund = C; operating = O; restricted = F; referral = X; prefix();
      s.collect(cash); s.accrue(earning(C)); prefix();
      const max = C * share / 1000000n;
      const q = max > 0n ? max : 1n;
      const r = claim(q);
      const quote = { ...price, centsPerUnit: { numerator: 10n, denominator: 3n } };
      const allowed = q <= max && q * 10n >= p.threshold * 3n;
      assert.equal(s.canClaim(r, quote, grant(r)), allowed);
      if (allowed) {
        s.reserve(r, quote, grant(r)); held = q; prefix();
        s.reserve(r, quote, grant(r)); prefix();
        s.settle(delivery(q)); held = 0n; paid = q; prefix();
        s.settle(delivery(q)); prefix();
      } else { assert.throws(() => s.reserve(r, quote, grant(r))); prefix(); }

      // Independent direct interval integration; no per-account event reducer or exact helper.
      const a = 1n + draw(50n), b = 1n + draw(50n), excluded = 1n + draw(50n);
      const u = 1n + draw(a), v = 1n + draw(b + u);
      const t1 = p.period / 4n, t2 = p.period * 3n / 4n;
      const history = { synthetic: true as const, complete: true, start: 0n, end: p.period,
        supply: a + b + excluded, excludedOwners: ["pool"], accounts: [
          { id: "a", owner: "Alice", opening: a, closing: a - u + v },
          { id: "b", owner: "Bob", opening: b, closing: b + u - v },
          { id: "x", owner: "pool", opening: excluded, closing: excluded }
        ], transfers: [
          { id: "later", time: t2, ordinal: 1n, from: "b", to: "a", units: v },
          { id: "earlier", time: t1, ordinal: 0n, from: "a", to: "b", units: u }
        ] };
      const weights = holderWeights(history, p.period);
      const w = a * t1 + (a - u) * (t2 - t1) + (a - u + v) * (p.period - t2);
      assert.equal(weights.get("Alice"), w);
      assert.equal(weights.get("Bob"), (a + b) * p.period - w);
      assert.equal(weights.has("pool"), false);

      const basis = draw(4000000n);
      const cap = basis * p.boost < p.absolute * 10000n ? basis * p.boost : p.absolute * 10000n;
      const actual = boostCap(basis, p.absolute, p.boost);
      assert.equal(actual.numerator * 10000n, cap * actual.denominator);
      assert.equal(chargeCapacity(q, p.charge), q * p.charge / 10000n);
      const spend = draw(100000n);
      const remainder = cap - spend * 10000n;
      const units = remainder > 0n ? (remainder * 2n) / 30000n : 0n;
      assert.equal(remainingUnits(actual, { numerator: spend, denominator: 1n }, { numerator: 3n, denominator: 2n }), units);
    }
  });
}

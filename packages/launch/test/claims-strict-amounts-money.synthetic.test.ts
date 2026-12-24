// Money check for the claim ledger. It is written apart from claims-strict-amounts.synthetic.test.ts and
// shares nothing with it. A generated sequence of accruals and claims runs next to a second set of books kept here.
// The expected outcome of every step comes from these books, never from what the ledger reports.
// Synthetic amounts and accounts only.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ClaimLedger, type FeeBucket } from "../src/claims.js";

const BUCKETS = [
  "creator", "protocol", "referral", "holders", "liquidity", "surplusCreator", "surplusProtocol", "leftover",
] as const satisfies readonly FeeBucket[];

/** What untyped callers send for an amount of `units`: JSON text, numbers, null, wrappers. */
const DISGUISES: readonly ((units: bigint) => unknown)[] = [
  units => units.toString(),
  units => Number(units),
  () => null,
  units => Object(units),
  units => [units],
  units => units.toString() + "n",
  units => ({ valueOf: () => units }),
  () => "",
  () => Number.NaN,
  () => false,
];

/** A fixed 64-bit linear congruential generator, so every run replays the same sequence. */
function generator(seed: bigint): (bound: bigint) => bigint {
  let word = seed;
  return bound => {
    word = BigInt.asUintN(64, word * 6364136223846793005n + 1442695040888963407n);
    // The low bits of such a generator repeat quickly, so only the high half is used.
    return (word >> 32n) % bound;
  };
}

function run(seed: bigint, steps: number) {
  const draw = generator(seed);
  const pick = <T>(list: readonly T[]): T => list[Number(draw(BigInt(list.length)))]!;
  /** Mostly small amounts that collide with balances, sometimes one above the u64 range. */
  const units = (): bigint => draw(8n) === 0n ? draw(1n << 32n) * (1n << 40n) + draw(1n << 32n) : draw(50n);

  const ledger = new ClaimLedger();
  const books = BUCKETS.map((bucket, index) => {
    const account = "account-" + bucket;
    const open = index % 2 === 0;
    ledger.setPolicy(bucket, { claimer: "claimer-" + bucket, canonicalDestination: account, permissionless: open });
    return { bucket, account, payer: open ? "anyone" : "claimer-" + bucket, accrued: 0n, claimed: 0n };
  });
  const seen = { accrued: 0, partial: 0, whole: 0, tooMuch: 0, nothing: 0, redirected: 0, wrongAccrual: 0, wrongClaim: 0 };

  const reconcile = (step: string) => {
    let remaining = 0n;
    for (const book of books) {
      const left = ledger.balance(book.bucket);
      assert.equal(typeof left, "bigint", step);
      assert.ok(left >= 0n, step);
      assert.strictEqual(book.claimed + left, book.accrued, step + ": " + book.bucket);
      remaining += book.accrued - book.claimed;
    }
    assert.strictEqual(ledger.total(), remaining, step);
  };

  for (let index = 0; index < steps; index++) {
    const step = "seed " + seed.toString() + " step " + index.toString();
    const book = pick(books);
    const owed = book.accrued - book.claimed;
    switch (Number(draw(7n))) {
      case 0:
      case 1: {
        const amount = units();
        ledger.accrue(book.bucket, amount);
        book.accrued += amount;
        seen.accrued++;
        break;
      }
      case 2: {
        const amount = units();
        const result = ledger.claim(book.bucket, book.payer, book.account, amount);
        if (amount === 0n) {
          assert.deepStrictEqual(result, { ok: false, reason: "non-positive-amount" }, step);
          seen.nothing++;
        } else if (amount > owed) {
          assert.deepStrictEqual(result, { ok: false, reason: "insufficient-balance" }, step);
          seen.tooMuch++;
        } else {
          assert.deepStrictEqual(result, { ok: true, amount }, step);
          book.claimed += amount;
          seen.partial++;
        }
        break;
      }
      case 3: {
        const result = ledger.claim(book.bucket, book.payer, book.account);
        if (owed === 0n) {
          assert.deepStrictEqual(result, { ok: false, reason: "non-positive-amount" }, step);
          seen.nothing++;
        } else {
          assert.deepStrictEqual(result, { ok: true, amount: owed }, step);
          book.claimed += owed;
          seen.whole++;
        }
        break;
      }
      case 4: {
        const amount = pick(DISGUISES)(1n + draw(owed + 1n)) as bigint;
        assert.throws(() => ledger.accrue(book.bucket, amount), TypeError, step);
        seen.wrongAccrual++;
        break;
      }
      case 5: {
        const amount = pick(DISGUISES)(1n + draw(owed + 1n)) as bigint;
        assert.throws(() => ledger.claim(book.bucket, book.payer, book.account, amount), TypeError, step);
        seen.wrongClaim++;
        break;
      }
      default: {
        const other = pick(books);
        if (other === book) break;
        assert.deepStrictEqual(ledger.claim(book.bucket, book.payer, other.account),
          { ok: false, reason: "destination-not-canonical" }, step);
        seen.redirected++;
      }
    }
    reconcile(step);
  }

  // Close the books: what is still owed is paid in one claim, with nothing left or invented.
  for (const book of books) {
    const owed = book.accrued - book.claimed;
    const result = ledger.claim(book.bucket, book.payer, book.account);
    assert.deepStrictEqual(result, owed === 0n ? { ok: false, reason: "non-positive-amount" } : { ok: true, amount: owed });
    book.claimed += owed;
    assert.strictEqual(book.claimed, book.accrued, book.bucket);
  }
  reconcile("closing");
  assert.strictEqual(ledger.total(), 0n);
  return { seen, accrued: books.map(book => book.accrued) };
}

test("accrued equals claimed plus remaining after every step, wrong amounts included", () => {
  for (const seed of [1n, 2n, 3n, 0x5eedn]) {
    const { seen, accrued } = run(seed, 2_500);
    // Every kind of step ran many times, and every bucket took in more than a number can count exactly.
    for (const [kind, count] of Object.entries(seen)) assert.ok(count >= 40, seed.toString() + " " + kind + " " + count.toString());
    for (const total of accrued) assert.ok(total > BigInt(Number.MAX_SAFE_INTEGER), seed.toString());
  }
});

test("the wrong amounts between valid steps change no payout", () => {
  // The same valid steps with and without wrong amounts in between: identical payouts, to the last unit.
  const draw = generator(77n);
  const policy = { claimer: "claimer", canonicalDestination: "account", permissionless: true };
  const clean = new ClaimLedger();
  const noisy = new ClaimLedger();
  for (const ledger of [clean, noisy]) ledger.setPolicy("creator", policy);
  let paid = 0n;
  let earned = 0n;
  for (let step = 0; step < 1_000; step++) {
    const fee = draw(1n << 32n) * draw(1n << 32n);
    const label = "step " + step.toString();
    for (const disguise of DISGUISES) {
      assert.throws(() => noisy.accrue("creator", disguise(fee) as bigint), TypeError, label);
      assert.throws(() => noisy.claim("creator", "anyone", "account", disguise(fee) as bigint), TypeError, label);
    }
    clean.accrue("creator", fee);
    noisy.accrue("creator", fee);
    earned += fee;
    const part = 1n + draw(1n << 32n);
    const expected = clean.claim("creator", "anyone", "account", part);
    assert.deepStrictEqual(noisy.claim("creator", "anyone", "account", part), expected, label);
    if (expected.ok) paid += expected.amount;
    assert.strictEqual(noisy.balance("creator"), earned - paid, label);
  }
  assert.ok(paid > 0n && earned > paid);
  assert.deepStrictEqual(noisy.claim("creator", "anyone", "account"), { ok: true, amount: earned - paid });
  assert.strictEqual(noisy.total(), 0n);
});

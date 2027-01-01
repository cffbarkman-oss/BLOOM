import assert from "node:assert/strict";
import { test } from "node:test";
import { encodeBase58 } from "@bark/solana";
import { portfolioPrivacyPort } from "../src/portfolio-privacy.js";
import { PortfolioStore, type PortfolioCandleClose, type PortfolioSnapshot } from "../src/portfolio.js";
import { WalletTrackingInputError, WalletTrackingStore } from "../src/store.js";

/** Written out here on purpose: changing the source constant must fail these tests. */
const LIMIT = 200;
/** A global snapshot cap one full history and fifty more closes reach exactly. */
const SMALL_CAP = LIMIT + 50;
const CAPACITY = ["conflict", "Synthetic portfolio capacity reached"] as const;
const OUT_OF_ORDER = ["bad_request", "Out-of-order portfolio candle close"] as const;
const UNBOUND = ["bad_request", "Unbound synthetic portfolio candle close"] as const;

const wallet = (value: number) => encodeBase58(new Uint8Array(32).fill(value));
const ADDRESS = wallet(7), MINT = wallet(10), QUOTE = wallet(13);
const local = { synthetic: true, chain: "solana-localnet" } as const;
const at = (n: number) => n * 60;
const close = (n: number): PortfolioCandleClose =>
  ({ ...local, mint: MINT, quoteMint: QUOTE, quoteDecimals: 6, source: "candles", closedAt: at(n) });

/** One shared wallet of 1.00 token. Close `n` is priced at `n`, so each snapshot's value names its close.
 * The one balance has to count at every close, so the age limit covers them all. */
function setup(closes: number, maxEntries?: number) {
  const tracking = new WalletTrackingStore({ enabled: true });
  const portfolio = new PortfolioStore({ tracking, quoteMint: QUOTE, quoteDecimals: 6, staleSeconds: at(closes),
    ...(maxEntries === undefined ? {} : { maxEntries }) });
  portfolio.observeBalance({ ...local, address: ADDRESS, mint: MINT, decimals: 2, amountBaseUnits: 100n,
    observedAt: 30, source: "balances" });
  for (let n = 1; n <= closes; n += 1) {
    portfolio.observePrice({ ...local, mint: MINT, decimals: 2, quoteMint: QUOTE, quoteDecimals: 6,
      numerator: BigInt(n), denominator: 1n, observedAt: at(n), source: "candles", candleClosed: true });
  }
  const follow = (user: string) => {
    const { id } = tracking.add(user, { address: ADDRESS, label: "Watch" }, 1, user)!;
    const record = (n: number) => portfolio.recordClose(user, id, close(n))!;
    const history = () => portfolio.history(user, id)!;
    const fill = (from: number, to: number) => { for (let n = from; n <= to; n += 1) record(n); };
    return { user, id, record, history, fill };
  };
  return { tracking, portfolio, follow };
}
function refused([code, message]: readonly [string, string]) {
  return (error: unknown) => error instanceof WalletTrackingInputError && error.code === code && error.message === message;
}
/** Which closes a history holds, checking that each snapshot still carries its own time and value. */
function held(history: readonly PortfolioSnapshot[]): number[] {
  return history.map(snapshot => {
    const n = Number(snapshot.totalValueBaseUnits);
    assert.equal(snapshot.asOf, at(n));
    return n;
  });
}
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, index) => from + index);
/** Record closes in turn across wallets until the store refuses one, and count the accepted ones. */
function slotsLeft(wallets: readonly { readonly record: (n: number) => unknown; readonly from: number }[]): number {
  let accepted = 0;
  for (const { record, from } of wallets) {
    for (let n = from; n < from + LIMIT; n += 1) {
      try {
        record(n);
      } catch (error) {
        assert.ok(refused(CAPACITY)(error), String(error));
        return accepted;
      }
      accepted += 1;
    }
  }
  assert.fail("the store never reached its global cap");
}

test("close 201 replaces the oldest snapshot and becomes the newest", () => {
  const alice = setup(LIMIT + 1).follow("alice");
  alice.fill(1, LIMIT);
  assert.deepEqual(held(alice.history()), range(1, LIMIT));
  const newest = alice.record(LIMIT + 1);
  assert.equal(newest.totalValueBaseUnits, "201");
  assert.equal(alice.history().length, LIMIT);
  assert.equal(alice.history().at(-1), newest);
  assert.deepEqual(held(alice.history()), range(2, LIMIT + 1));
});

test("a long run always holds exactly the newest closes in order", () => {
  const last = 2 * LIMIT + 37;
  const { portfolio, follow } = setup(last);
  const alice = follow("alice");
  for (let n = 1; n <= last; n += 1) {
    alice.record(n);
    assert.deepEqual(held(alice.history()), range(Math.max(1, n - LIMIT + 1), n));
  }
  // The subject's own export follows the same window: one snapshot row and one holding row per retained close.
  const exported = portfolioPrivacyPort(portfolio).exportRows("alice")
    .map(row => row.fields.find(field => field.name === "asOf")?.value);
  assert.deepEqual(exported, range(last - LIMIT + 1, last).flatMap(n => [at(n), at(n)]));
});

test("repeating a retained close returns the same snapshot and rolls nothing", () => {
  const alice = setup(LIMIT + 5).follow("alice");
  alice.fill(1, LIMIT + 5);
  const before = alice.history();
  for (const snapshot of before) assert.equal(alice.record(snapshot.asOf / 60), snapshot);
  assert.equal(alice.history(), before);
});

test("a dropped close is refused as out of order", () => {
  const alice = setup(LIMIT + 3).follow("alice");
  alice.fill(1, LIMIT + 3);
  const before = alice.history();
  for (const dropped of [1, 2, 3]) assert.throws(() => alice.record(dropped), refused(OUT_OF_ORDER));
  assert.equal(alice.record(4), before[0]);
  assert.equal(alice.history(), before);
});

test("at a full global cap a full history still rolls while a shorter one is refused", () => {
  const { follow } = setup(LIMIT + 9, SMALL_CAP);
  const alice = follow("alice"), bob = follow("bob"), carol = follow("carol");
  alice.fill(1, LIMIT);
  bob.fill(1, 49);
  bob.record(51);
  for (let n = LIMIT + 1; n <= LIMIT + 9; n += 1) {
    alice.record(n);
    assert.throws(() => bob.record(52), refused(CAPACITY));
    assert.throws(() => carol.record(1), refused(CAPACITY));
  }
  assert.deepEqual(held(alice.history()), range(10, LIMIT + 9));
  assert.deepEqual(held(bob.history()), [...range(1, 49), 51]);
  assert.deepEqual(carol.history(), []);
  // The cap is the last check: a repeat, a late close and an unbound close keep their own answers.
  assert.equal(bob.record(51), bob.history().at(-1));
  assert.throws(() => bob.record(50), refused(OUT_OF_ORDER));
  assert.throws(() => bob.record(LIMIT + 10), refused(UNBOUND));
  assert.throws(() => alice.record(LIMIT + 10), refused(UNBOUND));
});

/** A rolled wallet holds 200 slots, not one per close it ever recorded, and retiring it returns those 200. */
function freesItsSlots(retire: (store: ReturnType<typeof setup>, user: string, id: string) => void): void {
  const store = setup(LIMIT + 9, SMALL_CAP);
  const alice = store.follow("alice"), bob = store.follow("bob"), carol = store.follow("carol");
  alice.fill(1, LIMIT + 9);
  assert.equal(slotsLeft([{ record: bob.record, from: 1 }]), SMALL_CAP - LIMIT);
  retire(store, alice.user, alice.id);
  assert.equal(slotsLeft([{ record: carol.record, from: 1 }, { record: bob.record, from: 51 }]), LIMIT);
  assert.equal(bob.history().length + carol.history().length, SMALL_CAP);
}

test("removing a rolled wallet frees exactly its 200 global slots", () => {
  freesItsSlots(({ tracking }, user, id) => assert.equal(tracking.remove(user, id), true));
});

test("purging a rolled wallet frees exactly its 200 global slots", () => {
  freesItsSlots(({ portfolio }, user) => {
    portfolio.tombstoneSubject(user);
    portfolio.purgeSubject(user);
  });
});

test("history arrays returned earlier are frozen and never change", () => {
  const alice = setup(LIMIT + 2).follow("alice");
  alice.fill(1, LIMIT);
  const full = alice.history(), copy = [...full];
  alice.record(LIMIT + 1);
  const rolled = alice.history(), rolledCopy = [...rolled];
  alice.record(LIMIT + 2);
  assert.deepEqual(held(full), range(1, LIMIT));
  assert.deepEqual(held(rolled), range(2, LIMIT + 1));
  for (const [array, original] of [[full, copy], [rolled, rolledCopy]] as const) {
    assert.ok(array.every((snapshot, index) => snapshot === original[index]));
  }
  for (const array of [full, rolled, alice.history()]) assert.ok(Object.isFrozen(array));
  assert.throws(() => (alice.history() as PortfolioSnapshot[]).pop(), TypeError);
});

test("a failed snapshot leaves the history and the global count untouched", t => {
  const { follow } = setup(LIMIT + 1, SMALL_CAP);
  const alice = follow("alice"), bob = follow("bob"), carol = follow("carol");
  alice.fill(1, LIMIT);
  bob.fill(1, 10);
  const before = [alice.history(), bob.history()];
  const freeze = Object.freeze;
  const mocked = t.mock.method(Object, "freeze", (value: object) => {
    if ("asOf" in value) throw new Error("test snapshot failure");
    return freeze(value);
  });
  assert.throws(() => alice.record(LIMIT + 1), /test snapshot failure/);
  assert.throws(() => bob.record(11), /test snapshot failure/);
  assert.throws(() => carol.record(1), /test snapshot failure/);
  mocked.mock.restore();
  assert.equal(alice.history(), before[0]);
  assert.equal(bob.history(), before[1]);
  assert.deepEqual(carol.history(), []);
  assert.equal(slotsLeft([{ record: bob.record, from: 11 }]), SMALL_CAP - LIMIT - 10);
  alice.record(LIMIT + 1);
  assert.deepEqual(held(alice.history()), range(2, LIMIT + 1));
});

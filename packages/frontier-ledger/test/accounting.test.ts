import test from "node:test";
import assert from "node:assert/strict";
import * as publicLedger from "../src/index.js";
import { spawnSync } from "node:child_process";
import { splitCreatorShare } from "../src/session.js";
import { openSimulation, matrix } from "./fixtures.synthetic.js";
import { DAY, holderWeights } from "../src/holders.js";
import { decodeFraction, exact, plus } from "../src/exact.js";
import { claim, collection, delivery, direction, earning, policy, price, occurrence, grant } from "./fixtures.synthetic.js";

test("F05 activation requires Q03", () => {
  assert.deepEqual(Object.keys(publicLedger), []);
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", 'import "@bark/frontier-ledger"'], {
    env: { BARK_FRONTIER_PROFILE: "test", BARK_FRONTIER_F05: "test" }, encoding: "utf8"
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /OwnerDecisionPending/);
});

test("§5a.3.1 creator allocations, pending pools and independent custody", () => {
  const d = [direction("Alice", 400000n), direction("pool", 500000n, "holder-pool"), direction("charity", 100000n, "charity-held")];
  const s = openSimulation(policy(d), () => 1n);
  s.accrue(earning(7n));
  assert.deepEqual(s.snapshot().lots.map(l => l.remaining), [exact(14n, 5n), exact(7n, 10n), exact(7n, 2n)]);
  assert.equal(s.canClaim(claim(1n), price, grant(claim(1n))), false);
  s.collect({ ...collection(7n), referral: 3n, operating: 10n, restricted: 2n, grossDebit: 22n });
  assert.equal(s.snapshot().journal.reduce((sum, m) => sum + m.units, 0n), 22n);
  assert.equal(s.balance("beneficiary-liabilities", "available"), 7n);
  assert.equal(s.canClaim(claim(3n), price, grant(claim(3n))), false);
  const invalid = openSimulation(policy([direction("Alice", 999999n)]), () => 1n);
  invalid.accrue(earning(7n));
  assert.equal(invalid.snapshot().lots[0].purpose, "pending");
  assert.deepEqual(invalid.snapshot().lots[0].remaining, exact(7n));
});

test("§5a.3.2 funded exact thirds over 30 days survive a single discharge", () => {
  const s = openSimulation(policy([direction("pool", 1000000n, "holder-pool")]), () => 31n * DAY);
  for (let k = 0n; k < 30n; k++) {
    s.accrue({ ...earning(1n), occurrence: k * DAY, ...occurrence("earning-" + k) });
    s.collect({ ...collection(1n), ...occurrence("collection-" + k) });
    s.close({
      synthetic: true, project: "P", mint: "M", earningsComplete: true, start: k * DAY, end: (k + 1n) * DAY,
      complete: true, supply: 3n, accounts: ["Alice", "Bob", "Carol"].map(owner => ({ id: owner, owner, opening: 1n, closing: 1n })),
      excludedOwners: ["pool"], transfers: []
    });
    if (k < 2n) assert.equal(s.canClaim(claim(1n), price, grant(claim(1n))), false);
    if (k === 2n) { s.reserve(claim(1n), price, grant(claim(1n))); s.settle(delivery(1n)); }
    for (const owner of ["Alice", "Bob", "Carol"]) {
      const expected = k + 1n - (owner === "Alice" && k >= 2n ? 3n : 0n);
      // Cross-products with denominator 3, independent of production exact helpers.
      const total = s.snapshot().lots.filter(l => l.instruction === owner)
        .reduce((n, l) => n + l.remaining.numerator * (3n / l.remaining.denominator), 0n);
      assert.equal(total, expected);
    }
  }
  assert.equal(s.balance("beneficiary-liabilities", "available"), 29n);
  assert.equal(s.snapshot().receipts.length, 1);
});

test("§5a.3.3 complete token-time, same-period replay, reordered transfers and empty denominator", () => {
  const history = {
    synthetic: true as const, project: "P", mint: "M", earningsComplete: true, complete: true, start: 0n, end: DAY,
    supply: 9n, excludedOwners: ["pool"], accounts: [
      { id: "a1", owner: "Alice", opening: 2n, closing: 1n }, { id: "a2", owner: "Alice", opening: 1n, closing: 1n },
      { id: "b", owner: "Bob", opening: 1n, closing: 2n }, { id: "p", owner: "pool", opening: 5n, closing: 5n }],
    transfers: [{ id: "t1", time: 21600n, ordinal: 0n, from: "a1", to: "b", units: 2n },
    { id: "t2", time: 64800n, ordinal: 1n, from: "b", to: "a1", units: 1n }]
  };
  assert.deepEqual([...holderWeights(history)], [["Alice", 151200n], ["Bob", 194400n]]);
  const s = openSimulation(policy([direction("pool", 1000000n, "holder-pool")]), () => DAY);
  s.collect(collection(13n)); s.accrue(earning(13n));
  assert.throws(() => s.close({ ...history, complete: false }));
  s.close(history); s.close({ ...history, transfers: [history.transfers[1], ...history.transfers] });
  for (const [owner, q, owed, rest] of [["Alice", 5n, 91n, 11n], ["Bob", 7n, 117n, 5n]] as const) {
    assert.deepEqual(s.snapshot().lots.find(l => l.instruction === owner)?.earned, exact(owed, 16n));
    s.reserve(claim(q, owner), price, grant(claim(q, owner))); s.settle(delivery(q, owner));
    assert.deepEqual(s.snapshot().lots.find(l => l.instruction === owner)?.remaining, exact(rest, 16n));
  }
  assert.equal(s.balance("beneficiary-liabilities", "available"), 1n);
  assert.throws(() => s.accrue({ ...earning(1n), ...occurrence("late") }));
  assert.equal(s.snapshot().held, true);
  const empty = openSimulation(policy([direction("pool", 1000000n, "holder-pool")]), () => DAY);
  empty.accrue(earning(13n));
  empty.close({ ...history, accounts: [history.accounts[3]], supply: 5n, transfers: [] });
  assert.deepEqual(empty.snapshot().lots.map(l => l.remaining), [exact(13n)]);
});

test("§5a.3.4 conservative price threshold and exclusive expiry", () => {
  let clock = 99n;
  const s = openSimulation(policy(), () => clock);
  s.collect(collection(151n)); s.accrue(earning(151n));
  const bounds = { ...price, centsPerUnit: exact(10n, 3n), expires: 100n };
  for (const q of [149n, 150n, 151n]) assert.equal(s.canClaim(claim(q), bounds, grant(claim(q))), q >= 150n);
  clock = 100n;
  assert.equal(s.canClaim(claim(150n), bounds, grant(claim(150n))), false);
});

test("§5a.3.5 immutable future epochs, late ingest and notice boundary", () => {
  const old = policy();
  const version = { id: "new", effective: 691200n, notice: 3600n, directions: [direction("Bob", 1000000n)] };
  for (const early of [608399n, 608400n]) assert.throws(() => openSimulation({
    ...old, versions: [...old.versions,
    { ...version, effective: early }]
  }, () => 0n));
  const s = openSimulation({ ...old, versions: [...old.versions, version] }, () => 700000n);
  s.accrue({ ...earning(5n), occurrence: 691200n }); s.accrue({ ...earning(4n), ...occurrence("old"), occurrence: 691199n });
  assert.deepEqual(s.snapshot().lots.map(l => [l.instruction, l.earned]), [["Bob", exact(5n)], ["Alice", exact(4n)]]);
});

test("§5a.3.7–9 duplicate facts, segregated backing and delivery exactly once", () => {
  const s = openSimulation(policy(), () => 98n);
  assert.throws(() => s.accrue({ ...earning(1n), finalized: false }));
  s.accrue(earning(1n)); s.accrue(earning(1n));
  s.collect({ ...collection(0n), operating: 500n, restricted: 100n, referral: 3n, grossDebit: 603n });
  assert.equal(s.canClaim(claim(1n), price, grant(claim(1n))), false);
  s.collect({ ...collection(1n), ...occurrence("cash") });
  s.reserve(claim(1n), price, grant(claim(1n))); s.reserve(claim(1n), price, grant(claim(1n)));
  assert.throws(() => s.reserve({ ...claim(1n), idempotencyKey: "other" }, price, grant({ ...claim(1n), idempotencyKey: "other" })));
  assert.throws(() => s.settle({ ...delivery(1n), finalized: false }));
  assert.equal(s.balance("beneficiary-liabilities", "reserved"), 1n);
  s.settle(delivery(1n)); s.settle(delivery(1n));
  assert.equal(s.snapshot().receipts.length, 1);
  assert.equal(s.balance("beneficiary-liabilities", "reserved"), 0n);
  assert.deepEqual(s.snapshot().lots[0].remaining, exact(0n));
  assert.throws(() => s.accrue({ ...earning(2n) }));
  assert.equal(s.snapshot().held, true);

  // CLAUDE-money-ledger-003 a reservation cannot take backing that covers other rights
  {
    // Half funded, equal rights: neither beneficiary may reserve, whoever asks first.
    const shared = openSimulation(policy([direction("Alice", 500000n), direction("Bob", 500000n)]), () => 1n);
    shared.accrue(earning(8n)); shared.collect(collection(4n));
    for (const who of ["Alice", "Bob"]) for (const amount of [4n, 1n]) {
      const r = claim(amount, who);
      assert.equal(shared.canClaim(r, price, grant(r)), false, who + " " + amount);
      assert.throws(() => shared.reserve(r, price, grant(r)), /other outstanding rights/);
    }
    // With 6 of 8 collected each may reserve the 2 that are left once the other is covered in full.
    shared.collect({ ...collection(2n), ...occurrence("collect-more") });
    const alice = claim(2n, "Alice"), bob = claim(2n, "Bob");
    assert.equal(shared.canClaim(claim(3n, "Alice"), price, grant(claim(3n, "Alice"))), false);
    shared.reserve(alice, price, grant(alice));
    // Alice's reservation is counted once: a second claim cannot use the same headroom again.
    const again = { ...claim(1n, "Alice"), id: "Alice-2", idempotencyKey: "claim-Alice-2" };
    assert.equal(shared.canClaim(again, price, grant(again)), false);
    // Bob is not worse off for claiming second, before or after Alice is paid.
    assert.equal(shared.canClaim(bob, price, grant(bob)), true);
    shared.settle(delivery(2n, "Alice"));
    shared.reserve(bob, price, grant(bob));
    shared.settle(delivery(2n, "Bob"));
    // Two units now back two rights of 2 each: neither may take them until the rest is collected.
    assert.equal(shared.balance("beneficiary-liabilities", "available"), 2n);
    const bobAgain = { ...claim(1n, "Bob"), id: "Bob-2", idempotencyKey: "claim-Bob-2" };
    for (const r of [again, bobAgain]) assert.equal(shared.canClaim(r, price, grant(r)), false);
    shared.collect({ ...collection(2n), ...occurrence("collect-rest") });
    for (const r of [again, bobAgain]) assert.equal(shared.canClaim(r, price, grant(r)), true);

    // Undistributed pools and held shares are rights too.
    const pooled = openSimulation(policy([
      direction("Alice", 400000n), direction("pool", 500000n, "holder-pool"), direction("Carol", 100000n, "charity-held"),
    ]), () => 1n);
    pooled.accrue(earning(10n)); pooled.collect(collection(4n));
    assert.equal(pooled.canClaim(claim(4n), price, grant(claim(4n))), false);
    pooled.collect({ ...collection(6n), ...occurrence("collect-more") });
    assert.equal(pooled.canClaim(claim(4n), price, grant(claim(4n))), true);

    // A sole right-holder may still claim the funded part of its own right: no one else is short.
    const sole = openSimulation(policy(), () => 1n);
    sole.accrue(earning(8n)); sole.collect(collection(3n));
    sole.reserve(claim(3n), price, grant(claim(3n)));
    assert.equal(sole.balance("beneficiary-liabilities", "reserved"), 3n);
  }
});

test("§5a.3.11 an unexplained source debit holds the scope and preserves rights", () => {
  const s = openSimulation(policy(), () => 1n);
  s.accrue(earning(8n)); s.collect(collection(8n)); s.reserve(claim(3n), price, grant(claim(3n)));
  assert.throws(() => s.settle({ ...delivery(3n), sourceDebit: 4n }));
  const state = s.snapshot();
  assert.ok(state.held); assert.equal(state.receipts.length, 0);
  assert.deepEqual(state.lots[0].remaining, exact(8n));
  assert.throws(() => s.settle({ ...delivery(3n), ...occurrence("new-attempt") }));
  assert.throws(() => s.balance("beneficiary-liabilities", "available"));
  assert.equal(s.canClaim({ ...claim(1n), idempotencyKey: "next" }, price, grant({ ...claim(1n), idempotencyKey: "next" })), false);

  // CLAUDE-money-ledger-001 a vault debit that names no reservation is recorded and holds the scope
  {
    const s = openSimulation(policy(), () => 1n);
    s.accrue(earning(8n)); s.collect(collection(8n));
    // Evidence that never left this vault is refused without a hold: nothing is missing here.
    const elsewhere = { ...delivery(3n), claimKey: "never-reserved", source: "other-vault", ...occurrence("elsewhere") };
    const noDebit = { ...delivery(0n), claimKey: "never-reserved", ...occurrence("no-debit") };
    for (const observation of [elsewhere, noDebit]) assert.throws(() => s.settle(observation), /no reserved claim/);
    assert.deepEqual([s.snapshot().held, s.snapshot().faults.length], [false, 0]);
    assert.equal(s.balance("beneficiary-liabilities", "available"), 8n);

    // Three units left the vault under a claim key this ledger never reserved.
    const stray = { ...delivery(3n), claimKey: "never-reserved", ...occurrence("stray-debit") };
    assert.throws(() => s.settle(stray), /unexplained delivery/);
    const state = s.snapshot();
    assert.equal(state.held, true);
    assert.deepEqual(state.faults.map(f => [f.reason, f.effect.effectId, f.effect.sourceDebit]),
      [["unexplained delivery", stray.effectId, 3n]]);
    // Rights are preserved, nothing is discharged, and the missing units are no longer spendable.
    assert.equal(state.receipts.length, 0);
    assert.deepEqual(state.lots[0].remaining, exact(8n));
    assert.throws(() => s.balance("beneficiary-liabilities", "available"), /custody unavailable/);
    assert.equal(s.canClaim(claim(8n), price, grant(claim(8n))), false);
    // The same observation again is a duplicate; a contradicting one is refused. The record stays single.
    s.settle(stray);
    assert.throws(() => s.settle({ ...stray, sourceDebit: 4n }));
    assert.equal(s.snapshot().faults.length, 1);
  }

  // CLAUDE-money-ledger-001 a vault debit outside the reserved expense budget is recorded and holds the scope
  {
    const budgeted = { ...policy(), operatingBudget: { intent: "fees", destination: "network", maximum: 2n } };
    const expense = (label: string, patch: Partial<ReturnType<typeof delivery>> = {}) =>
      ({ ...delivery(2n), claimKey: "fees", destination: "network", ...occurrence(label), ...patch });
    const cases: [string, (s: ReturnType<typeof openSimulation>) => void, ReturnType<typeof expense>][] = [
      ["another intent", s => s.reserveExpenses("fees"), expense("other-intent", { claimKey: "other-intent" })],
      ["budget never reserved", () => undefined, expense("unreserved")],
    ];
    for (const [label, prepare, stray] of cases) {
      const s = openSimulation(budgeted, () => 1n);
      s.collect({ ...collection(0n), operating: 5n, grossDebit: 5n });
      prepare(s);
      assert.throws(() => s.recordExpense(stray), /unexplained expense/, label);
      const state = s.snapshot();
      assert.equal(state.held, true, label);
      assert.deepEqual(state.faults.map(f => [f.reason, f.effect.effectId]), [["unexplained expense", stray.effectId]], label);
    }
    // No budget in the policy at all: the debit is still a debit of this vault.
    const bare = openSimulation(policy(), () => 1n);
    bare.collect({ ...collection(0n), operating: 5n, grossDebit: 5n });
    assert.throws(() => bare.recordExpense(expense("no-budget")), /unexplained expense/);
    assert.equal(bare.snapshot().held, true);
    // Evidence that did not debit this vault is refused without a hold.
    const s = openSimulation(budgeted, () => 1n);
    s.collect({ ...collection(0n), operating: 5n, grossDebit: 5n });
    assert.throws(() => s.recordExpense(expense("elsewhere", { claimKey: "other-intent", source: "other-vault" })), /unreserved expense/);
    assert.deepEqual([s.snapshot().held, s.snapshot().faults.length], [false, 0]);
    // The reserved budget still works afterwards.
    s.reserveExpenses("fees");
    s.recordExpense(expense("paid"));
    assert.equal(s.balance("bark-operating-money", "reserved"), 0n);
  }
});

test("§5a.4 exact codec and split oracle at fixed seeds", () => {
  for (const v of ["01", "1e3", "1.0", "-0", "-1", ""]) assert.throws(() => decodeFraction({ numerator: v, denominator: "1" }));
  assert.throws(() => decodeFraction({ numerator: "2", denominator: "6" }));
  assert.throws(() => decodeFraction({ numerator: "0", denominator: "0" }));
  assert.deepEqual(plus(exact(1n, 7n), exact(1n, 11n)), exact(18n, 77n));
  for (const seed of [13, 29, 20261203, 104729, 2147483647]) {
    let v = BigInt(seed);
    for (let i = 0; i < 2000; i++) {
      v = (6364136223846793005n * v + 1n) % (1n << 96n);
      const n = v + 1n, d = BigInt(i + 1), rate = v % 1000001n;
      const allocations = splitCreatorShare(exact(n, d), [direction("Alice", rate), direction("Bob", 1000000n - rate)]);
      for (const { direction: dest, amount } of allocations)
        assert.equal(amount.numerator * d * 1000000n, amount.denominator * n * dest.shareMillionths);
    }
  }
});

test("wave-2 ledger property harness on fresh synthetic sessions", async () => {
  const { execFileSync } = await import("node:child_process");
  execFileSync(process.execPath, [new URL("../../../../scripts/frontier-ledger-properties.mjs", import.meta.url).pathname]);
});

test("§5a.3.4 and 6 separate charge and disabled boost bounds under P and P2", async () => {
  const { chargeCapacity, remainingUnits, boostCap } = await import("../src/bounds.js");
  assert.deepEqual([49n, 50n, 51n].map(n => chargeCapacity(n, 200n)), [0n, 1n, 1n]);
  assert.deepEqual([99n, 100n, 101n].map(n => chargeCapacity(n, 100n)), [0n, 1n, 1n]);
  assert.equal(remainingUnits(exact(10n), exact(0n), exact(7n, 3n)), 4n);
  assert.equal(remainingUnits(exact(10n), exact(7n), exact(7n, 3n)), 1n);
  assert.deepEqual(boostCap(1000000n, 100000n, 500n), exact(50000n));
  assert.deepEqual(boostCap(3000000n, 100000n, 500n), exact(100000n));
  assert.deepEqual(boostCap(1000000n, 60000n, 250n), exact(25000n));
  assert.equal(remainingUnits(exact(50000n), exact(45000n), exact(3n, 2n)), 3333n);
  assert.equal(chargeCapacity((1n << 64n) - 1n, 200n), 368934881474191032n);
});

test("§5a.3.10 partial batch in all six outcome orders", () => {
  for (const permutation of ["abc", "acb", "bac", "bca", "cab", "cba"]) {
    // Exact 3, 5 and 7 belong to three distinct compatible instructions.
    // Fund each under a separate version because 5/15 is not a millionth rate.
    const first = policy();
    const version = (id: string, k: bigint) => ({
      id, notice: (k - 1n) * 7n * DAY, effective: k * 7n * DAY,
      directions: [direction(id, 1000000n)]
    });
    const ledger = openSimulation({ ...first, versions: [...first.versions, version("Bob", 1n), version("Carol", 2n)] }, () => 15n * DAY);
    ledger.collect(collection(15n));
    for (const [k, owner, q] of [[0n, "Alice", 3n], [1n, "Bob", 5n], [2n, "Carol", 7n]] as const) {
      ledger.accrue({ ...earning(q), ...occurrence(owner), occurrence: k * 7n * DAY });
      ledger.reserve(claim(q, owner), price, grant(claim(q, owner)));
    }
    for (const kind of permutation) {
      if (kind === "a") { ledger.settle(delivery(3n)); ledger.settle(delivery(3n)); }
      if (kind === "b") assert.throws(() => ledger.settle({ ...delivery(5n, "Bob"), finalized: false }));
      if (kind === "c") { ledger.release({ ...delivery(0n, "Carol"), exposure: "permanently-closed", outcome: "verified-no-effect" }); ledger.release({ ...delivery(0n, "Carol"), exposure: "permanently-closed", outcome: "verified-no-effect" }); }
    }
    assert.equal(ledger.balance("beneficiary-liabilities", "available"), 7n);
    assert.equal(ledger.balance("beneficiary-liabilities", "reserved"), 5n);
    assert.equal(ledger.snapshot().receipts.length, 1);
    ledger.settle(delivery(5n, "Bob"));
    assert.deepEqual(ledger.snapshot().lots.map(l => l.remaining), [exact(0n), exact(0n), exact(7n)]);
    assert.equal(ledger.snapshot().receipts.length, 2);
  }
});

test("equivalent histories and replay preserve exact lot state, custody and one-use consent", () => {
  function run(order: readonly number[]) {
    const s = openSimulation(policy(), () => 1n);
    const facts = [{ ...earning(3n, 5n), ...occurrence("first") }, { ...earning(2n, 5n), ...occurrence("second") }];
    for (const i of order) s.accrue(facts[i]);
    s.collect(collection(1n));
    const r = claim(1n);
    const approval = grant(r);
    assert.throws(() => s.reserve(r, price, { ...approval, destination: "other" }));
    assert.throws(() => s.reserve(r, price, { ...approval, expires: 1n }));
    s.reserve(r, price, approval);
    assert.deepEqual(s.snapshot().lots.map(l => l.locked), [exact(3n, 5n), exact(2n, 5n)]);
    s.settle(delivery(1n));
    return s.snapshot();
  }
  const expected = run([0, 1]);
  assert.deepEqual(expected.lots.map(l => l.remaining), [exact(0n), exact(0n)]);
  assert.deepEqual(expected, run([1, 0, 1, 0]));
  assert.deepEqual(expected, run([0, 1]));
});

test("§5a.3.12 restore binds every complete frame to the acknowledged checkpoint", async () => {
  const { openHistory, restoreHistory } = await import("../src/replay.js");
  const p = policy(), now = () => 98n;
  const h = openHistory(p, now, matrix);
  const r = claim(1n);
  for (const c of [{ kind: "accrue", args: [earning(1n)] }, { kind: "collect", args: [collection(1n)] },
  { kind: "reserve", args: [r, price, grant(r)] }, { kind: "settle", args: [delivery(1n)] }] as const) {
    const previous = h.checkpoint();
    assert.equal(h.append(structuredClone(c) as import("../src/replay.js").Command), "accepted");
    const { head, bytes } = h.checkpoint();
    for (let i = previous.bytes.length + 1; i < bytes.length; i++)
      assert.throws(() => restoreHistory(p, bytes.subarray(0, i), previous.head, now, matrix));
    assert.deepEqual(restoreHistory(p, bytes, head, now, matrix).snapshot(), h.snapshot());
    assert.throws(() => restoreHistory(p, previous.bytes, head, now, matrix));
    assert.throws(() => restoreHistory(p, Buffer.concat([bytes, bytes]), head, now, matrix));
  }
  const { head, bytes } = h.checkpoint();
  const recovered = restoreHistory(p, bytes, head, now, matrix);
  recovered.append({ kind: "settle", args: [delivery(1n)] });
  assert.equal(recovered.snapshot().receipts.length, 1);
});

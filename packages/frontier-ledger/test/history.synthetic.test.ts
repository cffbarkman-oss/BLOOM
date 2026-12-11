import { checkTradeEarning, type TradeEarning } from "../src/trade-earning.js";
import { exact } from "../src/exact.js";
import assert from "node:assert/strict";
import test, { it } from "node:test";
import { importSnapshot, openHistory, restoreHistory } from "../src/replay.js";
import { ClockRollback } from "../src/clock.js";
import { claim, collection, delivery, grant, price, direction, earning, matrix, occurrence, openSimulation, policy } from "./fixtures.synthetic.js";

test("F13-ASTRA-001 direct session refuses a regressive sample before accruing", () => {
  let time = 10n;
  const session = openSimulation(policy(), () => time);
  session.accrue(earning(1n));
  time--;
  assert.throws(() => session.accrue({ ...earning(2n), ...occurrence("second") }), { name: "ClockRollback" });
});

test("F13-ASTRA-007 empty detached artifacts identify their evidence and source", () => {
  const history = openHistory(policy(), () => 0n, matrix);
  const checkpoint = history.checkpoint();
  for (const artifact of [history.snapshot(), checkpoint]) {
    assert.equal(Reflect.get(artifact, "synthetic"), true);
    assert.equal(Reflect.get(artifact, "profile"), "test");
    assert.equal(Reflect.get(artifact, "lane"), "synthetic");
    assert.equal(Reflect.get(artifact, "sourceJournalHead"), checkpoint.head);
  }
});

test("snapshot import verifies lane, checkpoint, accounting and independent head", () => {
  const p = policy();
  const h = openHistory(p, () => 6n, matrix);
  h.append({ kind: "accrue", args: [earning(2n)] });
  const s = h.snapshot(), c = h.checkpoint();
  const restore = (snap = s, checkpoint = c, head = c.head) =>
    importSnapshot(p, snap, checkpoint, head, () => 6n, matrix);
  assert.deepEqual(restore().snapshot(), s);
  for (const lane of ["localnet", "recorded", undefined]) {
    assert.throws(() => restore(Object.assign({}, s, { lane })), /lane/);
    assert.throws(() => restore(s, Object.assign({}, c, { lane })), /lane/);
  }
  assert.throws(() => restore({ ...s, lots: [] }), /snapshot/);
  assert.throws(() => restore(s, { ...c, highWaterMark: 5n }), /checkpoint/);
  assert.throws(() => restore(s, c, "unacknowledged"), /history/);
  const bytes = Buffer.from(c.bytes.toString().replace('"profile":"test"', '"profile":"devnet"'));
  assert.throws(() => restoreHistory(p, bytes, c.head, () => 6n, matrix), /frame/);

  // CLAUDE-money-ledger-002 signed integers survive the journal and its replay
  {
    const p = policy();
    const open = () => {
      const h = openHistory(p, () => 1n, matrix);
      h.append({ kind: "accrue", args: [earning(8n)] });
      h.append({ kind: "collect", args: [collection(8n)] });
      h.append({ kind: "reserve", args: [claim(3n), price, grant(claim(3n))] });
      return h;
    };
    // An unexplained delta is contradictory evidence in either direction and at any magnitude.
    for (const delta of [-1n, 1n, -(1n << 64n), -9007199254740993n]) {
      const h = open();
      const frames = h.checkpoint().bytes.length;
      assert.equal(h.append({ kind: "settle", args: [{ ...delivery(3n), otherDeltas: [delta] }] }), "refused", String(delta));
      assert.ok(h.checkpoint().bytes.length > frames, "no frame for " + delta);
      const state = h.snapshot();
      assert.equal(state.held, true);
      // The recorded fault carries the value that was observed, not a reinterpretation of it.
      assert.deepEqual(state.faults.map(f => f.effect.otherDeltas), [[delta]]);
      // The journal replays to the same head and the same accounting.
      const c = h.checkpoint();
      assert.deepEqual(restoreHistory(p, c.bytes, c.head, () => 1n, matrix).snapshot(), state);
    }
    // Only the canonical decimal the encoder writes is accepted back.
    const c = open().checkpoint();
    const text = new TextDecoder().decode(c.bytes);
    for (const forged of ["-0", "-01", "+1", "--1", "- 1", "1e3", ""]) {
      const altered = text.replace('"time":{"integer":"1"}', '"time":{"integer":"' + forged + '"}');
      assert.notEqual(altered, text);
      assert.throws(() => restoreHistory(p, new TextEncoder().encode(altered), c.head, () => 1n, matrix),
        /invalid encoded integer/, forged);
    }
  }
});

test("rollback after an expiry read preserves the reservation through restart", () => {
  let time = 3n;
  const p = policy(), r = claim(1n), approved = { ...grant(r), expires: 5n };
  const h = openHistory(p, () => time, matrix);
  h.append({ kind: "accrue", args: [earning(1n)] });
  h.append({ kind: "collect", args: [collection(1n)] });
  assert.equal(h.append({ kind: "reserve", args: [r, price, approved] }), "accepted");
  time = 5n;
  const expired = h.snapshot();
  const c = h.checkpoint();
  time = 4n;
  const recovered = restoreHistory(p, c.bytes, c.head, () => time, matrix);
  const handoff = () => recovered.append({ kind: "handoff", args: [r, price, approved] });
  assert.throws(handoff, ClockRollback);
  time = 5n;
  assert.equal(handoff(), "refused");
  const after = recovered.snapshot();
  assert.deepEqual(after.clockIncidents, [{ observed: 4n, highWaterMark: 5n }]);
  assert.deepEqual(after.journal, expired.journal);
  assert.deepEqual(after.handedOff, []);
});

test("1,000 seeded schedules fence writes and reads across recovery", () => {
  const p = policy();
  for (let seed = 1; seed <= 1000; seed++) {
    let rng = seed;
    function next() {
      rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0;
      return rng;
    }
    let time = 0n, high = 0n, incidents = 0, accepted = 0;
    let history = openHistory(p, () => time, matrix);
    for (let step = 0; step < 16; step++) {
      const mode = next() >>> 30;
      if (mode === 3) {
        time = high;
        const c = history.checkpoint();
        assert.equal(c.highWaterMark, high, 'seed ' + seed);
        history = restoreHistory(p, c.bytes, c.head, () => time, matrix);
      }
      time = high + BigInt(next() % 5) - 2n;
      const operation = () => {
        if (mode === 1) return history.snapshot();
        if (mode === 2) return history.checkpoint();
        return history.append({ kind: "accrue", args: [{ ...earning(1n), ...occurrence(String(step)) }] });
      };
      if (time < high) {
        assert.throws(operation, ClockRollback, 'seed ' + seed);
        incidents++;
      } else {
        const result = operation();
        if (typeof result === "string") {
          assert.equal(result, "accepted");
          accepted++;
        } else {
          assert.equal(result.lane, "synthetic");
          assert.equal(result.highWaterMark, time);
        }
        high = time;
      }
    }
    time = high;
    const c = history.checkpoint();
    const s = restoreHistory(p, c.bytes, c.head, () => time, matrix).snapshot();
    assert.equal(s.clockIncidents.length, incidents, 'seed ' + seed);
    assert.equal(s.lots.length, accepted, 'seed ' + seed);
    for (const artifact of [s, c]) {
      assert.equal(artifact.sourceJournalHead, c.head);
      assert.equal(artifact.highWaterMark, high);
      assert.equal(artifact.contractVersion, 1);
      assert.equal(artifact.profile, "test");
      assert.equal(artifact.synthetic, true);
      assert.equal(artifact.lane, "synthetic");
    }
  }
});

test("R3-G5-002 funded zero-weight closure preserves the pool across replay", () => {
  for (const [periodSeconds, thresholdCents, noticeSeconds] of [[86400n, 500n, 604800n], [43200n, 750n, 172800n]]) {
    const p = { ...policy([direction("pool", 1000000n, "holder-pool")]), periodSeconds, thresholdCents, noticeSeconds };
    const now = () => periodSeconds;
    const h = openHistory(p, now, matrix);
    assert.equal(h.append({ kind: "collect", args: [collection(13n)] }), "accepted");
    assert.equal(h.append({ kind: "accrue", args: [earning(13n)] }), "accepted");
    const coverage = { synthetic: true as const, project: "P", mint: "M", earningsComplete: true,
      complete: true, supply: 5n, start: 0n, end: periodSeconds, transfers: [], excludedOwners: ["pool"],
      accounts: [{ id: "p", owner: "pool", opening: 5n, closing: 5n }] };
    assert.equal(h.append({ kind: "close", args: [{ ...coverage, complete: false }] }), "refused");
    assert.equal(h.append({ kind: "close", args: [coverage] }), "accepted");
    const first = h.snapshot();
    assert.deepEqual(first.lots.map(l => [l.purpose, l.remaining]), [["holder-pool", { numerator: 13n, denominator: 1n }]]);
    assert.equal(h.append({ kind: "close", args: [coverage] }), "accepted");
    const r = claim(2n);
    assert.equal(h.append({ kind: "reserve", args: [r, price, grant(r)] }), "refused");
    const after = h.snapshot();
    assert.deepEqual(after.lots, first.lots);
    assert.deepEqual(after.journal, first.journal);
    assert.deepEqual(after.receipts, []);
    const c = h.checkpoint();
    assert.deepEqual(restoreHistory(p, c.bytes, c.head, now, matrix).snapshot(), after);

    // research-01/ledger-holders: different closure evidence for a closed period that would hand
    // the pool to a registered holder is a conflict. It holds the scope and moves no rights.
    const conflicting = { ...coverage, accounts: [{ id: "p", owner: "pool", opening: 4n, closing: 4n },
      { id: "a", owner: "Alice", opening: 1n, closing: 1n }] };
    assert.equal(h.append({ kind: "close", args: [conflicting] }), "refused");
    const held = h.snapshot();
    assert.equal(held.held, true);
    assert.deepEqual([held.lots, held.journal, held.receipts], [first.lots, first.journal, []]);
    const replayed = h.checkpoint();
    assert.deepEqual(restoreHistory(p, replayed.bytes, replayed.head, now, matrix).snapshot(), held);
  }

  // research-01/ledger-holders: known owners mixed with one positive-weight unregistered owner.
  {
    const p = policy([direction("pool", 1000000n, "holder-pool")]), now = () => 86400n;
    const h = openHistory(p, now, matrix);
    assert.equal(h.append({ kind: "collect", args: [collection(3n)] }), "accepted");
    assert.equal(h.append({ kind: "accrue", args: [earning(3n)] }), "accepted");
    const period = { synthetic: true as const, project: "P", mint: "M", earningsComplete: true, complete: true,
      supply: 3n, start: 0n, end: 86400n, transfers: [], excludedOwners: ["pool"] };
    const alice = { id: "a", owner: "Alice", opening: 1n, closing: 1n };
    const mixed = { ...period, accounts: [alice, { id: "d", owner: "Dave", opening: 2n, closing: 2n }] };
    // characterization, not qualification: research-01/ledger-holders. Owner Q10 (a) (7 Dec 23:15) keeps
    // Dave's exact 2/3 as a held lot bound to Dave and distributes Alice's 1/3. Today the whole close is
    // refused: Alice gets nothing, Dave gets no lot, and the pool stays undistributed and unbound.
    for (const accounts of [mixed.accounts, [...mixed.accounts].reverse()])
      assert.equal(h.append({ kind: "close", args: [{ ...mixed, accounts }] }), "refused");
    const unclosed = h.snapshot();
    assert.equal(unclosed.held, false);
    assert.deepEqual(unclosed.lots.map(l => [l.instruction, l.purpose, l.remaining]), [["pool", "holder-pool", exact(3n)]]);
    // characterization, not qualification: research-01/ledger-holders. The refused manifest binds nothing,
    // so a different complete manifest for the same period, naming Bob for those 2 units, is accepted.
    const registered = { ...period, accounts: [alice, { id: "b", owner: "Bob", opening: 2n, closing: 2n }] };
    assert.equal(h.append({ kind: "close", args: [registered] }), "accepted");
    const closed = h.snapshot();
    assert.deepEqual(closed.lots.map(l => [l.instruction, l.purpose, l.remaining]),
      [["Alice", "holder", exact(1n)], ["Bob", "holder", exact(2n)], ["pool", "holder-pool", exact(0n)]]);
    // The same manifest in another account order is the same closure; the Dave manifest now conflicts and holds.
    assert.equal(h.append({ kind: "close", args: [{ ...registered, accounts: [...registered.accounts].reverse() }] }), "accepted");
    assert.deepEqual(h.snapshot().lots, closed.lots);
    assert.equal(h.snapshot().held, false);
    assert.equal(h.append({ kind: "close", args: [mixed] }), "refused");
    const held = h.snapshot();
    assert.equal(held.held, true);
    assert.deepEqual([held.lots, held.journal], [closed.lots, closed.journal]);
    const c = h.checkpoint();
    assert.deepEqual(restoreHistory(p, c.bytes, c.head, now, matrix).snapshot(), held);
  }
});

it("Q03 creator and beneficiary each carry one earned unit through 32 payout periods", () => {
  const count = 32n;
  let now = 0n;
  const session = openSimulation({ ...policy([direction("Alice", 500000n), direction("Bob", 500000n)]),
    periodSeconds: 1n, thresholdCents: count }, () => now);
  const valuation = { ...price, centsPerUnit: { numerator: 1n, denominator: 1n } };
  for (let period = 0n; period < count; period++) {
    const event = { ...earning(2n), occurrence: period, ...occurrence("trade-" + period) };
    session.accrue(event);
    session.accrue(event);
    session.collect({ ...collection(2n), ...occurrence("backing-" + period) });
    now++;
    session.close({ synthetic: true, project: "P", mint: "M", earningsComplete: true,
      complete: true, start: period, end: now, supply: 0n, accounts: [], excludedOwners: ["pool"], transfers: [] });
    for (const owner of ["Alice", "Bob"]) {
      const request = claim(now, owner);
      assert.equal(session.canClaim(request, valuation, grant(request)), now === count);
      const lots = session.snapshot().lots.filter(l => l.instruction === owner);
      assert.equal(BigInt(lots.length), now);
      assert.ok(lots.every(l => l.remaining.numerator === 1n && l.remaining.denominator === 1n));
    }
  }
  for (const owner of ["Alice", "Bob"]) {
    const request = claim(count, owner);
    session.reserve(request, valuation, grant(request));
  }
  assert.equal(session.balance("beneficiary-liabilities", "reserved"), 2n * count);
  assert.equal(session.balance("bark-operating-money", "available"), 0n);
});

// Owner pick A2 (8 Dec 2026): F5 records the creator amount an earning carries, as on the trunk. On the
// reviewed 60/3/5/12 sheet the live rule credits the creator 3 of a 9,999 notional (frontier-fees test
// "A2: the reviewed quote keeps the trunk's ceiling rule ..."). A66's floor check is a candidate rule,
// not approved, that nothing calls; it would refuse 3 and accept only 2.
it("A2: F5 accrues the live creator amount and A66's floor check stays an uncalled candidate", () => {
  const session = openSimulation(policy(), () => 10n);
  const trade = { notional: 9_999n, creatorBps: 3n };
  const live: TradeEarning = { ...earning(3n), trade };
  session.accrue(live);
  assert.deepEqual(session.snapshot().lots.map(l => [l.instruction, l.purpose, l.earned]), [["Alice", "creator", exact(3n)]]);
  assert.throws(() => checkTradeEarning(trade, exact(3n)), /unmatched creator leg/);
  assert.doesNotThrow(() => checkTradeEarning(trade, exact(2n)));
});

it("R3-G5-004 a detached snapshot restores a reservation and replays its historical authority tail", async () => {
  const { openDurableHistory, recoverDurableHistory } = await import("../src/replay.js");
  let time = 3n;
  const p = policy(), r = claim(1n), approved = grant(r);
  const h = openDurableHistory(p, () => time, matrix);
  h.append({ kind: "accrue", args: [earning(1n)] });
  h.append({ kind: "collect", args: [collection(1n)] });
  assert.equal(h.append({ kind: "reserve", args: [r, price, approved] }), "accepted");
  time--;
  assert.throws(() => h.snapshot(), ClockRollback);
  time = 4n;
  const cut = h.save();
  assert.equal(h.append({ kind: "handoff", args: [r, price, approved] }), "accepted");
  const tail = h.tailSince(cut.head);
  const recovered = recoverDurableHistory(p, cut.bytes, cut.digest, tail.bytes, tail.head, () => time, undefined, matrix);
  assert.deepEqual(recovered.snapshot(), h.snapshot());
  assert.equal(recovered.append({ kind: "handoff", args: [r, price, approved] }), "refused");
  for (const [prefix, digest, suffix, latest] of [
    [cut.bytes, tail.head, tail.bytes, tail.head], [cut.bytes, cut.digest, tail.bytes, cut.head],
    [cut.bytes, cut.digest, tail.bytes.subarray(1), tail.head], [cut.bytes, cut.digest, Buffer.alloc(0), tail.head]
  ] as const) assert.throws(() => recoverDurableHistory(p, prefix, digest, suffix, latest, () => time, undefined, matrix));
  assert.throws(() => recoverDurableHistory({ ...p, project: "other" }, cut.bytes, cut.digest, tail.bytes, tail.head, () => time));
  // The current matrix cannot stand in for archived authorization, even if it permits the action.
  assert.throws(() => recoverDurableHistory(p, cut.bytes, cut.digest, tail.bytes, tail.head, () => time, matrix));
  const otherEvidence: typeof matrix = (hook, scope) => ({ ...matrix(hook, scope)!, now: 102n });
  assert.throws(() => recoverDurableHistory(p, cut.bytes, cut.digest, tail.bytes, tail.head, () => time, matrix, otherEvidence));
  const reordered = Buffer.concat([tail.bytes, tail.bytes]);
  assert.throws(() => recoverDurableHistory(p, cut.bytes, cut.digest, reordered, tail.head, () => time, matrix, matrix));
  time--;
  assert.throws(() => recovered.snapshot(), ClockRollback);
});

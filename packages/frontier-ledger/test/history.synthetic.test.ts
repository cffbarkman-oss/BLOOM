import { checkTradeEarning, type TradeEarning } from "../src/trade-earning.js";
import { exact } from "../src/exact.js";
import assert from "node:assert/strict";
import test, { it } from "node:test";
import { importSnapshot, openHistory, restoreHistory } from "../src/replay.js";
import { ClockRollback } from "../src/clock.js";
import { claim, collection, delivery, grant, price, direction, earning, feeSheet, matrix, occurrence, openSimulation, policy } from "./fixtures.synthetic.js";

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

  // research-01/ledger-global-dedupe: independent and restored writers given the same physical earning and
  // collection. Effect dedupe lives in one session's state (the effects map that session.ts `inspect` reads),
  // so it holds inside one writer and its restored lineage, and nowhere else. The checks below record that
  // single-session/global-dedupe boundary. They are a characterization, not a passing global-replay
  // qualification: nothing here establishes global replay protection or clears anything for real funds.
  {
    const p = policy(), now = () => 6n;
    const boundary = "single-session dedupe boundary: characterization, not global-replay qualification";
    type Writer = ReturnType<typeof openHistory>;
    const fee = { ...earning(7n), ...occurrence("global-earn") };
    const cash = { ...collection(7n), ...occurrence("global-cash") };
    const credit = (w: Writer, e = fee, c = cash) =>
      [w.append({ kind: "accrue", args: [e] }), w.append({ kind: "collect", args: [c] })];
    // [exact rights earned, backing units available] that one writer records.
    const liabilities = (w: Writer) => {
      const { lots, journal } = w.snapshot();
      return [lots.reduce((n, l) => n + l.earned.numerator / l.earned.denominator, 0n), journal.reduce((n, m) =>
        n + (m.to === "available" ? m.units : 0n) - (m.from === "available" ? m.units : 0n), 0n)];
    };

    // Inside one session an occurrence is credited once, whichever observer reports it and however often.
    // (Its own occurrence, so that a registry shared by every writer would fail the cross-writer checks below.)
    const single = openSimulation(p, now);
    const seen = { ...earning(7n), ...occurrence("observed-earn") };
    const observer = (subject: string) => single.forActor(() =>
      ({ role: "observer", subject, project: "P", version: "v1", issued: 0n, expires: 100n }));
    for (const subject of ["observer-a", "observer-b"]) for (let i = 0; i < 2; i++) {
      observer(subject).accrue(seen);
      observer(subject).collect({ ...collection(7n), ...occurrence("observed-cash") });
    }
    assert.deepEqual(single.snapshot().lots.map(l => [l.source, l.earned]), [[seen.effectId, exact(7n)]]);
    assert.equal(single.balance("beneficiary-liabilities", "available"), 7n);

    // The same holds inside one history writer: a retry is accepted as a no-op.
    const first = openHistory(p, now, matrix);
    assert.deepEqual(credit(first), ["accepted", "accepted"]);
    const s = first.snapshot();
    assert.deepEqual(credit(first), ["accepted", "accepted"]);
    assert.deepEqual([first.snapshot().lots, first.snapshot().journal], [s.lots, s.journal]);
    assert.deepEqual(liabilities(first), [7n, 7n]);
    const forked = first.snapshot(), c = first.checkpoint();

    // characterization, not qualification: research-01/ledger-global-dedupe. A second, independent writer
    // on the same policy cannot see the first. One 7-unit earning and one 7-unit collection become 14 units
    // of rights and 14 of backing across the two, both lots naming the same physical occurrence.
    const second = openHistory(p, now, matrix);
    assert.deepEqual(credit(second), ["accepted", "accepted"]);
    assert.deepEqual([first, second].map(liabilities), [[7n, 7n], [7n, 7n]], boundary);
    assert.deepEqual([first, second].map(w => w.snapshot().lots.map(l => l.source)), [[fee.effectId], [fee.effectId]], boundary);
    // One physical 7-unit payout then discharges a 7-unit right in each writer: 14 units recorded as paid.
    for (const w of [first, second]) {
      assert.equal(w.append({ kind: "reserve", args: [claim(7n), price, grant(claim(7n))] }), "accepted");
      assert.equal(w.append({ kind: "settle", args: [delivery(7n)] }), "accepted");
    }
    assert.deepEqual([first, second].map(w => w.snapshot().receipts.map(r => [r.effectId, r.sourceDebit])),
      [[[delivery(7n).effectId, 7n]], [[delivery(7n).effectId, 7n]]], boundary);
    // A conflicting reading of the occurrence holds the writer that already has it, while a fresh writer
    // accepts that same reading as a new 8-unit right. Since rev12-w-010 the reading needs a witness that
    // prices 8 units: an 8-unit amount on the 7-unit witness is refused even by a fresh writer.
    const misread = { ...fee, creator: exact(8n), trade: { notional: 800n, creatorBps: 100n } };
    assert.equal(second.append({ kind: "accrue", args: [misread] }), "refused");
    assert.equal(second.snapshot().held, true);
    const fresh = openHistory(p, now, matrix);
    assert.equal(fresh.append({ kind: "accrue", args: [{ ...fee, creator: exact(8n) }] }), "refused");
    assert.deepEqual([fresh.snapshot().held, fresh.snapshot().lots], [false, []]);
    assert.equal(fresh.append({ kind: "accrue", args: [misread] }), "accepted");
    assert.deepEqual([fresh.snapshot().held, fresh.snapshot().lots.map(l => l.earned)], [false, [exact(8n)]], boundary);

    // characterization, not qualification: research-01/ledger-global-dedupe. Another project's writer refuses
    // the occurrence under P's label, but accepts the same signature and invocation relabelled to its own
    // project, so one physical effect is credited once per project label (claims-ledger.md invariant 8).
    const other = openHistory({ ...p, project: "Q" }, now, matrix);
    assert.deepEqual(credit(other), ["refused", "refused"]);
    assert.deepEqual([other.snapshot().held, liabilities(other)], [false, [0n, 0n]]);
    assert.deepEqual(credit(other, { ...fee, project: "Q" }, { ...cash, project: "Q" }), ["accepted", "accepted"]);
    assert.deepEqual([liabilities(other), other.snapshot().lots.map(l => l.source)], [[7n, 7n], [fee.effectId]], boundary);

    // Two writers restored from one checkpoint, one by journal replay and one by snapshot import. Each keeps
    // the lineage's dedupe: replaying the credited occurrence changes nothing.
    const left = restoreHistory(p, c.bytes, c.head, now, matrix);
    const right = importSnapshot(p, forked, c, c.head, now, matrix);
    for (const w of [left, right]) {
      assert.deepEqual(credit(w), ["accepted", "accepted"]);
      assert.deepEqual([w.snapshot().lots, w.snapshot().journal], [s.lots, s.journal]);
    }
    // characterization, not qualification: research-01/ledger-global-dedupe. Nothing fences one restored
    // writer from the other. Both credit the same later earning and collection, then each discharges Alice's
    // whole 9-unit right with its own payout: 18 units paid against 9 units collected in one lineage. Neither
    // writer holds; the two heads simply diverge.
    const fee2 = { ...earning(2n), ...occurrence("global-earn-2") };
    const cash2 = { ...collection(2n), ...occurrence("global-cash-2") };
    for (const [w, payout] of [[left, "pay-left"], [right, "pay-right"]] as const) {
      assert.deepEqual(credit(w, fee2, cash2), ["accepted", "accepted"]);
      assert.deepEqual(liabilities(w), [9n, 9n], boundary);
      assert.equal(w.append({ kind: "reserve", args: [claim(9n), price, grant(claim(9n))] }), "accepted");
      assert.equal(w.append({ kind: "settle", args: [{ ...delivery(9n), ...occurrence(payout) }] }), "accepted");
    }
    assert.deepEqual([left, right].map(w => [w.snapshot().held, w.snapshot().receipts.map(r => [r.claimKey, r.effectId, r.sourceDebit])]), [
      [false, [["claim-Alice", occurrence("pay-left").effectId, 9n]]],
      [false, [["claim-Alice", occurrence("pay-right").effectId, 9n]]]], boundary);
    assert.notEqual(left.checkpoint().head, right.checkpoint().head);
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
    // money-ledger-010, owner Q10 (a) (7 Dec 2026 23:15), research-01/ledger-holders: Dave's exact 2/3 is kept
    // as a held lot bound to Dave (purpose "pending", which no claim can draw) and Alice's 1/3 is distributed.
    // The same manifest in another account order is the same closure.
    for (const accounts of [mixed.accounts, [...mixed.accounts].reverse()])
      assert.equal(h.append({ kind: "close", args: [{ ...mixed, accounts }] }), "accepted");
    const closed = h.snapshot();
    assert.equal(closed.held, false);
    assert.deepEqual(closed.lots.map(l => [l.instruction, l.purpose, l.remaining]),
      [["Alice", "holder", exact(1n)], ["Dave", "pending", exact(2n)], ["pool", "holder-pool", exact(0n)]]);
    // The accepted manifest binds the period: a different complete manifest naming Bob for those 2 units
    // conflicts and holds the scope without moving any right.
    const registered = { ...period, accounts: [alice, { id: "b", owner: "Bob", opening: 2n, closing: 2n }] };
    assert.equal(h.append({ kind: "close", args: [registered] }), "refused");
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

// Owner pick A2 (8 Dec 2026) keeps the trunk's rule live, and since the owner decision of 17 Dec 2026
// (rev12-w-010) F5 checks every trade's creator leg by it. On the reviewed 60/3/5/12 sheet the live rule
// credits the creator 3 of a 9,999 notional (frontier-fees test "A2: the reviewed quote keeps the trunk's
// ceiling rule ..."), so F5 books 3 and refuses 2. A66's floor check is a candidate rule, not approved,
// that nothing calls; it would refuse 3 and accept only 2.
it("A2: F5 checks the live creator amount and A66's floor check stays an uncalled candidate", () => {
  const planning = { ...feeSheet, version: "synthetic-planning-v1", stages: [[{ category: "service", bps: 60n },
    { category: "creator", bps: 3n }, { category: "restrictedSupport", bps: 5n }, { category: "venueOrLp", bps: 12n }]] };
  const session = openSimulation({ ...policy(), feeSheets: [{ effective: 0n, sheet: planning }] }, () => 10n);
  const trade = { notional: 9_999n, creatorBps: 3n };
  const before = session.snapshot();
  assert.throws(() => session.accrue({ ...earning(2n), trade }), /creator leg is not the trunk rule amount/);
  assert.deepEqual(session.snapshot(), before);
  const live: TradeEarning = { ...earning(3n), trade };
  session.accrue(live);
  assert.deepEqual(session.snapshot().lots.map(l => [l.instruction, l.purpose, l.kind, l.earned]),
    [["Alice", "creator", "trade", exact(3n)]]);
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

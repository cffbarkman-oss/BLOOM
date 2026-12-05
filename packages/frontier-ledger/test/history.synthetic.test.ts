import assert from "node:assert/strict";
import test from "node:test";
import { importSnapshot, openHistory, restoreHistory } from "../src/replay.js";
import { ClockRollback } from "../src/clock.js";
import { claim, collection, grant, price, earning, matrix, occurrence, openSimulation, policy } from "./fixtures.synthetic.js";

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

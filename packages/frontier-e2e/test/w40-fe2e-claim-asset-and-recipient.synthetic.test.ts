import assert from "node:assert/strict";
import test from "node:test";
import { balanceHistory, boundaries, checkHistory, importHistory, lane, projectClaim, serializeHistory } from "./history.synthetic.js";

const scope = { ...lane, project: "synthetic-claim", path: "dbc-damm", column: "adapter" };
const expectedClaim = Object.freeze({ asset: "quote", source: "vault", recipient: "Alice" });
const sink = Object.freeze({ ...scope, expectedClaim });
const units = (1n << 160n) + 1n;
const genesis = ["quote", "base"].flatMap(asset => ["vault", "reserve", "Alice", "Bob"].map(account => ({
  asset, account, opening: 0n, closing: account === "vault" || account === "reserve" ? units + 1n : 0n,
})));

// Each alternative has enough backing and its own consistent closing balances.
function rehearsal(patch: Partial<{ asset: string; from: string; to: string; amount: bigint }> = {}) {
  const history = balanceHistory(genesis, scope);
  for (const stage of boundaries.slice(0, -1)) history.record(stage);
  history.record("claim", [{ asset: "quote", from: "vault", to: "Alice", amount: units, ...patch }]);
  return history.snapshot();
}

test("balanced substitutions fail independently before and after import", () => {
  const good = rehearsal();
  const projected = projectClaim(genesis, good, sink);
  assert.deepEqual(projected, { synthetic: true, profile: "test", project: scope.project, status: "synthetic", amount: units });
  assert.ok(Object.isFrozen(projected));
  assert.deepEqual(good.at(-1)!.balances.slice(0, 4).map(row => row.closing), [1n, units + 1n, units, 0n]);
  for (const patch of [{ asset: "base" }, { from: "reserve" }, { to: "Bob" }, { to: "vault" }]) {
    const forged = rehearsal(patch);
    checkHistory(genesis, forged, scope);
    const restored = importHistory(genesis, serializeHistory(genesis, forged, scope), scope);
    const before = structuredClone({ genesis, forged, restored, good });
    for (const frames of [forged, restored]) {
      assert.throws(() => projectClaim(genesis, frames, sink), /claim delivery mismatch/);
    }
    assert.deepEqual({ genesis, forged, restored, good }, before);
    assert.deepEqual(projectClaim(genesis, good, sink), projected);
  }
});

test("the caller supplies all three identities even for zero units", () => {
  const frames = rehearsal({ amount: 0n });
  const before = structuredClone(frames);
  assert.equal(projectClaim(genesis, frames, sink).amount, 0n);
  for (const expected of [undefined, null, {}, { ...expectedClaim, asset: "base" },
    { ...expectedClaim, source: "reserve" }, { ...expectedClaim, recipient: "Bob" }]) {
    const wrong = { ...scope, expectedClaim: expected } as typeof sink;
    assert.throws(() => projectClaim(genesis, frames, wrong), /claim/);
  }
  assert.deepEqual(frames, before);
  assert.equal(projectClaim(genesis, frames, sink).amount, 0n);
  const self = { ...scope, expectedClaim: { ...expectedClaim, recipient: "vault" } };
  assert.throws(() => projectClaim(genesis, rehearsal({ to: "vault" }), self), /invalid claim expectation/);
});

test("unlisted fields cannot enter through import or prefix recovery", () => {
  const frames = rehearsal();
  const wire = serializeHistory(genesis, frames, scope);
  for (const [at, target, field] of [
    [0, "frame", "expectedClaim"], [1, "balance", "memo"], [2, "frame", "__proto__"],
    [-1, "movement", "index"], [-1, "movement", "recipient"], [-1, "balance", "amount"],
    [-1, "frame", "version"], [-1, "movement", "occurrence"],
  ] as const) {
    const prefix = JSON.parse(wire).slice(0, at < 0 ? frames.length : at + 1);
    const last = prefix.at(-1);
    const row = target === "frame" ? last : target === "balance" ? last.balances[0] : last.movements[0];
    Object.defineProperty(row, field, { value: "0", enumerable: true });
    const forged = JSON.stringify(prefix);
    assert.throws(() => importHistory(genesis, forged, scope), /unlisted/, field);
    assert.throws(() => balanceHistory(genesis, scope, forged), /unlisted/, field);
  }
  const resumed = balanceHistory(genesis, sink, serializeHistory(genesis, frames.slice(0, -1), scope));
  const extra = { ...frames.at(-1)!.movements[0], memo: "synthetic" };
  assert.throws(() => resumed.record("claim", [extra]), /unlisted/);
  assert.deepEqual(resumed.snapshot(), frames.slice(0, -1));
  assert.equal(resumed.coverage(), "unknown");
  resumed.record("claim", frames.at(-1)!.movements);
  assert.deepEqual(resumed.snapshot(), frames);
  assert.equal(serializeHistory(genesis, resumed.snapshot(), sink), wire);
});

test("existing F4 evidence stays confined to its rehearsal stages", () => {
  const wire = JSON.parse(serializeHistory(genesis, rehearsal(), scope));
  const leg = { asset: "quote", from: "vault", to: "Alice", amount: "0", index: "1.0" };
  const matched = { ...leg, occurrence: "0".repeat(64) };
  const funding = boundaries.indexOf("initial-funding"), fill = boundaries.indexOf("matched");
  wire[funding].movements.push(leg);
  wire[fill].movements.push(matched);
  const original = JSON.stringify(wire);
  const restored = importHistory(genesis, original, scope);
  assert.equal(serializeHistory(genesis, restored, scope), original);
  assert.equal(projectClaim(genesis, restored, sink).amount, units);
  for (const [at, movement, error] of [
    [funding, matched, /unlisted/],
    [funding, { ...leg, index: "01" }, /invalid leg index/],
    [fill, leg, /missing/],
    [fill, { ...matched, index: 1 }, /invalid leg index/],
    [fill, { ...matched, occurrence: { memo: "synthetic" } }, /invalid occurrence/],
    [fill, { ...matched, memo: "synthetic" }, /unlisted/],
  ] as const) {
    const forged = JSON.parse(original);
    forged[at].movements[0] = movement;
    assert.throws(() => importHistory(genesis, JSON.stringify(forged), scope), error);
  }
});

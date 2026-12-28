import assert from "node:assert/strict";
import { requireAssumption, requireDecision } from "@bark/frontier-gates/decisions";
import { profile } from "@bark/frontier-gates/profile";

if (profile !== "test") requireDecision(requireAssumption("DECISION-Q01-CURVE-R").question);
export const lane = { synthetic: true, profile: "test", lane: "synthetic" } as const;
export const boundaries = ["curve", "quote", "initial-funding", "publish-curve", "consent", "matched", "ledger", "migration", "claim"] as const;
type Stage = typeof boundaries[number];
type Transfer = { asset: string; from: string; to: string; amount: bigint };
type Balance = { asset: string; account: string; opening: bigint; closing: bigint };
type Sink = { synthetic: boolean; profile: string; lane: string };
type Scope = Sink & { project: string; path: string; column: string };
export type Frame = typeof lane & Scope & { stage: Stage; balances: Balance[]; movements: readonly Transfer[] };
const key = (account: string, asset: string) => JSON.stringify([account, asset]);

function syntheticSink(sink: Sink): asserts sink is typeof lane {
  assert.ok(sink?.synthetic === true && sink.profile === "test" && sink.lane === "synthetic", "synthetic sink required");
}

// Replay from the explicit, fixture-funded genesis. An absent account is unknown.
export function checkHistory(genesis: readonly Balance[], history: readonly Frame[], scope: Scope, complete = true) {
  syntheticSink(scope);
  const values = new Map(genesis.map(({ account, asset, closing }) => {
    assert.ok(typeof closing === "bigint" && closing >= 0n, "invalid genesis closing");
    return [key(account, asset), closing] as const;
  }));
  assert.equal(values.size, genesis.length);
  if (complete) assert.equal(history.length, boundaries.length, "unknown stage");
  for (const [i, frame] of history.entries()) {
    // Check labels first for diagnostics. A missing label matches an out-of-range lookup.
    assert.equal(frame.stage, boundaries[i]);
    assert.ok(i < boundaries.length, "unknown stage");
    assert.deepEqual([frame.project, frame.path, frame.column], [scope.project, scope.path, scope.column], "foreign history");
    assert.deepEqual([frame.synthetic, frame.profile, frame.lane], [true, "test", "synthetic"]);
    if (!Array.isArray(frame.movements)) throw new TypeError("frame.movements must be an array");
    if (!Array.isArray(frame.balances)) throw new TypeError("frame.balances must be an array");
    const closing = new Map(values);
    for (const m of frame.movements) {
      assert.ok(typeof m.amount === "bigint" && m.amount >= 0n);
      for (const [account, delta] of [[m.from, -m.amount], [m.to, m.amount]] as const) {
        const k = key(account, m.asset);
        const before = closing.get(k);
        assert.ok(before !== undefined, "unknown account");
        assert.ok(before + delta >= 0n, "unfunded movement");
        closing.set(k, before + delta);
      }
    }
    const seen = new Set<string>();
    for (const b of frame.balances) {
      const k = key(b.account, b.asset);
      assert.ok(values.has(k) && !seen.has(k), "unknown or duplicate balance");
      assert.equal(b.opening, values.get(k), "discontinuous opening");
      assert.equal(b.closing, closing.get(k), "unexplained closing");
      values.set(k, b.closing);
      seen.add(k);
    }
    assert.equal(seen.size, values.size, "unknown balance");
  }
}

export function balanceHistory(genesis: Balance[], scope: Scope, prefix?: string) {
  const frames: Frame[] = prefix === undefined ? [] : importHistory(genesis, prefix, scope);
  function record(stage: Stage, movements: readonly Transfer[] = [], observed?: readonly Balance[]) {
    const index = boundaries.indexOf(stage);
    const previous = index === 0 ? genesis : frames[index - 1]?.balances;
    assert.ok(previous, "unknown predecessor");
    if (observed) {
      const touched = new Set(movements.flatMap(m => [key(m.from, m.asset), key(m.to, m.asset)]));
      assert.equal(observed.length, touched.size, "incomplete observation");
      for (const b of observed) assert.ok(touched.delete(key(b.account, b.asset)), "unexpected observation");
    }
    const balances = previous.map(({ account, asset, closing: opening }) => {
      const row = observed?.find(b => b.account === account && b.asset === asset);
      if (row) return { ...row };
      const closing = movements.filter(m => m.asset === asset).reduce((sum, m) =>
        sum + (m.to === account ? m.amount : 0n) - (m.from === account ? m.amount : 0n), opening);
      return { account, asset, opening, closing };
    });
    const frame = { ...scope, ...lane, stage, balances, movements: structuredClone(movements) };
    if (frames[index]) assert.deepEqual(frame, frames[index], "changed replay");
    else {
      checkHistory(genesis, [...frames, frame], scope, false);
      frames.push(frame);
    }
  }
  return { record, snapshot: () => structuredClone(frames), coverage: () => frames.length === boundaries.length ? "complete" : "unknown" };
}

// Only the three monetary fields use decimal strings on the snapshot wire.
export function serializeHistory(genesis: Balance[], frames: Frame[], sink: Scope) {
  checkHistory(genesis, frames, sink, false);
  return JSON.stringify(frames, (_, value) => typeof value === "bigint" ? value.toString() : value);
}

export function importHistory(genesis: Balance[], wire: string, sink: Scope): Frame[] {
  syntheticSink(sink);
  const frames = JSON.parse(wire, (field, value) => {
    if (!["opening", "closing", "amount"].includes(field)) return value;
    assert.ok(typeof value === "string" && /^(0|[1-9][0-9]*)$/.test(value), "invalid wire amount");
    return BigInt(value);
  });
  assert.ok(Array.isArray(frames), "invalid snapshot");
  checkHistory(genesis, frames, sink, false);
  return frames;
}

export function projectClaim(genesis: Balance[], frames: Frame[], sink: Scope) {
  checkHistory(genesis, frames, sink);
  const claim = frames.at(-1)!;
  assert.equal(claim.movements.length, 1, "expected one claim delivery");
  return Object.freeze({ synthetic: true, profile: "test", project: claim.project,
    amount: claim.movements[0].amount, status: "synthetic" } as const);
}

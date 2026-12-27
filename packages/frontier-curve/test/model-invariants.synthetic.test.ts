import assert from "node:assert/strict";
import test from "node:test";
import { adapters, modes, paths, Q, U } from "../src/model.synthetic.js";
import type { Effect, Instruction, Path, State } from "../src/model.synthetic.js";

// Synthetic adapter checks only: no venue evidence, network, keys or funds.
type Trade = Extract<Instruction, { kind: "trade" }>;
const sides = ["buy", "sell"] as const;
const Q2 = Q * Q;

// Sale 12m, net pool 3m and net quote 48m open at reserves 16m/16m and finish at 4m/64m.
// With liquidity 16m*Q, sqrt = 16m*Q/base is whole at base 16m, 8m and 4m.
function opening(m: bigint): State {
  return { base: 16n * m, quote: 16n * m, sqrt: Q, liquidity: 16n * m * Q,
    inventory: 12n * m, raised: 0n, threshold: 48n * m, migrationBase: 3n * m, migrated: false };
}
function halfway(m: bigint): State {
  return { ...opening(m), base: 8n * m, quote: 32n * m, sqrt: 2n * Q, inventory: 4n * m, raised: 16n * m };
}
function soldOut(m: bigint): State {
  return { ...opening(m), base: 4n * m, quote: 64n * m, sqrt: 4n * Q, inventory: 0n, raised: 48n * m };
}
// Reserves of 12/12 give prices that are not whole sqrt values, so DBC rounding becomes visible.
// The whole inventory costs 36m, above the 31m still to raise.
function uneven(m: bigint): State {
  return { ...opening(m), base: 12n * m, quote: 12n * m, liquidity: 12n * m * Q,
    inventory: 9n * m, raised: 9n * m, threshold: 40n * m };
}
// LaunchLab never moves the DBC price, so its states keep the opening sqrt.
function on(path: Path, s: State): State {
  return path === "dbc-damm" ? s : { ...s, sqrt: Q };
}
function trade(side: Trade["side"], mode: Trade["mode"], cap: bigint, target: bigint): Trade {
  return { kind: "trade", side, mode, cap, target };
}
// Frozen inputs turn any mutation into a throw. The returned post must be a new object.
function predict(path: Path, s: State, ix: Instruction): Effect {
  const state = Object.freeze({ ...s });
  const effect = adapters[path].predict(state, Object.freeze({ ...ix }));
  assert.notEqual(effect.post, state);
  return effect;
}
function refusal(status: Effect["status"], s: State, ix: Instruction): Effect {
  return { status, debit: 0n, receipt: 0n, unused: ix.kind === "trade" ? ix.cap : 0n,
    successorBase: 0n, successorQuote: 0n, baseFee: 0n, quoteFee: 0n, post: s };
}
function label(path: Path, ix: Instruction) {
  return ix.kind === "migrate" ? `${path} migrate ${String(ix.permission)}`
    : `${path} ${ix.side} ${ix.mode} cap=${ix.cap} target=${ix.target}`;
}

test("two paths, three modes and the unsigned 64-bit width are fixed", () => {
  assert.deepEqual(paths, ["dbc-damm", "launchlab-cpmm"]);
  assert.deepEqual(modes, ["exact-out", "partial-fill", "bounded-exact-in"]);
  assert.deepEqual(Object.keys(adapters), [...paths]);
  assert.equal(Q, 18446744073709551616n);
  assert.equal(U, 18446744073709551615n);
});

test("a migrated state closes every trade and migration and stays unchanged", () => {
  const amounts = [-1n, 0n, 1n, 16n, 48n, 49n, U, U + 1n];
  for (const path of paths) {
    const done = predict(path, on(path, soldOut(1n)), { kind: "migrate", permission: true });
    assert.equal(done.status, "migration");
    // The latch must hold alone, so the last three states keep live inventory or an unspent raise.
    for (const s of [done.post, ...[opening(1n), halfway(1n), soldOut(1n)].map(row => ({ ...on(path, row), migrated: true }))]) {
      for (const side of sides) for (const mode of modes) for (const cap of amounts) for (const target of amounts) {
        const ix = trade(side, mode, cap, target);
        assert.deepEqual(predict(path, s, ix), refusal("closed", s, ix), label(path, ix));
      }
      for (const permission of [true, false]) {
        const ix: Instruction = { kind: "migrate", permission };
        assert.deepEqual(predict(path, s, ix), refusal("closed", s, ix), label(path, ix));
      }
    }
    // Contrast: both sides fill once the latch is off.
    for (const side of sides)
      assert.equal(predict(path, on(path, halfway(1n)), trade(side, "bounded-exact-in", 8n, 1n)).status, "fill");
  }
});

test("only the literal true grants migration permission", () => {
  const denied: unknown[] = [false, undefined, null, 0, "", "false", "true", 1, 1n, {}, [true], Object(true)];
  for (const path of paths) {
    const ready = on(path, soldOut(1000n));
    assert.equal(predict(path, ready, { kind: "migrate", permission: true }).status, "migration");
    for (const permission of denied) {
      const ix = { kind: "migrate", permission } as Instruction;
      assert.deepEqual(predict(path, ready, ix), refusal("permission", ready, ix), label(path, ix));
      // A missing permission is reported before an unmet threshold.
      const early = on(path, halfway(1000n));
      assert.deepEqual(predict(path, early, ix), refusal("permission", early, ix), label(path, ix));
    }
    const missing = { kind: "migrate" } as Instruction;
    assert.deepEqual(predict(path, ready, missing), refusal("permission", ready, missing));
  }
});

test("migration needs an empty inventory and a raise at the threshold", () => {
  const ix: Instruction = { kind: "migrate", permission: true };
  for (const path of paths) {
    let migrations = 0;
    for (const inventory of [0n, 1n, 12n, U]) for (const raised of [0n, 1n, 47n, 48n, 49n, U]) {
      const s = { ...on(path, soldOut(1n)), inventory, raised };
      const effect = predict(path, s, ix);
      if (inventory === 0n && raised === 48n) {
        assert.equal(effect.status, "migration");
        migrations++;
      } else assert.deepEqual(effect, refusal("threshold", s, ix), `${path} inventory=${inventory} raised=${raised}`);
    }
    assert.equal(migrations, 1);
  }
});

test("migration splits base and quote into successor deposits and fees without losing a unit", () => {
  // Venue deposit fee of the DBC fixture: one unit per 500, rounded down. LaunchLab charges none.
  const cases = [[1n, 0n], [499n, 0n], [500n, 1n], [501n, 1n], [999n, 1n], [1000n, 2n],
    [200_000_000_000_000n, 400_000_000_000n], [U, 36893488147419103n]] as const;
  for (const path of paths) for (const [base, dbcBaseFee] of cases) for (const [quote, dbcQuoteFee] of cases) {
    const s = { ...on(path, soldOut(1n)), migrationBase: base, raised: quote, threshold: quote };
    const effect = predict(path, s, { kind: "migrate", permission: true });
    const baseFee = path === "dbc-damm" ? dbcBaseFee : 0n;
    const quoteFee = path === "dbc-damm" ? dbcQuoteFee : 0n;
    assert.deepEqual(effect, { status: "migration", debit: 0n, receipt: 0n, unused: 0n, baseFee, quoteFee,
      successorBase: base - baseFee, successorQuote: quote - quoteFee,
      post: { ...s, migrationBase: 0n, raised: 0n, migrated: true } }, `${path} base=${base} quote=${quote}`);
    assert.equal(effect.successorBase, s.migrationBase - effect.baseFee);
    assert.equal(effect.successorBase + effect.baseFee + effect.post.migrationBase, s.migrationBase);
    assert.equal(effect.successorQuote + effect.quoteFee + effect.post.raised, s.raised);
  }
});

test("a cap or target outside zero to U returns width without a state change", () => {
  const outside = [-Q, -1n, U + 1n, Q2];
  for (const path of paths) for (const s of [opening(1n), halfway(1n), soldOut(1n)].map(row => on(path, row))) {
    for (const side of sides) for (const mode of modes) {
      for (const bad of outside) for (const other of [0n, 1n, U, ...outside]) {
        for (const ix of [trade(side, mode, bad, other), trade(side, mode, other, bad)])
          assert.deepEqual(predict(path, s, ix), refusal("width", s, ix), label(path, ix));
      }
      // Both endpoints are inside the width. Zero cap and an oversized target are ordinary limits.
      const status = s.inventory === 0n ? "closed" : "limit";
      for (const ix of [trade(side, mode, 0n, 0n), trade(side, mode, 0n, U), trade(side, mode, U, U)])
        assert.deepEqual(predict(path, s, ix), refusal(status, s, ix), label(path, ix));
    }
    if (s.inventory === 0n) continue;
    // An oversized bounded cap is a limit, even when it passes the reserve width.
    const oversized = trade("buy", "bounded-exact-in", U, 0n);
    assert.deepEqual(predict(path, s, oversized), refusal("limit", s, oversized), label(path, oversized));
    // A cap of U still fills when the mode debits less than that.
    assert.equal(predict(path, s, trade("buy", "exact-out", U, 1n)).status, "fill");
    assert.equal(predict(path, s, trade("buy", "partial-fill", U, 0n)).unused, U - (s.threshold - s.raised));
  }
});

test("a fill may bring a reserve to U but not one unit past it", () => {
  // At m = 2^58 the finishing 48m buy would bring the quote reserve to exactly Q.
  const m = 1n << 58n;
  for (const path of paths) {
    const s = on(path, opening(m));
    for (const mode of ["bounded-exact-in", "partial-fill"] as const) {
      const last = predict(path, s, trade("buy", mode, 48n * m - 1n, 0n));
      assert.deepEqual([last.status, last.post.quote], ["fill", U]);
      const over = trade("buy", mode, 48n * m, 0n);
      assert.deepEqual(predict(path, s, over), refusal("width", s, over));
    }
    const exact = trade("buy", "exact-out", U, 12n * m);
    assert.deepEqual(predict(path, s, exact), refusal("width", s, exact));
    // The sell side guards the base reserve in the same way.
    const backed = { ...s, raised: 16n * m, threshold: U };
    const sale = predict(path, backed, trade("sell", "bounded-exact-in", U - s.base, 0n));
    assert.deepEqual([sale.status, sale.post.base], ["fill", U]);
    const past = trade("sell", "bounded-exact-in", U - s.base + 1n, 0n);
    assert.deepEqual(predict(path, backed, past), refusal("width", backed, past));
  }
  // The DBC price has a 128-bit width. With liquidity Q*Q each quote unit adds one to sqrt.
  const edge = { ...opening(1n), sqrt: Q2 - 2n, liquidity: Q2 };
  for (const [cap, status] of [[1n, "limit"], [2n, "width"]] as const) {
    const ix = trade("buy", "bounded-exact-in", cap, 0n);
    assert.deepEqual(predict("dbc-damm", edge, ix), refusal(status, edge, ix));
  }
});

test("an exact-out request for a whole reserve is a limit on both sides", () => {
  // Inventory and raise cover every unit here, so only the reserve guards can refuse.
  const s: State = { ...opening(1n), inventory: 16n, raised: 16n, threshold: U };
  // One spare unit of each asset leaves the DBC segment ending inside the reserves.
  const spare: State = { ...s, base: 17n, quote: 17n, inventory: 17n, raised: 17n };
  for (const path of paths) for (const side of sides) {
    for (const [state, target] of [[s, 16n], [spare, path === "dbc-damm" ? 16n : 17n]] as const) {
      const whole = trade(side, "exact-out", U, target);
      assert.deepEqual(predict(path, state, whole), refusal("limit", state, whole), label(path, whole));
      const most = trade(side, "exact-out", U, target - 1n);
      checkFill(path, state, most, predict(path, state, most));
    }
  }
});

test("a malformed trade throws instead of filling", () => {
  const valid = trade("buy", "bounded-exact-in", 16n, 8n);
  const patches: Record<string, unknown>[] = [
    { target: undefined }, { target: null }, { target: 8 }, { target: "8" }, { target: Number.NaN },
    { cap: undefined }, { cap: 16 }, { cap: "16" }, { side: undefined }, { side: "hold" }, { side: "BUY" },
    { mode: undefined }, { mode: "market" }, { kind: undefined }, { kind: "swap" }];
  for (const path of paths) {
    const s = on(path, opening(1n));
    assert.equal(predict(path, s, valid).receipt, 8n);
    for (const patch of patches) {
      const ix = { ...valid, ...patch } as Instruction;
      assert.throws(() => predict(path, s, ix), { name: "TypeError", message: "Invalid synthetic instruction" },
        `${path} ${Object.entries(patch).map(([key, value]) => key + "=" + String(value)).join()}`);
    }
  }
});

// Conservation and rounding for one fill, checked by inequalities rather than by the model's own
// division. Each pair of bounds admits one integer, so any one-unit error fails it.
function checkFill(path: Path, s: State, ix: Trade, e: Effect) {
  const why = label(path, ix);
  const buy = ix.side === "buy";
  const exactOut = ix.mode === "exact-out";
  const { debit: d, receipt: r, post } = e;
  assert.equal(e.status, "fill", why);
  assert.equal(d + e.unused, ix.cap, why);
  assert.ok(d > 0n && e.unused >= 0n && r > 0n && r >= ix.target, why);
  if (exactOut) assert.equal(r, ix.target, why);
  else assert.equal(d, buy && ix.cap > s.threshold - s.raised ? s.threshold - s.raised : ix.cap, why);
  assert.deepEqual([e.baseFee, e.quoteFee, e.successorBase, e.successorQuote], [0n, 0n, 0n, 0n], why);
  // The pool gains exactly the debit and loses exactly the receipt. Nothing else changes.
  const base = buy ? -r : d;
  const quote = buy ? d : -r;
  assert.deepEqual(post, { ...s, base: s.base + base, inventory: s.inventory + base,
    quote: s.quote + quote, raised: s.raised + quote, sqrt: post.sqrt }, why);
  assert.ok(post.inventory >= 0n && post.raised >= 0n && post.raised <= s.threshold, why);

  if (path === "launchlab-cpmm") {
    assert.equal(post.sqrt, s.sqrt, why);
    const [x, y] = buy ? [s.quote, s.base] : [s.base, s.quote];
    assert.ok((x + d) * (y - r) >= x * y, why);
    assert.ok((exactOut ? (x + d - 1n) * (y - r) : (x + d) * (y - r - 1n)) < x * y, why);
    return;
  }
  const { liquidity: l, sqrt: p } = s;
  const next = post.sqrt;
  // Units moved between two prices, as a numerator over a denominator: base over p*q, quote over Q2.
  const move = (q: bigint) => l * (buy ? q - p : p - q);
  const inDen = (q: bigint) => buy ? Q2 : p * q;
  const outDen = (q: bigint) => buy ? p * q : Q2;
  assert.ok(buy ? next > p : next < p && next > 0n, why);
  const back = buy ? next - 1n : next + 1n;
  const beyond = buy ? next + 1n : next - 1n;
  if (exactOut) {
    // Nearest price that releases the target, then the smallest debit paying for it.
    assert.ok(move(next) >= r * outDen(next) && move(back) < r * outDen(back), why);
    assert.ok(d * inDen(next) >= move(next) && (d - 1n) * inDen(next) < move(next), why);
  } else {
    // Furthest price the debit pays for, then the largest receipt that the move releases.
    assert.ok(move(next) <= d * inDen(next) && move(beyond) > d * inDen(beyond), why);
    assert.ok(r * outDen(next) <= move(next) && (r + 1n) * outDen(next) > move(next), why);
  }
  // The recorded reserves still back the whole segment on both assets.
  assert.ok(post.base * next >= l && post.quote * Q2 >= l * next, why);
}

// LaunchLab terms found by counting single units under the constant-product inequality.
function searched(s: State, ix: Trade): { debit: bigint; receipt: bigint } | null {
  const buy = ix.side === "buy";
  const [x, y, available] = buy ? [s.quote, s.base, s.inventory] : [s.base, s.quote, s.raised];
  const remaining = buy ? s.threshold - s.raised : null;
  let debit = 0n;
  let receipt = 0n;
  if (ix.mode === "exact-out") {
    receipt = ix.target;
    if (receipt >= y) return null;
    while ((x + debit) * (y - receipt) < x * y) debit++;
  } else {
    debit = ix.cap;
    if (remaining !== null && debit > remaining) {
      if (ix.mode === "bounded-exact-in") return null;
      debit = remaining;
    }
    while ((x + debit) * (y - receipt - 1n) >= x * y) receipt++;
  }
  return receipt === 0n || receipt < ix.target || receipt > available || debit > ix.cap ||
    remaining !== null && debit > remaining ? null : { debit, receipt };
}

test("every small trade either conserves both assets with tight rounding or changes nothing", () => {
  const fills = { "dbc-damm": 0, "launchlab-cpmm": 0 };
  let oneUnitGaps = 0;
  // Four quote buy three base exactly on LaunchLab. The floored DBC price releases two.
  const witness = trade("buy", "bounded-exact-in", 4n, 0n);
  assert.deepEqual(paths.map(path => predict(path, on(path, uneven(1n)), witness).receipt), [2n, 3n]);
  for (const make of [opening, halfway, uneven]) for (const side of sides) for (const mode of modes) {
    for (let cap = 0n; cap <= 50n; cap++) for (let target = 0n; target <= 17n; target++) {
      const ix = trade(side, mode, cap, target);
      const terms = searched(make(1n), ix);
      for (const path of paths) {
        const s = on(path, make(1n));
        const effect = predict(path, s, ix);
        if (effect.status === "fill") {
          checkFill(path, s, ix, effect);
          fills[path]++;
        } else assert.deepEqual(effect, refusal("limit", s, ix), label(path, ix));
        if (path === "launchlab-cpmm") {
          assert.deepEqual(effect.status === "fill" ? { debit: effect.debit, receipt: effect.receipt } : null, terms, label(path, ix));
          continue;
        }
        // Integer DBC prices cost the trader at most one unit more than LaunchLab.
        if (effect.status === "fill") {
          assert.ok(terms, label(path, ix));
          const gap = effect.debit - terms.debit + terms.receipt - effect.receipt;
          assert.ok(effect.debit >= terms.debit && effect.receipt <= terms.receipt && gap <= 1n, label(path, ix));
          if (gap === 1n) oneUnitGaps++;
        } else if (terms) {
          const least = ix.target > 1n ? ix.target : 1n;
          const most = side === "buy" && s.threshold - s.raised < cap ? s.threshold - s.raised : cap;
          assert.ok(mode === "exact-out" ? terms.debit === most : terms.receipt === least, label(path, ix));
        }
      }
    }
  }
  assert.ok(fills["dbc-damm"] > 1000 && fills["launchlab-cpmm"] > fills["dbc-damm"], JSON.stringify(fills));
  assert.ok(oneUnitGaps > 0);
});

test("a full sale and its migration conserve supply and raise at every scale", () => {
  for (const path of paths) for (const m of [1n, 125n, 1_000_000_000_000n, 1n << 57n]) {
    let s = on(path, opening(m));
    const supply = s.inventory + s.migrationBase;
    let traderBase = 0n;
    let traderQuote = 0n;
    const steps: [Trade, bigint, bigint, State][] = [
      [trade("buy", "bounded-exact-in", 16n * m, 8n * m), 16n * m, 8n * m, halfway(m)],
      [trade("sell", "partial-fill", 8n * m, 16n * m), 8n * m, 16n * m, opening(m)],
      [trade("buy", "exact-out", 16n * m + 5n, 8n * m), 16n * m, 8n * m, halfway(m)],
      [trade("buy", "partial-fill", 32n * m + 9n, 4n * m), 32n * m, 4n * m, soldOut(m)],
    ];
    for (const [ix, debit, receipt, post] of steps) {
      const early = predict(path, s, { kind: "migrate", permission: true });
      assert.deepEqual(early, refusal("threshold", s, { kind: "migrate", permission: true }));
      const effect = predict(path, s, ix);
      checkFill(path, s, ix, effect);
      assert.deepEqual([effect.debit, effect.receipt, effect.post], [debit, receipt, on(path, post)], label(path, ix));
      traderBase += ix.side === "buy" ? receipt : -debit;
      traderQuote += ix.side === "buy" ? -debit : receipt;
      s = effect.post;
      assert.equal(traderBase + s.inventory + s.migrationBase, supply);
      assert.equal(traderQuote + s.raised, 0n);
    }
    // Sold out and not yet migrated: neither side trades.
    for (const side of sides) for (const mode of modes) {
      const ix = trade(side, mode, 1n, 1n);
      assert.deepEqual(predict(path, s, ix), refusal("closed", s, ix), label(path, ix));
    }
    const done = predict(path, s, { kind: "migrate", permission: true });
    assert.equal(done.status, "migration");
    assert.equal(traderBase + done.successorBase + done.baseFee, supply);
    assert.equal(traderQuote + done.successorQuote + done.quoteFee, 0n);
    const reopened = trade("sell", "bounded-exact-in", 8n * m, 0n);
    assert.deepEqual(predict(path, done.post, reopened), refusal("closed", done.post, reopened));
  }
});

test("seeded trade walks conserve both assets and never pay for a round trip", () => {
  for (const path of paths) for (const seed of [1n, 42n, 20261224n]) {
    let random = seed;
    const below = (limit: bigint) => {
      random = random * 6364136223846793005n + 1442695040888963407n & U;
      return (random >> 16n) % limit;
    };
    const start = on(path, opening(1_000_000_007n));
    let s = start;
    let traderBase = 0n;
    let traderQuote = 0n;
    const filled = new Set<string>();
    let fills = 0;
    for (let step = 0; step < 400; step++) {
      const buy = below(2n) === 0n;
      const mode = modes[Number(below(3n))];
      // Sizes stay small against the remaining room, so a walk never finishes the sale.
      const room = buy ? mode === "exact-out" ? s.inventory : s.threshold - s.raised
        : mode === "exact-out" ? s.raised : start.inventory - s.inventory;
      const size = below(room / 8n + 1n);
      const ix = trade(buy ? "buy" : "sell", mode, mode === "exact-out" ? U : size, mode === "exact-out" ? size : 0n);
      const effect = predict(path, s, ix);
      if (effect.status !== "fill") {
        assert.deepEqual(effect, refusal("limit", s, ix), label(path, ix));
        continue;
      }
      checkFill(path, s, ix, effect);
      fills++;
      filled.add(ix.side + " " + mode);
      const reverse = trade(buy ? "sell" : "buy", "bounded-exact-in", effect.receipt, 0n);
      assert.ok(predict(path, effect.post, reverse).receipt <= effect.debit, label(path, ix));
      traderBase += buy ? effect.receipt : -effect.debit;
      traderQuote += buy ? -effect.debit : effect.receipt;
      s = effect.post;
      assert.equal(traderBase + s.inventory, start.inventory);
      assert.equal(traderQuote + s.raised, start.raised);
      assert.ok(s.base * s.quote >= start.base * start.quote);
    }
    assert.equal(filled.size, 6);
    assert.ok(fills > 300, `${path} seed=${seed} fills=${fills}`);
  }
});

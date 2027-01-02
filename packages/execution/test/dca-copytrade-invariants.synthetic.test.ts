import assert from "node:assert/strict";
import { test } from "node:test";
import { FrontierPendingError } from "@bark/frontier";
import { dueTranches, planDca } from "../src/dca.js";
import {
  FREE_WALLET_LIMIT, PREMIUM_WALLET_LIMIT, analyzeCopyTradeConfig, backtestCopyTrade,
  planCopyTrade, validateCopyTradeConfig, type Chain, type CopyTradeConfig,
} from "../src/copy-trade.js";

const clock = { startedAt: 123, intervalSeconds: 61 };

test("DCA conserves units and spacing for all tranche counts", () => {
  for (let tranches = 1; tranches <= 100; tranches++) {
    const n = BigInt(tranches);
    for (const totalQuote of [n, 2n * n - 1n, (1n << 128n) + n + 7n]) {
      const schedule = Object.freeze({ ...clock, tranches, totalQuote });
      const plan = planDca(schedule);
      assert.equal(plan.totalQuote, totalQuote);
      assert.equal(plan.tranches.length, tranches);
      let spent = 0n;
      for (let i = 0; i < tranches; i++) {
        const tranche = plan.tranches[i];
        assert.equal(tranche.index, i);
        assert.equal(tranche.at, clock.startedAt + i * clock.intervalSeconds);
        assert.ok(tranche.quote > 0n);
        if (i < tranches - 1) assert.equal(tranche.quote, totalQuote / n);
        spent += tranche.quote;
      }
      assert.equal(spent, totalQuote);
    }
  }
});

test("DCA refuses underfunded schedules and invalid clocks or counts", () => {
  const valid = { ...clock, tranches: 100, totalQuote: 100n };
  for (const totalQuote of [-1n, 0n]) assert.throws(() => planDca({ ...valid, totalQuote }), /positive/);
  assert.throws(() => planDca({ ...valid, totalQuote: 99n }), /base unit/);
  for (const tranches of [0, 1.5, 101, NaN]) {
    assert.throws(() => planDca({ ...valid, tranches, totalQuote: 200n }), /tranches/);
  }
  for (const intervalSeconds of [59, 60.5, Infinity]) assert.throws(() => planDca({ ...valid, intervalSeconds }), /interval/);
  for (const startedAt of [-1, 0.1, NaN]) assert.throws(() => planDca({ ...valid, startedAt }), /startedAt/);
});

test("Due tranches include exact boundaries and replay out of order without consuming anything", () => {
  const schedule = { startedAt: 10, intervalSeconds: 60, tranches: 3, totalQuote: 8n };
  const plan = planDca(schedule);
  const original = structuredClone(plan);
  plan.tranches.forEach(tranche => Object.freeze(tranche));
  Object.freeze(plan.tranches);
  Object.freeze(plan);
  for (const [now, count] of [[9, 0], [10, 1], [69, 1], [70, 2], [129, 2], [130, 3], [999, 3], [10, 1]]) {
    const expected = original.tranches.slice(0, count);
    assert.deepEqual(dueTranches(plan, now), expected);
    assert.deepEqual(dueTranches(planDca(schedule), now), expected);
  }
  assert.deepEqual(dueTranches({ totalQuote: 0n, tranches: [] }, 999), []);
  for (const now of [-1, 10.1, NaN, Infinity]) assert.throws(() => dueTranches(plan, now), /now/);
  assert.deepEqual(plan, original);
});

// Each synthetic Solana address has 31 leading zero bytes.
function wallet(chain: Chain, index = 0): string {
  return chain === "solana" ? "1".repeat(31) + "23456789ABCDEFG"[index] : "0x" + index.toString(16).padStart(40, "a");
}

function config(chain: Chain): CopyTradeConfig {
  return {
    chain, wallets: [wallet(chain)], premium: false, frontrun: false,
    sizing: { mode: "fixed", sol: 0.1 }, maxPriorityFeeSol: 0.002,
  };
}

const match = Object.freeze({ leaderAmountSol: 1, balanceSol: 1, observedPriorityFeeSol: 0 });
type Observation = Parameters<typeof backtestCopyTrade>[1][number];

function deferred(site: string, call: () => unknown): void {
  assert.throws(call, (error: unknown) => error instanceof FrontierPendingError &&
    error.question === "Q14" && error.site === site && error.message.endsWith("deferred (Q14)"));
}

function invalid(candidate: CopyTradeConfig, expected: RegExp): void {
  assert.match(analyzeCopyTradeConfig(candidate).join(" "), expected);
  assert.equal(backtestCopyTrade(candidate, [match]), 0);
  deferred("validateCopyTradeConfig", () => validateCopyTradeConfig(candidate));
  deferred("planCopyTrade", () => planCopyTrade(1, 1, candidate, 0));
}

for (const chain of ["solana", "evm"] as const) {
  test(chain + " wallet tiers admit exactly five or twelve in research only", () => {
    assert.equal(FREE_WALLET_LIMIT, 5);
    assert.equal(PREMIUM_WALLET_LIMIT, 12);
    for (const [premium, limit] of [[false, 5], [true, 12]] as const) {
      const wallets = Array.from({ length: limit }, (_, index) => wallet(chain, index));
      const candidate = { ...config(chain), wallets, premium };
      assert.deepEqual(analyzeCopyTradeConfig(candidate), []);
      assert.equal(backtestCopyTrade(candidate, [match]), 1);
      deferred("validateCopyTradeConfig", () => validateCopyTradeConfig(candidate));
      invalid({ ...candidate, wallets: [...wallets, wallet(chain, limit)] }, /exceeds the limit/);
    }
  });

  test(chain + " rejects empty, duplicate, malformed and cross-chain wallets", () => {
    const base = config(chain);
    const address = wallet(chain);
    invalid({ ...base, wallets: [] }, /no wallets/);
    invalid({ ...base, wallets: [address, address] }, /twice/);
    const malformed = chain === "solana"
      ? [wallet("evm"), "0".repeat(32), "2".repeat(32), "z".repeat(44), "1".repeat(33)]
      : [wallet("solana"), address.slice(2), address.slice(0, -1), address + "a", "0x" + "g".repeat(40)];
    for (const value of [...malformed, "", " " + address, address + "\n", null, 123, [address]]) {
      invalid({ ...base, wallets: [value as string] }, /wallet/i);
    }
    if (chain === "evm") {
      const upper = "0x" + address.slice(2).toUpperCase();
      assert.deepEqual(analyzeCopyTradeConfig({ ...base, wallets: [upper] }), []);
      invalid({ ...base, wallets: [address, upper] }, /twice/);
    } else {
      assert.deepEqual(analyzeCopyTradeConfig({ ...base, wallets: ["2".repeat(44)] }), []);
      assert.deepEqual(analyzeCopyTradeConfig({ ...base, wallets: ["A", "a"].map(c => "1".repeat(31) + c) }), []);
    }
  });

  test(chain + " requires explicit settings and bounded sizing and fees", () => {
    const base = config(chain);
    invalid({ ...base, chain: "other" as Chain }, /chain/i);
    invalid({ ...base, premium: "false" as unknown as boolean }, /premium/i);
    invalid({ ...base, frontrun: 0 as unknown as boolean }, /frontrun/i);
    const frontrun = { ...base, frontrun: true };
    if (chain === "solana") invalid(frontrun, /mempool/);
    else assert.deepEqual(analyzeCopyTradeConfig(frontrun), []);
    for (const sizing of [null, {}, { mode: "other", sol: 1, shareBps: 1000 }]) {
      invalid({ ...base, sizing: sizing as CopyTradeConfig["sizing"] }, /sizing/i);
    }
    for (const value of [-1, NaN, Infinity, -Infinity, 1e-10, 9_007_200, Number.MAX_VALUE, "1" as unknown as number]) {
      invalid({ ...base, maxPriorityFeeSol: value }, /maxPriorityFeeSol/);
      invalid({ ...base, sizing: { mode: "fixed", sol: value } }, /fixed/);
    }
    invalid({ ...base, sizing: { mode: "fixed", sol: 0 } }, /fixed/);
    for (const shareBps of [-1, 1.5, 10_001, NaN, Infinity]) {
      invalid({ ...base, sizing: { mode: "proportional", shareBps } }, /bps/);
    }
  });

  test(chain + " skips bad observations individually in both sizing modes", () => {
    for (const sizing of [{ mode: "fixed", sol: 0.1 }, { mode: "proportional", shareBps: 1000 }] as const) {
      const base = { ...config(chain), sizing };
      for (const field of ["leaderAmountSol", "balanceSol", "observedPriorityFeeSol"] as const) {
        const bad: unknown[] = [NaN, Infinity, -Infinity, -1, 9_007_200, Number.MAX_VALUE, undefined, null, "0.001"];
        if (field !== "observedPriorityFeeSol") bad.push(0, 1e-10);
        for (const value of bad) {
          const row = { ...match, [field]: value };
          assert.equal(backtestCopyTrade(base, [row]), 0, field + " = " + String(value));
          assert.equal(backtestCopyTrade(base, [match, row, match]), 2);
          deferred("planCopyTrade", () => planCopyTrade(row.leaderAmountSol, row.balanceSol, base, row.observedPriorityFeeSol));
        }
      }
    }
  });

  test(chain + " rounds fractional observations conservatively in both sizing modes", () => {
    const gasFee = 21_000 * 12.345678901 * 1e-9;
    for (const sizing of [{ mode: "fixed", sol: 0.1 }, { mode: "proportional", shareBps: 1000 }] as const) {
      const base = { ...config(chain), sizing };
      for (const row of [
        { ...match, balanceSol: 0.1 + 0.2 },
        { ...match, balanceSol: 1.1 - 0.2 },
        { ...match, observedPriorityFeeSol: 0.0001 + 0.0002 },
        { ...match, observedPriorityFeeSol: gasFee },
        { ...match, observedPriorityFeeSol: 1e-10 },
        { ...match, leaderAmountSol: 1.234567890123 },
      ]) assert.equal(backtestCopyTrade(base, [row]), 1);
      assert.equal(backtestCopyTrade(base, [{ ...match, observedPriorityFeeSol: 0.0020000001 }]), 0);
      assert.equal(backtestCopyTrade(base, [{ ...match, balanceSol: 0.0999999999 }]), 0);
      assert.equal(backtestCopyTrade({ ...base, maxPriorityFeeSol: 0 }, [{ ...match, observedPriorityFeeSol: 1e-10 }]), 0);
    }
    const full = { ...config(chain), sizing: { mode: "proportional" as const, shareBps: 10_000 } };
    assert.equal(backtestCopyTrade(full, [{ ...match, leaderAmountSol: 1.0000000009 }]), 1);
  });

  test(chain + " backtests replay deterministically at the fee and balance boundaries", () => {
    const rows = [
      { ...match, balanceSol: 0.1 },
      { ...match, balanceSol: 0.099999999 },
      { ...match, observedPriorityFeeSol: 0.002 },
      { ...match, observedPriorityFeeSol: 0.002000001 },
      { ...match, leaderAmountSol: 2, balanceSol: 0.1 },
    ];
    const original = structuredClone(rows);
    rows.forEach(row => Object.freeze(row));
    Object.freeze(rows);
    for (const [sizing, outcomes, count] of [
      [{ mode: "fixed", sol: 0.1 }, [1, 0, 1, 0, 1], 3],
      [{ mode: "proportional", shareBps: 1000 }, [1, 0, 1, 0, 0], 2],
    ] as const) {
      const base = { ...config(chain), sizing };
      const before = structuredClone(base);
      Object.freeze(base.wallets);
      Object.freeze(base.sizing);
      Object.freeze(base);
      for (let pass = 0; pass < 2; pass++) {
        assert.deepEqual(analyzeCopyTradeConfig(base), []);
        deferred("validateCopyTradeConfig", () => validateCopyTradeConfig(base));
        deferred("planCopyTrade", () => planCopyTrade(1, 1, base, 0));
        assert.deepEqual(rows.map(row => backtestCopyTrade(base, [row])), outcomes);
        assert.equal(backtestCopyTrade(base, rows), count);
        assert.equal(backtestCopyTrade(base, [...rows].reverse()), count);
        assert.equal(backtestCopyTrade(base, []), 0);
      }
      assert.deepEqual(base, before);
    }
    assert.deepEqual(rows, original);
  });

  test(chain + " floors proportional sizing and skips zero lamports", () => {
    const base = { ...config(chain), maxPriorityFeeSol: 0 };
    const tiny = { ...match, leaderAmountSol: 3e-9, balanceSol: 1e-9 };
    for (const [shareBps, expected] of [[0, 0], [1, 0], [3333, 0], [3334, 1], [5000, 1], [10_000, 0]]) {
      const candidate = { ...base, sizing: { mode: "proportional" as const, shareBps } };
      assert.deepEqual(analyzeCopyTradeConfig(candidate), []);
      assert.equal(backtestCopyTrade(candidate, [tiny]), expected);
    }
    const full = { ...base, sizing: { mode: "proportional" as const, shareBps: 10_000 } };
    assert.equal(backtestCopyTrade(full, [match]), 1);
    assert.equal(backtestCopyTrade(full, [{ ...match, observedPriorityFeeSol: 1e-9 }]), 0);
    // The intermediate product exceeds Number.MAX_SAFE_INTEGER.
    const large = { ...base, sizing: { mode: "proportional" as const, shareBps: 9999 } };
    const exact = { ...match, leaderAmountSol: 8_000_000.000000001, balanceSol: 7_999_200 };
    assert.equal(backtestCopyTrade(large, [exact]), 1);
    assert.equal(backtestCopyTrade(large, [{ ...exact, balanceSol: 7_999_199.999999999 }]), 0);
  });
}

test("Repeated wallet identities produce one diagnostic per snapshot", () => {
  const address = wallet("evm");
  let reads = 0;
  const wallets = [address, "0x" + address.slice(2).toUpperCase(), address];
  Object.defineProperty(wallets, 2, { get: () => ++reads === 1 ? address : wallet("evm", 1) });
  const candidate = { ...config("evm"), wallets };
  assert.deepEqual(analyzeCopyTradeConfig(candidate), ["a wallet is followed twice"]);
  assert.equal(reads, 1);
  reads = 0;
  assert.equal(backtestCopyTrade(candidate, [match]), 0);
  assert.equal(reads, 1);
});

test("Backtests snapshot configuration and read observation fields once", () => {
  const reads: string[] = [];
  function once<T>(field: string, value: T): T {
    reads.push(field);
    if (reads.filter(name => name === field).length > 1) throw new Error("read twice");
    return value;
  }
  const candidate: CopyTradeConfig = {
    get chain() { return once("chain", "solana" as const); },
    get wallets() { return once("wallets", [wallet("solana")]); },
    get premium() { return once("premium", false); },
    get frontrun() { return once("frontrun", false); },
    get sizing() {
      return once("sizing", {
        get mode() { return once("mode", "fixed" as const); },
        get sol() { return once("sol", 0.1); },
      });
    },
    get maxPriorityFeeSol() { return once("cap", 0); },
  };
  const row = {
    get leaderAmountSol() { return once("leader", 1); },
    get balanceSol() { return once("balance", 1); },
    get observedPriorityFeeSol() { return once("fee", 0); },
  };
  const fields = ["chain", "wallets", "premium", "frontrun", "sizing", "mode", "sol", "cap"];
  deferred("validateCopyTradeConfig", () => validateCopyTradeConfig(candidate));
  deferred("planCopyTrade", () => planCopyTrade(1, 1, candidate, 0));
  assert.deepEqual(reads, []);
  assert.deepEqual(analyzeCopyTradeConfig(candidate), []);
  assert.deepEqual(reads.sort(), fields.sort());
  reads.length = 0;
  assert.equal(backtestCopyTrade(candidate, [row, match]), 2);
  assert.deepEqual(reads.sort(), [...fields, "leader", "balance", "fee"].sort());
});

test("Inherited data and throwing getters cannot supply missing evidence", () => {
  const base = config("evm");
  invalid(Object.create(base), /chain|config/i);
  invalid({ ...base, sizing: Object.create(base.sizing) }, /sizing/i);
  invalid({ ...base, get wallets(): string[] { throw new Error("unavailable"); } }, /wallet/i);
  const unreadable = { ...match, get balanceSol(): number { throw new Error("unavailable"); } };
  for (const bad of [null, Object.create(match), unreadable]) {
    assert.equal(backtestCopyTrade(base, [match, bad, match]), 2);
  }
});

test("Array overrides cannot hide duplicates or invent observations", () => {
  const base = config("evm");
  const duplicate = [wallet("evm"), wallet("evm")];
  Object.defineProperty(duplicate, Symbol.iterator, { value: () => [wallet("evm"), wallet("evm", 1)].values() });
  invalid({ ...base, wallets: duplicate }, /twice/);
  const sparse = new Array<string>(1);
  Object.setPrototypeOf(sparse, [wallet("evm")]);
  invalid({ ...base, wallets: sparse }, /wallet/i);
  const rows: Observation[] = [{ ...match, balanceSol: 0 }];
  Object.defineProperty(rows, "filter", { value: () => [match] });
  assert.equal(backtestCopyTrade(base, rows), 0);
  const inherited = new Array<Observation>(1);
  Object.setPrototypeOf(inherited, [match]);
  assert.equal(backtestCopyTrade(base, inherited), 0);
  const sparseHistory = new Array<Observation>(2);
  sparseHistory[0] = match;
  assert.equal(backtestCopyTrade(base, sparseHistory), 0);
  function forgedLength<T>(items: T[]): T[] {
    return new Proxy(items, { get: (target, key) => key === "length" ? 1 : Reflect.get(target, key) });
  }
  invalid({ ...base, wallets: forgedLength([wallet("evm"), wallet("evm")]) }, /wallet/i);
  assert.equal(backtestCopyTrade(base, forgedLength([match, match])), 0);
});

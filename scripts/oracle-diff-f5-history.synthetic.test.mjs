import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import test from "node:test";
import { inspect } from "node:util";
import { f5HistoryVectors } from "../docs/oracles/staged/dist/src/f5-history.synthetic.js";
import { add, rational } from "../docs/oracles/staged/dist/src/rational.js";
import { openHistory, restoreHistory } from "../packages/frontier-ledger/dist/src/replay.js";
import { collection, direction, earning, matrix, policy } from "../packages/frontier-ledger/dist/test/fixtures.synthetic.js";
import * as history from "./oracle-diff-f5-history.mjs";
import { runF5Diff } from "./oracle-diff-f5.mjs";

const compare = history.compareHistoryImplementation;
const day = 86_400n;
const share = (owner, n, d = 1n) => ({ owner, amount: rational(n, d) });
const pool = (target, n, d = 1n) => ({ target, amount: rational(n, d) });
const close = {
  kind: "close",
  period: {
    start: 0n, end: day, complete: true, changes: [],
    opening: [{ owner: "Alice", units: 2n }, { owner: "Bob", units: 1n }],
    earnings: [{ id: "first", at: 0n, creator: rational(5n) }],
    splits: [{ effectiveAt: 0n, directions: [{ kind: "holders", target: "holder-pool", millionths: 1_000_000n }] }],
  },
};
const claim = { kind: "claim", id: "paid", owner: "Alice", units: 3n };
const withPeriod = changes => ({ kind: "close", period: { ...close.period, ...changes } });
const unavailable = { unavailable: "history outside constant-policy synthetic fixture cohort" };

// Use the independent reference arithmetic on the adapter's actual liabilities.
function conserved({ accrued, claimed, outstanding, pending }) {
  const total = [...outstanding, ...pending].reduce((sum, row) => add(sum, row.amount), rational(claimed));
  assert.deepEqual(total, accrued);
}

for (const { id, input, expected } of f5HistoryVectors) {
  test(id + " conserves every restored prefix", () => {
    const original = structuredClone(input);
    const prefixes = compare(input);
    assert.deepEqual(input, original);
    assert.deepEqual(compare(structuredClone(original)), prefixes);
    assert.equal(prefixes.length, original.length);
    // The conflicting late earning also blocks the final disjoint close.
    const quarantined = id === "f5.history.overlap-and-effect-reuse";
    const snapshots = quarantined ? [...expected.slice(0, -1), expected.at(-2)] : expected;
    assert.deepEqual(prefixes, snapshots);
    for (const prefix of prefixes) conserved(prefix);
  });
}

test("F5 flags a cold restore mismatch at every prefix", async () => {
  const input = [close, claim, claim];
  let restores = 0;
  function alteredRestore(...args) {
    const restored = restoreHistory(...args);
    // Each restored history becomes the next live history.
    const spendableCredit = BigInt(++restores);
    function snapshot() {
      const state = restored.snapshot();
      return { ...state, receipts: [...state.receipts, { spendableCredit }] };
    }
    return { ...restored, snapshot };
  }

  const bridge = Symbol.for("bark.synthetic.f5-history");
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      return context.parentURL?.endsWith("/oracle-diff-f5-history.mjs?restore") &&
        specifier === "../packages/frontier-ledger/dist/src/replay.js"
        ? { url: "synthetic:f5-history", format: "module", shortCircuit: true } : next(specifier, context);
    },
    load(url, context, next) {
      return url === "synthetic:f5-history" ? { format: "module", shortCircuit: true,
        source: 'export const { openHistory, restoreHistory } = globalThis[Symbol.for("bark.synthetic.f5-history")];' } : next(url, context);
    },
  });
  globalThis[bridge] = { openHistory, restoreHistory: alteredRestore };
  try {
    const adapter = await import("./oracle-diff-f5-history.mjs?restore");
    const prefixes = adapter.compareHistoryImplementation(input);
    assert.equal(restores, input.length);
    assert.equal(prefixes.length, input.length);
    for (const prefix of prefixes) assert.equal(prefix.replayMismatch, true);
  } finally {
    delete globalThis[bridge];
    hooks.deregister();
  }
});

function closeJournal(p) {
  const now = () => day;
  const live = openHistory(p, now, matrix);
  const accounts = close.period.opening.map(({ owner, units }) => ({
    id: owner, owner, opening: units, closing: units,
  }));
  assert.equal(live.append({ kind: "accrue", args: [earning(5n)] }), "accepted");
  assert.equal(live.append({ kind: "collect", args: [collection(5n)] }), "accepted");
  assert.equal(live.append({ kind: "close", args: [{
    synthetic: true, project: p.project, mint: p.holderMint, earningsComplete: true, complete: true,
    start: 0n, end: day, accounts, supply: 3n, excludedOwners: [], transfers: [],
  }] }), "accepted");
  const before = live.snapshot();
  const { bytes, head } = live.checkpoint();
  const restored = restoreHistory(p, bytes, head, now, matrix).snapshot();
  assert.deepEqual(restored, before);
  return { before, restored, bytes, head, now };
}

const holderPolicy = { ...policy([direction("holder-pool", 1_000_000n, "holder-pool")]), exclusions: [] };
test("F5 journal restores a consumed pool and both fractional holder lots", () => {
  const { before, restored, bytes, head, now } = closeJournal(holderPolicy);
  assert.deepEqual(restored.lots.map(({ purpose, earned, remaining }) => [purpose, earned, remaining]), [
    ["holder", rational(10n, 3n), rational(10n, 3n)],
    ["holder", rational(5n, 3n), rational(5n, 3n)],
    ["holder-pool", rational(5n), rational(0n)],
  ]);
  const expected = {
    decision: "closed", accrued: rational(5n), claimed: 0n,
    outstanding: [share("Alice", 10n, 3n), share("Bob", 5n, 3n)], pending: [],
  };
  assert.deepEqual(history.view(before, "closed"), expected);
  assert.deepEqual(history.view(restored, "closed"), expected);
  assert.deepEqual(compare([close]), [expected]);
  assert.throws(() => restoreHistory(holderPolicy, bytes.subarray(0, -1), head, now, matrix), /incomplete frame/);
});

test("F5 counts a held allocation only through its original pool", () => {
  const instructions = holderPolicy.instructions.filter(i => i.id !== "Bob");
  const { restored } = closeJournal({ ...holderPolicy, instructions });
  const projected = history.view(restored, "closed");
  assert.deepEqual(projected, {
    decision: "closed", accrued: rational(5n), claimed: 0n,
    outstanding: [share("Alice", 10n, 3n)], pending: [pool("Bob", 5n, 3n)],
  });
  conserved(projected);
});

test("F5 claims preserve fractional carry and ignore the closing boundary", () => {
  const large = 9_007_199_254_740_993n;
  const first = withPeriod({ earnings: [
    ...close.period.earnings,
    { id: "large", at: day - 1n, creator: rational(3n * large) },
    { id: "boundary", at: day, creator: rational(7n) },
  ] });
  const paid = { ...claim, units: 2n * large + 3n };
  const denied = { ...paid, units: paid.units - 1n };
  const accrued = rational(3n * large + 5n);
  const bob = share("Bob", 3n * large + 5n, 3n);
  const after = { accrued, claimed: paid.units, outstanding: [share("Alice", 1n, 3n), bob], pending: [] };
  const prefixes = compare([first, paid, { ...paid }, denied]);
  assert.deepEqual(prefixes, [
    { decision: "closed", accrued, claimed: 0n, outstanding: [share("Alice", 6n * large + 10n, 3n), bob], pending: [] },
    { decision: "claimed", ...after },
    { decision: "replay", ...after },
    { decision: "denied", ...after },
  ]);
  for (const prefix of prefixes) conserved(prefix);
});

test("F5 zero holders leave the pool pending across retries", () => {
  const empty = withPeriod({ opening: [] });
  const pending = { accrued: rational(5n), claimed: 0n, outstanding: [], pending: [pool("holder-pool", 5n)] };
  assert.deepEqual(compare([empty, empty, claim]), [
    { decision: "closed", ...pending }, { decision: "replay", ...pending }, { decision: "denied", ...pending },
  ]);
});

test("F5 accepts an explicit empty manifest and denies a zero claim", () => {
  const zero = { accrued: rational(0n), claimed: 0n, outstanding: [], pending: [] };
  assert.deepEqual(compare([withPeriod({ earnings: [] }), { ...claim, units: 0n }]), [
    { decision: "closed", ...zero }, { decision: "denied", ...zero },
  ]);
});

test("F5 groups by UTF-16 code units and removes zero balances", () => {
  const lot = (source, purpose, instruction, earned, remaining = earned) =>
    ({ source, purpose, instruction, earned, remaining });
  const lots = [
    lot("pool", "holder-pool", "used", rational(2n), rational(0n)),
    lot("pool", "holder", "a", rational(2n, 3n)),
    lot("direct", "creator", "a", rational(1n, 3n)),
    lot("pool", "holder", "Z", rational(4n, 3n)),
    lot("direct", "creator", "paid", rational(4n), rational(0n)),
    lot("direct", "creator", "Z", rational(1n), rational(0n)),
    lot("unresolved", "pending", "\uE000", rational(2n)),
    lot("held-1", "charity-held", "\u{10000}", rational(1n, 7n)),
    lot("held-2", "charity-held", "\u{10000}", rational(6n, 7n)),
  ];
  const receipts = [{ spendableCredit: 4n }, { spendableCredit: 1n }];
  const expected = {
    decision: "claimed", accrued: rational(31n, 3n), claimed: 5n,
    outstanding: [share("Z", 4n, 3n), share("a", 1n)],
    pending: [pool("\u{10000}", 1n), pool("\uE000", 2n)],
  };
  for (const order of [lots, [...lots].reverse(), [...lots.slice(3), ...lots.slice(0, 3)]]) {
    const projected = history.view({ lots: order, receipts }, "claimed");
    assert.deepEqual(projected, expected);
    conserved(projected);
  }
});

test("F5 never treats an unknown event as a funded claim", () => {
  for (const patch of [{ kind: "transfer" }, { kind: undefined }, { units: undefined },
    { units: "3" }, { units: 3 }, { units: -1n }, { owner: " " }, { id: "" }]) {
    assert.deepEqual(compare([close, { ...claim, ...patch }]), unavailable, inspect(patch));
  }
});

test("F5 replays exactly the claim amount it checked", () => {
  let reads = 0;
  const changing = { ...claim, get units() { return ++reads === 1 ? 1n : 3n; } };
  const [, paid] = compare([close, changing]);
  assert.equal(reads, 1);
  assert.deepEqual(paid, {
    decision: "claimed", accrued: rational(5n), claimed: 1n,
    outstanding: [share("Alice", 7n, 3n), share("Bob", 5n, 3n)], pending: [],
  });
});

test("F5 refuses missing and sparse history entries before replay", () => {
  for (const invalid of [[], undefined, null, {}, Array(1), [null], [undefined], [{}], [close, , claim], [{ kind: "close" }]]) {
    assert.deepEqual(compare(invalid), unavailable, inspect(invalid));
  }
});

test("F5 refuses incomplete manifests and unsupported policy or funding", () => {
  const [entry] = close.period.earnings;
  const [split] = close.period.splits;
  for (const patch of [
    { opening: null }, { opening: Array(1) }, { opening: [{ units: 1n }] },
    { opening: [{ owner: "Alice", units: -1n }] }, { opening: [{ owner: "Alice", units: 1 }] },
    { complete: false }, { complete: "true" }, { changes: {} }, { changes: [{ at: 0n, holdings: [] }] },
    { end: day + 1n }, { start: -1n, end: day - 1n }, { start: 0 },
    { earnings: undefined }, { earnings: Array(1) }, { earnings: [null] }, { earnings: [entry, entry] },
    { earnings: [{ ...entry, id: "" }] }, { earnings: [{ ...entry, at: undefined }] },
    { earnings: [{ ...entry, at: day + 1n }] }, { earnings: [{ ...entry, at: -1n }] },
    { earnings: [{ ...entry, creator: { denominator: 1n } }] },
    { earnings: [{ ...entry, creator: { numerator: -1n, denominator: 1n } }] },
    { earnings: [{ ...entry, creator: rational(1n, 2n) }] },
    { splits: [] }, { splits: Array(1) }, { splits: [split, split] },
    { splits: [{ ...split, effectiveAt: 1n }] }, { splits: [{ ...split, directions: [] }] },
  ]) {
    assert.deepEqual(compare([close, withPeriod(patch)]), unavailable, inspect(patch));
  }
});

test("F5 refuses unprojectable snapshot lots and receipts", () => {
  const lot = { source: "earned", purpose: "creator", instruction: "Alice", earned: rational(1n), remaining: rational(1n) };
  for (const lots of [undefined, Array(1), [null], [{ ...lot, purpose: "other" }], [{ ...lot, source: undefined }],
    [{ ...lot, instruction: undefined }], [{ ...lot, purpose: "holder", earned: undefined }],
    [{ ...lot, remaining: { numerator: 0n, denominator: 0n } }]]) {
    assert.throws(() => history.view({ lots, receipts: [] }, "closed"), /invalid history snapshot/);
  }
  for (const receipts of [undefined, Array(1), [null], [{}], [{ spendableCredit: -1n }], [{ spendableCredit: 1 }]]) {
    assert.throws(() => history.view({ lots: [], receipts }, "claimed"), /invalid history snapshot/);
  }
});

test("F5 preserves every byte of the checked-in differential report", async () => {
  const report = new URL("../docs/oracles/f5-diffs.synthetic.json", import.meta.url);
  const expected = readFileSync(report);
  const rows = await runF5Diff();
  assert.deepEqual(Buffer.from(JSON.stringify(rows, null, 2) + "\n"), expected);
});

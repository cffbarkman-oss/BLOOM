import assert from "node:assert/strict";
import test from "node:test";
import { assessRecorded, runSynthetic, shortfall, type RecordedCandidate, type SyntheticEntry } from "../src/corpus.js";
import { createTestEngine } from "../src/engine.js";
import type { Effect, Instruction, Path, State } from "../src/model.synthetic.js";
import { ConservativeIntegerPolicy, ExactRationalPolicy, idealOpening, type Reserves } from "../src/policy.js";

const quotas = { finalFills: 100, migrations: 20, negatives: 30 };
const none = { finalFills: 0, migrations: 0, negatives: 0 };
const venues = ["launchlab-cpmm", "dbc-damm"] as const;

test("shortfall keeps unequal gaps separate even with surplus evidence", () => {
  assert.deepEqual(shortfall({ finalFills: 83, migrations: 13, negatives: 27 }),
    { finalFills: 17, migrations: 7, negatives: 3 });
  assert.deepEqual(shortfall({ finalFills: Number.MAX_SAFE_INTEGER, migrations: 4, negatives: 22 }),
    { finalFills: 0, migrations: 16, negatives: 8 });
  assert.deepEqual(shortfall({ finalFills: 35, migrations: 90, negatives: 60 }),
    { finalFills: 65, migrations: 0, negatives: 0 });
});

test("shortfall grows by one per missing case below each quota", () => {
  for (const key of ["finalFills", "migrations", "negatives"] as const) {
    const counts = { finalFills: 57, migrations: 9, negatives: 24 };
    let previous = shortfall({ ...counts, [key]: quotas[key] + 2 });
    for (let n = quotas[key] + 1; n >= 0; n--) {
      const gap = shortfall({ ...counts, [key]: n });
      assert.equal(gap[key] === 0, n >= quotas[key]);
      assert.ok(gap[key] >= 0);
      assert.deepEqual(gap, { ...previous, [key]: previous[key] + (n < quotas[key] ? 1 : 0) });
      previous = gap;
    }
  }
});

// Mock discovery metadata only. Adjacent slots exceed safe Number precision.
function candidate(path: Path, id: string, slot: string): RecordedCandidate {
  const program = "mock-program";
  const balance = { tokenAccount: "A".repeat(44), mint: "B".repeat(44), tokenProgramId: "C".repeat(44), decimals: 6 };
  return {
    lane: "recorded", recorded: true, synthetic: false, profile: "devnet", path, id, program, slot,
    recordSha256: "mock-digest-" + id, classification: "buy",
    provenance: { signature: id, slot, programId: program, capturedAt: "2026-12-01T00:00:00Z",
      captureProfile: "devnet-read-only", decoderVersion: "mock-v2" },
    pre: [{ ...balance, amount: "10" }], post: [{ ...balance, amount: "13" }],
    instructionWitnesses: [], providerIntegers: null, accountDataHashes: null,
    admission: "missing-bound-state-and-intent",
  };
}

function recorded(path: Path) {
  return [candidate(path, "mock-a", "9007199254740993"), candidate(path, "mock-b", "9007199254740992")];
}

const unsupported = { name: "TypeError", message: "Unsupported recorded parity evidence" };

test("assessRecorded repeats the complete discovery verdict for both paths", () => {
  for (const path of venues) {
    const rows = recorded(path);
    const report = assessRecorded(path, structuredClone(rows));
    assert.deepEqual(report, {
      lane: "recorded", synthetic: false, profile: "devnet", path, candidates: rows,
      discovery: { status: "not-scanned", count: null }, count: none, deficit: quotas, verdict: "unqualified",
      missing: ["reviewed deployment/configuration binding", "finalized pre/post state and instruction",
        "independent integer predictions and per-asset effects", "both directions and applicable boundary partitions"],
      requiredResetReplays: 3, requiredPerSupportedMode: 10,
    });
    assert.deepEqual(assessRecorded(path, recorded(path)), report);
  }
});

test("assessRecorded rejects missing or malformed capture provenance", () => {
  const [first, last] = recorded("dbc-damm");
  for (const provenance of [undefined, { ...last.provenance, decoderVersion: "" },
    { ...last.provenance, capturedAt: "invalid" }, { ...last.provenance, captureProfile: "test" }]) {
    const malformed = { ...last, provenance } as RecordedCandidate;
    assert.throws(() => assessRecorded(first.path, [first, malformed]), unsupported);
  }
});

test("assessRecorded rejects displaced witnesses and single-field substitutions", () => {
  const [a, b] = recorded("launchlab-cpmm");
  const swapped = [{ ...a, provenance: b.provenance }, { ...b, provenance: a.provenance }];
  assert.throws(() => assessRecorded(a.path, swapped), unsupported);
  for (const change of [{ signature: a.id }, { slot: a.slot }, { programId: "mock-other" }]) {
    const bad = { ...b, provenance: { ...b.provenance, ...change } };
    assert.throws(() => assessRecorded(a.path, [a, bad]), unsupported);
  }
});

test("assessRecorded requires manifest signature order per program", {
  todo: "F2 reversed signatures pass in packages/frontier-curve/src/corpus.ts:37. Align the reader with manifest order before enforcement.",
}, () => {
  const [a, b] = recorded("launchlab-cpmm");
  assert.throws(() => assessRecorded(a.path, [b, a]), TypeError);
});

test("assessRecorded rejects missing or empty digests, invalid classifications and duplicate rows", {
  todo: "F2 malformed or duplicate candidates pass in packages/frontier-curve/src/corpus.ts:37",
}, () => {
  const [a, b] = recorded("dbc-damm");
  const { recordSha256, ...missingDigest } = b;
  const cases = {
    missingDigest: [a, missingDigest],
    emptyDigest: [a, { ...b, recordSha256: "" }],
    invalidClassification: [a, { ...b, classification: "invalid" }],
    duplicate: [a, structuredClone(a)],
  };
  const accepted: string[] = [];
  for (const [name, rows] of Object.entries(cases)) {
    try {
      assessRecorded(a.path, rows as RecordedCandidate[]);
      accepted.push(name);
    } catch (error) {
      assert.ok(error instanceof TypeError);
    }
  }
  assert.deepEqual(accepted, []);
});

test("assessRecorded refuses relabelled or newly populated execution evidence", () => {
  const [a, b] = recorded("dbc-damm");
  for (const change of [{ lane: "synthetic" }, { recorded: false }, { synthetic: true }, { profile: "test" },
    { admission: "qualified" }, { providerIntegers: [] }, { accountDataHashes: {} },
    { providerIntegers: undefined }, { accountDataHashes: undefined }]) {
    const bad = { ...b, ...change } as RecordedCandidate;
    assert.throws(() => assessRecorded(a.path, [a, bad]), unsupported, Object.keys(change)[0]);
  }
});

// Hand-priced observations at 12 × 12. DBC uses Q64.64 square roots.
function corpus(path: Path) {
  const q = 1n << 64n;
  const pre: State = { base: 12n, quote: 12n, inventory: 4n, raised: 3n, threshold: 9n,
    migrationBase: 3n, migrated: false, sqrt: q, liquidity: 12n * q };
  const unchanged: Effect = { status: "limit", debit: 0n, receipt: 0n, unused: 0n,
    successorBase: 0n, successorQuote: 0n, baseFee: 0n, quoteFee: 0n, post: pre };
  const row = (id: string, instruction: Instruction, observed: Effect, state = pre): SyntheticEntry => ({
    lane: "synthetic", synthetic: true, profile: "test", source: "scripted-mock", path, id,
    ideal: { sale: 8n, netBase: 3n, netQuote: 9n }, pre: state, instruction, observed,
  });
  const dbc = path === "dbc-damm";
  const done = { ...pre, base: 8n, quote: 18n, inventory: 0n, raised: 9n, sqrt: dbc ? 3n * q / 2n : q };
  const buy = { kind: "trade", side: "buy", mode: "exact-out", cap: 5n, target: 4n } as const;
  return {
    sell: row("sell", { kind: "trade", side: "sell", mode: "bounded-exact-in", cap: 4n, target: 3n },
      { ...unchanged, status: "fill", debit: 4n, receipt: 3n,
        post: { ...pre, base: 16n, quote: 9n, inventory: 8n, raised: 0n, sqrt: dbc ? 3n * q / 4n : q } }),
    limit: row("limit", buy, { ...unchanged, unused: 5n }),
    finish: row("finish", { ...buy, mode: "partial-fill", cap: 7n },
      { ...unchanged, status: "fill", debit: 6n, receipt: 4n, unused: 1n, post: done }),
    migration: row("migration", { kind: "migrate", permission: true },
      { ...unchanged, status: "migration", successorBase: 3n, successorQuote: 9n,
        post: { ...done, migrationBase: 0n, raised: 0n, migrated: true } }, done),
    buy: row("buy", { ...buy, cap: 3n, target: 2n },
      { ...unchanged, status: "fill", debit: 3n, receipt: 2n,
        post: { ...pre, base: 10n, quote: 15n, inventory: 2n, raised: 6n, sqrt: dbc ? (6n * q + 4n) / 5n : q } }),
  };
}

test("runSynthetic reproduces every comparison and signed trade in input order", () => {
  for (const path of venues) {
    const rows = Object.values(corpus(path));
    const report = runSynthetic(path, rows);
    assert.deepEqual(rows, Object.values(corpus(path)));
    assert.deepEqual(runSynthetic(path, structuredClone(rows)), report);
    assert.deepEqual(report.failures, []);
    assert.equal(report.verdict, "synthetic-incomplete");
    assert.deepEqual(report.comparisons.map(c => c.id), ["sell", "limit", "finish", "buy"]);
    assert.deepEqual(report.comparisons, rows.flatMap(row => runSynthetic(path, [row]).comparisons));
    // At four sold, scaled x = 44 and scaled product = 1728 (scale 5).
    const labels = { lane: "synthetic", synthetic: true, profile: "test", source: "scripted-mock", path };
    assert.deepEqual(report.trades, [
      { ...labels, id: "sell", side: "sell", debit: 4n, nativeReceipt: 3n,
        idealNumerator: 6912n, denominator: 2816n, nativeMinusIdealNumerator: 1536n },
      { ...labels, id: "finish", side: "buy", debit: 6n, nativeReceipt: 4n,
        idealNumerator: 11616n, denominator: 3048n, nativeMinusIdealNumerator: 576n },
      { ...labels, id: "buy", side: "buy", debit: 3n, nativeReceipt: 2n,
        idealNumerator: 5808n, denominator: 2388n, nativeMinusIdealNumerator: -1032n },
    ]);
  }
});

test("runSynthetic counts only the first witness despite reversed aliases", () => {
  for (const path of venues) {
    const rows = Object.values(corpus(path));
    const aliases = structuredClone(rows).reverse().map(row => ({ ...row, id: row.id + "-copy" }));
    const report = runSynthetic(path, [...rows, ...aliases]);
    assert.deepEqual(report, runSynthetic(path, rows));
    assert.deepEqual(report.count, { finalFills: 1, migrations: 1, negatives: 1 });
    assert.deepEqual(report.deficit, { finalFills: 99, migrations: 19, negatives: 29 });
    assert.equal(report.sells, 1);
    assert.deepEqual(report.perMode, { "exact-out": 0, "partial-fill": 1, "bounded-exact-in": 0 });
    // Two tokens cost 42/17 on R and exactly 3 on I.
    assert.deepEqual(report.fractionalCeilings, { engineR: 1, engineI: 0 });
    assert.deepEqual(report.boundaries, { width: false, permission: false, inventoryBeforeThreshold: false,
      thresholdBeforeInventory: false, belowCap: true, overCap: false, exactCap: false,
      lastUnit: false, dustRemainder: false, unusedUnit: true });
  }
});

test("runSynthetic isolates failed witnesses from every coverage counter", () => {
  const path = "launchlab-cpmm";
  const rows = corpus(path);
  rows.sell.observed.post.inventory--;
  rows.limit.observed.unused--;
  rows.finish.observed.debit++;
  rows.migration.observed.successorBase--;
  rows.buy.observed.post.quote++;
  const report = runSynthetic(path, Object.values(rows));
  assert.deepEqual(report.failures, [
    { id: "sell", field: "post.inventory", expected: "8", observed: "7" },
    { id: "limit", field: "unused", expected: "5", observed: "4" },
    { id: "finish", field: "debit", expected: "6", observed: "7" },
    { id: "migration", field: "successorBase", expected: "3", observed: "2" },
    { id: "buy", field: "post.quote", expected: "15", observed: "16" },
  ]);
  assert.equal(report.verdict, "synthetic-fail");
  assert.deepEqual(report.count, none);
  assert.deepEqual(report.deficit, quotas);
  assert.deepEqual(report.trades, []);
  assert.equal(report.sells, 0);
  assert.deepEqual(report.perMode, { "exact-out": 0, "partial-fill": 0, "bounded-exact-in": 0 });
  assert.deepEqual(report.fractionalCeilings, { engineR: 0, engineI: 0 });
  assert.deepEqual(report.boundaries, runSynthetic(path, []).boundaries);
  assert.deepEqual(report.comparisons, runSynthetic(path, Object.values(corpus(path))).comparisons);
});

test("runSynthetic refuses malformed entries before collapsing copies", () => {
  const { finish } = corpus("dbc-damm");
  const run = (row: SyntheticEntry) => runSynthetic(finish.path, [finish, row]);
  assert.throws(() => run(corpus("launchlab-cpmm").finish), /Mixed path corpus/);
  assert.throws(() => run({ ...finish, id: " " }), /Invalid synthetic parity entry/);
  assert.throws(() => run({ ...finish, ideal: { ...finish.ideal, sale: 3n } }), /Invalid ideal calibration/);
  assert.throws(() => run({ ...finish, pre: { ...finish.pre, sqrt: 1n << 128n } }), /Invalid synthetic provider state/);
  const instruction = { ...finish.instruction, extra: true };
  assert.throws(() => run({ ...finish, instruction }), /Invalid synthetic instruction/);
});

test("runSynthetic saturates the negative quota only on distinct observations", () => {
  const { limit } = corpus("dbc-damm");
  const rows: SyntheticEntry[] = [];
  for (let cap = 7n; cap <= 37n; cap++) {
    rows.push({ ...limit, id: "over-" + cap,
      instruction: { kind: "trade", side: "buy", mode: "bounded-exact-in", cap, target: 0n },
      observed: { ...limit.observed, unused: cap } });
  }
  for (const [size, missing] of [[29, 1], [30, 0], [31, 0]]) {
    const report = runSynthetic(limit.path, [...rows.slice(0, size), { ...rows[0], id: "alias" }]);
    assert.deepEqual(report.failures, []);
    assert.deepEqual(report.count, { ...none, negatives: size });
    assert.deepEqual(report.deficit, { ...quotas, negatives: missing });
    assert.equal(report.verdict, "synthetic-incomplete");
  }
});

const fraction = (numerator: bigint, denominator = 1n) => ({ numerator, denominator });
const wide = (1n << 64n) - 1n;

test("independent reserve denominators preserve subunit floor and ceiling bounds", () => {
  for (const dx of [2n, 17n, wide]) for (const dy of [3n, 101n, wide - 2n]) {
    for (const rx of [-1n, 0n, 1n]) for (const ry of [-1n, 0n, 1n]) {
      const ideal: Reserves = { x: fraction(wide * dx + rx, dx), y: fraction(7n * dy + ry, dy) };
      const exact = ExactRationalPolicy.opening(structuredClone(ideal));
      const integer = ConservativeIntegerPolicy.opening(structuredClone(ideal));
      assert.deepEqual(exact, ideal);
      assert.deepEqual(integer, { x: fraction(rx < 0n ? wide - 1n : wide), y: fraction(ry > 0n ? 8n : 7n) });
      const lost = exact.x.numerator - integer.x.numerator * dx;
      const added = integer.y.numerator * dy - exact.y.numerator;
      assert.ok(0n <= lost && lost < dx);
      assert.ok(0n <= added && added < dy);
    }
  }
});

function* calibrations() {
  for (const pool of [2n, 7n, 37n, wide / 5n]) {
    for (const sale of [pool * 2n, pool * 3n + 1n, pool * 4n - 1n]) {
      for (const target of [1n, pool + 1n, wide]) {
        yield {
          maxSupply: sale + pool, saleInventory: sale, netPoolTokens: pool, grossPoolTokens: pool,
          teamTokens: 0n, netQuoteTarget: target, tokenDecimals: 0,
          quoteAsset: { assetId: "synthetic-quote", decimals: 0 },
          openingPrice: fraction(pool * target, sale * sale), terminalPrice: fraction(target, pool),
          feeRates: { serviceBps: 0, creatorBps: 0, restrictedSupportBps: 0, poolBps: 0 },
        };
      }
    }
  }
}

test("buy receipts separate opening drift from the final subunit floor", () => {
  const outcomes = new Set<string>();
  for (const params of calibrations()) {
    const { saleInventory: sale, netPoolTokens: pool, netQuoteTarget: target } = params;
    const scale = sale - pool;
    const exact = createTestEngine(params, ExactRationalPolicy, "bounded-exact-in");
    const integer = createTestEngine(params, ConservativeIntegerPolicy, "bounded-exact-in");
    const seed = ConservativeIntegerPolicy.opening(idealOpening(params));
    const x = seed.x.numerator, y = seed.y.numerator;
    const lost = sale * sale - scale * x;
    const added = scale * y - pool * target;
    assert.ok(0n <= lost && lost < scale && 0n <= added && added < scale);
    for (const input of new Set([1n, (target + 1n) / 2n, target])) {
      const r = exact.quote(exact.opening, "buy", "exact-in", input);
      const i = integer.quote(integer.opening, "buy", "exact-in", input);
      assert.deepEqual([r.amountIn, i.amountIn, r.fees.total, i.fees.total], [input, input, 0n, 0n]);
      const numerator = sale * sale * input;
      const denominator = pool * target + scale * input;
      assert.equal(r.amountOut, numerator / denominator);
      assert.ok(i.amountOut <= r.amountOut);
      // Subtract both opening shifts from the scaled payout gap.
      // The remaining floor loss must stay below one token.
      const gap = numerator - denominator * i.amountOut;
      const drift = lost * input + added * i.amountOut;
      assert.ok(drift <= gap && gap < drift + scale * (y + input));
      const difference = r.amountOut - i.amountOut;
      outcomes.add(difference === 0n ? "equal" : difference === 1n ? "one" : "multiple");
    }
  }
  assert.deepEqual(outcomes, new Set(["equal", "one", "multiple"]));
});

test("integer finishing budgets cover the exact target without undercharging", () => {
  for (const params of calibrations()) {
    const { saleInventory: sale, netQuoteTarget: target } = params;
    const exact = createTestEngine(params, ExactRationalPolicy, "exact-out");
    const integer = createTestEngine(params, ConservativeIntegerPolicy, "exact-out");
    const r = exact.quote(exact.opening, "buy", "exact-out", sale);
    const i = integer.quote(integer.opening, "buy", "exact-out", sale);
    assert.deepEqual([r.amountOut, i.amountOut, r.fees.total, i.fees.total], [sale, sale, 0n, 0n]);
    assert.equal(r.amountIn, target);
    assert.ok(i.amountIn >= r.amountIn);
    assert.equal(integer.budget(integer.opening), i.amountIn);
    const remaining = integer.opening.x.numerator - sale;
    const excess = i.amountIn * remaining - integer.opening.y.numerator * sale;
    assert.ok(0n <= excess && excess < remaining);
    const deviation = integer.opening.deviation;
    assert.equal(deviation.principalOvershoot, i.amountIn - target);
    const atTarget = integer.quote(integer.opening, "buy", "exact-in", target);
    assert.equal(deviation.saleInventoryEffect, atTarget.amountOut - sale);
    assert.equal(deviation.saleInventoryEffect === 0n, deviation.principalOvershoot === 0n);
  }
});

function* matchedSells() {
  for (const params of calibrations()) {
    const sold = params.netPoolTokens;
    const backing = params.netQuoteTarget;
    const exact = createTestEngine(params, ExactRationalPolicy, "bounded-exact-in");
    const integer = createTestEngine(params, ConservativeIntegerPolicy, "bounded-exact-in");
    const rState = exact.snapshot(sold, backing);
    const iState = integer.snapshot(sold, backing);
    for (const tokens of new Set([1n, sold / 2n, sold])) {
      const r = exact.quote(rState, "sell", "exact-in", tokens);
      const i = integer.quote(iState, "sell", "exact-in", tokens);
      yield { rState, iState, tokens, backing, r, i };
    }
  }
}

test("sell receipts respect both floors and the reserve drift bound", () => {
  let higher = 0;
  for (const { rState, iState, tokens, backing, r, i } of matchedSells()) {
    for (const [state, sell] of [[rState, r], [iState, i]] as const) {
      const { x, y } = state;
      // Clear both denominators in y * tokens / (x + tokens).
      const n = y.numerator * tokens * x.denominator;
      const d = y.denominator * (x.numerator + tokens * x.denominator);
      assert.deepEqual([sell.amountIn, sell.fees.total], [tokens, 0n]);
      assert.equal(sell.reserveStage.numerator * d, n * sell.reserveStage.denominator);
      assert.ok(sell.amountOut * d <= n && n < (sell.amountOut + 1n) * d);
      assert.equal(sell.stateAfter.actualQuoteReserve, backing - sell.amountOut);
    }
    // (S_i - S_r)(x_i + tokens) = tokens(y_i - y_r) + S_r(x_r - x_i).
    // Both reserve shifts lie in [0, 1).
    const { numerator: nr, denominator: dr } = r.reserveStage;
    const { numerator: ni, denominator: di } = i.reserveStage;
    const gap = ni * dr - nr * di;
    assert.equal(iState.x.denominator, 1n);
    assert.ok(0n <= gap && gap * (iState.x.numerator + tokens) < (tokens * dr + nr) * di);
    if (i.amountOut > r.amountOut) higher++;
  }
  assert.ok(higher > 0);
});

test("integer sells never exceed exact payouts at equal sold and backing", {
  todo: "F1 integer sells pay more than exact at equal sold and backing, packages/frontier-curve/src/policy.ts:21",
}, () => {
  for (const { iState, tokens, backing, r, i } of matchedSells()) {
    assert.ok(i.amountOut <= r.amountOut,
      `sold=${iState.tokensSold} backing=${backing} tokens=${tokens} integer=${i.amountOut} exact=${r.amountOut}`);
  }
});

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { f3RetryVectors, evaluateF3RetryVector } from "../docs/oracles/staged/dist/src/f3-retry.synthetic.js";
import { buildReport } from "./oracle-diff.mjs";
import { evaluateImplementationRetry as evaluate } from "./oracle-diff-f3-retry.mjs";

const max = (1n << 64n) - 1n;
const units = (X, G) => ({ X, G });
const zero = units(0n, 0n);
const cap = units(1000n, 50n);
const hold = units(1000n, 40n);
const gas = units(0n, 10n);
const bound = changes => evaluate({ kind: "bound", bound: {
  maximum: cap, cumulative: gas, held: zero, candidate: hold,
  attemptsUsed: 1n, maxAttempts: 2n, unresolved: false, ...changes,
} });
const shared = (maximum, existing, candidate) => evaluate({ kind: "shared", maximum, existing, candidate });
const unavailable = (reason, details = null) => ({ unavailable: reason, details });
const badAmounts = [undefined, null, false, 0, 1.5, NaN, Infinity, "1", Object(1n), -1n, max + 1n];

test("the adapter refuses non-test profiles before evaluating inputs", () => {
  const entry = new URL("./oracle-diff-f3-retry.mjs", import.meta.url);
  const run = spawnSync(process.execPath, ["--input-type=module", "--eval",
    `import { evaluateImplementationRetry } from "${entry}";
     await evaluateImplementationRetry({ kind: "shared", maximum: 1n, existing: [], candidate: 0n });`],
    { encoding: "utf8", env: { BARK_FRONTIER_PROFILE: "localnet" } });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /synthetic Table D differential requires test profile/);
});

test("all Table D rows retain their committed output and verdicts", async () => {
  const report = JSON.parse(readFileSync(new URL("../docs/oracles/f3-diffs.synthetic.json", import.meta.url), "utf8"));
  const expected = report.filter(row => row.id.startsWith("f3.d."));
  const run = () => buildReport(f3RetryVectors, evaluateF3RetryVector, evaluate);
  assert.deepEqual(await run(), expected);
  assert.deepEqual(await run(), expected);
});

test("bound and shared arithmetic retain the last unit across u64 overflow", async () => {
  const wide = { maximum: units(max, 50n), cumulative: units(max - 1n, 10n) };
  assert.equal(await bound({ ...wide, candidate: units(1n, 40n) }), "fits");
  assert.equal(await bound({ ...wide, candidate: units(2n, 40n) }), "over-bound");
  assert.equal(await bound({ ...wide, candidate: units(1n, 41n) }), "over-bound");
  assert.equal(await bound({ maximum: zero, cumulative: zero, candidate: zero }), "fits");
  assert.equal(await shared(0n, [], 0n), true);
  assert.equal(await shared(max, [max - 2n, 1n], 1n), true);
  assert.equal(await shared(max, [max - 2n, 1n], 2n), false);
  assert.equal(await shared(max, [max, max], 0n), false);
});

test("scalar headroom never authorizes unresolved or exhausted attempts", async () => {
  const fenced = scalarFits => unavailable("fitsBudget has no operation-fence or ordinal inputs", { scalarFits });
  for (const changes of [{ unresolved: true }, { unresolved: null }, { attemptsUsed: 2n }, { attemptsUsed: 3n }]) {
    assert.deepEqual(await bound(changes), fenced(true));
  }
  assert.deepEqual(await bound({ cumulative: zero, held: gas }), fenced(true));
  assert.deepEqual(await bound({ held: gas }), fenced(false));
  for (const vector of [{ X: 1000n }, { X: 1000n, Y: 40n }, { ...hold, "payer-B:X": 0n }]) {
    assert.deepEqual(await bound({ candidate: vector }),
      unavailable("unlisted cells have no scalar retry-bound representation"));
  }
});

test("empty or disguised debit vectors cannot qualify by vacuous equality", async () => {
  const invalid = unavailable("complete retry vectors required by scalar adapter");
  const getter = { get X() { throw new Error("unexpected getter"); }, G: 0n };
  for (const vector of [{}, [], [0n], new Map(), new Date(0), Object.create(hold), { " ": 0n }, getter,
    { ...zero, [Symbol("hidden")]: 1n }, Object.defineProperty({ ...zero }, "Y", { value: 1n })]) {
    assert.deepEqual(await bound({ maximum: vector, cumulative: vector, held: vector, candidate: vector }), invalid);
  }
  for (const key of ["maximum", "cumulative", "held", "candidate"]) {
    for (const value of badAmounts) assert.deepEqual(await bound({ [key]: units(value, 0n) }), invalid, key);
  }
});

test("attempt counters reject coercion and invalid ranges", async () => {
  const invalid = unavailable("invalid retry counters or fence");
  for (const key of ["attemptsUsed", "maxAttempts"]) {
    for (const value of [undefined, null, -1n, 1, "2", false, {}, Object(1n)]) {
      assert.deepEqual(await bound({ [key]: value }), invalid, key);
    }
  }
  assert.deepEqual(await bound({ maxAttempts: 0n }), invalid);
  assert.deepEqual(await bound({ unresolved: 0 }), invalid);
  assert.equal(await bound({ attemptsUsed: 0n, maxAttempts: 1n }), "fits");
});

test("shared funds require dense arrays and exact unsigned units", async () => {
  const invalid = unavailable("unknown shared resource input");
  for (const value of badAmounts) {
    assert.deepEqual(await shared(value, [], 0n), invalid);
    assert.deepEqual(await shared(max, [0n, value], 0n), invalid);
    assert.deepEqual(await shared(max, [], value), invalid);
  }
  for (const existing of [null, {}, "0", [, 1n], Object.assign([max], { reduce: () => 0n })]) {
    assert.deepEqual(await shared(max, existing, 1n), invalid);
  }
});

const clock = changes => evaluate({ kind: "clock", clock: {
  issue: 100n, grant: 101n, consentExpiry: 190n, quoteExpiry: 200n, operationExpiry: 210n,
  evidenceExpiry: 195n, sheetExpiry: 220n, authorityExpiry: 220n, now: 189n,
  height: 500n, lastValidHeight: 500n, hashValid: true, clockTrusted: true, generationCurrent: true,
  ...changes,
} });

test("clock seconds are half-open and block height is inclusive", async () => {
  assert.equal(await clock({ now: 101n }), true);
  assert.equal(await clock({ now: 190n }), false);
  assert.equal(await clock({ grant: 99n }), false);
  // The fixture records terms acceptance at second 100.
  await assert.rejects(clock({ issue: 90n, grant: 99n }), /terms-acceptance-required/);
  assert.equal(await clock({ height: max, lastValidHeight: max }), true);
  assert.equal(await clock({ height: 501n }), false);
  for (const key of ["now", "height", "hashValid", "clockTrusted", "generationCurrent"]) {
    assert.equal(await clock({ [key]: null }), false, key);
  }
  const gap = unavailable("independent authority expiry is not represented in synthetic review scope");
  assert.deepEqual(await clock({ authorityExpiry: 189n }), gap);
  assert.deepEqual(await clock({ now: 220n }), gap);
});

test("legacy seconds reject rounded numbers and coercible inputs before comparison", async () => {
  const last = 9007199254740991n;
  assert.equal(await clock({ now: last - 1n, consentExpiry: last, quoteExpiry: last, operationExpiry: last,
    evidenceExpiry: last, sheetExpiry: last, authorityExpiry: last }), true);
  const hostile = { valueOf() { throw new Error("unexpected coercion"); } };
  const invalid = unavailable("invalid clock probe");
  for (const key of ["issue", "grant", "consentExpiry", "quoteExpiry", "operationExpiry",
    "evidenceExpiry", "sheetExpiry", "authorityExpiry", "now"]) {
    for (const value of [-1n, last + 1n, last + 2n, 189, "189", true, undefined, hostile]) {
      assert.deepEqual(await clock({ [key]: value }), invalid, key);
    }
    if (key !== "now") assert.deepEqual(await clock({ [key]: null }), invalid, key);
  }
  for (const key of ["height", "lastValidHeight"]) {
    for (const value of [-1n, max + 1n, "500", 500]) assert.deepEqual(await clock({ [key]: value }), invalid, key);
  }
  for (const key of ["generationCurrent", "clockTrusted", "hashValid"]) {
    assert.deepEqual(await clock({ [key]: "false" }), invalid, key);
  }
});

const trace = (events, changes) => evaluate({ kind: "trace", trace: { maximum: cap, maxAttempts: 2n, events, ...changes } });
const reserve = (n, changes) => ({
  kind: "reserve", consent: "consent-" + n, request: "request-" + n, candidate: hold, partialMinimum: null, ...changes,
});
const terminal = (ordinal, outcome, actual, changes) => ({
  kind: "terminal", ordinal, outcome, actual, receipt: "receipt-" + ordinal,
  evidenceComplete: true, noDispatchFence: true, partialReceipt: null, ...changes,
});
const first = reserve(1n);
const second = reserve(2n);
const failure = terminal(1n, "failed", gas);
const success = terminal(2n, "success", hold);
const gaps = ["exposure-fence", "terminal-receipt-identity"];

test("each journal prefix conserves both budgets through repeated requests and receipts", async () => {
  const events = [
    first, first, reserve(1n, { candidate: units(1000n, 39n) }), reserve(1n, { request: "other" }),
    failure, first, failure, reserve(3n, { candidate: units(1000n, 41n) }),
    second, second, failure, success, success, first, second,
    { kind: "observe", observation: "reserve-return", recovered: units(0n, 30n) }, reserve(4n),
  ];
  const original = structuredClone(events);
  const rows = await trace(events);
  assert.deepEqual(rows.map(row => row.decision), [
    "reserved", "duplicate-status", "idempotency-conflict", "consumed-consent",
    "terminal-accounted", "duplicate-status", "duplicate-receipt", "over-bound",
    "reserved", "duplicate-status", "duplicate-receipt", "terminal-accounted", "duplicate-receipt",
    "duplicate-status", "duplicate-status", null, "operation-fenced",
  ]);
  // Each group has one economic state. Gas spent on failure stays spent.
  for (const [start, end, statuses, journal, spent, held, free] of [
    [0, 4, ["reserved"], 1n, zero, hold, gas],
    [4, 8, ["failed"], 2n, gas, zero, hold],
    [8, 11, ["failed", "reserved"], 3n, gas, hold, zero],
    [11, 17, ["failed", "success"], 4n, cap, zero, zero],
  ]) {
    for (let i = start; i < end; i++) {
      const row = rows[i];
      assert.deepEqual(row.cumulative, spent);
      assert.deepEqual(row.held, held);
      for (const cell of ["X", "G"]) {
        assert.equal(row.cumulative[cell] + row.held[cell] + free[cell], cap[cell]);
      }
      assert.equal(row.journalCardinality, journal);
      assert.equal(row.attemptsUsed, BigInt(statuses.length));
      assert.deepEqual(row.consumedConsents, statuses.map((_, j) => "consent-" + (j + 1)));
      assert.deepEqual(row.attempts, statuses.map((status, j) => ({
        ordinal: BigInt(j + 1), status, consent: "consent-" + (j + 1), request: "request-" + (j + 1),
        fence: null, terminalReceipt: null,
      })));
      assert.equal(row.operation, i >= 11 ? "satisfied" : "open");
      assert.deepEqual(row.unavailableFacets, i === 15 ? [...gaps, "observation-transition:reserve-return"] : gaps);
    }
  }
  assert.deepEqual(events, original);
  assert.deepEqual(await trace(events), rows);
});

test("reordered debit cells replay once and distinct qualified actuals freeze once", async () => {
  const paid = terminal(1n, "success", units(999n, 39n));
  const reordered = { ...paid, actual: { G: 39n, X: 999n } };
  const changed = { ...paid, actual: units(998n, 39n) };
  const [, applied, replay, conflict, repeated, blocked] = await trace([first, paid, reordered, changed, changed, second]);
  assert.equal(applied.decision, "terminal-accounted");
  assert.deepEqual(applied.cumulative, units(999n, 39n));
  assert.deepEqual(applied.held, zero);
  assert.equal(applied.journalCardinality, 2n);
  assert.deepEqual(replay, { ...applied, decision: "duplicate-receipt" });
  assert.deepEqual(conflict, { ...applied, decision: "receipt-conflict", journalCardinality: 3n, operation: "frozen" });
  assert.deepEqual(repeated, conflict);
  assert.deepEqual(blocked, { ...conflict, decision: "operation-fenced" });
});

test("replaying a fenced request cannot refresh its reviewed version", async () => {
  const fresh = reserve(2n, { request: "fresh" });
  const [pending, fenced, paid, stale, retried] = await trace([first, second, failure, second, fresh]);
  assert.deepEqual(fenced, { ...pending, decision: "operation-fenced" });
  assert.deepEqual(stale, { ...paid, decision: "operation-fenced" });
  assert.equal(retried.decision, "reserved");
  assert.deepEqual(retried.held, hold);
  assert.deepEqual(retried.cumulative, gas);
  assert.deepEqual(retried.consumedConsents, ["consent-1", "consent-2"]);
});

test("unsupported changes to replay evidence cannot count as identical", async () => {
  assert.deepEqual(await trace([first, reserve(1n, { partialMinimum: 5n })]),
    unavailable("unrepresentable partial minimum change"));
  const partial = terminal(1n, "partial", units(500n, 40n), { partialReceipt: 497n });
  for (const change of [{ receipt: "different" }, { partialReceipt: 498n }, { noDispatchFence: false }]) {
    assert.deepEqual(await trace([first, partial, { ...partial, ...change }]),
      unavailable("unrepresentable terminal evidence change"));
  }
});

test("unqualified evidence and observations never release or spend the hold", async () => {
  const rows = await trace([
    first, { kind: "observe", observation: "timeout" }, success,
    { ...failure, evidenceComplete: false }, terminal(1n, "no-effect", zero, { noDispatchFence: false }),
    terminal(1n, "no-effect", gas), terminal(1n, "failed", units(0n, 11n)),
    terminal(1n, "success", { X: 10n }), terminal(1n, "success", { ...hold, extra: 1n }), second,
  ]);
  assert.deepEqual(rows.map(row => row.decision), [
    "reserved", null, null, null, null, "refused: invalid no-effect", "refused: failure contradicts reviewed gas",
    "refused: missing actuals", "refused: unqualified breach", "operation-fenced",
  ]);
  assert.deepEqual(rows[1].unavailableFacets, [...gaps, "observation-transition:timeout"]);
  for (const row of rows.slice(2, 5)) assert.deepEqual(row.unavailableFacets, [...gaps, "terminal-evidence-qualification"]);
  assert.deepEqual(rows[8].unavailableFacets, [...gaps, "unlisted-cell-identity-projection"]);
  for (const row of rows) {
    assert.deepEqual(row.held, hold);
    assert.deepEqual(row.cumulative, zero);
    assert.equal(row.attemptsUsed, 1n);
    assert.equal(row.journalCardinality, 1n);
    assert.equal(row.operation, "open");
  }
});

test("no-dispatch releases once without restoring the attempt allowance", async () => {
  const none = terminal(1n, "no-effect", zero);
  const rows = await trace([first, none, none, second, terminal(2n, "no-effect", zero), reserve(3n)]);
  assert.deepEqual(rows.map(row => row.decision), [
    "reserved", "terminal-accounted", "duplicate-receipt", "reserved", "terminal-accounted", "operation-fenced",
  ]);
  assert.deepEqual(rows[1].unavailableFacets, [...gaps, "authoritative-no-dispatch-proof"]);
  assert.deepEqual(rows.map(row => row.held), [hold, zero, zero, hold, zero, zero]);
  assert.deepEqual(rows.map(row => row.journalCardinality), [1n, 2n, 2n, 3n, 4n, 4n]);
  assert.deepEqual(rows[5].cumulative, zero);
  assert.equal(rows[5].attemptsUsed, 2n);
});

test("partial settlement consumes only actuals and exposes attribution gaps", async () => {
  const partial = terminal(1n, "partial", units(500n, 40n), { partialReceipt: 497n });
  const [reserved, applied, replay, blocked] = await trace([reserve(1n, { partialMinimum: 497n }), partial, partial, second]);
  assert.deepEqual(reserved.unavailableFacets, [...gaps, "reviewed-partial-minimum"]);
  assert.deepEqual(applied.unavailableFacets, [...gaps, "recipient-minimum-attribution"]);
  assert.equal(applied.operation, "continuation-required");
  assert.deepEqual(applied.held, zero);
  assert.deepEqual(applied.cumulative, units(500n, 40n));
  assert.deepEqual(replay, { ...applied, decision: "duplicate-receipt" });
  assert.deepEqual(blocked, { ...applied, decision: "operation-fenced", unavailableFacets: gaps });
});

test("one receipt cannot debit two distinct attempts", async () => {
  const misbound = { ...failure, ordinal: 2n };
  const again = terminal(2n, "failed", gas);
  const [, , pending, refused, applied] = await trace([first, failure, second, misbound, again]);
  assert.deepEqual(refused, { ...pending, decision: null,
    unavailableFacets: [...gaps, "terminal-evidence-qualification"] });
  assert.deepEqual(refused.cumulative, gas);
  assert.deepEqual(refused.held, hold);
  assert.equal(applied.decision, "terminal-accounted");
  assert.deepEqual(applied.cumulative, units(0n, 20n));
  assert.deepEqual(applied.held, zero);
  assert.equal(applied.journalCardinality, 4n);
});

test("fixture defaults cannot supply missing caps or reservation units", async () => {
  const unsupported = unavailable("trace is outside synthetic fixture shape");
  assert.deepEqual(await trace([]), unavailable("no synthetic review available"));
  assert.deepEqual(await trace([first], { maxAttempts: 1n }), unsupported);
  for (const maximum of [null, {}, units(1000n, 51n), { ...cap, Y: 0n }, ...badAmounts.map(x => units(x, 50n))]) {
    assert.deepEqual(await trace([first], { maximum }), unsupported);
  }
  for (const candidate of [{ X: 1000n }, { ...hold, Y: 0n }, units(1001n, 40n), units(1n, 40n),
    units(1000n, 9n), units(1000n, 51n), ...badAmounts.flatMap(n => [units(n, 40n), units(1000n, n)])]) {
    assert.deepEqual(await trace([{ ...first, candidate }]), unsupported);
    assert.deepEqual(await trace([first, { ...first, candidate }]), unsupported);
  }
  for (const exact of [units(2n, 10n), units(max, 50n)]) {
    const [reserved, applied] = await trace([reserve(1n, { candidate: exact }), terminal(1n, "success", exact)],
      { maximum: units(exact.X, 50n) });
    assert.deepEqual(reserved.held, exact);
    assert.deepEqual(applied.cumulative, exact);
    assert.deepEqual(applied.held, zero);
  }
});

test("malformed evidence cannot qualify a terminal or bypass the held amount", async () => {
  const unsupported = unavailable("trace is outside synthetic fixture shape");
  for (const event of [null, {}, { kind: "unknown" }, { ...first, consent: " " }, { ...first, request: 1n },
    { ...first, partialMinimum: 1 }, { ...failure, partialReceipt: -1n }, { ...failure, receipt: null },
    { ...failure, ordinal: 1 }, { ...failure, ordinal: 0n }, { ...failure, evidenceComplete: "false" },
    terminal(1n, "no-effect", zero, { noDispatchFence: "false" }), terminal(1n, "incident", units(2000n, 0n)),
    { kind: "observe", observation: "settled" }, { kind: "observe", observation: "reserve-return", recovered: units(0n, "30") },
    ...badAmounts.map(n => terminal(1n, "success", units(n, 0n)))]) {
    assert.deepEqual(await trace([first, event]), unsupported);
  }
  const [reserved, incomplete] = await trace([first, terminal(1n, "success", null)]);
  assert.deepEqual(incomplete, { ...reserved, decision: null,
    unavailableFacets: [...gaps, "terminal-evidence-qualification"] });
});

test("invalid envelopes never dispatch by inherited properties", async () => {
  for (const input of [null, undefined, {}, { kind: "other" },
    Object.create({ kind: "shared", maximum: 0n, existing: [], candidate: 0n })]) {
    await assert.rejects(evaluate(input), /unknown Table D input/);
  }
  for (const kind of ["bound", "clock", "trace"]) {
    const result = await evaluate({ kind, [kind]: null });
    assert.equal(typeof result.unavailable, "string", kind);
  }
  assert.deepEqual(await trace([first, , failure]), unavailable("trace is outside synthetic fixture shape"));
});

test("synthetic store faults propagate without inventing a refusal", async t => {
  const { InMemorySerializableStore } = await import("../packages/frontier-fees/dist/test/fixtures.synthetic.js");
  const store = InMemorySerializableStore.prototype;
  const fault = new Error("synthetic store failure");
  t.mock.method(store, "reconcile", () => { throw fault; });
  await assert.rejects(trace([first, failure]), error => error === fault);
  const commit = t.mock.method(store, "commitReservation", () => { throw fault; });
  await assert.rejects(trace([first]), error => error === fault);
  // Equal fixture balances ordinarily trip the shared bound first.
  commit.mock.mockImplementation(() => { throw new RangeError("gross retry cap"); });
  const [denied] = await trace([first]);
  assert.equal(denied.decision, "over-bound");
  assert.equal(denied.attemptsUsed, 0n);
  assert.equal(denied.journalCardinality, 0n);
  assert.deepEqual(denied.held, zero);
  assert.deepEqual(denied.cumulative, zero);
  commit.mock.mockImplementation(() => { throw new RangeError("grant scope mismatch"); });
  assert.deepEqual(await trace([first]), [{ ...denied, decision: "refused: grant scope mismatch" }]);
});

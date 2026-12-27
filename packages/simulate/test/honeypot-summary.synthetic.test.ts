import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildSellSimulation,
  classifySimulation,
  honeypotFactor,
  type SellSimulationContext,
  type SimulationResponse,
} from "../src/honeypot.js";
import {
  DEFAULT_HIGH_TAX_BPS,
  summarizeHoneypotAssessment,
  type HoneypotAssessment,
  type HoneypotAssessmentClass,
  type HoneypotAssessmentInput,
} from "../src/honeypot-summary.js";

/**
 * w6-16 classification matrix for summarizeHoneypotAssessment: clean, high-tax, zero-output,
 * revert and indeterminate sells, each pinned to the class, severity, proceeds and sentence it
 * gets, plus the invariants that hold across every row. The summary may only add evidence to
 * classifySimulation and honeypotFactor, never lower them.
 *
 * Offline and deterministic. Every reply is a synthetic fixture in the shape of the `result` of a
 * simulateTransaction reply. Slots, error codes and amounts are illustrative; none was captured
 * from a live node. `SynthVenue...` is a made-up program ID; the token, Token-2022 and
 * compute-budget IDs are the public program addresses. No keys, no signing, no network.
 */

const TOKEN = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const TOKEN_2022 = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
const BUDGET_PROGRAM = "ComputeBudget111111111111111111111111111111";
const VENUE = "SynthVenueProgram111111111111111111111111111";
const SLOT = 412_600_456;

const invoke = (program: string, depth = 1) => "Program " + program + " invoke [" + depth + "]";
const succeeded = (program: string) => "Program " + program + " success";
const failedWith = (program: string, code: number) => "Program " + program + " failed: custom program error: 0x" + code.toString(16);
/** Two compute-budget instructions (unit limit, unit price) ahead of the sell, as a wallet builds it. */
const BUDGET = [invoke(BUDGET_PROGRAM), succeeded(BUDGET_PROGRAM), invoke(BUDGET_PROGRAM), succeeded(BUDGET_PROGRAM)];
/** A venue sell: the venue program moves the tokens through the token program in an inner call. */
const VENUE_RUN = [...BUDGET, invoke(VENUE), invoke(TOKEN, 2), succeeded(TOKEN), succeeded(VENUE)];

const reply = (err: unknown, logs: unknown, slot: unknown = SLOT) => ({
  context: { apiVersion: "2.2.7", slot },
  value: { accounts: null, err, innerInstructions: null, loadedAccountsDataSize: 0, logs, replacementBlockhash: null, returnData: null, unitsConsumed: 0 },
}) as SimulationResponse;
const sell = (tokenProgram: string, ...instructionPrograms: string[]): SellSimulationContext => ({ tokenProgram, instructionPrograms });
const VENUE_SELL = sell(TOKEN, BUDGET_PROGRAM, BUDGET_PROGRAM, VENUE);
const RAN_REPLY = reply(null, VENUE_RUN);

const RAN_SENTENCE = "the sell ran in simulation at slot " + SLOT + "; proceeds not checked";
const RAN_FACT = "the sell ran in simulation at slot " + SLOT;
const UNATTRIBUTED = "the sell simulation reverted for an unattributed reason";
const NOT_SIMULATED = "the sell path could not be simulated: ";
const ATTRIBUTED = "a sell of this size reverted in simulation";

/** A run bound to the venue sell, with the given proceeds and options. */
const bound = (quotedProceeds: unknown, observedProceeds: unknown, extra: Partial<HoneypotAssessmentInput> = {}) =>
  summarizeHoneypotAssessment({ response: RAN_REPLY, context: VENUE_SELL, quotedProceeds, observedProceeds, ...extra } as HoneypotAssessmentInput);
const paid = (observed: bigint, quoted: bigint, bps: number) =>
  "the simulated sell paid " + observed + " of the " + quoted + " atomic units quoted, " + bps + " bps short";

const CLASS_RANK: Record<HoneypotAssessmentClass, number> = { indeterminate: 0, clean: 0, "high-tax": 1, "zero-output": 2, revert: 3 };
const severityRank = (severity: unknown) => (severity === "high" ? 1 : 0);

/** One fixture per classifier outcome a sell probe can meet. */
interface Fixture {
  name: string;
  response: SimulationResponse;
  context?: SellSimulationContext;
  verdict: "ran-proceeds-unchecked" | "reverts" | "unknown";
  honeypot: true | "unattributed" | null;
}

const DIRECT_SELL = sell(TOKEN, BUDGET_PROGRAM, BUDGET_PROGRAM, TOKEN);
const direct = (program: string, code: number) =>
  reply({ InstructionError: [2, { Custom: code }] }, [...BUDGET, invoke(program), failedWith(program, code)]);
const FIXTURES: readonly Fixture[] = [
  { name: "bound venue run", response: RAN_REPLY, context: VENUE_SELL, verdict: "ran-proceeds-unchecked", honeypot: null },
  { name: "run without a context", response: RAN_REPLY, verdict: "ran-proceeds-unchecked", honeypot: null },
  { name: "run without a slot", response: reply(null, VENUE_RUN, "late"), context: VENUE_SELL, verdict: "ran-proceeds-unchecked", honeypot: null },
  { name: "attributed token refusal", response: direct(TOKEN, 17), context: DIRECT_SELL, verdict: "reverts", honeypot: true },
  { name: "attributed Token-2022 refusal", response: direct(TOKEN_2022, 4), context: sell(TOKEN_2022, BUDGET_PROGRAM, BUDGET_PROGRAM, TOKEN_2022),
    verdict: "reverts", honeypot: true },
  { name: "venue refusal", response: reply({ InstructionError: [2, { Custom: 6004 }] }, [...BUDGET, invoke(VENUE), failedWith(VENUE, 6004)]),
    context: VENUE_SELL, verdict: "reverts", honeypot: "unattributed" },
  { name: "built-in instruction error", response: reply({ InstructionError: [2, "ProgramFailedToComplete"] }, VENUE_RUN), context: VENUE_SELL,
    verdict: "reverts", honeypot: "unattributed" },
  { name: "malformed instruction error", response: reply({ InstructionError: null }, null), verdict: "reverts", honeypot: "unattributed" },
  { name: "probe wallet short", response: direct(TOKEN, 1), context: DIRECT_SELL, verdict: "unknown", honeypot: null },
  { name: "expired blockhash", response: reply("BlockhashNotFound", []), context: VENUE_SELL, verdict: "unknown", honeypot: null },
  { name: "fee payer short", response: reply({ InsufficientFundsForFee: null }, []), context: VENUE_SELL, verdict: "unknown", honeypot: null },
  { name: "missing account", response: reply("AccountNotFound", []), context: VENUE_SELL, verdict: "unknown", honeypot: null },
  { name: "unclassified failure", response: reply("AlreadyProcessed", []), context: VENUE_SELL, verdict: "unknown", honeypot: null },
  { name: "other programs ran", response: reply(null, [...BUDGET, invoke(TOKEN), succeeded(TOKEN)]), context: VENUE_SELL, verdict: "unknown", honeypot: null },
  { name: "success without logs", response: reply(null, null), context: VENUE_SELL, verdict: "unknown", honeypot: null },
  { name: "no simulation value", response: {} as SimulationResponse, context: VENUE_SELL, verdict: "unknown", honeypot: null },
];

/** Proceeds a caller might report, from clean to every refused shape. */
const PROCEEDS: readonly (readonly [unknown, unknown])[] = [
  [1_000_000n, 1_000_000n], [1_000_000n, 999_500n], [1_000_000n, 900_000n], [1_000_000n, 0n], [1_000_000n, 1_200_000n],
  [1_000_000n, undefined], [1_000_000n, null], [1_000_000n, -1n], [1_000_000n, Number.NaN], [1_000_000n, Number.POSITIVE_INFINITY],
  [1_000_000n, 900_000], [1_000_000n, "900000"], [0n, 0n], [undefined, 0n], [-1n, 0n], [Number.NEGATIVE_INFINITY, 0n],
];

test("a clean sell is a bound run that paid its quote", () => {
  // The request this reply answers: unsigned probe, no blockhash repair.
  const request = buildSellSimulation("AQIDBA==");
  assert.deepEqual([request.method, request.params[1].sigVerify, request.params[1].replaceRecentBlockhash], ["simulateTransaction", false, false]);
  const sentence = paid(995_000n, 1_000_000n, 50);
  const expected: HoneypotAssessment = {
    assessment: "clean",
    severity: null,
    sentence,
    reasons: [RAN_FACT, sentence],
    highTaxBps: 1_000,
    proceeds: { quoted: 1_000_000n, observed: 995_000n, shortfall: 5_000n, shortfallBps: 50 },
    detail: { verdict: "ran-proceeds-unchecked", sellable: false, honeypot: null, slot: SLOT, reasons: [RAN_SENTENCE] },
    factor: { id: "honeypot", severity: null, sentence: RAN_SENTENCE },
  };
  assert.deepEqual(bound(1_000_000n, 995_000n), expected);
  // A payout above the quote is no shortfall, and unrated.
  const surplus = bound(1_000_000n, 1_250_000n);
  assert.deepEqual([surplus.assessment, surplus.severity, surplus.proceeds?.shortfall, surplus.proceeds?.shortfallBps], ["clean", null, 0n, 0]);
  assert.equal(surplus.sentence, paid(1_250_000n, 1_000_000n, 0));
  // Without a usable slot the run fact says so, and the class is unchanged.
  const unslotted = summarizeHoneypotAssessment({ response: reply(null, VENUE_RUN, -1), context: VENUE_SELL, quotedProceeds: 10n, observedProceeds: 10n });
  assert.deepEqual([unslotted.assessment, unslotted.reasons[0]], ["clean", "the sell ran in simulation at an unknown slot"]);
});

test("high tax starts exactly at the line, in whole basis points", () => {
  const taxed = bound(10_000n, 9_000n);
  assert.deepEqual([taxed.assessment, taxed.severity, taxed.proceeds?.shortfallBps, taxed.highTaxBps], ["high-tax", "high", 1_000, DEFAULT_HIGH_TAX_BPS]);
  assert.equal(taxed.sentence, paid(9_000n, 10_000n, 1_000));
  assert.deepEqual(taxed.reasons, [RAN_FACT, taxed.sentence]);
  // One atomic unit more is below the line.
  assert.deepEqual([bound(10_000n, 9_001n).assessment, bound(10_000n, 9_001n).proceeds?.shortfallBps], ["clean", 999]);
  // A third short is 3333.33 bps: high at a 3333 line, clean at 3334.
  assert.deepEqual([bound(3n, 2n, { highTaxBps: 3_333 }).assessment, bound(3n, 2n, { highTaxBps: 3_334 }).assessment], ["high-tax", "clean"]);
  // A 1 bps line flags any whole basis point short, never an exact payout.
  assert.deepEqual([bound(10_000n, 9_999n, { highTaxBps: 1 }).assessment, bound(10_000n, 10_000n, { highTaxBps: 1 }).assessment], ["high-tax", "clean"]);
  assert.equal(bound(10_000n, 9_000n, { highTaxBps: 1_001 }).assessment, "clean");
});

test("a run paying nothing against a positive quote is zero-output", () => {
  const zero = bound(5_000_000n, 0n);
  assert.deepEqual([zero.assessment, zero.severity], ["zero-output", "high"]);
  assert.deepEqual(zero.proceeds, { quoted: 5_000_000n, observed: 0n, shortfall: 5_000_000n, shortfallBps: 10_000 });
  assert.equal(zero.sentence, paid(0n, 5_000_000n, 10_000));
  // Zero-output beats high-tax at every line, even on a one-unit quote.
  assert.equal(bound(5_000_000n, 0n, { highTaxBps: 10_000 }).assessment, "zero-output");
  assert.equal(bound(1n, 0n).assessment, "zero-output");
  // One unit paid is a shortfall, not zero output.
  assert.deepEqual([bound(10_000n, 1n).assessment, bound(10_000n, 1n).proceeds?.shortfallBps], ["high-tax", 9_999]);
});

test("a revert is high whatever proceeds the caller reports", () => {
  for (const fixture of FIXTURES.filter(row => row.verdict === "reverts")) {
    for (const [quoted, observed] of PROCEEDS) {
      const summary = summarizeHoneypotAssessment({ response: fixture.response, context: fixture.context, quotedProceeds: quoted, observedProceeds: observed } as HoneypotAssessmentInput);
      const label = fixture.name + " " + String(observed);
      assert.deepEqual([summary.assessment, summary.severity, summary.proceeds, summary.detail.verdict, summary.detail.honeypot],
        ["revert", "high", null, "reverts", fixture.honeypot], label);
      assert.equal(summary.sentence, fixture.honeypot === true ? ATTRIBUTED : UNATTRIBUTED, label);
      assert.deepEqual(summary.reasons, summary.detail.reasons, label);
    }
  }
  const refused = summarizeHoneypotAssessment({ response: direct(TOKEN, 17), context: DIRECT_SELL, quotedProceeds: 1n, observedProceeds: 1n });
  assert.deepEqual(refused.reasons, ["token program rejected the transfer with custom code 17"]);
});

test("no usable run means indeterminate, even when the caller reports zero", () => {
  // Nothing ran, so nothing was paid: a reported 0 must not turn into a zero-output accusation.
  for (const fixture of FIXTURES.filter(row => row.verdict === "unknown")) {
    const summary = summarizeHoneypotAssessment({ response: fixture.response, context: fixture.context, quotedProceeds: 1_000_000n, observedProceeds: 0n });
    assert.deepEqual([summary.assessment, summary.severity, summary.proceeds, summary.detail.verdict], ["indeterminate", null, null, "unknown"], fixture.name);
    assert.ok(summary.sentence.startsWith(NOT_SIMULATED), fixture.name);
    assert.deepEqual(summary.reasons, summary.detail.reasons, fixture.name);
  }
  assert.deepEqual(summarizeHoneypotAssessment({ response: direct(TOKEN, 1), context: DIRECT_SELL, quotedProceeds: 5n, observedProceeds: 0n }).reasons,
    ["probe wallet short of tokens"]);
  assert.equal(summarizeHoneypotAssessment({ response: reply(null, [...BUDGET, invoke(TOKEN), succeeded(TOKEN)]), context: VENUE_SELL,
    quotedProceeds: 5n, observedProceeds: 0n }).sentence, NOT_SIMULATED + "the simulated programs do not match the sell transaction");
});

test("missing, negative or non-finite observed proceeds fail closed", () => {
  const cases: readonly (readonly [unknown, string])[] = [
    [undefined, "missing"], [null, "missing"], [-1n, "negative"], [-(2n ** 64n), "negative"],
    [Number.NaN, "not finite"], [Number.POSITIVE_INFINITY, "not finite"], [Number.NEGATIVE_INFINITY, "not finite"],
    [-5, "negative"], [900_000, "a number, not a bigint of atomic units"], [0, "a number, not a bigint of atomic units"],
    ["900000", "not a bigint of atomic units"], [{ amount: 900_000n }, "not a bigint of atomic units"],
  ];
  for (const [observed, problem] of cases) {
    const summary = bound(1_000_000n, observed);
    assert.deepEqual(summary, {
      assessment: "indeterminate", severity: null, sentence: RAN_SENTENCE, reasons: [RAN_SENTENCE, "observed proceeds are " + problem],
      highTaxBps: 1_000, proceeds: null, detail: classifySimulation(RAN_REPLY, VENUE_SELL), factor: honeypotFactor(classifySimulation(RAN_REPLY, VENUE_SELL)),
    }, String(observed));
  }
});

test("an unusable quote or an unbound run fails closed", () => {
  const reasonsOf = (summary: HoneypotAssessment) => [summary.assessment, summary.severity, ...summary.reasons.slice(1)];
  assert.deepEqual(reasonsOf(bound(0n, 0n)), ["indeterminate", null, "quoted proceeds are zero, so there is nothing to compare"]);
  assert.deepEqual(reasonsOf(bound(undefined, 0n)), ["indeterminate", null, "quoted proceeds are missing"]);
  assert.deepEqual(reasonsOf(bound(-1n, 5n)), ["indeterminate", null, "quoted proceeds are negative"]);
  assert.deepEqual(reasonsOf(bound(Number.NaN, 5n)), ["indeterminate", null, "quoted proceeds are not finite"]);
  // Every problem is named, in order.
  assert.deepEqual(reasonsOf(summarizeHoneypotAssessment({ response: RAN_REPLY })),
    ["indeterminate", null, "no sell context ties the run to the sell's programs", "quoted proceeds are missing", "observed proceeds are missing"]);
  // A payout from a run with no context is no evidence.
  assert.deepEqual(reasonsOf(summarizeHoneypotAssessment({ response: RAN_REPLY, quotedProceeds: 10n, observedProceeds: 0n })),
    ["indeterminate", null, "no sell context ties the run to the sell's programs"]);
});

test("the shortfall uses exact bigint maths above 2^53", () => {
  const U64_MAX = 18_446_744_073_709_551_615n;
  const dust = bound(U64_MAX, 1n);
  assert.deepEqual(dust.proceeds, { quoted: U64_MAX, observed: 1n, shortfall: U64_MAX - 1n, shortfallBps: 9_999 });
  // Float maths would round this to a full 10000 bps short.
  assert.equal(Math.floor(((Number(U64_MAX) - 1) * 10_000) / Number(U64_MAX)), 10_000);
  assert.deepEqual([bound(U64_MAX, U64_MAX - 1n).assessment, bound(U64_MAX, U64_MAX - 1n).proceeds?.shortfall], ["clean", 1n]);
  // The line at 2^60: a tenth rounded down is 999.99... bps short, one unit more reaches 1000.
  const quoted = 1n << 60n;
  const tenth = quoted / 10n;
  assert.deepEqual([bound(quoted, quoted - tenth).assessment, bound(quoted, quoted - tenth).proceeds?.shortfallBps], ["clean", 999]);
  assert.deepEqual([bound(quoted, quoted - tenth - 1n).assessment, bound(quoted, quoted - tenth - 1n).proceeds?.shortfallBps], ["high-tax", 1_000]);
  assert.equal(Math.floor((Number(tenth) * 10_000) / Number(quoted)), 1_000);
});

test("class and shortfall only rise as the proceeds fall", () => {
  let previous = bound(10_000n, 12_000n);
  for (let observed = 11_999n; observed >= 0n; observed -= 1n) {
    const summary = bound(10_000n, observed);
    const bps = summary.proceeds?.shortfallBps ?? -1;
    assert.equal(bps, observed >= 10_000n ? 0 : Number(10_000n - observed), String(observed));
    assert.ok(bps >= (previous.proceeds?.shortfallBps ?? -1), String(observed));
    assert.ok(CLASS_RANK[summary.assessment] >= CLASS_RANK[previous.assessment], String(observed));
    assert.ok(severityRank(summary.severity) >= severityRank(previous.severity), String(observed));
    previous = summary;
  }
  assert.equal(previous.assessment, "zero-output");
  // A lower line never clears a flagged sell. At 750 bps short, lines up to 750 flag it.
  for (let line = 1; line <= 10_000; line += 1) {
    assert.equal(bound(10_000n, 9_250n, { highTaxBps: line }).assessment, line <= 750 ? "high-tax" : "clean", String(line));
  }
});

test("the summary never rates below honeypotFactor and stays in bounds", () => {
  let rows = 0;
  for (const fixture of FIXTURES) {
    const detail = classifySimulation(fixture.response, fixture.context);
    assert.deepEqual([detail.verdict, detail.honeypot], [fixture.verdict, fixture.honeypot], fixture.name);
    for (const [quoted, observed] of PROCEEDS) {
      for (const highTaxBps of [1, 1_000, 10_000]) {
        const summary = summarizeHoneypotAssessment({ response: fixture.response, context: fixture.context, quotedProceeds: quoted,
          observedProceeds: observed, highTaxBps } as HoneypotAssessmentInput);
        const label = fixture.name + " " + String(quoted) + " " + String(observed) + " " + highTaxBps;
        rows += 1;
        assert.deepEqual(summary.detail, detail, label);
        assert.deepEqual(summary.factor, honeypotFactor(detail), label);
        assert.ok(severityRank(summary.severity) >= severityRank(summary.factor.severity), label);
        assert.ok(summary.severity === "high" || summary.severity === null, label);
        assert.equal(summary.severity === null, summary.assessment === "clean" || summary.assessment === "indeterminate", label);
        assert.equal(summary.assessment === "revert", detail.verdict === "reverts", label);
        assert.equal(summary.detail.sellable, false, label);
        const compared = summary.assessment === "clean" || summary.assessment === "high-tax" || summary.assessment === "zero-output";
        assert.equal(summary.proceeds !== null, compared, label);
        if (summary.proceeds !== null) {
          // Proceeds count only on a run bound to the sell, with exact nonnegative amounts.
          assert.ok(fixture.context !== undefined && detail.verdict === "ran-proceeds-unchecked", label);
          assert.ok(Number.isInteger(summary.proceeds.shortfallBps) && summary.proceeds.shortfallBps >= 0 && summary.proceeds.shortfallBps <= 10_000, label);
          assert.ok(summary.proceeds.shortfall >= 0n && summary.proceeds.shortfall <= summary.proceeds.quoted, label);
          assert.equal(summary.proceeds.quoted, quoted, label);
          assert.equal(summary.proceeds.observed, observed, label);
        }
      }
    }
  }
  assert.equal(rows, FIXTURES.length * PROCEEDS.length * 3);
});

test("the high-tax line is whole basis points, 1 to 10000", () => {
  for (const highTaxBps of [0, -1, 10_001, 1.5, Number.NaN, Number.POSITIVE_INFINITY, "1000", null, 1_000n]) {
    assert.throws(() => bound(10n, 10n, { highTaxBps } as never), RangeError, String(highTaxBps));
    // A bad line is refused first, on a revert too.
    assert.throws(() => summarizeHoneypotAssessment({ response: direct(TOKEN, 17), highTaxBps } as never), RangeError, String(highTaxBps));
  }
  assert.equal(DEFAULT_HIGH_TAX_BPS, 1_000);
  assert.deepEqual([bound(10n, 10n, { highTaxBps: 1 }).highTaxBps, bound(10n, 10n, { highTaxBps: 10_000 }).highTaxBps, bound(10n, 10n).highTaxBps], [1, 10_000, 1_000]);
});

test("junk input is indeterminate and the input is never changed", () => {
  for (const input of [null, undefined, {}, { response: null }, { response: { value: [] } }, { response: "AQIDBA==" }]) {
    const summary = summarizeHoneypotAssessment(input as never);
    assert.deepEqual([summary.assessment, summary.severity, summary.proceeds], ["indeterminate", null, null], String(input));
    assert.equal(summary.sentence, NOT_SIMULATED + "no simulation value in response", String(input));
  }
  const logs = Object.freeze([...VENUE_RUN]);
  const frozen = Object.freeze({
    response: Object.freeze({ context: Object.freeze({ slot: SLOT }), value: Object.freeze({ err: null, logs }) }),
    context: Object.freeze({ tokenProgram: TOKEN, instructionPrograms: Object.freeze([BUDGET_PROGRAM, BUDGET_PROGRAM, VENUE]) }),
    quotedProceeds: 100n,
    observedProceeds: 85n,
  }) as HoneypotAssessmentInput;
  const before = [...logs];
  const summary = summarizeHoneypotAssessment(frozen);
  assert.deepEqual([summary.assessment, summary.proceeds?.shortfallBps], ["high-tax", 1_500]);
  assert.deepEqual([...logs], before);
  // The result owns its reasons: editing them does not reach the classifier's detail.
  for (const copied of [summarizeHoneypotAssessment({ response: direct(TOKEN, 17), context: DIRECT_SELL }), bound(1n, undefined), bound(undefined, 1n, { context: undefined })]) {
    const detailReasons = [...copied.detail.reasons];
    copied.reasons.push("edited");
    assert.deepEqual(copied.detail.reasons, detailReasons);
  }
});

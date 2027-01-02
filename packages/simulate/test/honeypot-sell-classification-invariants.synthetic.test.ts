import assert from "node:assert/strict";
import { test } from "node:test";
import { PublicKey, TOKEN_2022_PROGRAM } from "@bark/solana";
import {
  buildSellSimulation,
  classifySimulation,
  honeypotFactor,
  simulationCapacity,
  type SimulationResponse,
  type VerdictDetail,
} from "../src/honeypot.js";
import { summarizeHoneypotAssessment } from "../src/honeypot-summary.js";
import { summarizeHoneypotRiskMatrix, type HoneypotRiskCandidate } from "../src/honeypot-risk-matrix.js";

// Synthetic sell with two transfers. The first calls a hook.
const TOKEN = TOKEN_2022_PROGRAM.toBase58();
const SELL = { tokenProgram: TOKEN, instructionPrograms: [TOKEN, TOKEN] };
const ROOT = `Program ${TOKEN} invoke [1]`;
const SUCCESS = `Program ${TOKEN} success`;
const HOOK = "Program SynthHook invoke [2]";
const PREFIX = [ROOT, HOOK, "Program SynthHook success", SUCCESS, ROOT];
const TX = "+/8=";
const OPTIONS = { requestsPerSecond: 1, maxTransferFeeBps: 1_000 };

function run(output: bigint): SimulationResponse {
  return { context: { slot: 0 }, value: { err: null, logs: [...PREFIX, `Program log: amount_out=${output}`, SUCCESS] } };
}

function failure(code: number, extra: string[] = []): SimulationResponse {
  return { value: {
    err: { InstructionError: [1, { Custom: code }] },
    logs: [...PREFIX, ...extra, `Program ${TOKEN} failed: custom program error: 0x${code.toString(16)}`],
  } };
}

function candidate(n: number, response: SimulationResponse, transferFee: HoneypotRiskCandidate["transferFee"]): HoneypotRiskCandidate {
  const mint = new PublicKey(new Uint8Array(32).fill(n)).toBase58();
  return { mint, transactionBase64: TX, response, context: SELL, transferFee };
}

function fee(current: number, scheduled: number | null = null) {
  return {
    current: { basisPoints: current, maximumFee: 1n, epoch: 1n },
    scheduled: scheduled === null ? null : { basisPoints: scheduled, maximumFee: 1n, epoch: 2n },
  };
}

test("processed probes preserve padding and isolate caller edits", () => {
  const expected = {
    jsonrpc: "2.0", id: 1, method: "simulateTransaction",
    params: [TX, { encoding: "base64", sigVerify: false, replaceRecentBlockhash: false, commitment: "processed" }],
  };
  const request = buildSellSimulation(TX, "processed");
  assert.deepEqual(request, expected);
  request.params[0] = "AA==";
  request.params[1].sigVerify = true;
  assert.deepEqual(buildSellSimulation(TX, "processed"), expected);
});

test("matrix requests preserve each payload across base64 padding lengths", () => {
  const payloads = ["/w==", TX, "AAEC"];
  const batch = payloads.map((transactionBase64, i) => ({ ...candidate(i, run(1n), "none"), transactionBase64 }));
  const matrix = summarizeHoneypotRiskMatrix(batch, OPTIONS);
  assert.deepEqual(matrix.tokens.map(row => row.request), payloads.map(payload => ({
    jsonrpc: "2.0", id: 1, method: "simulateTransaction",
    params: [payload, { encoding: "base64", sigVerify: false, replaceRecentBlockhash: false, commitment: "confirmed" }],
  })));
  assert.deepEqual(matrix.counts, { high: 0, unknown: 0, unrated: 3, blocked: 0 });
  assert.equal(matrix.blocked, false);
});

test("normal, high-tax and zero-output logs leave proceeds unchecked", () => {
  // Only the assessment compares independent amounts. Log text cannot prove a payout.
  const quotedProceeds = 10_000_000_000_000_000n;
  const sentence = "the sell ran in simulation at slot 0; proceeds not checked";
  for (const [observedProceeds, assessment, severity, bps] of [
    [quotedProceeds, "clean", null, 0],
    [9_000_000_000_000_001n, "clean", null, 999],
    [9_000_000_000_000_000n, "high-tax", "high", 1_000],
    [0n, "zero-output", "high", 10_000],
  ] as const) {
    // The program claims a conflicting payout in each case.
    const response = run(quotedProceeds - observedProceeds);
    const detail = classifySimulation(response, SELL);
    assert.deepEqual(detail, { verdict: "ran-proceeds-unchecked", sellable: false, honeypot: null, slot: 0, reasons: [sentence] });
    assert.deepEqual(honeypotFactor(detail), { id: "honeypot", severity: null, sentence });
    assert.deepEqual(classifySimulation(run(observedProceeds), SELL), detail);
    const result = summarizeHoneypotAssessment({ response, context: SELL, quotedProceeds, observedProceeds });
    assert.deepEqual(result.detail, detail);
    assert.deepEqual([result.assessment, result.severity, result.proceeds?.shortfallBps], [assessment, severity, bps]);
  }
});

test("only the failing transfer determines direct attribution", () => {
  const response = failure(17, ["Program log: " + HOOK]);
  const detail = classifySimulation(response, SELL);
  assert.deepEqual(detail, {
    verdict: "reverts", sellable: false, honeypot: true, reasons: ["token program rejected the transfer with custom code 17"],
  });
  const matrix = summarizeHoneypotRiskMatrix([candidate(1, response, undefined)], OPTIONS);
  assert.deepEqual(matrix.tokens.map(row => [row.simulation, row.honeypot, row.factor.severity, row.risk, row.blocked]),
    [["reverts", true, "high", "high", true]]);
  assert.deepEqual(classifySimulation(response, SELL), detail);
});

test("nested code 1 stays high despite a matching outer failure", () => {
  const direct = failure(1);
  const nested = failure(1, [HOOK, "Program SynthHook failed: custom program error: 0x1"]);
  const matrix = summarizeHoneypotRiskMatrix([candidate(1, direct, "none"), candidate(2, nested, "none")], OPTIONS);
  assert.deepEqual(matrix.tokens.map(row => [row.simulation, row.honeypot, row.factor.severity, row.risk, row.blocked]), [
    ["unknown", null, null, "unknown", true],
    ["reverts", "unattributed", "high", "high", true],
  ]);
  assert.deepEqual(matrix.worst, { risk: "high", position: 1 });
});

test("invalid custom codes cannot earn attribution from matching log text", () => {
  for (const code of [-1, 0.5, Number.NaN, Infinity, 2 ** 53]) {
    const detail = classifySimulation(failure(code), SELL);
    assert.deepEqual([detail.verdict, detail.honeypot, detail.sellable, honeypotFactor(detail).severity],
      ["reverts", "unattributed", false, "high"], String(code));
  }
});

test("inherited and undefined execution results cannot confirm a sell", () => {
  const logs = [...PREFIX, SUCCESS];
  const inherited = Object.assign(Object.create({ err: null }), { logs });
  const batch = [inherited, { err: undefined, logs }].map((value, i) => candidate(i, { value }, "none"));
  const matrix = summarizeHoneypotRiskMatrix(batch, OPTIONS);
  assert.deepEqual(matrix.tokens.map(row => [row.simulation, row.risk, row.blocked, row.reasons[0]]), [
    ["unknown", "unknown", true, "simulation execution result is missing"],
    ["unknown", "unknown", true, "simulation execution result is missing"],
  ]);
  assert.equal(matrix.blocked, true);
});

test("falsy errors override matching success logs and a zero-output claim", () => {
  const batch = [false, 0, ""].map((err, i) =>
    candidate(i, { value: { err, logs: [...PREFIX, "Program log: amount_out=0", SUCCESS] } }, "none"));
  const matrix = summarizeHoneypotRiskMatrix(batch, OPTIONS);
  assert.deepEqual(matrix.counts, { high: 0, unknown: 3, unrated: 0, blocked: 3 });
  assert.deepEqual(matrix.tokens.map(row => row.reasons[0]), [
    "simulation failed for an unclassified reason: false",
    "simulation failed for an unclassified reason: 0",
    'simulation failed for an unclassified reason: ""',
  ]);
});

test("unknown error diagnostics cap the serialized shape at 120 characters", () => {
  const prefix = "the sell path could not be simulated: simulation failed for an unclassified reason: ";
  for (const [err, shape] of [
    ["x".repeat(118), '"' + "x".repeat(118) + '"'],
    ["x".repeat(119), '"' + "x".repeat(119)],
    [{ unreadable: 1n }, "an unreadable value"],
  ] as const) {
    const detail = classifySimulation({ value: { err } }, SELL);
    assert.deepEqual(honeypotFactor(detail), { id: "honeypot", severity: null, sentence: prefix + shape });
  }
});

test("factor slot bounds exclude nonfinite and unsafe numbers", () => {
  for (const slot of [0, Number.MAX_SAFE_INTEGER, -1, 0.5, 2 ** 53, -Infinity, Infinity, NaN]) {
    const detail: VerdictDetail = {
      verdict: "ran-proceeds-unchecked", sellable: false, honeypot: null, slot, reasons: ["forged payout"],
    };
    const where = slot === 0 || slot === Number.MAX_SAFE_INTEGER ? "slot " + slot : "an unknown slot";
    assert.deepEqual(honeypotFactor(detail), {
      id: "honeypot", severity: null, sentence: `the sell ran in simulation at ${where}; proceeds not checked`,
    });
  }
});

test("capacity floors the exact allowance for fractional request rates", () => {
  // Binary fractions keep the input exact. A fifth of 60 calls gives 12.
  for (let units = 0; units <= 1_024; units++) {
    const rate = units / 64;
    assert.equal(simulationCapacity(rate), Math.floor(12 * units / 64), String(rate));
  }
  for (const rate of [-Infinity, -Number.MAX_VALUE, -Number.MIN_VALUE, -0, Number.MIN_VALUE, 1 / 12 - Number.EPSILON]) {
    assert.equal(simulationCapacity(rate), 0, String(rate));
  }
  assert.equal(simulationCapacity(1 / 12), 1);
});

test("one more request per second crosses the safe integer limit", () => {
  const rate = Number(((1n << 53n) - 1n) / 12n);
  const batch = [candidate(1, run(1n), "none")];
  const atRate = (requestsPerSecond: number) => summarizeHoneypotRiskMatrix(batch, { ...OPTIONS, requestsPerSecond });
  assert.equal(simulationCapacity(rate), 9_007_199_254_740_984);
  assert.equal(atRate(rate).budget?.perMinute, 9_007_199_254_740_984);
  assert.equal(simulationCapacity(rate + 1), 9_007_199_254_740_996);
  const refused = atRate(rate + 1);
  assert.deepEqual([refused.budget, refused.tokens, refused.blocked], [null, [], true]);
});

test("a large fractional rate gets the exact floor, not a simulation from rounding", () => {
  // 12 times each rate ends in one half. As a double it rounds to the even neighbor, up for the second.
  for (const eighths of [(1n << 52n) - 1n, (1n << 52n) - 3n]) {
    const requestsPerSecond = Number(eighths) / 8;
    const exactFloor = Number(eighths * 12n / 8n);
    assert.equal(simulationCapacity(requestsPerSecond), exactFloor);
    const matrix = summarizeHoneypotRiskMatrix([candidate(1, run(1n), "none")], { ...OPTIONS, requestsPerSecond });
    assert.equal(matrix.budget?.perMinute, exactFloor);
  }
});

test("nonfinite capacities never reach a matrix budget", () => {
  // The raw helper has no budget for NaN and propagates positive overflow. The matrix rejects both.
  for (const [requestsPerSecond, raw] of [[NaN, 0], [Infinity, Infinity], [Number.MAX_VALUE, Infinity]] as const) {
    assert.equal(simulationCapacity(requestsPerSecond), raw);
    const matrix = summarizeHoneypotRiskMatrix([candidate(1, run(1n), "none")], { ...OPTIONS, requestsPerSecond });
    assert.deepEqual([matrix.budget, matrix.tokens, matrix.worst, matrix.blocked],
      [null, [], { risk: "unknown", position: null }, true]);
  }
});

test("malformed requests preserve capacity while failed simulations spend it", () => {
  const batch = [
    { ...candidate(1, run(1n), "none"), transactionBase64: "+/8" },
    candidate(2, { value: { err: "BlockhashNotFound" } }, fee(0, 1_001)),
    candidate(3, failure(17), "none"),
  ];
  const one = summarizeHoneypotRiskMatrix(batch, { ...OPTIONS, requestsPerSecond: 1 / 12 });
  assert.deepEqual(one.budget, { perMinute: 1, wellFormed: 2, requested: 1, overBudget: 1, exhausted: true });
  assert.deepEqual(one.tokens.map(row => [row.request && row.request.params[0], row.simulation, row.honeypot, row.risk, row.blocked]), [
    [null, "malformed", null, "unknown", true],
    [TX, "unknown", null, "high", true],
    [null, "over-budget", null, "unknown", true],
  ]);
  const two = summarizeHoneypotRiskMatrix(batch, { ...OPTIONS, requestsPerSecond: 2 / 12 });
  assert.deepEqual(two.budget, { perMinute: 2, wellFormed: 2, requested: 2, overBudget: 0, exhausted: false });
  assert.deepEqual(two.tokens.slice(0, 2), one.tokens.slice(0, 2));
  assert.equal(two.tokens[2].honeypot, true);
  assert.deepEqual(two.counts, { high: 2, unknown: 1, unrated: 0, blocked: 3 });
});

test("first high risk and highest observed fee have independent positions", () => {
  const matrix = summarizeHoneypotRiskMatrix([
    candidate(1, run(10_000n), fee(1_000)),
    candidate(2, run(0n), undefined),
    candidate(3, failure(17), "none"),
    candidate(4, run(9_000n), fee(0, 10_000)),
    candidate(5, run(0n), fee(10_000, 0)),
  ], OPTIONS);
  assert.deepEqual(matrix.tokens.map(row => [row.simulation, row.factor.severity, row.risk, row.blocked]), [
    ["ran-proceeds-unchecked", null, "unrated", false],
    ["ran-proceeds-unchecked", null, "unknown", true],
    ["reverts", "high", "high", true],
    ["ran-proceeds-unchecked", null, "high", true],
    ["ran-proceeds-unchecked", null, "high", true],
  ]);
  assert.deepEqual(matrix.counts, { high: 3, unknown: 1, unrated: 1, blocked: 4 });
  assert.deepEqual(matrix.worst, { risk: "high", position: 2 });
  assert.deepEqual(matrix.transferFee, { worstCaseBps: "unknown", worstObservedBps: 10_000, worstObservedPosition: 3, unknown: 1 });
  assert.equal(matrix.blocked, true);
});

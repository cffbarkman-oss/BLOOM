import assert from "node:assert/strict";
import { test } from "node:test";
import { PublicKey } from "@bark/solana";
import { buildSellSimulation, type SellSimulationContext, type SimulationResponse } from "../src/honeypot.js";
import {
  summarizeHoneypotRiskMatrix,
  type HoneypotRiskCandidate,
  type HoneypotRiskMatrix,
  type HoneypotRiskOptions,
  type HoneypotRiskToken,
} from "../src/honeypot-risk-matrix.js";

/**
 * Synthetic, offline fixtures. Replies follow the simulateTransaction `result` shape; slots, logs and
 * fee values are illustrative and were never captured from a node. Mints come from fixed bytes.
 * No keys, signing, network or funds.
 */
const TOKEN = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const VENUE = "SynthVenueProgram111111111111111111111111111";
const TX = ["AQIDBA==", "BQYHCA==", "CQoLDA==", "DQ4PEA==", "ERITFA==", "FRYXGA=="];
const mintOf = (n: number) => new PublicKey(Uint8Array.from({ length: 32 }, (_, i) => ((n * 31 + i * 7) % 255) + 1)).toBase58();
const invoke = (program: string) => "Program " + program + " invoke [1]";
const failed = (program: string, code: number) => "Program " + program + " failed: custom program error: 0x" + code.toString(16);
const ranReply = (): SimulationResponse => ({
  context: { slot: 412_331_207 },
  value: { err: null, logs: [invoke(TOKEN), "Program " + TOKEN + " success"], unitsConsumed: 4_645 },
});
const revertReply = (program: string, code: number): SimulationResponse => ({
  context: { slot: 412_331_208 },
  value: { err: { InstructionError: [0, { Custom: code }] }, logs: [invoke(program), failed(program, code)] },
});
const SELL: SellSimulationContext = { tokenProgram: TOKEN, instructionPrograms: [TOKEN] };
const fee = (currentBps: number, scheduledBps: number | null = null) => ({
  current: { epoch: 600n, maximumFee: 5_000_000n, basisPoints: currentBps },
  scheduled: scheduledBps === null ? null : { epoch: 602n, maximumFee: 5_000_000n, basisPoints: scheduledBps },
});
/** Ten requests a second give 120 simulations a minute. */
const OPTIONS: HoneypotRiskOptions = { requestsPerSecond: 10, maxTransferFeeBps: 300 };
const candidate = (n: number, extra: Partial<HoneypotRiskCandidate> = {}): HoneypotRiskCandidate => ({
  mint: mintOf(n), transactionBase64: TX[n] as string, response: ranReply(), context: SELL, transferFee: "none", ...extra,
});
// Inputs in shapes the declared types do not allow, as untrusted input can arrive.
const loose = (candidates: unknown, options: unknown = OPTIONS) =>
  summarizeHoneypotRiskMatrix(candidates as HoneypotRiskCandidate[], options as HoneypotRiskOptions);

const RAN = "the sell ran in simulation at slot 412331207; proceeds not checked";
// Factor sentences are composed from PREFIX and a reason, as honeypotFactor builds them.
const PREFIX = "the sell path could not be simulated: ";
const NO_FEE = "the mint read shows no transfer fee";
const NO_FEE_READ = "no transfer fee read was supplied";
const FEE_MALFORMED = "the transfer fee read is malformed";
const REPLY_UNUSED = "a supplied reply is not counted without its request";
const NO_FEE_OBSERVED = { state: "observed", currentBps: 0, scheduledBps: null, worstBps: 0 } as const;
const unrated = (factor: string) => ({ id: "honeypot" as const, severity: null, sentence: factor });
const pick = (token: HoneypotRiskToken) => [token.simulation, token.risk, token.blocked, token.reasons];

test("a clean batch is unrated and unblocked, never a safety verdict", () => {
  const matrix = summarizeHoneypotRiskMatrix([candidate(0), candidate(1, { transferFee: fee(100, 300) })], OPTIONS);
  const expected: HoneypotRiskMatrix = {
    budget: { perMinute: 120, wellFormed: 2, requested: 2, overBudget: 0, exhausted: false },
    tokens: [
      { position: 0, mint: mintOf(0), request: buildSellSimulation(TX[0] as string), simulation: "ran-proceeds-unchecked", honeypot: null,
        factor: unrated(RAN), transferFee: NO_FEE_OBSERVED, risk: "unrated", blocked: false, reasons: [RAN, NO_FEE] },
      // The scheduled fee equals the limit: at the limit is not above it.
      { position: 1, mint: mintOf(1), request: buildSellSimulation(TX[1] as string), simulation: "ran-proceeds-unchecked", honeypot: null,
        factor: unrated(RAN), transferFee: { state: "observed", currentBps: 100, scheduledBps: 300, worstBps: 300 }, risk: "unrated",
        blocked: false, reasons: [RAN, "transfer fee of 100 bps in force, 300 bps scheduled"] },
    ],
    counts: { high: 0, unknown: 0, unrated: 2, blocked: 0 },
    worst: { risk: "unrated", position: 0 },
    transferFee: { worstCaseBps: 300, worstObservedBps: 300, worstObservedPosition: 1, unknown: 0 },
    blocked: false,
    reasons: [],
  };
  assert.deepEqual(matrix, expected);
  // Q28 A: the rows carry no sellability field and no rating at all.
  for (const token of matrix.tokens) {
    assert.equal(Object.hasOwn(token, "sellable"), false);
    assert.equal(token.factor.severity, null);
  }
});

test("a token program revert is a high honeypot and blocks", () => {
  const matrix = summarizeHoneypotRiskMatrix([candidate(0), candidate(1, { response: revertReply(TOKEN, 17) })], OPTIONS);
  const token = matrix.tokens[1] as HoneypotRiskToken;
  assert.deepEqual(token, {
    position: 1, mint: mintOf(1), request: buildSellSimulation(TX[1] as string), simulation: "reverts", honeypot: true,
    factor: { id: "honeypot", severity: "high", sentence: "a sell of this size reverted in simulation" },
    transferFee: NO_FEE_OBSERVED, risk: "high", blocked: true,
    reasons: ["token program rejected the transfer with custom code 17", NO_FEE],
  });
  assert.deepEqual([matrix.worst, matrix.counts, matrix.blocked, matrix.reasons],
    [{ risk: "high", position: 1 }, { high: 1, unknown: 0, unrated: 1, blocked: 1 }, true, []]);
});

test("an unattributed revert stays high (N9); a short probe stays unknown", () => {
  const matrix = summarizeHoneypotRiskMatrix([
    // No programs resolved: nothing shows that the token program failed.
    candidate(0, { response: revertReply(TOKEN, 17), context: undefined }),
    // The venue program failed, not the token program.
    candidate(1, { response: revertReply(VENUE, 6001), context: { tokenProgram: TOKEN, instructionPrograms: [VENUE] } }),
    // Code 1 on the probe's own direct transfer: the test failed, not the token.
    candidate(2, { response: revertReply(TOKEN, 1) }),
  ], OPTIONS);
  const high = { id: "honeypot", severity: "high", sentence: "the sell simulation reverted for an unattributed reason" };
  assert.deepEqual(matrix.tokens.map(token => [token.honeypot, token.factor, token.risk, token.blocked, token.reasons]), [
    ["unattributed", high, "high", true, ["sell simulation reverted for an unattributed reason with custom code 17", NO_FEE]],
    ["unattributed", high, "high", true, ["sell simulation reverted for an unattributed reason with custom code 6001", NO_FEE]],
    [null, unrated(PREFIX + "probe wallet short of tokens"), "unknown", true, ["probe wallet short of tokens", NO_FEE]],
  ]);
  assert.deepEqual(matrix.tokens.map(token => token.simulation), ["reverts", "reverts", "unknown"]);
  assert.deepEqual(matrix.counts, { high: 2, unknown: 1, unrated: 0, blocked: 3 });
});

test("a clean run without resolved programs stays unknown and blocked", () => {
  const SYSTEM = "11111111111111111111111111111111";
  const systemOnly = (): SimulationResponse => ({
    context: { slot: 412_331_207 },
    value: { err: null, logs: [invoke(SYSTEM), "Program " + SYSTEM + " success"] },
  });
  const matrix = loose([
    candidate(0, { response: systemOnly(), context: undefined }),
    { ...candidate(1, { response: systemOnly() }), context: null },
    candidate(2, { context: undefined }),
    // With the sell's programs supplied, the same System Program run does not match them.
    candidate(3, { response: systemOnly() }),
    // A revert without programs is still high (N9).
    { ...candidate(4, { response: revertReply(TOKEN, 17) }), context: null },
  ]);
  const noPrograms = "the sell programs were not resolved";
  const mismatch = "the simulated programs do not match the sell transaction";
  const row = (n: number, reason: string) =>
    [buildSellSimulation(TX[n] as string), "unknown", null, unrated(PREFIX + reason), "unknown", true, [reason, NO_FEE]];
  assert.deepEqual(matrix.tokens.map(token => [token.request, token.simulation, token.honeypot, token.factor, token.risk, token.blocked, token.reasons]), [
    row(0, noPrograms), row(1, noPrograms), row(2, noPrograms), row(3, mismatch),
    [buildSellSimulation(TX[4] as string), "reverts", "unattributed",
      { id: "honeypot", severity: "high", sentence: "the sell simulation reverted for an unattributed reason" }, "high", true,
      ["sell simulation reverted for an unattributed reason with custom code 17", NO_FEE]],
  ]);
  assert.deepEqual([matrix.counts, matrix.blocked, matrix.worst],
    [{ high: 1, unknown: 4, unrated: 0, blocked: 5 }, true, { risk: "high", position: 4 }]);
});

test("a transfer fee above the limit is high; at the limit it is not", async (t) => {
  await t.test("limit 300 bps: current and scheduled fees both count", () => {
    const matrix = summarizeHoneypotRiskMatrix([
      candidate(0, { transferFee: fee(300) }),
      candidate(1, { transferFee: fee(301) }),
      candidate(2, { transferFee: fee(0, 301) }),
      candidate(3, { transferFee: fee(9_000, 50) }),
    ], OPTIONS);
    assert.deepEqual(matrix.tokens.map(pick), [
      ["ran-proceeds-unchecked", "unrated", false, [RAN, "transfer fee of 300 bps in force"]],
      ["ran-proceeds-unchecked", "high", true, [RAN, "transfer fee of 301 bps in force", "worst transfer fee 301 bps is above the 300 bps limit"]],
      ["ran-proceeds-unchecked", "high", true,
        [RAN, "transfer fee of 0 bps in force, 301 bps scheduled", "worst transfer fee 301 bps is above the 300 bps limit"]],
      ["ran-proceeds-unchecked", "high", true,
        [RAN, "transfer fee of 9000 bps in force, 50 bps scheduled", "worst transfer fee 9000 bps is above the 300 bps limit"]],
    ]);
    // A high fee alone sets no honeypot verdict or page rating.
    assert.deepEqual(matrix.tokens.map(token => [token.honeypot, token.factor.severity]), [[null, null], [null, null], [null, null], [null, null]]);
    assert.deepEqual(matrix.transferFee, { worstCaseBps: 9_000, worstObservedBps: 9_000, worstObservedPosition: 3, unknown: 0 });
    assert.deepEqual([matrix.worst, matrix.counts.high], [{ risk: "high", position: 1 }, 3]);
  });

  await t.test("limit 0 bps: only a token with no fee passes", () => {
    const matrix = summarizeHoneypotRiskMatrix([candidate(0), candidate(1, { transferFee: fee(0) }), candidate(2, { transferFee: fee(1) })],
      { requestsPerSecond: 10, maxTransferFeeBps: 0 });
    assert.deepEqual(matrix.tokens.map(token => token.risk), ["unrated", "unrated", "high"]);
    assert.deepEqual((matrix.tokens[2] as HoneypotRiskToken).reasons.at(-1), "worst transfer fee 1 bps is above the 0 bps limit");
  });

  await t.test("limit 10000 bps: even the largest fee is within it", () => {
    const matrix = summarizeHoneypotRiskMatrix([candidate(0, { transferFee: fee(10_000, 10_000) })], { requestsPerSecond: 10, maxTransferFeeBps: 10_000 });
    assert.deepEqual([matrix.tokens[0]?.risk, matrix.transferFee.worstCaseBps, matrix.blocked], ["unrated", 10_000, false]);
  });
});

test("past the simulation budget, the tail stays unknown and blocked", async (t) => {
  await t.test("0.1 requests a second is one simulation a minute", () => {
    // The tail's replies show a clean run and a honeypot revert. Neither answers a request built here.
    const matrix = summarizeHoneypotRiskMatrix([candidate(0), candidate(1), candidate(2, { response: revertReply(TOKEN, 17) })],
      { requestsPerSecond: 0.1, maxTransferFeeBps: 300 });
    const over = "over the simulation budget (1 a minute)";
    assert.deepEqual(matrix.budget, { perMinute: 1, wellFormed: 3, requested: 1, overBudget: 2, exhausted: true });
    assert.deepEqual(matrix.tokens.map(token => [token.request === null, token.honeypot, ...pick(token)]), [
      [false, null, "ran-proceeds-unchecked", "unrated", false, [RAN, NO_FEE]],
      [true, null, "over-budget", "unknown", true, [over, REPLY_UNUSED, NO_FEE]],
      [true, null, "over-budget", "unknown", true, [over, REPLY_UNUSED, NO_FEE]],
    ]);
    assert.deepEqual((matrix.tokens[2] as HoneypotRiskToken).factor, unrated(PREFIX + over + "; " + REPLY_UNUSED));
    assert.deepEqual([matrix.blocked, matrix.worst, matrix.reasons],
      [true, { risk: "unknown", position: 1 }, ["2 of 3 candidates exceed the simulation budget (1 a minute)"]]);
  });

  await t.test("a zero rate builds no request at all", () => {
    const matrix = summarizeHoneypotRiskMatrix([candidate(0, { response: undefined }), candidate(1)], { requestsPerSecond: 0, maxTransferFeeBps: 300 });
    const over = "over the simulation budget (0 a minute)";
    assert.deepEqual(matrix.budget, { perMinute: 0, wellFormed: 2, requested: 0, overBudget: 2, exhausted: true });
    assert.deepEqual(matrix.tokens.map(token => token.reasons), [[over, NO_FEE], [over, REPLY_UNUSED, NO_FEE]]);
    assert.deepEqual(matrix.reasons, ["2 of 2 candidates exceed the simulation budget (0 a minute)"]);
  });

  await t.test("a batch that fits the budget exactly is not exhausted", () => {
    const matrix = summarizeHoneypotRiskMatrix([candidate(0), candidate(1)], { requestsPerSecond: 1 / 6, maxTransferFeeBps: 300 });
    assert.deepEqual(matrix.budget, { perMinute: 2, wellFormed: 2, requested: 2, overBudget: 0, exhausted: false });
    assert.deepEqual([matrix.blocked, matrix.reasons], [false, []]);
  });
});

test("malformed candidates get no request and use no budget slot", () => {
  const good = candidate(5);
  const matrix = loose([
    null,
    [good],
    42,
    { ...good, mint: mintOf(1).slice(0, 40) },
    { ...good, mint: "0".repeat(43) },
    { ...good, mint: "z".repeat(44) },
    { ...good, mint: 7 },
    { ...good, mint: mintOf(2), transactionBase64: "" },
    { ...good, mint: mintOf(3), transactionBase64: "AQI" },
    { ...good, mint: mintOf(4), transactionBase64: 12 },
    { transferFee: "none" },
    good,
  ], { requestsPerSecond: 0.1, maxTransferFeeBps: 300 });
  const notObject = "the candidate is not an object";
  const noMint = "the candidate has no valid mint address";
  const noTransaction = "the candidate has no base64 transaction";
  const expected = [
    [null, [notObject], NO_FEE_READ],
    [null, [notObject], NO_FEE_READ],
    [null, [notObject], NO_FEE_READ],
    [null, [noMint], NO_FEE],
    [null, [noMint], NO_FEE],
    [null, [noMint], NO_FEE],
    [null, [noMint], NO_FEE],
    [mintOf(2), [noTransaction], NO_FEE],
    [mintOf(3), [noTransaction], NO_FEE],
    [mintOf(4), [noTransaction], NO_FEE],
    [null, [noMint, noTransaction], NO_FEE],
  ];
  assert.deepEqual(matrix.tokens.slice(0, -1).map(token => [token.mint, token.request, token.simulation, token.honeypot, token.risk, token.blocked,
    token.factor, token.reasons]), expected.map(([mint, problems, feeReason]) =>
    [mint, null, "malformed", null, "unknown", true, unrated(PREFIX + (problems as string[]).join("; ")), [...(problems as string[]), feeReason]]));
  // The one well-formed candidate, last in the list, still gets the single budget slot.
  const last = matrix.tokens.at(-1) as HoneypotRiskToken;
  assert.deepEqual([last.position, last.request, last.risk], [11, buildSellSimulation(TX[5] as string), "unrated"]);
  assert.deepEqual(matrix.budget, { perMinute: 1, wellFormed: 1, requested: 1, overBudget: 0, exhausted: false });
  assert.deepEqual(matrix.counts, { high: 0, unknown: 11, unrated: 1, blocked: 11 });
});

test("a repeated mint makes every copy malformed, whatever its evidence", () => {
  const matrix = summarizeHoneypotRiskMatrix([
    candidate(0),
    candidate(1, { mint: mintOf(0), response: revertReply(TOKEN, 17) }),
    candidate(2),
    candidate(3, { mint: mintOf(0), transactionBase64: "" }),
  ], OPTIONS);
  const repeated = "the mint appears more than once in the batch";
  assert.deepEqual(matrix.tokens.map(token => [token.mint, token.request === null, token.simulation, token.honeypot, token.reasons]), [
    [mintOf(0), true, "malformed", null, [repeated, NO_FEE]],
    [mintOf(0), true, "malformed", null, [repeated, NO_FEE]],
    [mintOf(2), false, "ran-proceeds-unchecked", null, [RAN, NO_FEE]],
    [mintOf(0), true, "malformed", null, [repeated, "the candidate has no base64 transaction", NO_FEE]],
  ]);
  assert.deepEqual([matrix.budget?.wellFormed, matrix.budget?.requested, matrix.worst], [1, 1, { risk: "unknown", position: 0 }]);
});

test("a missing or unusable reply is unknown and names its reason", () => {
  const hostile = { context: { slot: 1 } } as Record<string, unknown>;
  Object.defineProperty(hostile, "value", { get() { throw new Error("synthetic unreadable reply"); }, enumerable: true });
  const matrix = summarizeHoneypotRiskMatrix([
    candidate(0, { response: undefined }),
    candidate(1, { response: { context: { slot: 2 }, value: { err: "BlockhashNotFound", logs: [] } } }),
    candidate(2, { response: {} }),
    candidate(3, { response: { value: { err: null } } }),
    candidate(4, { response: hostile as SimulationResponse }),
  ], OPTIONS);
  const reasons = [
    "the candidate has no simulation reply",
    "blockhash expired before simulation",
    "no simulation value in response",
    "simulation reported success without program logs",
    "the simulation reply could not be read",
  ];
  assert.deepEqual(matrix.tokens.map(token => [token.request, token.simulation, token.honeypot, token.factor, token.risk, token.blocked, token.reasons]),
    reasons.map((reason, n) => [buildSellSimulation(TX[n] as string), "unknown", null, unrated(PREFIX + reason), "unknown", true, [reason, NO_FEE]]));
  assert.deepEqual([matrix.budget?.requested, matrix.counts.unknown, matrix.blocked], [5, 5, true]);
});

test("an unread or malformed transfer fee stays unknown, never 0 bps", () => {
  const throwing = {} as Record<string, unknown>;
  Object.defineProperty(throwing, "current", { get() { throw new Error("synthetic unreadable fee"); } });
  const malformed: unknown[] = [
    { current: { basisPoints: 10_001 }, scheduled: null },
    { current: { basisPoints: -1 }, scheduled: null },
    { current: { basisPoints: 1.5 }, scheduled: null },
    { current: { basisPoints: "100" }, scheduled: null },
    { current: { basisPoints: Number.NaN }, scheduled: null },
    { current: { basisPoints: 100 } },
    { current: { basisPoints: 100 }, scheduled: { basisPoints: 10_001 } },
    { scheduled: null },
    null,
    "None",
    [fee(0)],
    throwing,
  ];
  const matrix = loose([candidate(0, { transferFee: undefined }), ...malformed.map((transferFee, n) => ({ ...candidate(1), mint: mintOf(10 + n), transferFee }))]);
  assert.deepEqual(matrix.tokens.map(token => [token.transferFee, token.risk, token.blocked, token.reasons.at(-1)]),
    [[{ state: "unknown" }, "unknown", true, NO_FEE_READ], ...malformed.map(() => [{ state: "unknown" }, "unknown", true, FEE_MALFORMED])]);
  assert.deepEqual(matrix.transferFee, { worstCaseBps: "unknown", worstObservedBps: null, worstObservedPosition: null, unknown: 13 });
  // One unread fee keeps the batch worst case unknown, even beside a fee that was read.
  const mixed = summarizeHoneypotRiskMatrix([candidate(0, { transferFee: fee(40) }), candidate(1, { transferFee: undefined })], OPTIONS);
  assert.deepEqual(mixed.transferFee, { worstCaseBps: "unknown", worstObservedBps: 40, worstObservedPosition: 0, unknown: 1 });
});

test("unusable options or batches refuse the whole matrix and block it", () => {
  const refused = (reasons: string[]) => ({
    budget: null, tokens: [], counts: { high: 0, unknown: 0, unrated: 0, blocked: 0 }, worst: { risk: "unknown", position: null },
    transferFee: { worstCaseBps: "unknown", worstObservedBps: null, worstObservedPosition: null, unknown: 0 }, blocked: true, reasons,
  });
  const notList = "the batch is not a list of candidates";
  const rate = "the request rate is not a finite nonnegative number";
  const limit = "the transfer fee limit is not a whole bps value in 0 to 10000";
  for (const batch of [null, undefined, {}, "candidates", { length: 1, 0: candidate(0) }]) {
    assert.deepEqual(loose(batch), refused([notList]));
  }
  assert.deepEqual(loose([]), refused(["the batch has no candidates"]));
  assert.deepEqual(loose([candidate(0)], null), refused(["the options are not an object"]));
  for (const requestsPerSecond of [Number.NaN, Number.POSITIVE_INFINITY, -1, "10", undefined, 10n]) {
    assert.deepEqual(loose([candidate(0)], { requestsPerSecond, maxTransferFeeBps: 300 }), refused([rate]), String(requestsPerSecond));
  }
  // Finite, but the per-minute budget overflows to Infinity.
  assert.deepEqual(loose([candidate(0)], { requestsPerSecond: 1e307, maxTransferFeeBps: 300 }),
    refused(["the request rate gives no whole simulation budget"]));
  for (const maxTransferFeeBps of [10_001, -1, 0.5, "300", undefined, Number.NaN]) {
    assert.deepEqual(loose([candidate(0)], { requestsPerSecond: 10, maxTransferFeeBps }), refused([limit]), String(maxTransferFeeBps));
  }
  // Every reason is reported, in a fixed order.
  assert.deepEqual(loose("x", { requestsPerSecond: -1, maxTransferFeeBps: 10_001 }), refused([notList, rate, limit]));
  assert.deepEqual(loose([], {}), refused(["the batch has no candidates", rate, limit]));
});

test("a known risk outranks unknown evidence; ties keep the first position", () => {
  const matrix = summarizeHoneypotRiskMatrix([
    candidate(0, { transferFee: undefined }),
    candidate(1),
    // Past the budget with no reply counted, but its fee read alone is high.
    candidate(2, { transferFee: fee(500) }),
    // No request can be built, yet the fee read still counts.
    candidate(3, { transactionBase64: "", transferFee: fee(0, 500) }),
    // A revert is high, whatever the unread fee.
    candidate(4, { response: revertReply(TOKEN, 17), transferFee: undefined }),
  ], { requestsPerSecond: 0.2, maxTransferFeeBps: 300 });
  assert.deepEqual(matrix.tokens.map(token => [token.simulation, token.risk]), [
    ["ran-proceeds-unchecked", "unknown"], ["ran-proceeds-unchecked", "unrated"], ["over-budget", "high"], ["malformed", "high"], ["over-budget", "unknown"],
  ]);
  assert.deepEqual([matrix.worst, matrix.counts], [{ risk: "high", position: 2 }, { high: 2, unknown: 2, unrated: 1, blocked: 4 }]);
  assert.deepEqual(matrix.transferFee, { worstCaseBps: "unknown", worstObservedBps: 500, worstObservedPosition: 2, unknown: 2 });
  // Within the budget the same revert is counted and outranks the unread fee.
  const revert = summarizeHoneypotRiskMatrix([candidate(4, { response: revertReply(TOKEN, 17), transferFee: undefined })], OPTIONS);
  assert.deepEqual([revert.tokens[0]?.risk, revert.tokens[0]?.honeypot, revert.worst], ["high", true, { risk: "high", position: 0 }]);
  const unknownFirst = summarizeHoneypotRiskMatrix([candidate(0), candidate(1, { response: undefined }), candidate(2, { response: undefined })], OPTIONS);
  assert.deepEqual(unknownFirst.worst, { risk: "unknown", position: 1 });
});

test("the matrix is deterministic, total and leaves its input untouched", () => {
  const batch = [candidate(0), candidate(1, { response: revertReply(TOKEN, 17), transferFee: fee(10, 20) }), candidate(2, { response: undefined })];
  const before = structuredClone(batch);
  const first = summarizeHoneypotRiskMatrix(batch, OPTIONS);
  assert.deepEqual(summarizeHoneypotRiskMatrix(batch, OPTIONS), first);
  assert.deepEqual(batch, before);
  // Rows do not share arrays: changing one result leaves the next call unchanged.
  (first.tokens[0] as HoneypotRiskToken).reasons.push("changed by the caller");
  assert.deepEqual(summarizeHoneypotRiskMatrix(batch, OPTIONS).tokens[0]?.reasons, [RAN, NO_FEE]);

  const unreadable = {} as Record<string, unknown>;
  Object.defineProperty(unreadable, "mint", { get() { throw new Error("synthetic unreadable candidate"); } });
  const row = loose([unreadable, candidate(1)]).tokens[0] as HoneypotRiskToken;
  assert.deepEqual([row.mint, row.simulation, row.risk, row.reasons], [null, "malformed", "unknown", ["the candidate could not be read", NO_FEE_READ]]);
  // A list whose length cannot be read refuses the batch rather than throwing.
  const list = new Proxy([candidate(0)], { get(target, property, receiver) {
    if (property === "length") throw new Error("synthetic unreadable list");
    return Reflect.get(target, property, receiver);
  } });
  assert.deepEqual([loose(list).blocked, loose(list).reasons, loose(list).tokens], [true, ["the batch or options could not be read"], []]);
  const options = { maxTransferFeeBps: 300 };
  Object.defineProperty(options, "requestsPerSecond", { get() { throw new Error("synthetic unreadable options"); } });
  assert.deepEqual([loose([candidate(0)], options).blocked, loose([candidate(0)], options).reasons], [true, ["the batch or options could not be read"]]);
  // A hole in a sparse list becomes an ordinary row.
  const sparse = loose([, candidate(1)]);
  assert.deepEqual(sparse.tokens.map(token => [token.position, token.risk, token.reasons[0]]),
    [[0, "unknown", "the candidate is not an object"], [1, "unrated", RAN]]);
});

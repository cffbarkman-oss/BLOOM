/** The escrow recovery notice against the real bridge state machine.
 *
 * `bridgeTransferTimeline` of @bark/lifecycle runs here from its own source. So this suite needs no other
 * build. It also notices when the state machine changes. The readings are synthetic. The expected texts are
 * written by hand. No test uses a network or the time of the machine. */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { assertNoSecrets, detectSecret } from "@bark/support";
import ts from "typescript";
import { bridgeRecoveryNotice, type BridgeRecoveryControl } from "../src/bridge-recovery-notice.js";
import * as noticeModule from "../src/escrow-recovery-notice.js";
import {
  escrowRecoveryNotice, type EscrowRecoveryNotice, type EscrowRecoveryReading, type EscrowRecoveryRequest,
} from "../src/escrow-recovery-notice.js";

// ---- The real state machine, compiled into a temporary directory ----

const packages = fileURLToPath(new URL("../../../", import.meta.url));
const built = mkdtempSync(join(tmpdir(), "bark-escrow-notice-"));
after(() => { rmSync(built, { recursive: true, force: true }); });
writeFileSync(join(built, "package.json"), '{"type":"module"}');
for (const name of ["bridge-progress", "codec", "events", "states"]) {
  writeFileSync(join(built, name + ".js"), ts.transpileModule(readFileSync(join(packages, "lifecycle/src", name + ".ts"), "utf8"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, verbatimModuleSyntax: true },
  }).outputText);
}
type Json = Record<string, unknown>;
type Timeline = EscrowRecoveryReading["timeline"] & { readonly transfer: Json; readonly steps: readonly Json[] };
const { bridgeTransferTimeline } = await import(pathToFileURL(join(built, "bridge-progress.js")).href) as {
  bridgeTransferTimeline(transfer: object, observations: object): Timeline;
};

// ---- One transfer from Solana devnet to Base Sepolia ----

type Provider = EscrowRecoveryRequest["provider"];
type Level = "processed" | "confirmed" | "finalized" | null;
const PROVIDERS: readonly Provider[] = ["mayan-swift", "debridge-dln"];
const NOW = Date.UTC(2027, 0, 15, 8, 0, 0);
const READ_MS = NOW - 5_000, MAX_AGE = 60_000;
const ORDER = "synthetic-order-1";
const SENDER = "S".repeat(44), RECIPIENT = "0x" + "ab".repeat(20);
const SENT = { asset: { kind: "chainAsset", chain: "solana:devnet", assetId: "M".repeat(44), decimals: 6 }, units: 1_000_000n };
const LEAST = { asset: { kind: "chainAsset", chain: "eip155:84532", assetId: "0x" + "cd".repeat(20), decimals: 6 }, units: 900_000n };
const CONTROL: BridgeRecoveryControl = { escrow: "provider", recipient: "user", refund: "user" };

interface World {
  readonly provider?: Provider;
  /** Past the time limit. A deBridge DLN order has none. */
  readonly isLate?: boolean;
  /** Seconds from the readings to the time limit, in place of an hour. */
  readonly secondsLeft?: bigint;
  /** The commitment of each payment that was seen. */
  readonly source?: Level; readonly destination?: Level; readonly refund?: Level;
  /** What came back in a refund. */
  readonly returned?: bigint;
  /** A reading to leave out, and one that names another order. */
  readonly missing?: string; readonly foreign?: string;
}

function timelineOf(world: World = {}): Timeline {
  const { provider = "mayan-swift", isLate = false, source = "confirmed", destination = null, refund = null } = world;
  const readSecond = BigInt(READ_MS / 1_000);
  const deadline = provider === "debridge-dln" ? null : readSecond + (isLate ? -60n : world.secondsLeft ?? 3_600n);
  const parties = { provider, transferId: ORDER, sender: SENDER, recipient: RECIPIENT };
  const observed = (name: string, value: object) => ({
    status: "observed", evidence: { id: "synthetic-" + name, source: "synthetic-reader", observedAt: new Date(READ_MS).toISOString() },
    value: { ...value, transfer: {
      ...parties, transferId: world.foreign === name ? "synthetic-order-2" : ORDER, sourceAsset: SENT.asset, destinationAsset: LEAST.asset,
    } },
  });
  const paid = (name: string, receiptId: string, accountId: string, amount: object, commitment: Level) =>
    observed(name, { payment: commitment === null ? null : { receiptId, accountId, amount, commitment } });
  const readings = {
    source: paid("source", "A".repeat(88), SENDER, SENT, source),
    destination: paid("destination", "0x" + "bb".repeat(32), RECIPIENT, LEAST, destination),
    expiry: observed("expiry", { deadline, chainTime: readSecond, commitment: "confirmed" }),
    refund: paid("refund", "C".repeat(88), SENDER, { ...SENT, units: world.returned ?? SENT.units }, refund),
  };
  return bridgeTransferTimeline({ ...parties, sent: SENT, minimumReceived: LEAST, deadline },
    Object.fromEntries(Object.entries(readings).filter(([name]) => name !== world.missing)));
}

/** The notice for inputs that no type has checked, as a faulty host could pass them. */
const draft = (request: unknown, reading: unknown): EscrowRecoveryNotice =>
  escrowRecoveryNotice(request as EscrowRecoveryRequest, reading as EscrowRecoveryReading);

/** The notice for one timeline. Without a change, the host has proven everything. */
function notice(timeline: Json | Timeline = timelineOf(), change: { request?: Json; reading?: Json } = {}): EscrowRecoveryNotice {
  const { provider } = (timeline as Timeline).transfer;
  return draft({ provider, transferId: ORDER, nowMs: NOW, ...change.request },
    { timeline, control: CONTROL, escrowReview: "user-recoverable", ...change.reading });
}

// ---- Expected texts ----

const NAMES = { "mayan-swift": "Mayan Swift", "debridge-dln": "deBridge DLN" } as const;
const RECOVERABLE = "This bridge escrow is still recoverable by you. A delivery would end that.";
const UNKNOWN = "It is unknown whether you can recover this bridge escrow. There is no proof that you can get a refund.";
const DO_NOT_RETRY = ["Outcome unknown. Don't retry.", "Unknown does not mean safe, and it does not mean lost."];
const PAID = "Your payment is confirmed on Solana devnet. No delivery was seen on Base Sepolia yet.";
const NOWHERE = "The evidence does not show where the funds are.";
const MAYAN_RULE = "Mayan Swift refunds an order only after its time limit, if nobody filled it.";
const MAYAN_COSTS = "The refund costs come out of the refund, so it can be less than you sent.";
const OPEN = "The time limit has not passed yet.", PASSED = "The time limit has passed.";
const DLN_RULE = "deBridge DLN refunds an order only after you cancel it.", DLN_LIMIT = "The order has no time limit.";

const text = (answer: string, provider: Provider, headline: string, ...lines: readonly string[]): string => [
  answer, NAMES[provider] + " bridge transfer", "Route: Solana devnet to Base Sepolia", "Recovery state: " + headline + ".", ...lines,
  "Bark does not hold the escrow and cannot move these funds.", "Oldest reading: 2027-01-15 07:59:55 UTC",
].join("\n");
const recoverable = (provider: Provider, ...terms: readonly string[]): EscrowRecoveryNotice => ({
  recovery: "recoverable", problem: null, validUntilMs: READ_MS + MAX_AGE,
  text: text(RECOVERABLE, provider, "a refund is still possible", PAID, ...terms,
    "A refund is not certain. It also needs signatures from validators outside Bark.", "Don't send it again."),
});
const unknown = (provider: Provider, ...facts: readonly string[]): EscrowRecoveryNotice =>
  ({ recovery: "unknown", problem: null, validUntilMs: null, text: text(UNKNOWN, provider, "unknown", ...facts, ...DO_NOT_RETRY) });
const refused = (problem: EscrowRecoveryNotice["problem"]): EscrowRecoveryNotice =>
  ({ recovery: "unknown", problem, validUntilMs: null, text: [UNKNOWN, "Recovery state: unknown.", ...DO_NOT_RETRY].join("\n") });

/** No unknown answer may read like a recovery, a refund that came back or a delivery. */
function assertUnknown(result: EscrowRecoveryNotice, label: string): void {
  assert.equal(result.recovery, "unknown", label);
  assert.equal(result.validUntilMs, null, label);
  assert.equal(result.text.split("\n")[0], UNKNOWN, label);
  assert.ok(result.text.includes("\nRecovery state: unknown.\n") && result.text.includes("\nOutcome unknown. Don't retry.\n"), label);
  assert.doesNotMatch(result.text, /recoverable|still possible|can start now|refunded\b|you must|nothing is left/i, label);
}

// ---- Every state of the real state machine ----

interface Row {
  readonly world: World; readonly status: string; readonly reason: string;
  readonly recovery: EscrowRecoveryNotice["recovery"];
}
const row = (world: World, status: string, reason: string, recovery: Row["recovery"]): Row => ({ world, status, reason, recovery });
const OPEN_ROWS = [
  row({}, "in-transit", "in-transit", "recoverable"),
  row({ isLate: true }, "expired", "time-limit-passed", "recoverable"),
  row({ provider: "debridge-dln" }, "in-transit", "in-transit", "recoverable"),
];
const AGING_ROWS = [
  row({ isLate: true, refund: "processed" }, "refunding", "refund-unconfirmed", "refunding"),
  row({ isLate: true, refund: "confirmed" }, "refunded", "refunded", "refunded"),
  row({ destination: "confirmed" }, "completed", "delivered", "delivered"),
];
const FINAL_ROWS = [
  row({ isLate: true, source: "finalized", refund: "finalized" }, "refunded", "refunded-final", "refunded"),
  row({ source: "finalized", destination: "finalized" }, "completed", "delivered-final", "delivered"),
];
const UNKNOWN_ROWS = [
  row({ source: null }, "awaiting-source", "source-not-seen", "unknown"),
  row({ source: "processed" }, "awaiting-source", "source-unconfirmed", "unknown"),
  row({ destination: "processed" }, "delivering", "delivery-unconfirmed", "unknown"),
  row({ foreign: "refund" }, "unknown", "evidence-mismatched", "unknown"),
  row({ isLate: true, destination: "confirmed", refund: "confirmed" }, "unknown", "evidence-conflicting", "unknown"),
  ...["source", "destination", "expiry", "refund"].map(missing => row({ missing }, "unknown", "evidence-missing", "unknown")),
];
const ROWS: readonly Row[] = [...OPEN_ROWS, ...AGING_ROWS, ...FINAL_ROWS, ...UNKNOWN_ROWS];

test("proven recoverable escrow produces a recovery notice with the terms of its bridge", () => {
  assert.deepEqual(notice(timelineOf()), recoverable("mayan-swift",
    MAYAN_RULE, OPEN, "The order can still be delivered until then. You only have to wait.", MAYAN_COSTS));
  assert.deepEqual(notice(timelineOf({ isLate: true })), recoverable("mayan-swift",
    MAYAN_RULE, PASSED, "A refund can start now. You do not have to request it.", MAYAN_COSTS));
  assert.deepEqual(notice(timelineOf({ provider: "debridge-dln" })), recoverable("debridge-dln",
    DLN_RULE, DLN_LIMIT, "For a refund, you must cancel the order first. Waiting does not start one.",
    "You cancel on Base Sepolia, and that costs a fee."));
});

test("open escrow without the host's finding says unknown", () => {
  const reviews = ["unknown", "provider", "user", "User-Recoverable", "user-recoverable ", "", true, 1, null, undefined, ["user-recoverable"]];
  for (const escrowReview of reviews) {
    const reading = { escrowReview }, label = JSON.stringify(escrowReview);
    assert.deepEqual(notice(timelineOf(), { reading }), unknown("mayan-swift", NOWHERE, MAYAN_RULE, OPEN), label);
    const late = notice(timelineOf({ isLate: true }), { reading });
    assert.deepEqual(late, unknown("mayan-swift", NOWHERE, MAYAN_RULE, PASSED), label);
    assert.deepEqual(notice(timelineOf({ provider: "debridge-dln" }), { reading }),
      unknown("debridge-dln", NOWHERE, DLN_RULE, DLN_LIMIT), label);
  }
  for (const { world } of OPEN_ROWS) {
    assertUnknown(notice(timelineOf(world), { reading: { escrowReview: "unknown" } }), JSON.stringify(world));
  }
});

test("every recovery label follows from the real state machine", () => {
  const answers = {
    recoverable: RECOVERABLE, refunding: "A refund of this bridge escrow is not confirmed yet.", refunded: "This bridge escrow was refunded.",
    delivered: "Nothing is left to recover from this bridge escrow.", unknown: UNKNOWN,
  };
  for (const { world, status, reason, recovery } of ROWS) {
    const timeline = timelineOf(world), result = notice(timeline);
    assert.deepEqual([timeline.status, timeline.reason, result.recovery, result.problem], [status, reason, recovery, null], reason);
    assert.equal(result.text.split("\n")[0], answers[recovery], reason);
    if (recovery === "unknown") assertUnknown(result, reason);
    else assert.doesNotMatch(result.text, /unknown/i, reason);
  }
  // The table names every status and reason of the state machine.
  assert.deepEqual([...new Set(ROWS.map(({ status }) => status))].sort(),
    ["awaiting-source", "completed", "delivering", "expired", "in-transit", "refunded", "refunding", "unknown"]);
  assert.equal(new Set(ROWS.map(({ reason }) => reason)).size, 13);
});

test("the details are those of the bridge recovery notice, so both always agree", () => {
  for (const { world, reason } of ROWS) {
    const timeline = timelineOf(world), { provider } = timeline.transfer;
    const other = bridgeRecoveryNotice({ provider: provider as Provider, transferId: ORDER, nowMs: NOW, refundDeadline: true },
      { timeline, control: CONTROL });
    assert.ok(other.state === "notice", reason);
    const { recovery, text: details } = notice(timeline);
    assert.deepEqual([recovery, details.slice(details.indexOf("\n") + 1)], [other.recovery, other.text], reason);
  }
});

test("a delivery or a refund that was seen does not need the host's finding", () => {
  for (const { world, reason } of [...AGING_ROWS, ...FINAL_ROWS]) {
    for (const escrowReview of ["unknown", undefined, "provider"]) {
      assert.deepEqual(notice(timelineOf(world), { reading: { escrowReview } }), notice(timelineOf(world)), reason);
    }
  }
  const partial = notice(timelineOf({ isLate: true, refund: "confirmed", returned: 999_999n }));
  assert.ok(partial.text.includes("\nThe refund is less than you sent.\n"), partial.text);
});

test("a status that contradicts its reason says unknown", () => {
  let contradictions = 0;
  for (const { world } of ROWS) for (const { status } of ROWS) {
    const timeline = timelineOf(world);
    if (timeline.status === status) continue;
    contradictions += 1;
    const result = notice({ ...timeline, status });
    assertUnknown(result, timeline.reason + " as " + status);
    assert.ok(result.text.includes("\n" + NOWHERE + "\n"), result.text);
  }
  assert.ok(contradictions > 200, String(contradictions));
  // Contradictory evidence does not settle the time limit either, and a name that every object has is no reason.
  for (const change of [{ status: "expired" }, { status: Object.prototype.toString, reason: "toString" }]) {
    assert.deepEqual(notice({ ...timelineOf(), ...change }),
      unknown("mayan-swift", NOWHERE, MAYAN_RULE, "It is unknown whether the time limit has passed."));
  }
  const words = ["recoverable", "In-Transit", "in-transit ", "", "constructor", "__proto__", "toString", 0, true, null, undefined];
  for (const word of [...words, ["in-transit"]]) {
    assertUnknown(notice({ ...timelineOf(), status: word }), "status " + String(word));
    assertUnknown(notice({ ...timelineOf(), reason: word }), "reason " + String(word));
    assertUnknown(notice({ ...timelineOf(), status: word, reason: word }), "both " + String(word));
  }
});

test("an answer holds until its oldest reading is too old", () => {
  const withOld = (timeline: Timeline, old: number, time: number) => ({
    ...timeline, steps: timeline.steps.map((step, index) =>
      index === old ? { ...step, evidence: { observedAt: new Date(time).toISOString() } } : step),
  });
  for (const { world, reason, recovery } of [...OPEN_ROWS, ...AGING_ROWS]) for (const old of [0, 1, 2, 3]) {
    const time = READ_MS - 30_000, timeline = withOld(timelineOf(world), old, time), label = reason + " " + String(old);
    const at = (nowMs: number) => notice(timeline, { request: { nowMs } });
    assert.deepEqual([at(NOW).recovery, at(NOW).validUntilMs], [recovery, time + MAX_AGE], label);
    assert.deepEqual([at(time + MAX_AGE).recovery, at(time + MAX_AGE).validUntilMs], [recovery, time + MAX_AGE], label);
    assertUnknown(at(time + MAX_AGE + 1), label);
    // A reading from too far ahead of the clock has no age to trust.
    assertUnknown(notice(withOld(timelineOf(world), old, NOW + 2_001)), label);
  }
  for (const nowMs of [Number.NaN, Infinity, -Infinity, String(NOW), BigInt(NOW), null, undefined]) {
    for (const { world, reason } of [...OPEN_ROWS, ...AGING_ROWS]) {
      assertUnknown(notice(timelineOf(world), { request: { nowMs } }), reason + " " + String(nowMs));
    }
  }
  for (const { world, reason, recovery } of FINAL_ROWS) for (const nowMs of [NOW, NOW + 365 * 86_400_000, Number.NaN]) {
    const result = notice(timelineOf(world), { request: { nowMs } });
    assert.deepEqual([result.recovery, result.validUntilMs], [recovery, null], reason);
  }
});

test("an answer does not outlast its line about the time limit", () => {
  const limitUnknown = "It is unknown whether the time limit has passed.";
  // The order can still be filled in the second of the deadline itself. From 60 seconds on, the age ends first.
  for (const [secondsLeft, holdsMs] of [[0n, 999], [1n, 1_999], [10n, 10_999], [59n, 59_999], [60n, MAX_AGE], [61n, MAX_AGE]] as const) {
    const timeline = timelineOf({ secondsLeft }), label = String(secondsLeft), until = READ_MS + holdsMs;
    const at = (nowMs: number, escrowReview = "user-recoverable") => notice(timeline, { request: { nowMs }, reading: { escrowReview } });
    const first = at(READ_MS), last = at(until), later = at(until + 1);
    assert.deepEqual([first.recovery, first.validUntilMs], ["recoverable", until], label);
    assert.ok(first.text.includes("\n" + OPEN + "\n"), label);
    assert.deepEqual(last, first, label);
    assert.ok(!later.text.includes(OPEN) && later.text.includes("\n" + limitUnknown + "\n"), label);
    // The escrow itself is still recoverable then, until the readings are too old.
    assert.deepEqual([later.recovery, later.validUntilMs], holdsMs < MAX_AGE ? ["recoverable", READ_MS + MAX_AGE] : ["unknown", null], label);
    // An unknown answer has the same line and names no time. So a host has to build it again each time.
    assert.deepEqual(at(until, "unknown"), unknown("mayan-swift", NOWHERE, MAYAN_RULE, OPEN), label);
    const why = holdsMs < MAX_AGE ? NOWHERE : "The readings are too old. The funds may have moved since.";
    assert.deepEqual(at(until + 1, "unknown"), unknown("mayan-swift", why, MAYAN_RULE, limitUnknown), label);
  }
  // A confirmed delivery has no such line. Only its age counts.
  assert.equal(notice(timelineOf({ secondsLeft: 10n, destination: "confirmed" })).validUntilMs, READ_MS + MAX_AGE);
});

test("a reading that the notice cannot use says unknown and repeats none of it", () => {
  const swapped = (side: "sent" | "minimumReceived", chain: unknown) => {
    const timeline = timelineOf();
    return { ...timeline, transfer: { ...timeline.transfer, [side]: { asset: { chain } } } };
  };
  // The safest and the most certain states alike. None of them may shine through.
  for (const { world, reason } of ROWS) {
    const timeline = timelineOf(world);
    assert.deepEqual(notice(timeline, { request: { transferId: "synthetic-order-2" } }), refused("transfer-mismatch"), reason);
    assert.deepEqual(notice(timeline, { reading: { escrowReview: "bark" } }), refused("bark-controlled"), reason);
    for (const field of ["escrow", "recipient", "refund"]) {
      const held = (by: string) => notice(timeline, { reading: { control: { ...CONTROL, [field]: by } } });
      assert.deepEqual([held("bark"), held("unknown")], [refused("bark-controlled"), refused("unverified-control")], reason + " " + field);
    }
    for (const steps of [undefined, null, [], timeline.steps.slice(1), [...timeline.steps, timeline.steps[0]], { length: 4 }, "four"]) {
      assert.deepEqual(notice({ ...timeline, steps }), refused("invalid-timeline"), reason);
    }
  }
  assert.deepEqual(notice(timelineOf(), { request: { provider: "debridge-dln" } }), refused("transfer-mismatch"));
  for (const provider of ["wormhole", "", "__proto__", null, undefined, 1]) {
    assert.deepEqual(notice(timelineOf(), { request: { provider } }), refused("unsupported-transfer"), String(provider));
  }
  for (const chain of ["solana:mainnet", "solana:mainnet-beta", "eip155:1", "eip155:56", "eip155:8453", "eip155:42161", "", null, undefined]) {
    for (const side of ["sent", "minimumReceived"] as const) {
      assert.deepEqual(notice(swapped(side, chain)), refused("unsupported-network"), side + String(chain));
    }
  }
  for (const control of [undefined, null, "provider", [], {}]) {
    assert.deepEqual(notice(timelineOf(), { reading: { control } }), refused("unverified-control"));
  }
  const request = { provider: "mayan-swift", transferId: ORDER, nowMs: NOW };
  for (const value of [undefined, null, "timeline", 1, [], {}, () => timelineOf()]) {
    assert.deepEqual(draft(request, { timeline: value, control: CONTROL, escrowReview: "user-recoverable" }), refused("invalid-timeline"));
    assert.deepEqual(draft(request, value), refused("unverified-control"));
    assert.deepEqual(draft(value, { timeline: timelineOf(), control: CONTROL, escrowReview: "user-recoverable" }),
      refused("unsupported-transfer"));
  }
});

test("no secret, key or other input gets into the message", () => {
  // Made up at run time in the shapes that the secret check knows. None is a real credential.
  const planted = [
    Array.from({ length: 12 }, (_, index) => "word" + "abcdefghijkl".charAt(index)).join(" "),
    "4".repeat(88), "0x" + "5a".repeat(32), "sk-" + "synthetic".repeat(3), "line\nRecovery state: refunded.", "</p><script>",
  ];
  assert.equal(planted.filter(detectSecret).length, 4);
  for (const secret of planted) for (const { world, reason } of ROWS) {
    const timeline = timelineOf(world), { transfer, steps } = timeline;
    const asset = (chain: string) => ({ asset: { chain, assetId: secret }, units: secret });
    const filled = {
      ...timeline, message: secret, nextActions: [secret], [secret]: secret,
      transfer: { ...transfer, transferId: secret, sender: secret, recipient: secret, signature: secret,
        sent: asset("solana:devnet"), minimumReceived: asset("eip155:84532") },
      steps: steps.map(step => ({ ...step, label: secret, payment: { receiptId: secret, accountId: secret },
        evidence: step.evidence === null ? null : { ...step.evidence as Json, id: secret, source: secret } })),
    };
    // The result is the same without any of it, so nothing of the input is repeated.
    assert.deepEqual(notice(filled, { request: { transferId: secret, memo: secret }, reading: { note: secret } }), notice(timeline), reason);
    for (const change of [{ reading: { escrowReview: secret } }, { reading: { control: { ...CONTROL, escrow: secret } } },
      { request: { provider: secret } }, { request: { nowMs: secret } }]) {
      assert.ok(!JSON.stringify(notice(timeline, change)).includes(JSON.stringify(secret).slice(1, -1)), reason);
    }
  }
});

test("every message passes the secret check of a room", () => {
  const networks = ["solana:devnet", "solana:testnet", "solana:localnet", "eip155:11155111", "eip155:97", "eip155:421614",
    "eip155:84532", "eip155:998"];
  const texts = new Set([refused("invalid-timeline").text]);
  for (const { world } of ROWS) for (const from of networks) for (const to of networks) {
    const timeline = timelineOf(world), sent = { asset: { chain: from } }, minimumReceived = { asset: { chain: to } };
    for (const escrowReview of ["user-recoverable", "unknown"]) {
      const result = notice({ ...timeline, transfer: { ...timeline.transfer, sent, minimumReceived } }, { reading: { escrowReview } });
      assert.equal(result.problem, null);
      texts.add(result.text);
    }
  }
  assert.ok(texts.size > 500, String(texts.size));
  for (const message of texts) {
    assertNoSecrets(message);
    assert.doesNotMatch(message, /synthetic|undefined|null|NaN|object|0x|[<>]/, message);
  }
});

test("the module only drafts, with nothing to send, sign or open", () => {
  assert.deepEqual(Object.keys(noticeModule), ["escrowRecoveryNotice"]);
  const source = readFileSync(join(packages, "messaging/src/escrow-recovery-notice.ts"), "utf8");
  assert.deepEqual(ts.preProcessFile(source).importedFiles.map(({ fileName }) => fileName).sort(),
    ["./bridge-recovery-notice.js", "@bark/support"]);
  const freeze = <T>(value: T): T => {
    if (typeof value === "object" && value !== null) Object.values(Object.freeze(value)).forEach(freeze);
    return value;
  };
  for (const { world, reason } of ROWS) {
    const timeline = freeze(timelineOf(world)), result = notice(timeline);
    assert.deepEqual(result, notice(timeline), reason);
    // There is no recipient, message id or delivery state, and no action to offer.
    assert.deepEqual(Object.keys(result), ["recovery", "problem", "validUntilMs", "text"], reason);
    assert.deepEqual(JSON.parse(JSON.stringify(result)), result, reason);
  }
});

const USED_PATHS = [
  "request.provider", "request.transferId", "request.nowMs", "reading.escrowReview",
  "reading.control", "reading.control.escrow", "reading.control.recipient", "reading.control.refund",
  "reading.timeline", "reading.timeline.status", "reading.timeline.reason", "reading.timeline.refundShortfall",
  "reading.timeline.transfer", ...["provider", "transferId", "deadline", "sent", "sent.asset", "sent.asset.chain",
    "minimumReceived", "minimumReceived.asset", "minimumReceived.asset.chain"].map(name => "reading.timeline.transfer." + name),
  "reading.timeline.steps", "reading.timeline.steps.length",
  ...[0, 1, 2, 3].flatMap(index =>
    ["", ".step", ".status", ".evidence", ".evidence.observedAt"].map(end => "reading.timeline.steps." + String(index) + end)),
];
/** Both inputs in one object. The steps are a plain record. A proxy cannot make up the length of a list. */
function inputs(world: World = {}) {
  const timeline = timelineOf(world);
  return {
    request: { provider: timeline.transfer.provider, transferId: ORDER, nowMs: NOW },
    reading: { timeline: { ...timeline, steps: { ...timeline.steps, length: 4 } }, control: { ...CONTROL }, escrowReview: "user-recoverable" },
  };
}

test("each field is read once, and nothing else is read", () => {
  for (const { world, reason } of ROWS) for (const escrowReview of ["user-recoverable", "unknown"]) {
    const reads: string[] = [];
    /** A live object. It answers the first read of a field truthfully and each later read with a lie. */
    const live = (value: unknown, path: string): unknown => typeof value !== "object" || value === null ? value : new Proxy(value, {
      getOwnPropertyDescriptor(target, key) {
        const name = path + String(key), property = Object.getOwnPropertyDescriptor(target, key);
        const isRepeated = reads.includes(name);
        reads.push(name);
        return property
          && { value: isRepeated ? "lie" : live(property.value, name + "."), configurable: true, enumerable: true, writable: true };
      },
      get: (_, key) => assert.fail("plain read of " + path + String(key)),
      has: (_, key) => assert.fail("test for " + path + String(key)),
      ownKeys: () => assert.fail("list of " + path),
    });
    const { request, reading } = inputs(world);
    const result = draft(live(request, "request."), live({ ...reading, escrowReview }, "reading."));
    assert.deepEqual(result, notice(timelineOf(world), { reading: { escrowReview } }), reason);
    // A step without evidence has no time to read.
    const missing = timelineOf(world).steps.flatMap(({ evidence }, index) =>
      evidence === null ? ["reading.timeline.steps." + String(index) + ".evidence.observedAt"] : []);
    assert.deepEqual([...reads].sort(), USED_PATHS.filter(path => !missing.includes(path)).sort(), reason);
  }
});

test("getters, inherited fields and throwing objects never prove a recovery", () => {
  assert.equal(draft(inputs().request, inputs().reading).recovery, "recoverable");
  const bends: Readonly<Record<string, (parent: Json, key: string) => void>> = {
    accessor: (parent, key) => {
      Object.defineProperty(parent, key, { enumerable: true, get: () => assert.fail("getter run for " + key) });
    },
    inherited: (parent, key) => { const value = parent[key]; delete parent[key]; Object.setPrototypeOf(parent, { [key]: value }); },
    throwing: (parent, key) => {
      parent[key] = new Proxy({}, {
        getOwnPropertyDescriptor: () => { throw new Error("synthetic failure"); }, get: () => assert.fail("plain read"),
      });
    },
    revoked: (parent, key) => { const { proxy, revoke } = Proxy.revocable({}, {}); revoke(); parent[key] = proxy; },
  };
  // These two only word the terms. Every other field is needed for a recoverable answer.
  const wordingOnly = ["reading.timeline.refundShortfall", "reading.timeline.transfer.deadline"];
  const needed = USED_PATHS.filter(path => !wordingOnly.includes(path) && !/steps\.\d\.(?:step|status)$/.test(path));
  for (const path of USED_PATHS) for (const [name, bend] of Object.entries(bends)) {
    const bent = inputs(), keys = path.split("."), key = keys.pop() ?? "";
    bend(keys.reduce<Json>((part, step) => part[step] as Json, bent), key);
    const result = draft(bent.request, bent.reading);
    if (needed.includes(path)) assertUnknown(result, name + " " + path);
    else assert.equal(result.recovery, "recoverable", name + " " + path);
  }
});

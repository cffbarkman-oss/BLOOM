import assert from "node:assert/strict";
import { test } from "node:test";
import { OUTCOME_UNKNOWN, detectSecret } from "@bark/support";
import * as noticeModule from "../src/bridge-recovery-notice.js";
import { assertNoSecrets, bridgeRecoveryNotice } from "../src/index.js";
import type {
  BridgeRecoveryControl, BridgeRecoveryNotice, BridgeRecoveryNoticeRequest, BridgeRecoveryReading, BridgeRecoveryTimeline,
} from "../src/index.js";

// Synthetic timelines in the full shape that `bridgeTransferTimeline` of @bark/lifecycle returns.
// Expected texts are written by hand. No test opens a connection.
const NOW = Date.UTC(2027, 0, 15, 8, 0, 0, 900);
const MAX_AGE = 60_000;
const AHEAD = 2_000;
const at = (ms: number): string => new Date(ms).toISOString();
const READ_AT = at(NOW - 1_000);

type Json = Record<string, unknown>;
type Provider = BridgeRecoveryNoticeRequest["provider"];
const PROVIDERS: readonly Provider[] = ["mayan-swift", "debridge-dln"];
const OURS: BridgeRecoveryControl = { escrow: "provider", recipient: "user", refund: "user" };

interface Change {
  readonly provider?: Provider;
  readonly reason?: unknown;
  readonly shortfall?: unknown;
  /** `observedAt` of source, destination, expiry and refund. Null for a step without evidence. */
  readonly times?: readonly unknown[];
  readonly transfer?: Json;
}

function timeline(change: Change = {}): BridgeRecoveryTimeline {
  const { provider = "mayan-swift", reason = "in-transit", shortfall = null, times = Array(4).fill(READ_AT) } = change;
  const asset = (chain: string) => ({ kind: "chainAsset", assetId: "synthetic-asset", chain, decimals: 6 });
  return {
    transfer: {
      provider, transferId: "synthetic-order-1", sender: "synthetic-sender", recipient: "synthetic-recipient",
      sent: { asset: asset("solana:devnet"), units: 1_000n },
      minimumReceived: { asset: asset("eip155:84532"), units: 990n }, deadline: 1_800_000_000n, ...change.transfer,
    },
    status: "synthetic-status", reason, message: "synthetic message", final: false, retry: false, nextActions: [],
    refundShortfall: shortfall, conflicts: [],
    steps: ["source", "destination", "expiry", "refund"].map((step, index) => ({
      step, status: "confirmed", label: "synthetic label", payment: null, mismatches: [],
      evidence: times[index] === null ? null : { id: "synthetic-" + step, source: "reader", observedAt: times[index] },
    })),
  } as unknown as BridgeRecoveryTimeline;
}

const request = (change: Json = {}): BridgeRecoveryNoticeRequest =>
  ({ provider: "mayan-swift", transferId: "synthetic-order-1", nowMs: NOW, ...change }) as BridgeRecoveryNoticeRequest;
const draft = (asked: unknown, read: unknown): BridgeRecoveryNotice =>
  bridgeRecoveryNotice(asked as BridgeRecoveryNoticeRequest, read as BridgeRecoveryReading);
/** The notice for a request that names the timeline's own transfer. */
const notice = (change: Change = {}, nowMs: unknown = NOW): BridgeRecoveryNotice =>
  draft(request({ provider: change.provider ?? "mayan-swift", nowMs }), { timeline: timeline(change), control: OURS });
const unavailable = (reason: string) => ({ state: "unavailable", reason });

type Shown = Extract<BridgeRecoveryNotice, { state: "notice" }>;
const shown = (result: BridgeRecoveryNotice): Shown => result.state === "notice" ? result : assert.fail(result.reason);

const NAMES = { "mayan-swift": "Mayan Swift", "debridge-dln": "deBridge DLN" } as const;
const CUSTODY = "Bark does not hold the escrow and cannot move these funds.";
const AGAIN = "Don't send it again.";
const NEITHER = "Unknown does not mean safe, and it does not mean lost.";
const TIME = "Oldest reading: 2027-01-15 07:59:59 UTC";
const REFUND_RULE = {
  "mayan-swift": [
    "Mayan Swift refunds an order only after its time limit, if nobody filled it.",
    "The refund costs come out of the refund, so it can be less than you sent.",
  ],
  "debridge-dln": [
    "deBridge DLN refunds an order only after you cancel it.",
    "You cancel on Base Sepolia, and that costs a fee.",
  ],
} as const;
const NOT_CERTAIN = "A refund is not certain. It also needs signatures from validators outside Bark.";

const expected = (provider: Provider, recovery: string, headline: string, ...lines: string[]) => ({
  state: "notice", recovery, text: [
    NAMES[provider] + " bridge transfer", "Route: Solana devnet to Base Sepolia", "Recovery state: " + headline + ".", ...lines,
  ].join("\n"),
});
const unknown = (provider: Provider, fact: string, time = TIME) =>
  expected(provider, "unknown", "unknown", fact, "Outcome unknown. Don't retry.", NEITHER, CUSTODY, time);
const NOWHERE = "The evidence does not show where the funds are.";
const TOO_OLD = "The readings are too old. The funds may have moved since.";
const NO_AGE = "The age of the readings is unknown. The funds may have moved since.";

const SETTLED = ["in-transit", "time-limit-passed", "delivered", "refund-unconfirmed", "refunded"] as const;
const FINAL = ["delivered-final", "refunded-final"] as const;
const OPEN = ["source-not-seen", "source-unconfirmed", "delivery-unconfirmed"] as const;
const EVIDENCE = ["evidence-mismatched", "evidence-conflicting", "evidence-missing"] as const;

test("a paid transfer without a delivery names the terms of a refund that is possible, not certain", () => {
  for (const provider of PROVIDERS) {
    const possible = (fact: string) => expected(provider, "recoverable", "a refund is still possible",
      fact, ...REFUND_RULE[provider], NOT_CERTAIN, AGAIN, CUSTODY, TIME);
    assert.deepEqual(notice({ provider, reason: "in-transit" }),
      possible("Your payment is confirmed on Solana devnet. No delivery was seen on Base Sepolia yet."));
    assert.deepEqual(notice({ provider, reason: "time-limit-passed" }),
      possible("The time limit has passed. No delivery was seen on Base Sepolia."));
  }
});

test("a delivery leaves nothing to refund, once it is confirmed", () => {
  for (const provider of PROVIDERS) {
    const headline = "delivered, so nothing is left to refund";
    assert.deepEqual(notice({ provider, reason: "delivered" }), expected(provider, "delivered", headline,
      "The delivery is confirmed on Base Sepolia, but it is not final yet.", AGAIN, CUSTODY, TIME));
    assert.deepEqual(notice({ provider, reason: "delivered-final" }), expected(provider, "delivered", headline,
      "The delivery is final on Base Sepolia.", CUSTODY, TIME));
    assert.deepEqual(notice({ provider, reason: "delivery-unconfirmed" }), unknown(provider,
      "A delivery was seen on Base Sepolia, but it is not confirmed yet."));
  }
});

test("only a confirmed refund reads as refunded", () => {
  for (const provider of PROVIDERS) {
    assert.deepEqual(notice({ provider, reason: "refund-unconfirmed" }), expected(provider, "refunding",
      "a refund was seen, but it is not confirmed yet",
      "Do not count on it yet. It can still disappear from Solana devnet.", AGAIN, CUSTODY, TIME));
    assert.deepEqual(notice({ provider, reason: "refunded", shortfall: 0n }), expected(provider, "refunded", "refunded",
      "The refund is confirmed on Solana devnet, but it is not final yet.", AGAIN, CUSTODY, TIME));
    assert.deepEqual(notice({ provider, reason: "refunded-final", shortfall: 0n }), expected(provider, "refunded",
      "refunded", "The refund is final on Solana devnet.", CUSTODY, TIME));
  }
});

test("a refund that is short, or of unknown size, does not pass for a full one", () => {
  const final = (shortfall: unknown) => shown(notice({ reason: "refunded-final", shortfall })).text.split("\n")[4];
  assert.equal(final(0n), CUSTODY);
  for (const short of [1n, 2n ** 256n - 1n]) assert.equal(final(short), "The refund is less than you sent.");
  for (const bad of [null, undefined, -1n, 0, 1, "0", "5", Number.NaN, {}]) {
    assert.equal(final(bad), "It is unknown whether the full amount came back.", String(bad));
  }
});

test("an unknown recovery state stays unknown and never reads as recovered", () => {
  for (const provider of PROVIDERS) {
    assert.deepEqual(notice({ provider, reason: "source-not-seen" }), unknown(provider,
      "Your payment was not seen on Solana devnet yet. It may still arrive."));
    assert.deepEqual(notice({ provider, reason: "source-unconfirmed" }), unknown(provider,
      "Your payment was seen on Solana devnet, but it is not confirmed yet."));
    // Reasons of a later version, near misses and inherited names.
    const strange = ["", "refund", "Refunded", " refunded", "refunded\n", "recovered", "toString", "constructor", "__proto__"];
    for (const reason of [...EVIDENCE, ...strange]) {
      assert.deepEqual(notice({ provider, reason }), unknown(provider, NOWHERE), JSON.stringify(reason));
    }
  }
  assert.equal(OUTCOME_UNKNOWN, "Outcome unknown. Don't retry.");
  for (const reason of [...EVIDENCE, ...OPEN]) {
    const { recovery, text } = shown(notice({ reason, shortfall: 0n }));
    assert.equal(recovery, "unknown", reason);
    assert.doesNotMatch(text, /recovered|refund|returned|came back|completed/i, reason);
  }
});

test("a step without evidence leaves every state unknown, final ones included", () => {
  for (const reason of [...SETTLED, ...FINAL]) for (let missing = 0; missing < 4; missing += 1) {
    const times = Array.from({ length: 4 }, (_, step) => step === missing ? null : READ_AT);
    assert.deepEqual(notice({ reason, times }), unknown("mayan-swift", NOWHERE), reason + " " + missing);
  }
  assert.deepEqual(notice({ reason: "evidence-missing", times: [null, null, null, null] }),
    unknown("mayan-swift", NOWHERE, "Oldest reading: none"));
});

test("one stale reading makes an open transfer unknown, but a final result stays", () => {
  const withStep = (step: number, time: number) => Array.from({ length: 4 }, (_, index) => index === step ? at(time) : READ_AT);
  for (const reason of SETTLED) for (let step = 0; step < 4; step += 1) {
    const label = reason + " " + step;
    const read = (time: number) => notice({ reason, shortfall: 0n, times: withStep(step, time) });
    assert.deepEqual(read(NOW - MAX_AGE - 1),
      unknown("mayan-swift", TOO_OLD, "Oldest reading: 2027-01-15 07:59:00 UTC"), label);
    assert.deepEqual(read(NOW + AHEAD + 1), unknown("mayan-swift", NO_AGE), label);
    // Both limits themselves are still accepted.
    for (const time of [NOW - MAX_AGE, NOW + AHEAD]) assert.notEqual(shown(read(time)).recovery, "unknown", label);
  }
  for (const nowMs of [Number.NaN, undefined, null, String(NOW), BigInt(NOW), Number.NEGATIVE_INFINITY]) {
    assert.deepEqual(draft(request({ nowMs }), { timeline: timeline(), control: OURS }),
      unknown("mayan-swift", NO_AGE), String(nowMs));
  }
  assert.deepEqual(notice({}, Number.POSITIVE_INFINITY), unknown("mayan-swift", TOO_OLD));

  // Nothing can undo a transfer that is final on both chains, so its age does not matter.
  for (const nowMs of [NOW + 365 * 86_400_000, Number.NaN]) {
    assert.deepEqual(notice({ reason: "delivered-final" }, nowMs), notice({ reason: "delivered-final" }));
    assert.deepEqual(notice({ reason: "refunded-final" }, nowMs), notice({ reason: "refunded-final" }));
  }
});

test("the time shown is the oldest reading, in UTC", () => {
  const times = [READ_AT, "2027-01-15T08:59:30+01:00", "2027-01-15T07:59:45.123456Z", "2027-01-15T07:59:50Z"];
  assert.equal(shown(notice({ times })).text.split("\n").at(-1), "Oldest reading: 2027-01-15 07:59:30 UTC");
  assert.equal(shown(notice({ reason: "evidence-missing", times: [null, ...times.slice(2), null] })).text.split("\n").at(-1),
    "Oldest reading: 2027-01-15 07:59:45 UTC");
});

test("anything under Bark's control is refused, and so is control that nobody has proven", () => {
  const words = ["provider", "user", "bark", "unknown", "Bark", "", null, undefined, true, ["bark"]];
  const seen = { notice: 0, bark: 0, unverified: 0 };
  for (const escrow of words) for (const recipient of words) for (const refund of words) {
    const result = draft(request(), { timeline: timeline({ reason: "refunded-final" }), control: { escrow, recipient, refund } });
    const label = JSON.stringify([escrow, recipient, refund]);
    if ([escrow, recipient, refund].includes("bark")) {
      seen.bark += 1;
      assert.deepEqual(result, unavailable("bark-controlled"), label);
    } else if (escrow === "provider" && recipient === "user" && refund === "user") {
      seen.notice += 1;
      assert.ok(shown(result).text.includes("\n" + CUSTODY + "\n"));
    } else {
      seen.unverified += 1;
      assert.deepEqual(result, unavailable("unverified-control"), label);
    }
  }
  assert.deepEqual(seen, { notice: 1, bark: 271, unverified: 728 });
  for (const control of [undefined, null, "provider", [], {}, Object.create(OURS)]) {
    assert.deepEqual(draft(request(), { timeline: timeline(), control }), unavailable("unverified-control"));
  }
  // Bark's custody is named first, whatever else is wrong.
  for (const field of ["escrow", "recipient", "refund"]) {
    assert.deepEqual(draft(null, { timeline: null, control: { [field]: "bark" } }), unavailable("bark-controlled"), field);
  }
});

test("a timeline of another transfer gives no text", () => {
  for (const reason of [...SETTLED, ...FINAL, ...EVIDENCE]) {
    const read = { timeline: timeline({ reason }), control: OURS };
    for (const change of [{ transferId: "synthetic-order-2" }, { transferId: "SYNTHETIC-ORDER-1" }, { provider: "debridge-dln" }]) {
      assert.deepEqual(draft(request(change), read), unavailable("transfer-mismatch"), JSON.stringify([reason, change]));
    }
  }
});

test("only the two bridges in scope can be asked for", () => {
  for (const provider of ["wormhole", "Mayan Swift", "mayan-swift ", "", "toString", "__proto__", null, undefined, 1, ["mayan-swift"]]) {
    const read = { timeline: timeline({ transfer: { provider } }), control: OURS };
    assert.deepEqual(draft(request({ provider }), read), unavailable("unsupported-transfer"), String(provider));
  }
  for (const transferId of ["", null, undefined, 1, ["synthetic-order-1"]]) {
    const read = { timeline: timeline({ transfer: { transferId } }), control: OURS };
    assert.deepEqual(draft(request({ transferId }), read), unavailable("unsupported-transfer"), String(transferId));
  }
  for (const asked of [undefined, null, "mayan-swift", 1, []]) {
    assert.deepEqual(draft(asked, { timeline: timeline(), control: OURS }), unavailable("unsupported-transfer"));
  }
});

test("every supported test network is named, and a mainnet is refused on either side", () => {
  const route = (from: unknown, to: unknown) =>
    notice({ transfer: { sent: { asset: { chain: from } }, minimumReceived: { asset: { chain: to } } } });
  const names: Readonly<Record<string, string>> = {
    "solana:devnet": "Solana devnet", "solana:testnet": "Solana testnet", "solana:localnet": "Solana localnet",
    "eip155:11155111": "Ethereum Sepolia", "eip155:97": "BNB Smart Chain testnet", "eip155:421614": "Arbitrum Sepolia",
    "eip155:84532": "Base Sepolia", "eip155:998": "HyperEVM testnet",
  };
  for (const [chain, name] of Object.entries(names)) {
    assert.match(shown(route(chain, "eip155:84532")).text, new RegExp("\nRoute: " + name + " to Base Sepolia\n"));
    assert.match(shown(route("solana:devnet", chain)).text, new RegExp("\nRoute: Solana devnet to " + name + "\n"));
  }
  // A room refuses twelve words in a row, even across lines, so the longest names matter.
  for (const from of Object.keys(names)) for (const to of Object.keys(names)) for (const provider of PROVIDERS) {
    const transfer = { sent: { asset: { chain: from } }, minimumReceived: { asset: { chain: to } } };
    for (const reason of [...SETTLED, ...FINAL, ...OPEN, ...EVIDENCE]) for (const nowMs of [NOW, NOW + MAX_AGE, Number.NaN]) {
      const { text } = shown(notice({ provider, reason, transfer }, nowMs));
      assert.equal(detectSecret(text), false, text);
    }
  }
  const refused = ["solana:mainnet", "solana:mainnet-beta", "eip155:1", "eip155:56", "eip155:8453", "eip155:42161",
    "eip155:999", "Solana devnet", "", "toString", "__proto__", null, undefined, 97];
  for (const chain of refused) {
    assert.deepEqual(route(chain, "eip155:84532"), unavailable("unsupported-network"), String(chain));
    assert.deepEqual(route("solana:devnet", chain), unavailable("unsupported-network"), String(chain));
  }
  for (const side of [undefined, null, "solana:devnet", {}, { asset: null }]) {
    assert.deepEqual(notice({ transfer: { sent: side } }), unavailable("unsupported-network"), JSON.stringify(side));
  }
});

test("a malformed timeline gives a reason instead of a guess", () => {
  const whole = timeline() as unknown as Json;
  const steps = whole.steps as Json[];
  const broken: unknown[] = [
    undefined, null, "refunded", 1, [], {}, { ...whole, transfer: undefined }, { ...whole, transfer: "synthetic-order-1" },
    { ...whole, reason: undefined }, { ...whole, reason: null }, { ...whole, reason: ["refunded"] },
    { ...whole, steps: undefined }, { ...whole, steps: [] }, { ...whole, steps: steps.slice(1) },
    { ...whole, steps: [...steps, steps[0]] }, { ...whole, steps: { ...steps, length: 4 } }, { ...whole, steps: Array(4) },
    { ...whole, steps: steps.map(() => ({})) }, { ...whole, steps: steps.map(() => ({ evidence: "now" })) },
  ];
  broken.forEach((read, index) => {
    assert.deepEqual(draft(request(), { timeline: read, control: OURS }), unavailable("invalid-timeline"), String(index));
  });
  const badTimes = [undefined, NOW, "", "yesterday", "2027-01-15", "2027-01-15T07:59:59", "2027-13-15T07:59:59Z",
    " " + READ_AT, READ_AT + "\n", READ_AT + " refunded"];
  for (const time of badTimes) for (let step = 0; step < 4; step += 1) {
    const times = Array.from({ length: 4 }, (_, index) => index === step ? time : READ_AT);
    for (const reason of ["in-transit", "refunded-final"]) {
      assert.deepEqual(notice({ reason, times }), unavailable("invalid-timeline"), JSON.stringify([time, step, reason]));
    }
  }
});

test("a very long time string is refused without slow matching", () => {
  // Counted in characters, not in seconds: a pattern that backtracks would not finish these at all.
  for (const time of ["2027-01-15T".repeat(100_000), "2027-01-15T07:59:59." + "1".repeat(1_000_000)]) {
    assert.deepEqual(notice({ times: Array(4).fill(time) }), unavailable("invalid-timeline"));
  }
});

test("secrets and signed payloads never reach the text", () => {
  // Made up at run time in the shapes that the secret check knows. None is a real credential.
  const planted = [
    Array.from({ length: 12 }, (_, index) => "word" + "abcdefghijkl"[index]).join(" "),
    "4".repeat(88), "0x" + "5a".repeat(32), "0x" + "02f8".repeat(80), "sk-" + "synthetic".repeat(3),
    "Refunded</p><script>", "line\nRecovery state: refunded.",
  ];
  // The check misses the long signed payload, so the notice cannot rely on it.
  assert.equal(planted.filter(detectSecret).length, 4);
  for (const secret of planted) for (const reason of [...SETTLED, ...FINAL, ...OPEN, ...EVIDENCE]) {
    const { transfer, steps, ...rest } = timeline({ reason, shortfall: 5n }) as unknown as Json & { transfer: Json; steps: Json[] };
    const filled = {
      ...rest, message: secret, status: secret, signedTransaction: secret, [secret]: secret,
      transfer: {
        ...transfer, transferId: secret, sender: secret, recipient: secret, signature: secret,
        sent: { asset: { chain: "solana:devnet", assetId: secret }, units: secret },
      },
      steps: steps.map(step => ({
        ...step, label: secret, payment: { receiptId: secret, accountId: secret },
        evidence: { id: secret, source: secret, observedAt: READ_AT },
      })),
    };
    const result = draft({ ...request({ transferId: secret }), signedPayload: secret },
      { timeline: filled, control: { ...OURS, note: secret }, signedPayload: secret });
    // The text is the same without any of it, so no part of the input gets through.
    assert.deepEqual(result, notice({ reason, shortfall: 5n }), reason);
    assert.ok(!JSON.stringify(result).includes(secret), reason);
  }
  // An unlisted reason or network is not repeated either.
  for (const secret of planted) {
    assert.deepEqual(notice({ reason: secret }), unknown("mayan-swift", NOWHERE));
    assert.deepEqual(notice({ transfer: { sent: { asset: { chain: secret } } } }), unavailable("unsupported-network"));
  }
});

test("every notice names the bridge and the custody, and passes the secret check", () => {
  const seen: Record<string, number> = {};
  for (const provider of PROVIDERS) for (const reason of [...SETTLED, ...FINAL, ...OPEN, ...EVIDENCE]) {
    for (const shortfall of [null, 0n, 5n]) for (const nowMs of [NOW, NOW + MAX_AGE, Number.NaN]) {
      const { recovery, text } = shown(notice({ provider, reason, shortfall }, nowMs));
      seen[recovery] = (seen[recovery] ?? 0) + 1;
      const lines = text.split("\n");
      assert.equal(lines[0], NAMES[provider] + " bridge transfer", text);
      assert.equal(lines.filter(line => line === CUSTODY).length, 1, text);
      assert.equal(lines.includes(OUTCOME_UNKNOWN), recovery === "unknown", text);
      assert.equal(/^Recovery state: refunded\.$/m.test(text), recovery === "refunded", text);
      assert.doesNotMatch(text.replace(NEITHER, ""), /safe|lost|recovered|undefined|null|NaN|object|synthetic/, text);
      // A room and a support case both refuse text shaped like a seed phrase or key.
      assertNoSecrets(text);
    }
  }
  assert.deepEqual(seen, { recoverable: 12, delivered: 24, refunding: 6, refunded: 24, unknown: 168 });
});

test("the module only drafts: one pure function, with no way to send, sign or refund", () => {
  assert.deepEqual(Object.keys(noticeModule), ["bridgeRecoveryNotice"]);
  assert.equal(bridgeRecoveryNotice, noticeModule.bridgeRecoveryNotice);
  const freeze = <T>(value: T): T => {
    if (typeof value === "object" && value !== null) Object.values(Object.freeze(value)).forEach(freeze);
    return value;
  };
  const asked = freeze(request()), read = freeze({ timeline: timeline(), control: { ...OURS } });
  const first = bridgeRecoveryNotice(asked, read);
  assert.deepEqual(bridgeRecoveryNotice(asked, read), first);
  // There is no recipient, message id or delivery state, and no action to offer.
  assert.deepEqual(Object.keys(first), ["state", "recovery", "text"]);
  assert.deepEqual(Object.keys(bridgeRecoveryNotice(request({ transferId: "other" }), read)), ["state", "reason"]);
});

test("getters are not run, and inherited fields do not count", () => {
  let calls = 0;
  const trap = (value: unknown) => ({ enumerable: true, get: () => { calls += 1; return value; } });
  const whole = timeline({ reason: "refunded-final" });
  const read = { timeline: whole, control: OURS };
  const withGetter = <T extends object>(value: T, name: keyof T): T =>
    Object.defineProperty({ ...value }, name, trap(value[name]));

  assert.deepEqual(draft(withGetter(request(), "provider"), read), unavailable("unsupported-transfer"));
  assert.deepEqual(draft(request(), withGetter(read, "timeline")), unavailable("invalid-timeline"));
  assert.deepEqual(draft(request(), { ...read, control: withGetter(OURS, "escrow") }), unavailable("unverified-control"));
  assert.deepEqual(draft(request(), { ...read, timeline: withGetter(whole, "reason") }), unavailable("invalid-timeline"));
  assert.deepEqual(draft(request(), { ...read, timeline: Object.create(whole) }), unavailable("invalid-timeline"));
  assert.deepEqual(draft(Object.create(request()), read), unavailable("unsupported-transfer"));
  assert.equal(calls, 0);
  assert.equal(shown(draft(request(), read)).recovery, "refunded");
});

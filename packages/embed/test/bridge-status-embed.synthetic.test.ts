import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BRIDGE_STATUS_NOTICE,
  bridgeStatusEmbedView,
  signEmbed,
  verifyEmbed,
  type BridgeRecovery,
  type BridgeStatusEmbedView,
  type BridgeStatusReading,
  type BridgeStatusTimeline,
  type BridgeStatusTransfer,
  type BridgeStatusUnavailableReason,
} from "../src/index.js";

// Synthetic and offline: every transfer, account, transaction and time here is made up.
const NOW = Date.parse("2026-12-30T00:01:00Z") / 1000;
const READ_AT = "2026-12-30T00:00:55Z";

const TRANSFER: BridgeStatusTransfer = {
  provider: "mayan-swift", transferId: "synthetic-order-1", sourceNetwork: "solana:devnet", destinationNetwork: "eip155:84532",
};

/** Four readings, taken at the given times. */
function steps(...times: readonly unknown[]): unknown[] {
  return ["source", "destination", "expiry", "refund"].map((step, index) => ({
    step, status: "not-seen", label: "label of " + step, payment: null, mismatches: [],
    evidence: { id: "evidence-" + step, source: "synthetic reader", observedAt: times.length === 0 ? READ_AT : times[index] },
  }));
}

/** Every field that `bridgeTransferTimeline` of @bark/lifecycle returns for TRANSFER while it is open. */
const TIMELINE = {
  transfer: {
    provider: "mayan-swift", transferId: "synthetic-order-1", sender: "S".repeat(44), recipient: "0x" + "ab".repeat(20),
    sent: { asset: { kind: "chainAsset", assetId: "M".repeat(44), chain: "solana:devnet", decimals: 6 }, units: 1_000_000n },
    minimumReceived: { asset: { kind: "chainAsset", assetId: "0x" + "cd".repeat(20), chain: "eip155:84532", decimals: 18 }, units: 9n },
    deadline: 1_798_600_000n,
  },
  status: "in-transit", reason: "in-transit", message: "message of the timeline", final: false, retry: false,
  nextActions: ["inspect-evidence"], refundShortfall: null, conflicts: [], steps: steps(),
};

interface Inputs {
  readonly timeline?: unknown;
  readonly escrow?: unknown;
  readonly transfer?: Record<string, unknown>;
  readonly now?: unknown;
}

/** The view after untyped changes, as hostile decoded data would arrive. */
function view(inputs: Inputs = {}): BridgeStatusEmbedView {
  // A spread keeps an explicit undefined, where a default parameter would replace it.
  const { timeline, escrow, transfer, now } = { timeline: {}, escrow: "user-recoverable", transfer: {}, now: NOW, ...inputs };
  const changed = timeline !== null && typeof timeline === "object" ? { ...TIMELINE, ...timeline } : timeline;
  return bridgeStatusEmbedView(
    { timeline: changed, escrow } as BridgeStatusReading, { ...TRANSFER, ...transfer } as BridgeStatusTransfer, now as number);
}

type Shown = Extract<BridgeStatusEmbedView, { state: "status" }>;

function shown(result: BridgeStatusEmbedView): Shown {
  assert.equal(result.state, "status");
  return result as Shown;
}

function unavailable(reason: BridgeStatusUnavailableReason): BridgeStatusEmbedView {
  return { state: "unavailable", reason, message: "Bridge status unavailable. Outcome unknown. Don't retry." };
}

const UNKNOWN_HEADLINE = "Outcome unknown. Don't retry.";
const REFUND_UNKNOWN = "It is unknown whether a refund is still possible.";
const NOT_SETTLED = [REFUND_UNKNOWN, "The evidence does not show where the funds are."];
const TOO_OLD = [REFUND_UNKNOWN, "The last check is too old to rely on."];
const NO_TIME = [REFUND_UNKNOWN, "It is unknown when this transfer was last checked."];
const CAUTION = "Don't send this transfer again.";
const NO_LONGER = "After a delivery, a refund is no longer possible.";
const MAYAN_RULE = "Mayan Swift refunds an undelivered order after its time limit.";

function assertUnknown(result: BridgeStatusEmbedView, details: readonly string[], label: string): void {
  const { recovery, headline, details: lines, staleAt } = shown(result);
  assert.deepEqual({ recovery, headline, lines, staleAt }, { recovery: "unknown", headline: UNKNOWN_HEADLINE, lines: details, staleAt: null }, label);
}

interface Answer {
  readonly status: string;
  readonly reason: string;
  readonly recovery: BridgeRecovery;
  readonly headline: string;
  readonly details: readonly string[];
  /** Whether a later reading can still change the answer. */
  readonly lasts: "for a while" | "forever";
}

/** The answer that a user must get for each status and reason that @bark/lifecycle can pair. */
const ANSWERS: readonly Answer[] = [
  { status: "awaiting-source", reason: "source-not-seen", recovery: "unknown", headline: UNKNOWN_HEADLINE, lasts: "for a while",
    details: [REFUND_UNKNOWN, "No payment was seen on Solana devnet yet. It may still arrive."] },
  { status: "awaiting-source", reason: "source-unconfirmed", recovery: "unknown", headline: UNKNOWN_HEADLINE, lasts: "for a while",
    details: [REFUND_UNKNOWN, "The payment was seen on Solana devnet. It is not confirmed yet."] },
  { status: "in-transit", reason: "in-transit", recovery: "recoverable", headline: "A refund is still possible.", lasts: "for a while",
    details: [CAUTION, MAYAN_RULE, "The payment is confirmed on Solana devnet. No delivery was seen on Base Sepolia yet.", NO_LONGER] },
  { status: "expired", reason: "time-limit-passed", recovery: "recoverable", headline: "A refund is still possible.", lasts: "for a while",
    details: [CAUTION, MAYAN_RULE, "The time limit has passed. No delivery was seen on Base Sepolia.", NO_LONGER] },
  { status: "delivering", reason: "delivery-unconfirmed", recovery: "unknown", headline: UNKNOWN_HEADLINE, lasts: "for a while",
    details: [REFUND_UNKNOWN, "A delivery was seen on Base Sepolia. It is not confirmed yet."] },
  { status: "completed", reason: "delivered", recovery: "delivered", headline: "The funds were delivered.", lasts: "for a while",
    details: [CAUTION, "The delivery is confirmed on Base Sepolia, but not final yet.", NO_LONGER] },
  { status: "completed", reason: "delivered-final", recovery: "delivered", headline: "The funds were delivered.", lasts: "forever",
    details: ["The delivery is final on Base Sepolia.", NO_LONGER] },
  { status: "refunding", reason: "refund-unconfirmed", recovery: "refunding", headline: "A refund was seen, but it is not confirmed.", lasts: "for a while",
    details: [CAUTION, "Wait until Solana devnet confirms the refund."] },
  { status: "refunded", reason: "refunded", recovery: "refunded", headline: "The funds were refunded.", lasts: "for a while",
    details: [CAUTION, "The refund is confirmed on Solana devnet, but not final yet.", "The full amount came back."] },
  { status: "refunded", reason: "refunded-final", recovery: "refunded", headline: "The funds were refunded.", lasts: "forever",
    details: ["The refund is final on Solana devnet.", "The full amount came back."] },
  { status: "unknown", reason: "evidence-mismatched", recovery: "unknown", headline: UNKNOWN_HEADLINE, lasts: "forever", details: NOT_SETTLED },
  { status: "unknown", reason: "evidence-conflicting", recovery: "unknown", headline: UNKNOWN_HEADLINE, lasts: "forever", details: NOT_SETTLED },
  { status: "unknown", reason: "evidence-missing", recovery: "unknown", headline: UNKNOWN_HEADLINE, lasts: "forever", details: NOT_SETTLED },
];

/** The timeline fields of one answer above. A refund came back in full. */
function answered({ status, reason }: Pick<Answer, "status" | "reason">): Record<string, unknown> {
  return { status, reason, refundShortfall: status === "refunded" ? 0n : null };
}

test("an open transfer shows its bridge, both networks and that a refund is possible", () => {
  assert.deepEqual(view(), {
    state: "status",
    bridge: { id: "mayan-swift", name: "Mayan Swift" },
    source: { id: "solana:devnet", name: "Solana devnet" },
    destination: { id: "eip155:84532", name: "Base Sepolia" },
    recovery: "recoverable",
    headline: "A refund is still possible.",
    details: [
      "Don't send this transfer again.",
      "Mayan Swift refunds an undelivered order after its time limit.",
      "The payment is confirmed on Solana devnet. No delivery was seen on Base Sepolia yet.",
      "After a delivery, a refund is no longer possible.",
    ],
    observedAt: NOW - 5,
    staleAt: NOW + 55,
    notice: "Read-only view of a test network transfer. It cannot cancel the transfer or move funds.",
  });
});

test("each status of the timeline has its own answer about recovery", () => {
  for (const answer of ANSWERS) {
    const { recovery, headline, details, lasts, reason } = answer;
    const result = shown(view({ timeline: answered(answer) }));
    assert.deepEqual([result.recovery, result.headline, result.details], [recovery, headline, details], reason);
    assert.equal(result.staleAt, lasts === "forever" ? null : NOW + 55, reason);
    assert.equal(result.notice, BRIDGE_STATUS_NOTICE, reason);
  }
});

test("a deBridge order says that only a cancellation at the bridge refunds it", () => {
  const timeline = { transfer: { ...TIMELINE.transfer, provider: "debridge-dln" } };
  const result = shown(view({ timeline, transfer: { provider: "debridge-dln" } }));
  assert.deepEqual(result.bridge, { id: "debridge-dln", name: "deBridge DLN" });
  assert.equal(result.recovery, "recoverable");
  assert.equal(result.details[1], "deBridge DLN does not refund by itself. You have to cancel the order there first.");
});

test("an unknown status stays unknown whatever else the timeline says", () => {
  for (const { reason } of ANSWERS) {
    assertUnknown(view({ timeline: { status: "unknown", reason } }), NOT_SETTLED, reason);
  }
  // A status and a reason that do not belong together, in every combination.
  for (const { status } of ANSWERS) {
    for (const { status: own, reason } of ANSWERS) {
      if (status !== own) assertUnknown(view({ timeline: { status, reason } }), NOT_SETTLED, status + " with " + reason);
    }
  }
  for (const word of ["REFUNDED", "refunded ", "", "safe", "constructor", "__proto__", "toString", 0, true, null, undefined, ["refunded"], { reason: "refunded" }]) {
    assertUnknown(view({ timeline: { reason: word } }), NOT_SETTLED, "reason " + String(word));
    assertUnknown(view({ timeline: { status: word } }), NOT_SETTLED, "status " + String(word));
    assertUnknown(view({ timeline: { status: word, reason: word } }), NOT_SETTLED, "both " + String(word));
  }
});

test("an open transfer is recoverable only from escrow that the user provably controls", () => {
  for (const escrow of ["unknown", "provider", "user", "User-Recoverable", "", true, 1, null, undefined, ["user-recoverable"]]) {
    for (const answer of ANSWERS) {
      const { recovery, details, reason } = answer;
      const result = shown(view({ escrow, timeline: answered(answer) }));
      if (recovery === "recoverable") {
        assert.equal(result.recovery, "unknown", String(escrow));
        assert.equal(result.headline, UNKNOWN_HEADLINE);
        assert.deepEqual(result.details, [REFUND_UNKNOWN, details[2], "It is not verified that you can get a refund."]);
        assert.equal(result.staleAt, NOW + 55);
      } else {
        // A refund or a delivery that was seen does not depend on who controls the escrow.
        assert.deepEqual([result.recovery, result.details], [recovery, details], reason);
      }
    }
  }
});

test("nothing is shown for escrow that Bark holds", () => {
  for (const answer of ANSWERS) {
    assert.deepEqual(view({ escrow: "bark", timeline: answered(answer) }), unavailable("bark-holds-escrow"), answer.reason);
  }
});

test("a status for a different transfer or bridge is not shown", () => {
  const about = (change: Record<string, unknown>) => ({ transfer: { ...TIMELINE.transfer, ...change } });
  for (const transferId of ["synthetic-order-2", "SYNTHETIC-ORDER-1", "synthetic-order-1 ", "", null, undefined, 1, ["synthetic-order-1"]]) {
    assert.deepEqual(view({ timeline: about({ transferId }) }), unavailable("other-transfer"), String(transferId));
  }
  for (const provider of ["debridge-dln", "Mayan Swift", "", null, undefined]) {
    assert.deepEqual(view({ timeline: about({ provider }) }), unavailable("other-transfer"), String(provider));
  }
  // The same order id at another bridge is another transfer.
  assert.deepEqual(view({ transfer: { provider: "debridge-dln" } }), unavailable("other-transfer"));
});

test("a status for a different network is not shown", () => {
  const on = (sent: unknown, received: unknown) => view({ timeline: { transfer: {
    ...TIMELINE.transfer, sent: { asset: { chain: sent } }, minimumReceived: { asset: { chain: received } },
  } } });
  assert.equal(on("solana:devnet", "eip155:84532").state, "status");
  for (const other of ["solana:testnet", "solana:mainnet", "eip155:8453", "Solana:devnet", "", null, undefined]) {
    assert.deepEqual(on(other, "eip155:84532"), unavailable("other-network"), String(other));
    assert.deepEqual(on("solana:devnet", other), unavailable("other-network"), String(other));
  }
  // The way back between the same two networks is a different transfer as well.
  assert.deepEqual(on("eip155:84532", "solana:devnet"), unavailable("other-network"));
});

test("a mainnet or an unlisted network is refused even when the timeline agrees", () => {
  const between = (sourceNetwork: unknown, destinationNetwork: unknown) => view({
    transfer: { sourceNetwork, destinationNetwork },
    timeline: { transfer: { ...TIMELINE.transfer, sent: { asset: { chain: sourceNetwork } }, minimumReceived: { asset: { chain: destinationNetwork } } } },
  });
  const listed = {
    "solana:devnet": "Solana devnet", "solana:testnet": "Solana testnet", "solana:localnet": "Solana localnet",
    "eip155:11155111": "Ethereum Sepolia", "eip155:97": "BNB Smart Chain testnet", "eip155:421614": "Arbitrum Sepolia",
    "eip155:84532": "Base Sepolia", "eip155:998": "HyperEVM testnet",
  };
  for (const [source, from] of Object.entries(listed)) {
    for (const [destination, to] of Object.entries(listed)) {
      const result = between(source, destination);
      if (source === destination) assert.deepEqual(result, unavailable("invalid-transfer"), source);
      else assert.deepEqual([shown(result).source.name, shown(result).destination.name], [from, to]);
    }
  }
  for (const network of ["solana:mainnet", "solana:mainnet-beta", "eip155:1", "eip155:56", "eip155:8453", "eip155:42161", "eip155:999",
    "devnet", "", "toString", "__proto__", null, undefined, 97, ["solana:devnet"]]) {
    assert.deepEqual(between(network, "eip155:84532"), unavailable("unsupported-network"), String(network));
    assert.deepEqual(between("solana:devnet", network), unavailable("unsupported-network"), String(network));
  }
});

test("the expected transfer must name a supported bridge and an order", () => {
  for (const provider of ["wormhole", "Mayan-Swift", "", "toString", "__proto__", null, undefined, 1, ["mayan-swift"]]) {
    const timeline = { transfer: { ...TIMELINE.transfer, provider } };
    assert.deepEqual(view({ transfer: { provider }, timeline }), unavailable("unsupported-bridge"), String(provider));
  }
  // The same bad id on both sides: agreement must not stand in for an order id.
  for (const transferId of ["", null, undefined, 1, true]) {
    const timeline = { transfer: { ...TIMELINE.transfer, transferId } };
    assert.deepEqual(view({ transfer: { transferId }, timeline }), unavailable("invalid-transfer"), String(transferId));
  }
});

test("an open status ends once its oldest reading is a full minute old", () => {
  const at = (now: number) => view({ now, timeline: { steps: steps(READ_AT, "2026-12-30T00:00:30.999Z", READ_AT, READ_AT) } });
  const oldest = NOW - 30; // The fraction is cut off, never rounded up.
  assert.deepEqual([shown(at(NOW)).observedAt, shown(at(NOW)).staleAt], [oldest, oldest + 60]);
  assert.equal(shown(at(oldest + 59)).recovery, "recoverable");
  assertUnknown(at(oldest + 60), TOO_OLD, "at the limit");
  assertUnknown(at(Number.MAX_SAFE_INTEGER), TOO_OLD, "much later");
  assert.equal(shown(at(oldest + 60)).observedAt, oldest);
});

test("each of the four readings can make a status too old", () => {
  for (const late of [0, 1, 2, 3]) {
    const times = [0, 1, 2, 3].map(index => index === late ? "2026-12-29T23:59:59Z" : READ_AT);
    for (const answer of ANSWERS) {
      const { recovery, details, lasts, reason } = answer;
      const result = view({ timeline: { ...answered(answer), steps: steps(...times) } });
      if (lasts === "for a while") assertUnknown(result, TOO_OLD, reason);
      // The age of a final outcome does not matter.
      else assert.deepEqual([shown(result).recovery, shown(result).details, shown(result).staleAt], [recovery, details, null], reason);
    }
  }
});

test("a reading without a usable time never supports a status", () => {
  const bad: readonly unknown[] = [
    undefined, null, "", "now", NOW, [READ_AT], new Date(NOW * 1000), "2026-12-30", "2026-12-30T00:00:55", "2026-12-30 00:00:55Z", "2026-12-30T00:00:55Z\n",
    " 2026-12-30T00:00:55Z", "2026-13-30T00:00:55Z", "2026-12-30T25:00:55Z", "1969-12-31T23:59:59Z", "9".repeat(100_000) + "Z",
    // More than two seconds ahead of the server clock.
    "2026-12-30T00:01:03Z", "2027-12-30T00:00:55Z",
  ];
  for (const time of bad) {
    for (const index of [0, 1, 2, 3]) {
      const timeline = { steps: steps(...[0, 1, 2, 3].map(at => at === index ? time : READ_AT)) };
      for (const [status, reason] of [["in-transit", "in-transit"], ["refunded", "refunded-final"], ["completed", "delivered-final"]]) {
        const result = view({ timeline: { ...timeline, status, reason } });
        assertUnknown(result, NO_TIME, reason + " " + String(time).slice(0, 30));
        assert.equal(shown(result).observedAt, null);
      }
    }
  }
  const [first, second, third, fourth] = steps();
  for (const wrong of [undefined, null, "steps", 4, {}, [], [first, second, third], [first, second, third, fourth, first],
    [first, second, third, null], [first, second, third, { evidence: null }], [first, second, , fourth], { length: 4 }]) {
    assertUnknown(view({ timeline: { steps: wrong } }), NO_TIME, String(wrong));
  }
});

test("a reading may be two seconds ahead and may state another time zone", () => {
  for (const [time, observedAt] of [["2026-12-30T00:01:02.999Z", NOW + 2], ["2026-12-30T05:30:55+05:30", NOW - 5], ["2026-12-29T19:00:55.123456-05:00", NOW - 5]] as const) {
    const result = shown(view({ timeline: { steps: steps(time, time, time, time) } }));
    assert.deepEqual([result.recovery, result.observedAt, result.staleAt], ["recoverable", observedAt, observedAt + 60], time);
  }
});

test("a refund that came back short, or by an unknown amount, says so", () => {
  for (const reason of ["refunded", "refunded-final"]) {
    const texts = (refundShortfall: unknown) => {
      const { headline, details, recovery } = shown(view({ timeline: { status: "refunded", reason, refundShortfall } }));
      return [recovery, headline, details.at(-1)];
    };
    assert.deepEqual(texts(0n), ["refunded", "The funds were refunded.", "The full amount came back."]);
    for (const shortfall of [1n, 2n ** 256n - 1n]) {
      assert.deepEqual(texts(shortfall), ["refunded", "Part of the funds was refunded.", "The refund is less than the amount sent."]);
    }
    for (const shortfall of [null, undefined, 0, "0", 5, -1n, Number.NaN, {}]) {
      assert.deepEqual(texts(shortfall), ["refunded", "A refund was paid.", "It is unknown whether the full amount came back."], String(shortfall));
    }
  }
});

/** A copy with a marked text in place of every string, except for the fields whose words the view compares. */
function marked(value: unknown, mark: string, key = ""): unknown {
  if (Array.isArray(value)) return value.map(entry => marked(entry, mark));
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([name, entry]) => [name, marked(entry, mark, name)]));
  }
  return typeof value === "string" && !["provider", "transferId", "chain", "reason", "observedAt"].includes(key) ? mark : value;
}

test("no text of the timeline reaches the page, and what does is plain text", () => {
  const mark = "<img src=x onerror=alert(1)>";
  for (const answer of ANSWERS) {
    const { status, reason } = answer;
    const timeline = { ...marked({ ...TIMELINE, ...answered(answer) }, mark) as object, status, note: mark, secretKey: mark };
    const result = shown(view({ timeline }));
    assert.deepEqual(result, view({ timeline: answered(answer) }), reason);
    const written = [result.bridge.name, result.source.name, result.destination.name, result.headline, ...result.details, result.notice];
    for (const text of written) assert.match(text, /^[A-Za-z ,.'-]+$/);
    // The order id is compared, and still not repeated on a partner's page.
    assert.ok(!JSON.stringify(result).includes("synthetic-order-1"));
  }
});

test("a refused reading repeats nothing of the input", () => {
  const mark = "marker-from-the-input";
  const results = [
    ...["provider", "transferId", "sourceNetwork", "destinationNetwork"].map(key => view({ transfer: { [key]: mark } })),
    ...["provider", "transferId", "sent", "minimumReceived"].map(key => view({ timeline: { transfer: { ...TIMELINE.transfer, [key]: mark } } })),
    view({ timeline: mark }), view({ now: mark }), view({ escrow: "bark", timeline: { message: mark } }),
  ];
  for (const result of results) {
    assert.deepEqual(Object.keys(result), ["state", "reason", "message"]);
    assert.equal(result.state, "unavailable");
    assert.ok(!JSON.stringify(result).includes(mark));
    assert.ok(Object.isFrozen(result));
  }
});

test("the view is frozen JSON data without any way to act", () => {
  const act = () => assert.fail("a view must never run code of the reading");
  const extras = { cancel: act, onCancel: act, href: "https://bridge.example/cancel", transaction: "AQAAAA==" };
  for (const answer of ANSWERS) {
    const result = shown(view({ timeline: { ...answered(answer), ...extras }, transfer: extras }));
    // Functions and bigints do not survive JSON, so an equal copy proves that the view holds neither.
    assert.deepEqual(JSON.parse(JSON.stringify(result)), result);
    assert.deepEqual(Object.keys(result), ["state", "bridge", "source", "destination", "recovery", "headline", "details", "observedAt", "staleAt", "notice"]);
    for (const part of [result, result.bridge, result.source, result.destination, result.details]) assert.ok(Object.isFrozen(part));
  }
});

test("frozen inputs work and are left unchanged", () => {
  const freeze = <T>(value: T): T => {
    if (value !== null && typeof value === "object") Object.values(Object.freeze(value)).forEach(freeze);
    return value;
  };
  const reading = freeze({ timeline: structuredClone(TIMELINE) as unknown as BridgeStatusTimeline, escrow: "user-recoverable" as const });
  assert.deepEqual(bridgeStatusEmbedView(reading, freeze({ ...TRANSFER }), NOW), view());
});

test("no getter is run and no inherited field is read", () => {
  const readAt = (paths: readonly string[], value: unknown): unknown => paths.reduce((part, key) => (part as Record<string, unknown>)[key], value);
  const root = { timeline: TIMELINE, escrow: "user-recoverable", ...TRANSFER };
  const paths = ["provider", "transferId", "sourceNetwork", "destinationNetwork", "escrow", "timeline", "timeline.status", "timeline.reason", "timeline.steps",
    "timeline.steps.3", "timeline.steps.3.evidence", "timeline.steps.3.evidence.observedAt", "timeline.transfer", "timeline.transfer.provider",
    "timeline.transfer.transferId", "timeline.transfer.sent", "timeline.transfer.sent.asset", "timeline.transfer.sent.asset.chain",
    "timeline.transfer.minimumReceived", "timeline.transfer.minimumReceived.asset", "timeline.transfer.minimumReceived.asset.chain"];
  for (const path of paths) {
    const parents = path.split("."), key = parents.pop() as string;
    for (const bend of ["accessor", "inherited"]) {
      const input = structuredClone(root);
      const parent = readAt(parents, input) as Record<string, unknown>;
      const value = parent[key];
      delete parent[key];
      if (bend === "accessor") Object.defineProperty(parent, key, { enumerable: true, get: () => assert.fail("getter run for " + path) });
      else Object.setPrototypeOf(parent, { [key]: value });
      const result = bridgeStatusEmbedView(input as unknown as BridgeStatusReading, input as unknown as BridgeStatusTransfer, NOW);
      assert.ok(result.state === "unavailable" || result.recovery === "unknown", bend + " " + path);
    }
  }
});

test("malformed input or an unusable clock gives a reason instead of an exception", () => {
  for (const value of [undefined, null, "timeline", 1, true, () => TIMELINE, [], {}]) {
    assert.deepEqual(bridgeStatusEmbedView({ timeline: value, escrow: "unknown" } as unknown as BridgeStatusReading, TRANSFER, NOW), unavailable("invalid-timeline"));
    assert.deepEqual(bridgeStatusEmbedView(value as BridgeStatusReading, TRANSFER, NOW), unavailable("invalid-timeline"));
    assert.deepEqual(bridgeStatusEmbedView({ timeline: TIMELINE } as unknown as BridgeStatusReading, value as unknown as BridgeStatusTransfer, NOW), unavailable("unsupported-bridge"));
  }
  for (const now of [undefined, null, String(NOW), BigInt(NOW), NOW + 0.5, -1, Number.NaN, Infinity, 2 ** 53, new Date(0)]) {
    assert.deepEqual(view({ now }), unavailable("invalid-clock"), String(now));
  }
});

test("a verified embed can show the status and its verdict stays the same", () => {
  // A 32-byte test placeholder, never a real credential.
  const policy = { secret: "bridge-view-test-secret-".padEnd(32, "x"), partners: { "token-page": { enabled: true, origins: [] } } };
  const fields = { partnerId: "token-page", mint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", theme: "dark" as const, expiresAt: NOW + 60 };
  const request = { ...fields, signature: signEmbed(fields, policy.secret) };
  assert.deepEqual(verifyEmbed(request, policy, NOW), { ok: true });
  assert.equal(shown(view()).recovery, "recoverable");
  assert.deepEqual(verifyEmbed(request, policy, NOW), { ok: true });
});

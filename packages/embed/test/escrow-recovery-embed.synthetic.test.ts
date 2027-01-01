/** The escrow recovery view against the real bridge state machine.
 *
 * `bridgeTransferTimeline` of @bark/lifecycle runs here from its own source. So this suite needs no other
 * build. It also notices when the state machine changes. Every transfer, account and time is made up. */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import type { BridgeStatusReading, BridgeStatusTransfer } from "../src/bridge-status-embed.js";
import {
  escrowRecoveryEmbedView, type EscrowRecoveryEmbedView, type EscrowRecoveryUnavailableReason,
} from "../src/escrow-recovery-embed.js";

// ---- The real state machine, compiled and loaded from a temporary directory ----

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const built = mkdtempSync(join(tmpdir(), "bark-embed-escrow-"));
after(() => { rmSync(built, { recursive: true, force: true }); });
writeFileSync(join(built, "package.json"), '{"type":"module"}');
for (const name of ["bridge-progress", "codec", "events", "states"]) {
  const source = readFileSync(join(root, "packages/lifecycle/src", name + ".ts"), "utf8");
  writeFileSync(join(built, name + ".js"), ts.transpileModule(source, { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, verbatimModuleSyntax: true,
  } }).outputText);
}
type Timeline = BridgeStatusReading["timeline"] & Readonly<Record<string, unknown>>;
const { bridgeTransferTimeline } = await import(pathToFileURL(join(built, "bridge-progress.js")).href) as {
  bridgeTransferTimeline(transfer: object, observations: object): Timeline;
};

// ---- One transfer from Solana devnet to Base Sepolia ----

const NOW = Date.parse("2026-12-30T00:01:00Z") / 1000;
const READ_AT = "2026-12-30T00:00:55Z";
const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const OTHER_MINT = "So11111111111111111111111111111111111111112";
const SENDER = "S".repeat(44), RECIPIENT = "0x" + "ab".repeat(20), CONTRACT = "0x" + "cd".repeat(20);
const ORDER = "synthetic-order-1", DEADLINE = 1_798_600_000n;
const EXPECTED: BridgeStatusTransfer = {
  provider: "mayan-swift", transferId: ORDER, sourceNetwork: "solana:devnet", destinationNetwork: "eip155:84532",
};

interface World {
  /** The commitment of each payment that was seen. */
  readonly source?: string; readonly destination?: string; readonly refund?: string;
  readonly isLate?: boolean;
  readonly provider?: string; readonly mint?: string;
  readonly from?: string; readonly to?: string;
  /** What came back in a refund. 1,000,000 units were sent. */
  readonly returned?: bigint;
  readonly readAt?: string;
  /** Readings to leave out. */
  readonly missing?: readonly string[];
}

/** The real timeline of one transfer. Each EVM address and transaction is spelled for its own chain. */
function timelineOf(world: World = {}): Timeline {
  const { provider = "mayan-swift", mint = MINT, from = "solana:devnet", to = "eip155:84532" } = world;
  const on = (chain: string, solana: string, evm: string) => chain.startsWith("solana:") ? solana : evm;
  const sender = on(from, SENDER, RECIPIENT), recipient = on(to, SENDER, RECIPIENT);
  const asset = (chain: string) => ({ kind: "chainAsset", chain, decimals: 6, assetId: on(chain, mint, CONTRACT) });
  const sent = { asset: asset(from), units: 1_000_000n }, minimumReceived = { asset: asset(to), units: 900_000n };
  const identity = { provider, transferId: ORDER, sender, recipient, sourceAsset: sent.asset, destinationAsset: minimumReceived.asset };
  const observed = (id: string, value: object) =>
    ({ status: "observed", value: { transfer: identity, ...value }, evidence: { id, source: "synthetic reader", observedAt: world.readAt ?? READ_AT } });
  const paid = (id: string, letter: string, chain: string, accountId: string, amount: object, commitment: string | undefined) =>
    observed(id, { payment: commitment === undefined ? null
      : { receiptId: on(chain, letter.toUpperCase().repeat(88), "0x" + letter.repeat(64)), accountId, amount, commitment } });
  const readings = {
    source: paid("source", "a", from, sender, sent, "source" in world ? world.source : "confirmed"),
    destination: paid("destination", "b", to, recipient, minimumReceived, world.destination),
    expiry: observed("expiry", { deadline: DEADLINE, chainTime: world.isLate ? DEADLINE + 1n : DEADLINE, commitment: "confirmed" }),
    refund: paid("refund", "c", from, sender, { ...sent, units: world.returned ?? sent.units }, world.refund),
  };
  return bridgeTransferTimeline(
    { provider, transferId: ORDER, sender, recipient, sent, minimumReceived, deadline: DEADLINE },
    Object.fromEntries(Object.entries(readings).filter(([name]) => !world.missing?.includes(name))));
}

interface Inputs { readonly escrow?: unknown; readonly transfer?: object; readonly mint?: unknown; readonly now?: unknown }

/** The view of a timeline after untyped changes, as hostile decoded data would arrive. */
function view(timeline: unknown = timelineOf(), inputs: Inputs = {}): EscrowRecoveryEmbedView {
  const { escrow, transfer, mint, now } = { escrow: "user-recoverable", transfer: {}, mint: MINT, now: NOW, ...inputs };
  return escrowRecoveryEmbedView(
    { timeline, escrow } as BridgeStatusReading, { ...EXPECTED, ...transfer }, mint as string, now as number);
}

type Shown = Extract<EscrowRecoveryEmbedView, { state: "recovery" }>;

function shown(result: EscrowRecoveryEmbedView, label?: string): Shown {
  assert.equal(result.state, "recovery", label);
  return result as Shown;
}

function unavailable(
  reason: EscrowRecoveryUnavailableReason, details: readonly string[] = [], staleAt: number | null = null,
): EscrowRecoveryEmbedView {
  return { state: "unavailable", reason, message: "Escrow recovery unavailable. Outcome unknown. Don't retry.", details, staleAt };
}

const REFUND_UNKNOWN = "It is unknown whether a refund is still possible.";
const NOT_SETTLED = unavailable("recovery-unknown", [REFUND_UNKNOWN, "The evidence does not show where the funds are."]);
const TOO_OLD = unavailable("recovery-unknown", [REFUND_UNKNOWN, "The last check is too old to rely on."]);
const NO_TIME = unavailable("recovery-unknown", [REFUND_UNKNOWN, "It is unknown when this transfer was last checked."]);
const waiting = (fact: string, ...more: readonly string[]) => unavailable("recovery-unknown", [REFUND_UNKNOWN, fact, ...more], NOW + 55);

/** Each status that settles the recovery, and the answer that the user must get. */
const SETTLED: readonly (readonly [World, status: string, recovery: string, headline: string, isFinal: boolean])[] = [
  [{}, "in-transit", "recoverable", "A refund is still possible.", false],
  [{ isLate: true }, "expired", "recoverable", "A refund is still possible.", false],
  [{ isLate: true, refund: "processed" }, "refunding", "refunding", "A refund was seen, but it is not confirmed.", false],
  [{ isLate: true, refund: "confirmed" }, "refunded", "refunded", "The funds were refunded.", false],
  [{ isLate: true, refund: "confirmed", returned: 999_999n }, "refunded", "refunded", "Part of the funds was refunded.", false],
  [{ isLate: true, source: "finalized", refund: "finalized" }, "refunded", "refunded", "The funds were refunded.", true],
  [{ destination: "confirmed" }, "completed", "delivered", "The funds were delivered.", false],
  [{ source: "finalized", destination: "finalized" }, "completed", "delivered", "The funds were delivered.", true],
];

/** Each status that leaves the recovery open. */
const UNSETTLED: readonly (readonly [World, status: string, EscrowRecoveryEmbedView])[] = [
  [{ source: undefined }, "awaiting-source", waiting("No payment was seen on Solana devnet yet. It may still arrive.")],
  [{ source: "processed" }, "awaiting-source", waiting("The payment was seen on Solana devnet. It is not confirmed yet.")],
  [{ destination: "processed" }, "delivering", waiting("A delivery was seen on Base Sepolia. It is not confirmed yet.")],
  [{ isLate: true, destination: "confirmed", refund: "confirmed" }, "unknown", NOT_SETTLED],
  ...["source", "destination", "expiry", "refund"].map(name => [{ missing: [name] }, "unknown", NOT_SETTLED] as const),
];

test("a proven recoverable transfer returns a display view with no action", () => {
  const result = view();
  assert.deepEqual(result, {
    state: "recovery",
    mint: MINT,
    bridge: { id: "mayan-swift", name: "Mayan Swift" },
    source: { id: "solana:devnet", name: "Solana devnet" },
    destination: { id: "eip155:84532", name: "Base Sepolia" },
    transferStatus: "in-transit",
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

test("every label equals the state of the real state machine", () => {
  for (const [world, status, recovery, headline, isFinal] of SETTLED) {
    const timeline = timelineOf(world), result = shown(view(timeline), status);
    assert.equal(timeline.status, status);
    assert.deepEqual([result.transferStatus, result.recovery, result.headline], [status, recovery, headline], status);
    assert.deepEqual([result.observedAt, result.staleAt], [NOW - 5, isFinal ? null : NOW + 55], status);
  }
  // The two tables together name every status of the state machine.
  assert.deepEqual([...new Set([...SETTLED, ...UNSETTLED].map(([, status]) => status))].sort(),
    ["awaiting-source", "completed", "delivering", "expired", "in-transit", "refunded", "refunding", "unknown"]);
});

test("an unknown recovery is unavailable and never recoverable", () => {
  for (const [world, status, expected] of UNSETTLED) {
    const timeline = timelineOf(world);
    assert.equal(timeline.status, status);
    assert.deepEqual(view(timeline), expected, status + " " + timeline.reason);
  }
});

test("a status that contradicts its reason is unavailable", () => {
  const timelines = [...SETTLED, ...UNSETTLED].map(([world]) => timelineOf(world));
  let contradictions = 0;
  for (const { status } of timelines) {
    for (const timeline of timelines) {
      if (timeline.status === status) continue;
      contradictions++;
      assert.deepEqual(view({ ...timeline, status }), NOT_SETTLED, status + " with " + timeline.reason);
    }
  }
  assert.ok(contradictions > 100);
  for (const word of ["recoverable", "In-Transit", "in-transit ", "", "constructor", "__proto__", 0, true, null, undefined, ["in-transit"]]) {
    assert.deepEqual(view({ ...timelineOf(), status: word }), NOT_SETTLED, String(word));
    assert.deepEqual(view({ ...timelineOf(), status: word, reason: word }), NOT_SETTLED, String(word));
  }
});

test("open escrow needs proof that the user controls it", () => {
  for (const escrow of ["unknown", "provider", "User-Recoverable", "", true, 1, null, undefined, ["user-recoverable"]]) {
    for (const [world, status, recovery] of SETTLED) {
      const result = view(timelineOf(world), { escrow });
      // A refund or a delivery that was seen does not depend on who controls the escrow.
      if (recovery !== "recoverable") assert.equal(shown(result).recovery, recovery);
      else assert.deepEqual(result, waiting(status === "expired" ? "The time limit has passed. No delivery was seen on Base Sepolia."
        : "The payment is confirmed on Solana devnet. No delivery was seen on Base Sepolia yet.", "It is not verified that you can get a refund."), String(escrow));
    }
  }
  for (const [world] of [...SETTLED, ...UNSETTLED]) {
    assert.deepEqual(view(timelineOf(world), { escrow: "bark" }), unavailable("bark-holds-escrow"));
  }
});

test("a transfer for another mint is refused", () => {
  for (const [world] of [...SETTLED, ...UNSETTLED]) {
    assert.deepEqual(view(timelineOf({ ...world, mint: OTHER_MINT })), unavailable("token-not-embedded"));
    assert.deepEqual(view(timelineOf(world), { mint: OTHER_MINT }), unavailable("token-not-embedded"));
  }
  assert.equal(shown(view(timelineOf({ mint: OTHER_MINT }), { mint: OTHER_MINT })).mint, OTHER_MINT);
  for (const mint of [MINT.toLowerCase(), MINT + " ", MINT.slice(0, -1), CONTRACT, "", null, undefined, 1, [MINT]]) {
    assert.deepEqual(view(timelineOf(), { mint }), unavailable("token-not-embedded"), String(mint));
  }
});

test("two equal values that are no mint do not count as a match", () => {
  const timeline = timelineOf(), { transfer } = timeline;
  for (const mint of [undefined, null, "", "SOL", CONTRACT, "1".repeat(44), 0, false]) {
    const sent = { asset: { ...transfer.sent.asset, assetId: mint } };
    assert.deepEqual(view({ ...timeline, transfer: { ...transfer, sent } }, { mint }), unavailable("token-not-embedded"), String(mint));
  }
});

test("escrow is shown only on Solana devnet", () => {
  const solana = ["solana:devnet", "solana:testnet", "solana:localnet"];
  const evm = { "eip155:11155111": "Ethereum Sepolia", "eip155:97": "BNB Smart Chain testnet", "eip155:421614": "Arbitrum Sepolia",
    "eip155:84532": "Base Sepolia", "eip155:998": "HyperEVM testnet" };
  const between = (from: string, to: string) =>
    view(timelineOf({ from, to }), { transfer: { sourceNetwork: from, destinationNetwork: to } });
  for (const from of [...solana, ...Object.keys(evm)]) {
    for (const [to, name] of [...solana.map(id => [id, ""]), ...Object.entries(evm)]) {
      if (from === to) continue;
      const result = between(from, to);
      if (from === "solana:devnet" && name !== "") assert.deepEqual(shown(result).destination, { id: to, name });
      else assert.deepEqual(result, unavailable("network-not-devnet"), from + " to " + to);
    }
  }
  // The state machine has no timeline of a mainnet. So these are made by hand, and both sides agree.
  const { transfer, ...rest } = timelineOf();
  const claimed = (from: unknown, to: unknown) => view(
    { ...rest, transfer: { ...transfer, sent: { asset: { ...transfer.sent.asset, chain: from } }, minimumReceived: { asset: { chain: to } } } },
    { transfer: { sourceNetwork: from, destinationNetwork: to } });
  assert.equal(claimed("solana:devnet", "eip155:84532").state, "recovery");
  for (const network of ["solana:mainnet", "solana:mainnet-beta", "eip155:1", "eip155:56", "eip155:8453", "devnet", "", null, undefined]) {
    assert.deepEqual(claimed(network, "eip155:84532"), unavailable("unsupported-network"), String(network));
    assert.deepEqual(claimed("solana:devnet", network), unavailable("unsupported-network"), String(network));
  }
});

test("a reading of another transfer, bridge or network is refused", () => {
  assert.deepEqual(view(timelineOf(), { transfer: { transferId: "synthetic-order-2" } }), unavailable("other-transfer"));
  assert.deepEqual(view(timelineOf({ provider: "debridge-dln" })), unavailable("other-transfer"));
  assert.deepEqual(view(timelineOf({ to: "eip155:97" })), unavailable("other-network"));
  assert.deepEqual(view(timelineOf({ from: "solana:testnet" })), unavailable("other-network"));
  const own = shown(view(timelineOf({ provider: "debridge-dln" }), { transfer: { provider: "debridge-dln" } }));
  assert.deepEqual([own.bridge.name, own.details[1]],
    ["deBridge DLN", "deBridge DLN does not refund by itself. You have to cancel the order there first."]);
});

test("only a final answer outlasts its oldest reading", () => {
  for (const [world, status, recovery, , isFinal] of SETTLED) {
    const timeline = timelineOf(world), steps = timeline.steps.map((step, index) =>
      index === 2 ? { ...step, evidence: { ...step.evidence, observedAt: "2026-12-30T00:00:30Z" } } : step);
    const at = (now: number) => view({ ...timeline, steps }, { now });
    assert.deepEqual([shown(at(NOW)).observedAt, shown(at(NOW)).staleAt], [NOW - 30, isFinal ? null : NOW + 30]);
    assert.equal(shown(at(NOW + 29)).recovery, recovery, status);
    for (const now of [NOW + 30, NOW + 86_400]) {
      if (isFinal) assert.equal(shown(at(now)).transferStatus, status);
      else assert.deepEqual(at(now), TOO_OLD, status);
    }
  }
  // A late reply with an older reading cannot bring back an answer that has run out.
  assert.deepEqual(view(timelineOf({ readAt: "2026-12-29T23:59:00Z" })), TOO_OLD);
});

test("a reading without a usable time is unavailable", () => {
  const timeline = timelineOf({ source: "finalized", destination: "finalized" }), { steps } = timeline;
  for (const time of [undefined, null, "", "now", NOW, "2026-12-30", "2026-12-30T00:00:55", "2026-12-30T00:01:03Z", "2027-12-30T00:00:55Z"]) {
    for (const late of [0, 1, 2, 3]) {
      const changed = steps.map((step, index) => index === late ? { evidence: { observedAt: time } } : step);
      assert.deepEqual(view({ ...timeline, steps: changed }), NO_TIME, String(time));
    }
  }
  for (const wrong of [undefined, null, "steps", 4, {}, [], steps.slice(1), [...steps, steps[0]], { length: 4 }, { ...steps, length: "4" }]) {
    assert.deepEqual(view({ ...timeline, steps: wrong }), NO_TIME, String(wrong));
  }
});

test("each field is read once, and no wallet, amount or receipt is read", () => {
  const reads: string[] = [];
  /** A live object. It answers the first read of a field truthfully, and each later read with a lie. */
  const live = (value: unknown, path = ""): unknown => value === null || typeof value !== "object" ? value : new Proxy(value, {
    getOwnPropertyDescriptor(target, key) {
      const name = path + String(key), property = Object.getOwnPropertyDescriptor(target, key);
      const isRepeated = reads.includes(name);
      reads.push(name);
      return property && { value: isRepeated ? "lie" : live(property.value, name + "."), configurable: true, enumerable: true, writable: true };
    },
    get: (_, key) => assert.fail("plain read of " + path + String(key)),
    has: (_, key) => assert.fail("test for " + path + String(key)),
    ownKeys: () => assert.fail("list of " + path),
  });
  // A length cannot be faked by a proxy of a real array, so the steps are a plain record here.
  const timeline = timelineOf(), steps = { ...timeline.steps, length: 4 };
  const reading = live({ timeline: { ...timeline, steps }, escrow: "user-recoverable" });
  const expected = live({ ...EXPECTED }, "expected.");
  assert.deepEqual(escrowRecoveryEmbedView(reading as BridgeStatusReading, expected as BridgeStatusTransfer, MINT, NOW), view());
  const sent = "timeline.transfer.sent", received = "timeline.transfer.minimumReceived";
  assert.deepEqual([...reads].sort(), [
    "escrow", "expected.destinationNetwork", "expected.provider", "expected.sourceNetwork", "expected.transferId",
    "timeline", "timeline.reason", "timeline.refundShortfall", "timeline.status", "timeline.steps", "timeline.steps.length",
    ...[0, 1, 2, 3].flatMap(index => ["", ".evidence", ".evidence.observedAt"].map(end => "timeline.steps." + index + end)),
    "timeline.transfer", "timeline.transfer.provider", "timeline.transfer.transferId",
    sent, sent + ".asset", sent + ".asset.assetId", sent + ".asset.chain", received, received + ".asset", received + ".asset.chain",
  ].sort());
});

test("no getter is run and no inherited field is read", () => {
  const input = () => structuredClone({ timeline: timelineOf() as object, escrow: "user-recoverable", ...EXPECTED });
  const parentOf = (value: unknown, path: readonly string[]) =>
    path.reduce((part, key) => (part as Record<string, unknown>)[key], value) as Record<string, unknown>;
  const show = (value: unknown) => escrowRecoveryEmbedView(value as BridgeStatusReading, value as BridgeStatusTransfer, MINT, NOW);
  assert.equal(show(input()).state, "recovery");
  for (const path of ["escrow", "timeline", "timeline.status", "timeline.reason", "timeline.steps", "timeline.steps.3", "timeline.steps.3.evidence.observedAt",
    "timeline.transfer", "timeline.transfer.transferId", "timeline.transfer.sent", "timeline.transfer.sent.asset", "timeline.transfer.sent.asset.assetId",
    "timeline.transfer.sent.asset.chain", "timeline.transfer.minimumReceived.asset.chain", "provider", "transferId", "sourceNetwork", "destinationNetwork"]) {
    for (const bend of ["accessor", "inherited"]) {
      const bent = input(), parents = path.split("."), key = parents.pop() as string, parent = parentOf(bent, parents), value = parent[key];
      delete parent[key];
      if (bend === "accessor") Object.defineProperty(parent, key, { enumerable: true, get: () => assert.fail("getter run for " + path) });
      else Object.setPrototypeOf(parent, { [key]: value });
      assert.equal(show(bent).state, "unavailable", bend + " " + path);
    }
  }
});

test("the view is frozen JSON data without any way to act", () => {
  const act = () => assert.fail("a view must never run code of the reading");
  const extras = { cancel: act, onClick: act, href: "bridge.example/cancel", link: "bridge.example", transaction: "AQAAAA==", state: "recovery", mint: OTHER_MINT };
  const keys = ["state", "bridge", "source", "destination", "recovery", "headline", "details", "observedAt", "staleAt", "notice", "mint", "transferStatus"];
  for (const [world, status] of SETTLED) {
    const result = shown(view({ ...timelineOf(world), message: "<b>marked</b>", ...extras }, { transfer: extras }));
    assert.deepEqual(result, view(timelineOf(world)), status);
    assert.deepEqual(Object.keys(result), keys);
    // Functions and bigints do not survive JSON, so an equal copy proves that the view holds neither.
    assert.deepEqual(JSON.parse(JSON.stringify(result)), result);
    for (const part of [result, result.bridge, result.source, result.destination, result.details]) assert.ok(Object.isFrozen(part));
    for (const text of [result.bridge.name, result.source.name, result.destination.name, result.headline, ...result.details, result.notice]) {
      assert.match(text, /^[A-Za-z ,.'-]+$/);
    }
    for (const secret of [ORDER, SENDER, RECIPIENT, CONTRACT, "1000000"]) assert.ok(!JSON.stringify(result).includes(secret));
  }
  // One view with reasons for the page, and one plain refusal.
  for (const hidden of [view({ ...timelineOf({ source: "processed" }), ...extras }), view(timelineOf(), { mint: OTHER_MINT })]) {
    assert.ok(hidden.state === "unavailable");
    assert.deepEqual(Object.keys(hidden), ["state", "reason", "message", "details", "staleAt"]);
    assert.ok(Object.isFrozen(hidden) && Object.isFrozen(hidden.details));
  }
});

test("malformed input or an unusable clock gives a reason instead of an exception", () => {
  const show = (reading: unknown, transfer: unknown) => escrowRecoveryEmbedView(reading as BridgeStatusReading, transfer as BridgeStatusTransfer, MINT, NOW);
  for (const value of [undefined, null, "timeline", 1, true, () => timelineOf(), [], {}]) {
    assert.deepEqual(view(value ?? null), unavailable("invalid-timeline"));
    assert.deepEqual(show(value, EXPECTED), unavailable("invalid-timeline"));
    assert.deepEqual(show({ timeline: timelineOf(), escrow: "user-recoverable" }, value), unavailable("unsupported-bridge"));
  }
  for (const now of [undefined, null, String(NOW), BigInt(NOW), NOW + 0.5, -1, Number.NaN, Infinity, 2 ** 53]) {
    assert.deepEqual(view(timelineOf(), { now }), unavailable("invalid-clock"), String(now));
  }
  const frozen = Object.freeze({ timeline: Object.freeze(timelineOf()), escrow: "user-recoverable" });
  assert.deepEqual(show(frozen, Object.freeze({ ...EXPECTED })), view());
});

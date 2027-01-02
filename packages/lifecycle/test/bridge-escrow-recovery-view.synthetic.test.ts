import assert from "node:assert/strict";
import test from "node:test";
import { bridgeEscrowRecoveryView } from "../src/bridge-escrow-recovery-view.js";
import type { BridgeEscrowRecoveryRequest } from "../src/bridge-escrow-recovery-view.js";
import { bridgeTransferTimeline } from "../src/bridge-progress.js";
import type {
  BridgeCommitment, BridgePayment, BridgeTransfer, BridgeTransferIdentity,
} from "../src/bridge-progress.js";

const NOW = Date.parse("2026-12-30T00:00:00Z");
const SECOND = BigInt(NOW / 1000);
const ORDER: BridgeTransfer = {
  provider: "mayan-swift", transferId: "synthetic-order", deadline: SECOND - 10n,
  sender: "S".repeat(44), recipient: "0x" + "ab".repeat(20),
  sent: {
    asset: { kind: "chainAsset", chain: "solana:devnet", assetId: "M".repeat(44), decimals: 6 },
    units: 2n ** 53n + 1n,
  },
  minimumReceived: {
    asset: { kind: "chainAsset", chain: "eip155:998", assetId: "0x" + "cd".repeat(20), decimals: 18 },
    units: 10n ** 24n,
  },
};

function seen<T>(id: string, value: T, ms = NOW) {
  return {
    status: "observed" as const, value,
    evidence: { id: "synthetic-" + id, source: "synthetic reader", observedAt: new Date(ms).toISOString() },
  };
}

type Position = "user-recoverable" | "pending" | "released" | "unknown" | "bark";

function snapshot(order = ORDER, state: Position = "user-recoverable") {
  const { provider, transferId, sender, recipient, sent, minimumReceived, deadline } = order;
  const transfer: BridgeTransferIdentity = {
    provider, transferId, sender, recipient, sourceAsset: sent.asset, destinationAsset: minimumReceived.asset,
  };
  const paid: BridgePayment = { receiptId: "P".repeat(88), accountId: sender, amount: sent, commitment: "finalized" };
  const observations = {
    source: seen("source", { transfer, payment: paid }),
    destination: seen("destination", { transfer, payment: null as BridgePayment | null }),
    expiry: seen("expiry", { transfer, deadline, chainTime: SECOND, commitment: "finalized" as BridgeCommitment }),
    refund: seen("refund", { transfer, payment: null as BridgePayment | null }),
  };
  const facts = { transfer: order, recipient: "user", commitment: "finalized" } as const;
  const escrow = seen("escrow", state === "user-recoverable"
    ? { ...facts, state, returnTo: sender, balance: sent } as const
    : { ...facts, state } as const);
  return { provider, transferId, synthetic: true, observations, escrow } as const;
}

const DELIVERY: BridgePayment = {
  receiptId: "0x" + "de".repeat(32), accountId: ORDER.recipient, amount: ORDER.minimumReceived, commitment: "finalized",
};
const REFUND: BridgePayment = {
  receiptId: "R".repeat(88), accountId: ORDER.sender, amount: ORDER.sent, commitment: "finalized",
};

function settled(step: "destination" | "refund", commitment: BridgeCommitment = "finalized") {
  const row = snapshot(ORDER, "released");
  row.observations[step].value.payment = { ...(step === "destination" ? DELIVERY : REFUND), commitment };
  return row;
}

function view(records: unknown, transfer = ORDER, atMs = NOW) {
  return bridgeEscrowRecoveryView({ transfer, records, atMs } as BridgeEscrowRecoveryRequest);
}

function unknown(records: unknown, transfer = ORDER, atMs = NOW) {
  const result = view(records, transfer, atMs);
  assert.equal(result.recovery, "unknown");
  assert.equal(result.status, "unknown");
  assert.equal(result.staleAtMs, null);
}

test("synthetic: finalized user escrow after expiry is recoverable", () => {
  const row = snapshot();
  const result = bridgeEscrowRecoveryView({ transfer: ORDER, records: [row], atMs: NOW });
  assert.deepEqual(result, {
    status: "expired", recovery: "recoverable", reason: "user-escrow-proven",
    staleAtMs: NOW + 60_000, synthetic: true,
  });
  assert.ok(Object.isFrozen(result));
  assert.deepEqual(view([row, structuredClone(row)]), result);
  assert.equal(result.status, bridgeTransferTimeline(ORDER, row.observations).status);
});

test("synthetic: delivery and refund close recovery", () => {
  for (const step of ["destination", "refund"] as const) {
    const closed = step === "destination" ? "completed" : "refunded";
    for (const level of ["processed", "confirmed", "finalized"] as const) {
      const row = settled(step, level);
      const result = view([row]);
      assert.equal(result.recovery, level === "finalized" ? "none" : "wait");
      assert.equal(result.status, level === "processed" ? (step === "destination" ? "delivering" : "refunding") : closed);
      assert.equal(result.status, bridgeTransferTimeline(ORDER, row.observations).status);
      unknown([{ ...row, escrow: snapshot().escrow }]);
    }
  }
});

test("synthetic: delivery can precede the solver's escrow claim", () => {
  const dln: BridgeTransfer = { ...ORDER, provider: "debridge-dln", deadline: null };
  for (const order of [ORDER, dln]) {
    for (const commitment of ["confirmed", "finalized"] as const) {
      const row = snapshot(order, "pending");
      row.observations.destination.value.payment = { ...DELIVERY, commitment };
      const final = commitment === "finalized";
      assert.deepEqual(view([row], order), {
        status: "completed", recovery: final ? "none" : "wait", reason: final ? "settled" : "pending",
        staleAtMs: NOW + 60_000, synthetic: true,
      });
      row.observations.destination.value.payment = null;
      row.observations.refund.value.payment = { ...REFUND, commitment };
      unknown([row], order);
    }
  }
});

test("synthetic: Swift refund and release must both follow expiry", () => {
  const firstRefundMs = NOW - 9_000;
  for (const level of ["processed", "confirmed", "finalized"] as const) {
    const row = settled("refund", level);
    for (const reading of [row.observations.refund, row.escrow]) {
      reading.evidence.observedAt = new Date(firstRefundMs - 1).toISOString();
      unknown([row]);
      reading.evidence.observedAt = new Date(firstRefundMs).toISOString();
      const result = view([row]);
      assert.equal(result.status, level === "processed" ? "refunding" : "refunded");
      assert.equal(result.recovery, level === "finalized" ? "none" : "wait");
    }
  }
});

test("synthetic: inconsistent payments and escrow are unknown", () => {
  const both = settled("destination");
  both.observations.refund.value.payment = REFUND;
  unknown([both]);
  const row = snapshot();
  const { source } = row.observations;
  source.value.payment = { ...source.value.payment, amount: { ...ORDER.sent, units: ORDER.sent.units - 1n } };
  unknown([row]);
  unknown([snapshot(ORDER, "released")]);
  const absent = snapshot();
  unknown([{ ...absent, observations: {
    ...absent.observations, source: seen("source", { transfer: absent.observations.source.value.transfer, payment: null }),
  } }]);
});

test("synthetic: another transfer cannot supply or suppress proof", () => {
  const own = snapshot();
  const expected = view([own]);
  assert.equal(expected.recovery, "recoverable");
  for (const other of [
    snapshot({ ...ORDER, transferId: "synthetic-order-2" }),
    snapshot({ ...ORDER, provider: "debridge-dln", deadline: null }),
  ]) {
    unknown([other]);
    assert.deepEqual(view([other, own, other]), expected);
    assert.deepEqual(view([own, { ...other, observations: null, escrow: null }]), expected);
    unknown([{ ...own, escrow: other.escrow }]);
    for (const step of ["source", "destination", "expiry", "refund"] as const) {
      unknown([{ ...own, observations: { ...own.observations, [step]: other.observations[step] } }]);
    }
  }
});

test("synthetic: same order key still needs exact terms and refund rights", () => {
  const row = snapshot();
  const proof = row.escrow.value;
  for (const change of [
    { sender: "N".repeat(44) }, { recipient: "0x" + "ef".repeat(20) }, { deadline: SECOND - 1n },
    { sent: { ...ORDER.sent, units: ORDER.sent.units - 1n } },
    { minimumReceived: { ...ORDER.minimumReceived, units: ORDER.minimumReceived.units + 1n } },
    { sent: { ...ORDER.sent, asset: { ...ORDER.sent.asset, chain: "solana:localnet" } } },
  ]) {
    unknown([{ ...row, escrow: seen("escrow", { ...proof, transfer: { ...ORDER, ...change } }) }]);
  }
  for (const change of [
    { returnTo: "N".repeat(44) }, { returnTo: undefined }, { balance: null },
    { balance: { ...ORDER.sent, units: ORDER.sent.units - 1n } },
    { balance: { ...ORDER.sent, units: Number(ORDER.sent.units) } },
    { balance: { ...ORDER.sent, asset: { ...ORDER.sent.asset, assetId: "T".repeat(44) } } },
    { balance: { ...ORDER.sent, asset: { ...ORDER.sent.asset, decimals: 7 } } },
    { recipient: "bark" }, { recipient: "unknown" }, { commitment: "confirmed" }, { commitment: "processed" },
    { state: "validator-dependent" }, { requiresValidator: true },
  ]) {
    unknown([{ ...row, escrow: seen("escrow", { ...proof, ...change }) }]);
  }
  unknown([snapshot(ORDER, "bark")]);
  unknown([snapshot(ORDER, "unknown")]);
  assert.equal(view([snapshot(ORDER, "pending")]).recovery, "wait");
});

test("synthetic: only EVM escrow addresses ignore hex case", () => {
  const order = {
    ...ORDER, sender: ORDER.recipient, recipient: ORDER.sender,
    sent: ORDER.minimumReceived, minimumReceived: ORDER.sent,
  };
  const row = snapshot(order);
  const source = row.observations.source.value;
  source.payment = { ...source.payment, receiptId: DELIVERY.receiptId };
  const balance = (assetId: string) => ({ ...order.sent, asset: { ...order.sent.asset, assetId } });
  const check = (change: object) => view([{
    ...row, escrow: seen("escrow", { ...row.escrow.value, ...change }),
  }], order);
  assert.equal(check({ balance: balance("0x" + "Cd".repeat(20)) }).recovery, "recoverable");
  assert.equal(check({ returnTo: "0x" + "aB".repeat(20) }).recovery, "recoverable");
  assert.equal(check({ balance: balance(order.sender) }).status, "unknown");
  assert.equal(check({ returnTo: order.sent.asset.assetId }).status, "unknown");

  const solana = snapshot();
  for (const change of [
    { returnTo: ORDER.sender.toLowerCase() },
    { balance: { ...ORDER.sent, asset: { ...ORDER.sent.asset, assetId: ORDER.sent.asset.assetId.toLowerCase() } } },
  ]) {
    unknown([{ ...solana, escrow: seen("escrow", { ...solana.escrow.value, ...change }) }]);
  }
});

test("synthetic: equivalent EVM escrow proofs agree in either order", () => {
  const order = {
    ...ORDER, transferId: "0x" + "ef".repeat(32), sender: ORDER.recipient, recipient: ORDER.sender,
    sent: ORDER.minimumReceived, minimumReceived: ORDER.sent,
  };
  const row = snapshot(order);
  const source = row.observations.source.value;
  source.payment = { ...source.payment, receiptId: DELIVERY.receiptId };
  const expected = view([row], order);
  assert.equal(expected.recovery, "recoverable");
  const sender = "0x" + "aB".repeat(20);
  const sent = { ...order.sent, asset: { ...order.sent.asset, assetId: "0x" + "Cd".repeat(20) } };
  const mixed = snapshot({ ...order, sender, sent });
  mixed.observations.source.value.payment = { ...source.payment, accountId: sender, amount: sent };
  for (const replay of [
    { ...row, escrow: seen("escrow", { ...row.escrow.value, returnTo: sender }) }, mixed,
  ]) {
    assert.deepEqual(view([replay], order), expected);
    assert.deepEqual(view([row, replay], order), expected);
    assert.deepEqual(view([replay, row], order), expected);
  }
  const wrong = { ...row, escrow: seen("escrow", { ...row.escrow.value, returnTo: order.sent.asset.assetId }) };
  unknown([row, wrong], order);
  unknown([wrong, row], order);
  const other = { ...order, transferId: "0x" + "Ef".repeat(32) };
  unknown([row, { ...row, escrow: snapshot(other).escrow }], order);
  assert.deepEqual(view([row, snapshot(other)], order), expected);
});

test("synthetic: delivery replay folds only EVM addresses and receipts", () => {
  const row = settled("destination");
  const expected = view([row]);
  assert.equal(expected.status, "completed");
  assert.equal(expected.recovery, "none");
  for (const change of [{ accountId: "0x" + "aB".repeat(20) }, { receiptId: "0x" + "De".repeat(32) }]) {
    const replay = settled("destination");
    replay.observations.destination.value.payment = { ...DELIVERY, ...change };
    assert.deepEqual(view([row, replay]), expected);
    assert.deepEqual(view([replay, row]), expected);
  }
  const receipt = settled("destination");
  receipt.observations.destination.value.payment = { ...DELIVERY, receiptId: "0x" + "df".repeat(32) };
  const solana = settled("destination");
  const source = solana.observations.source.value;
  source.payment = { ...source.payment, receiptId: source.payment.receiptId.toLowerCase() };
  for (const different of [receipt, solana]) {
    unknown([row, different]);
    unknown([different, row]);
  }
  const reference = settled("destination");
  row.escrow.evidence.id = ORDER.recipient;
  reference.escrow.evidence.id = "0x" + "aB".repeat(20);
  unknown([row, reference]);
  unknown([reference, row]);
});

test("synthetic: payment finality and the inclusive Swift deadline", () => {
  const open = { ...ORDER, deadline: SECOND };
  const limit = view([snapshot(open)], open);
  assert.equal(limit.status, "in-transit");
  assert.equal(limit.recovery, "wait");
  const expired = { ...ORDER, deadline: SECOND - 1n };
  assert.equal(view([snapshot(expired)], expired).recovery, "recoverable");
  const row = snapshot();
  row.observations.expiry.value.commitment = "processed";
  assert.equal(view([row]).recovery, "wait");
  row.observations.expiry.value.commitment = "finalized";
  const source = row.observations.source.value;
  for (const level of ["processed", "confirmed"] as const) {
    source.payment = { ...source.payment, commitment: level };
    const result = view([row]);
    assert.equal(result.status, level === "processed" ? "awaiting-source" : "expired");
    assert.equal(result.recovery, "wait");
  }
  row.observations.expiry.value.chainTime = SECOND + 1n;
  unknown([row]);
});

test("synthetic: DLN requires proof without an expiry", () => {
  const order: BridgeTransfer = { ...ORDER, provider: "debridge-dln", deadline: null };
  const result = view([snapshot(order)], order);
  assert.equal(result.status, "in-transit");
  assert.equal(result.recovery, "recoverable");
  assert.equal(view([snapshot(order, "pending")], order).recovery, "wait");
  unknown([snapshot(order, "unknown")], order);
  for (const invalid of [{ ...ORDER, deadline: null }, { ...order, deadline: SECOND - 10n }]) {
    unknown([snapshot(invalid)], invalid);
  }
});

test("synthetic: every reading must be fresh and post-deadline", () => {
  const row = snapshot();
  const time = (ms: number) => new Date(ms).toISOString();
  for (const step of ["source", "destination", "expiry", "refund", "escrow"] as const) {
    for (const date of [time(NOW - 60_000), time(NOW - 9_001), time(NOW + 1), "2026-02-29T00:00:00Z"]) {
      const current = structuredClone(row);
      const reading = step === "escrow" ? current.escrow : current.observations[step];
      reading.evidence.observedAt = date;
      unknown([current]);
    }
  }
  const earlier = snapshot();
  earlier.observations.destination.evidence.observedAt = time(NOW - 9_000);
  assert.equal(view([earlier]).staleAtMs, NOW + 51_000);
  assert.equal(view([earlier], ORDER, NOW + 50_999).recovery, "recoverable");
  assert.equal(view([earlier], ORDER, NOW + 51_000).reason, "stale");
  unknown([settled("destination")], ORDER, NOW + 60_000);
  const lagging = { ...ORDER, deadline: SECOND - 100n };
  const oldBlock = snapshot(lagging);
  oldBlock.observations.expiry.value.chainTime = SECOND - 59n;
  assert.equal(view([oldBlock], lagging).staleAtMs, NOW + 1000);
  oldBlock.observations.expiry.value.chainTime = SECOND - 60n;
  unknown([oldBlock], lagging);
  for (const bad of [NaN, Infinity, NOW + 0.1, -1, 0, 2 ** 53]) {
    assert.deepEqual(view([row], ORDER, bad), {
      status: "unknown", recovery: "unknown", reason: "invalid", staleAtMs: null, synthetic: true,
    });
    assert.equal(view([{ ...row, transferId: "synthetic-other" }], ORDER, bad).synthetic, false);
  }
});

test("synthetic: absent, unknown and failed reads stay distinct", () => {
  const row = snapshot();
  unknown([]);
  unknown([{ ...row, observations: null }]);
  for (const step of ["source", "destination", "expiry", "refund", "escrow"] as const) {
    for (const [problem, reading] of [
      ["missing", null], ["unknown", { status: "unknown" }],
      ["unavailable", { status: "unavailable", reason: "synthetic outage" }],
    ] as const) {
      const partial = step === "escrow" ? { ...row, escrow: reading }
        : { ...row, observations: { ...row.observations, [step]: reading } };
      unknown([partial]);
      assert.equal(view([partial]).reason, problem);
    }
  }
});

test("synthetic: replay never combines snapshots or revives evicted evidence", () => {
  const row = snapshot();
  for (const change of [
    settled("destination"), settled("refund"), { ...row, escrow: null }, { ...row, observations: null },
    { ...row, escrow: { status: "unavailable", reason: "synthetic outage" } },
    { ...row, synthetic: undefined },
  ]) {
    const replay = structuredClone([row, change]);
    unknown(replay);
    unknown(replay.reverse());
  }
  assert.equal(view([row]).recovery, "recoverable");
  assert.equal(view([]).reason, "missing");
  unknown([row], ORDER, NOW + 60_000);
});

test("synthetic: matching markers survive conflicts in every order", () => {
  const marked = snapshot();
  const { synthetic: _, ...plain } = marked;
  const conflict = { ...plain, escrow: null };
  const other = { ...marked, transferId: "synthetic-other" };
  for (const [first, second] of [[plain, conflict], [conflict, plain]]) {
    for (const records of [[first, second, marked], [first, marked, second], [marked, first, second]]) {
      assert.deepEqual(view(records), {
        status: "unknown", recovery: "unknown", reason: "conflicting", staleAtMs: null, synthetic: true,
      });
    }
    assert.equal(view([first, second, other]).synthetic, false);
  }
  assert.equal(view([other, plain]).synthetic, false);
});

test("synthetic: matching markers survive malformed records", () => {
  const marked = snapshot();
  const expected = { status: "unknown", recovery: "unknown", reason: "invalid", staleAtMs: null, synthetic: true };
  for (const bad of [null, {}, { ...marked, synthetic: false }]) {
    assert.deepEqual(view([marked, bad]), expected);
    assert.deepEqual(view([bad, marked]), expected);
  }
  assert.deepEqual(view([{ ...marked, extra: true }]), expected);
  assert.equal(view([null, { ...marked, transferId: "synthetic-other" }]).synthetic, false);
});

test("synthetic: only devnet, localnet and HyperEVM testnet", () => {
  for (const chain of ["solana:localnet", "solana:testnet", "solana:mainnet", "eip155:1"] as const) {
    const sent = { ...ORDER.sent, asset: { ...ORDER.sent.asset, chain } };
    const order = { ...ORDER, sent } as BridgeTransfer;
    if (chain === "solana:localnet") assert.equal(view([snapshot(order)], order).recovery, "recoverable");
    else unknown([snapshot(order)], order);
  }
  const outside = { ...ORDER, minimumReceived: {
    ...ORDER.minimumReceived, asset: { ...ORDER.minimumReceived.asset, chain: "eip155:84532" as const },
  } };
  unknown([snapshot(outside)], outside);
});

test("synthetic: hostile arrays cannot conceal a competing snapshot", () => {
  const row = snapshot();
  const both = [row, settled("destination")];
  let calls = 0;
  const proxy = new Proxy(both, {
    ownKeys() {
      calls++;
      return ["0", "length"];
    },
    getOwnPropertyDescriptor(target, key) {
      calls++;
      const field = Reflect.getOwnPropertyDescriptor(target, key);
      return key === "length" ? { ...field, value: 1 } : field;
    },
    get(target, key) {
      calls++;
      return key === "length" ? 1 : Reflect.get(target, key);
    },
  });
  unknown(proxy);
  const deceptive = both.slice();
  Object.defineProperty(deceptive, Symbol.iterator, { value() { calls++; return [row].values(); } });
  const invalid = { status: "unknown", recovery: "unknown", reason: "invalid", staleAtMs: null, synthetic: true };
  assert.deepEqual(view(deceptive), invalid);
  const hole = [row];
  hole.length = 2 ** 32 - 1;
  assert.deepEqual(view(hole), invalid);
  assert.deepEqual(view([, row]), invalid);
  assert.deepEqual(view(Object.defineProperty([], 0, { value: row })), invalid);
  const dln: BridgeTransfer = { ...ORDER, provider: "debridge-dln", deadline: null };
  assert.deepEqual(view([snapshot(dln), ,], dln), invalid);
  assert.deepEqual(view([snapshot(dln)], dln, 0), invalid);
  assert.deepEqual(view(Object.setPrototypeOf([row], { 1: both[1] })), invalid);
  assert.deepEqual(view(Object.defineProperty([, row], 0, { get() { calls++; return both[1]; } })), invalid);
  const other = { ...row, transferId: "synthetic-other" };
  assert.deepEqual(view(Object.assign([, other], { extra: row })), { ...invalid, synthetic: false });
  unknown({ 0: row, length: 1 });
  assert.equal(calls, 0);
});

test("synthetic: no getters, proxies or inherited proof", () => {
  const row = snapshot();
  let calls = 0;
  function trap(): never {
    calls++;
    throw new Error("synthetic trap");
  }
  const inherited = Object.create(row.escrow.value);
  unknown([{ ...row, escrow: seen("escrow", inherited) }]);
  unknown([{ ...row, escrow: seen("escrow", new Proxy(row.escrow.value, { get: trap })) }]);
  const reading = structuredClone(row);
  Object.defineProperty(reading.observations.source.value.payment.amount, "units", { get: trap });
  unknown([reading]);
  const disguised = structuredClone(row);
  Object.defineProperty(disguised.escrow.value, "released", { value: true });
  unknown([disguised]);
  const request = { transfer: ORDER, records: [row], atMs: NOW };
  Object.defineProperty(request, "atMs", { get: trap });
  assert.deepEqual(bridgeEscrowRecoveryView(request), {
    status: "unknown", recovery: "unknown", reason: "invalid", staleAtMs: null, synthetic: true,
  });
  const foreign = { ...row, transferId: "synthetic-other", get escrow() { return trap(); } };
  assert.equal(view([foreign, row]).recovery, "recoverable");
  assert.equal(calls, 0);
});

test("synthetic: corrupted and partial records fail closed", () => {
  const row = snapshot();
  const cycle = { ...row, escrow: {} };
  cycle.escrow = cycle;
  for (const bad of [null, {}, false, { ...row, status: "expired" }, cycle, { ...row, transferId: "" }]) {
    unknown([row, bad]);
  }
  const unbound = { ...row, escrow: { ...row.escrow, evidence: { ...row.escrow.evidence, id: "" } } };
  unknown([unbound]);
  unknown([{ ...row, escrow: { ...row.escrow, evidence: { ...row.escrow.evidence, source: " " } } }]);
  const incomplete = { ...row, observations: { source: row.observations.source } };
  unknown([incomplete]);
  unknown([row], { ...ORDER, sent: { ...ORDER.sent, units: 0n } });
});

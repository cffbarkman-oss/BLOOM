import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import { selectBridgeQuote, type BridgeMayanQuote } from "../src/bridge-quote-select.js";
import {
  recordBridgeUserEscrow, type BridgeEscrowEvidence, type BridgeEscrowInput, type BridgeEscrowReading,
  type BridgeEscrowRecord, type BridgeRefundReceipt,
} from "../src/bridge-user-escrow.js";
import type { DeBridgeDlnAccount, DeBridgeDlnQuote } from "../src/debridge-dln-quote.js";
import { readDeBridgeDlnStatus } from "../src/debridge-dln-status.js";

// Synthetic wallets on the selector's two EVM test chains.
const wallet = (byte: string) => "0x" + byte.repeat(20);
const owner = wallet("12"), recipient = wallet("23"), token = wallet("34"), output = wallet("45");
const escrow = wallet("56"), bark = wallet("67"), stranger = wallet("78");
const orderId = "0x" + "ab".repeat(32), other = "0x" + "cd".repeat(32);
const start = 1_798_000_000, deadline = BigInt(start + 20);
const amount = 9_007_199_254_740_993n, native = 9_007_199_254_741_011n;
const sourceNetwork = "eip155:84532", destinationNetwork = "eip155:97";
const common = { owner, recipient, sourceNetwork, destinationNetwork, refundRecipient: owner, quotedAt: start } as const;
const trade = {
  sourceChain: "base", destinationChain: "bnb", sourceToken: token, destinationToken: output,
  sourceDecimals: 6, destinationDecimals: 6, owner, recipient, amount, minReceive: 30n, slippageBps: 50,
};
const swiftQuote = {
  provider: "mayan-swift", trade, deadline, minReceive: 31n, expectedReceive: 31n, cancelFee: 4n, refundFee: 7n,
  signable: false, barkFeeBps: 0,
} satisfies BridgeMayanQuote;
const swift = {
  ...common, provider: "mayan-swift", recoveryAuthority: owner, orderId: "synthetic-swift-1", quote: swiftQuote,
} satisfies BridgeEscrowInput;
const dlnQuote = {
  srcChainId: 84532, dstChainId: 97, srcChainTokenIn: token, dstChainTokenOut: output,
  srcChainTokenInAmount: String(amount), dstChainTokenOutAmount: "9003596375039084",
  srcChainOrderAuthorityAddress: owner, dstChainTokenOutRecipient: recipient, allowedTaker: null, barkFeeBps: 0,
  protocolFee: "3602879701896", fixedNativeFee: String(native), solverMargin: "9", operatingExpenses: "4",
  recovery: { escrow, dstChainOrderAuthorityAddress: recipient, srcAllowedCancelBeneficiary: owner,
    srcChainTokenRefund: String(amount), srcChainNativeRefund: String(native) },
} satisfies DeBridgeDlnQuote;
const dln = {
  ...common, provider: "debridge-dln", orderId, makerOrderNonce: 14, recoveryAuthority: recipient, quote: dlnQuote,
} satisfies BridgeEscrowInput;

function account(chain: number, address: string): DeBridgeDlnAccount {
  if (address === bark) return "bark";
  if (chain === 84532 && address === escrow) return {
    kind: "dln-source", unfulfilledRefund: "full-input-and-fixed-fee", protocolFeeBps: "4", fixedNativeFee: String(native),
  };
  if ((chain === 84532 && address === token) || (chain === 97 && address === output)) {
    return { kind: "reserve", denomination: "synthetic-usd", decimals: 6 };
  }
  if ((chain === 84532 && address === owner) || (chain === 97 && address === recipient)) return "user";
  return "unknown";
}

const evidence: BridgeEscrowEvidence = {
  account, previous: "new",
  review: terms => terms.owner === owner && terms.recipient === recipient ? "user-recoverable" : "unknown",
};
const claim = () => ({ status: "confirmed-unclaimed", orderId, srcChainId: 84532, escrow, beneficiary: owner } as const);

function body(status: string) {
  return {
    status, orderId, externalCallState: "NoExtCall", orderStruct: {
      makerOrderNonce: 14, makerSrc: owner, receiverDst: recipient, givePatchAuthoritySrc: owner,
      orderAuthorityAddressDst: recipient, allowedCancelBeneficiarySrc: owner,
      giveOffer: { chainId: "84532", tokenAddress: token, amount: "9003596375039097" },
      takeOffer: { chainId: "97", tokenAddress: output, amount: "9003596375039084" },
    },
  };
}

function open(order: BridgeEscrowInput, proof = evidence) {
  const quoted = recordBridgeUserEscrow(order, proof, start, null);
  assert.ok(quoted);
  let previous = quoted;
  return { quoted, observe(event: BridgeEscrowReading, now: number) {
    const next = recordBridgeUserEscrow(order, { ...proof, previous }, now, event);
    assert.ok(next);
    previous = next;
    return next;
  } };
}

type Patch = Record<string, unknown>;
function refused(order: unknown, proof: unknown = evidence, now = start) {
  assert.equal(recordBridgeUserEscrow(order as BridgeEscrowInput, proof as BridgeEscrowEvidence, now, null), null);
}

function reading(record: ReturnType<typeof open>, status: unknown, time = start + 21, patch: Patch = {}): BridgeEscrowReading {
  const terms = structuredClone(record.quoted.terms);
  return { terms, status, observedAt: time, chainTime: terms.deadline === null ? null : BigInt(time),
    refund: null, ...patch } as BridgeEscrowReading;
}

function credit(order: BridgeEscrowInput): BridgeRefundReceipt {
  const mayan = order.provider === "mayan-swift";
  return { provider: order.provider, orderId: order.orderId, network: sourceNetwork, token, recipient: owner,
    final: true, units: mayan ? 9_007_199_254_740_982n : amount, nativeUnits: mayan ? null : native };
}

function expect(record: BridgeEscrowRecord, state: BridgeEscrowRecord["state"], action: BridgeEscrowRecord["action"] = null) {
  assert.deepEqual([record.state, record.action], [state, action]);
  assert.ok(Object.isFrozen(record) && Object.isFrozen(record.terms));
  if (state === "unknown") assert.deepEqual([record.observedAt, record.staleAt], [null, null]);
}

test("the selected Swift quote stays unsigned and names only its user", async () => {
  const choice = await selectBridgeQuote({
    from: { network: sourceNetwork, token, decimals: 6 }, to: { network: destinationNetwork, token: output, decimals: 6 },
    sender: owner, recipient, amount, acceptAtLeast: 30n, slippageBps: 50,
  }, {
    mayan: {
      ask: async trade => ({ ok: true, quote: { ...swiftQuote, trade, auctionMode: 2, orderMinimum: 31n,
        protocolBps: null, refundCheck: "not-verified-by-quote", refundToken: null, recipientCheck: "not-reported" } }),
      escrow: () => "user-recoverable",
    },
    dln: { lookup: account, transport: { cluster: "devnet", async request() { throw new Error("unexpected"); } } },
  }, { budgetMs: 5_000, nowSeconds: () => start });
  assert.ok(choice.status === "indicative" && choice.provider === "mayan-swift");
  const { quoted } = open({ ...swift, quote: choice.quote });
  expect(quoted, "quoted");
  assert.deepEqual(quoted, { state: "quoted", action: null, observedAt: start, checkedAt: start, chainTime: null,
    staleAt: start + 20, terms: { quotedAt: start,
    provider: "mayan-swift", recoverableBy: "user", method: "deadline-refund", escrow: null, allowedTaker: null, deadline,
    owner, recipient, recoveryAuthority: owner, refundRecipient: owner, sourceNetwork, destinationNetwork,
    orderId: swift.orderId, sourceToken: token, destinationToken: output, amount, minReceive: 31n,
    refundUnits: 9_007_199_254_740_982n, nativeRefundUnits: null, signable: false, barkFeeBps: 0,
  } });
});

test("Swift needs unfilled evidence beyond the last fillable second", () => {
  const record = open(swift);
  for (const delta of [1, 20, 21]) {
    const now = start + delta;
    const event = reading(record, "unfilled", now, { chainTime: delta === 21 ? deadline : BigInt(now) });
    expect(record.observe(event, now), "submitted");
  }
  const eligible = record.observe(reading(record, "unfilled", start + 22), start + 22);
  expect(eligible, "refundable", "deadline-refund");
  const returned = reading(record, "refunded", start + 23, { refund: credit(swift) });
  expect(record.observe(returned, start + 23), "refunded");
  expect(record.observe(reading(record, "unfilled", start + 24), start + 24), "unknown");
  const filled = open(swift);
  expect(filled.observe(reading(filled, "filled", start + 20), start + 20), "filled");
  expect(filled.observe(reading(filled, "unfilled"), start + 21), "unknown");
});

test("a single remaining base unit and reported zero costs are exact", () => {
  for (const [cancelFee, refundFee] of [[amount - 1n, 0n], [0n, 0n]]) {
    const quote = { ...swiftQuote, cancelFee, refundFee };
    assert.equal(open({ ...swift, quote }).quoted.terms.refundUnits, cancelFee === 0n ? amount : 1n);
  }
  for (const changes of [
    { cancelFee: null }, { refundFee: null }, { refundFee: -1n }, { cancelFee: 0 }, { refundFee: amount - 4n },
    { deadline: BigInt(start) }, { deadline: start + 1 }, { deadline: 1n << 64n }, { signable: true },
    { barkFeeBps: 1 }, { refundToken: output }, { minReceive: 29n }, { expectedReceive: null }, { tx: {} },
  ]) refused({ ...swift, quote: { ...swiftQuote, ...changes } });
});

test("a Swift refund pays only what the contract stored", () => {
  const order = (units: bigint, cancelFee = 91_470_000_000_000n, refundFee = 7_110_000_000_000n): BridgeEscrowInput =>
    ({ ...swift, quote: { ...swiftQuote, cancelFee, refundFee, trade: { ...trade, sourceDecimals: 18, amount: units } } });
  const units = 1_234_469_310_000_000_000n;
  const record = open(order(1_234_567_890_123_456_789n));
  assert.equal(record.quoted.terms.amount, 1_234_567_890_123_456_789n);
  assert.equal(record.quoted.terms.refundUnits, units);
  const refund = { ...credit(swift), units };
  expect(record.observe(reading(record, "refunded", start + 21, { refund }), start + 21), "refunded");
  refused(order(30_000_000_001n, 20_000_000_000n, 10_000_000_000n));
  open(order(((1n << 64n) - 1n) * 10n ** 10n));
  refused(order((1n << 64n) * 10n ** 10n));
});

test("DLN binds the destination cancellation to the full source return", async () => {
  const status = body("Created");
  const checked = await readDeBridgeDlnStatus({ orderId, quote: dlnQuote }, { account },
    { cluster: "devnet", request: async () => ({ status: 200, body: status }) });
  assert.equal(checked.canCancelAndRecover, true);
  const record = open(dln);
  assert.deepEqual(record.quoted.terms, {
    quotedAt: start, provider: "debridge-dln", orderId, owner, recipient, recoveryAuthority: recipient, refundRecipient: owner,
    makerOrderNonce: 14, giveUnits: 9_003_596_375_039_097n,
    recoverableBy: "user", method: "destination-cancel", escrow, allowedTaker: null, deadline: null, amount, sourceNetwork,
    destinationNetwork, sourceToken: token, destinationToken: output, minReceive: 9_003_596_375_039_084n,
    refundUnits: amount, nativeRefundUnits: native, signable: false, barkFeeBps: 0,
  });
  const result = record.observe(reading(record, status), start + 21);
  expect(result, "refundable", "cancel");
  assert.equal(result.staleAt, start + 81);
  for (const stage of ["Fulfilled", "SentUnlock", "ClaimedUnlock"]) {
    const escrow = open(dln);
    expect(escrow.observe(reading(escrow, body(stage)), start + 21), "filled");
  }
});

test("DLN pins the maker nonce before the first reading", () => {
  for (const makerOrderNonce of [undefined, null, "14", -1, 0.5, Number.MAX_SAFE_INTEGER + 1]) {
    refused({ ...dln, makerOrderNonce });
  }
  refused({ ...swift, makerOrderNonce: 14 });
  for (const stage of ["Created", "Fulfilled"]) {
    const record = open(dln);
    if (stage === "Fulfilled") {
      expect(record.observe(reading(record, body("Created"), start + 20), start + 20), "refundable", "cancel");
    }
    const changed = body(stage);
    changed.orderStruct.makerOrderNonce++;
    expect(record.observe(reading(record, changed), start + 21), "unknown");
  }
});

test("DLN rejects a repriced give offer after creation", () => {
  const record = open(dln);
  const previous = record.observe(reading(record, body("Created"), start + 20), start + 20);
  expect(previous, "refundable", "cancel");
  const fee = amount * 3n / 10_000n;
  const quote = { ...dlnQuote, protocolFee: String(fee), solverMargin: String(9n + BigInt(dlnQuote.protocolFee) - fee) };
  const proof: BridgeEscrowEvidence = { ...evidence, account(chain, address) {
    const entry = account(chain, address);
    return typeof entry === "object" && entry.kind === "dln-source" ? { ...entry, protocolFeeBps: "3" } : entry;
  } };
  const repriced = { ...dln, quote };
  const current = open(repriced, proof);
  const changed = body("Fulfilled");
  changed.orderStruct.giveOffer.amount = String(amount - fee);
  expect(record.observe(reading(record, changed), start + 21), "unknown");
  const event = reading(current, changed);
  expect(current.observe(event, start + 21), "filled");
  const next = recordBridgeUserEscrow(repriced, { ...proof, previous }, start + 21, event);
  assert.ok(next);
  expect(next, "unknown");
});

test("DLN cancellation cannot reopen or imply receipt", () => {
  for (const stage of ["SentOrderCancel", "OrderCancelled"]) {
    const pending = open(dln);
    expect(pending.observe(reading(pending, body(stage)), start + 21), "submitted");
    expect(pending.observe(reading(pending, body("Created"), start + 22), start + 22), "unknown");
  }
  let unspent = true;
  const record = open(dln, { ...evidence, claim: () => unspent ? claim() : "unknown" });
  expect(record.observe(reading(record, body("SentOrderCancel")), start + 21), "refundable", "claim");
  unspent = false;
  expect(record.observe(reading(record, body("SentOrderCancel"), start + 22), start + 22), "submitted");
  const returned = reading(record, body("ClaimedOrderCancel"), start + 23, { refund: credit(dln) });
  expect(record.observe(returned, start + 23), "refunded");
  const diverted = open(dln, { ...evidence, claim: () => ({ ...claim(), beneficiary: bark }) });
  expect(diverted.observe(reading(diverted, body("SentOrderCancel")), start + 21), "unknown");
});

test("an outstanding DLN claim contradicts open, filled and refunded orders", () => {
  for (const stage of ["Created", "Fulfilled", "SentUnlock", "ClaimedUnlock", "ClaimedOrderCancel"]) {
    const record = open(dln, { ...evidence, claim });
    const refund = stage === "ClaimedOrderCancel" ? credit(dln) : null;
    expect(record.observe(reading(record, body(stage), start + 21, { refund }), start + 21), "unknown");
  }
});

test("neither provider accepts Bark, programs or missing authority", () => {
  for (const order of [swift, dln]) {
    for (const key of ["owner", "recipient", "recoveryAuthority", "refundRecipient"]) {
      for (const value of [undefined, null, "", "bark", "bark-program", bark, stranger, wallet("00")]) {
        refused({ ...order, [key]: value });
      }
    }
    for (const review of [undefined, () => "bark", () => "bark-program", () => "unknown", () => true,
      () => { throw new Error("offline"); }]) refused(order, { ...evidence, review });
    for (const changes of [
      { sourceNetwork: "eip155:1" }, { destinationNetwork: "solana:mainnet" }, { orderId: "" },
      { provider: "unknown" }, { signable: true }, { state: "refunded" }, { recoverableBy: "bark" },
    ]) refused({ ...order, ...changes });
  }
  refused({ ...swift, owner: stranger, refundRecipient: stranger, recoveryAuthority: stranger,
    quote: { ...swiftQuote, trade: { ...trade, owner: stranger } } });
  refused({ ...dln, recoveryAuthority: owner });
  refused(dln, { review: evidence.review, previous: "new" });
  for (const changes of [
    { srcChainTokenRefund: String(amount - 1n) }, { srcChainNativeRefund: String(native - 1n) },
    { dstChainOrderAuthorityAddress: bark }, { srcAllowedCancelBeneficiary: stranger }, { escrow: bark },
  ]) refused({ ...dln, quote: { ...dlnQuote, recovery: { ...dlnQuote.recovery, ...changes } } });
  refused({ ...dln, quote: { ...dlnQuote, barkFeeBps: 1 } });
});

test("both wallets and networks must match the selected quote", () => {
  const mine = wallet("79");
  const host: BridgeEscrowEvidence = { ...evidence, review: () => "user-recoverable",
    account: (chain, address) => address === mine ? "user" : account(chain, address) };
  for (const order of [swift, dln]) {
    const source = order === swift ? { recoveryAuthority: mine } : {};
    const target = order === dln ? { recoveryAuthority: mine } : {};
    refused({ ...order, owner: mine, refundRecipient: mine, ...source }, host);
    refused({ ...order, recipient: mine, ...target }, host);
    refused({ ...order, sourceNetwork: "eip155:421614" }, host);
    refused({ ...order, destinationNetwork: "eip155:421614" }, host);
  }
});

test("a changed account or full order never confers recovery", () => {
  const created = body("Created");
  for (const status of [
    { ...created, orderId: other }, { orderId, status: "Created" },
    ...["makerSrc", "receiverDst", "orderAuthorityAddressDst", "givePatchAuthoritySrc", "allowedCancelBeneficiarySrc"]
      .map(key => ({ ...created, orderStruct: { ...created.orderStruct, [key]: stranger } })),
    { ...created, orderStruct: { ...created.orderStruct, takeOffer: { ...created.orderStruct.takeOffer, amount: "1" } } },
  ]) {
    const record = open(dln);
    expect(record.observe(reading(record, status), start + 21), "unknown");
  }
  let changed = false;
  const proof: BridgeEscrowEvidence = { ...evidence, account: (chain, wallet) =>
    changed && wallet === recipient ? "bark" : account(chain, wallet) };
  const record = open(dln, proof);
  changed = true;
  assert.equal(recordBridgeUserEscrow(dln, { ...proof, previous: record.quoted }, start + 21, reading(record, created)), null);
});

test("a new wallet cannot reuse evidence for the original user", () => {
  for (const order of [swift, dln]) {
    let owned = true;
    const proof: BridgeEscrowEvidence = { ...evidence, review: () => owned ? "user-recoverable" : "unknown" };
    const record = open(order, proof);
    const status = order === dln ? body("Created") : "unfilled";
    owned = false;
    assert.equal(recordBridgeUserEscrow(order, { ...proof, previous: record.quoted }, start + 21, reading(record, status)), null);
    const terms = record.quoted.terms;
    for (const key of Object.keys(terms)) {
      const current = open(order);
      const event = reading(current, status, start + 21, { terms: { ...terms, [key]: stranger } });
      expect(current.observe(event, start + 21), "unknown");
    }
  }
});

test("only an exact final credit can prove a refund", () => {
  for (const order of [swift, dln]) {
    const correct = credit(order);
    const status = order === swift ? "refunded" : body("ClaimedOrderCancel");
    for (const refund of [
      null, undefined, { ...correct, units: correct.units - 1n }, { ...correct, units: correct.units + 1n },
      { ...correct, nativeUnits: order === dln ? native - 1n : 0n }, { ...correct, network: destinationNetwork },
      { ...correct, recipient: stranger }, { ...correct, final: false }, { ...correct, orderId: other },
      { ...correct, token: output }, { ...correct, provider: "other" }, { ...correct, units: String(correct.units) },
    ]) {
      const record = open(order);
      expect(record.observe(reading(record, status, start + 21, { refund }), start + 21), "unknown");
    }
    const record = open(order);
    const pending = order === swift ? "refunded" : body("SentOrderCancel");
    expect(record.observe(reading(record, pending, start + 20, { refund: correct }), start + 20), "unknown");
  }
});

test("unknown stays unknown despite a later refund report", () => {
  for (const order of [swift, dln]) {
    for (const status of [null, undefined, "unknown", body("Unexpected"), { status: "open", canCancelAndRecover: true }]) {
      const record = open(order);
      expect(record.observe(reading(record, status), start + 21), "unknown");
      const next = order === dln ? body("ClaimedOrderCancel") : "refunded";
      const returned = reading(record, next, start + 22, { refund: credit(order) });
      expect(record.observe(returned, start + 22), "unknown");
    }
  }
});

test("stale, partial and out-of-order readings offer no action", () => {
  for (const order of [swift, dln]) {
    refused(order, evidence, start + 30);
    refused(order, evidence, start - 1);
    const status = order === dln ? body("Created") : "unfilled";
    for (const patch of [
      { observedAt: start - 1 }, { observedAt: start + 22 }, { observedAt: null }, { observedAt: NaN },
      { terms: {} }, { refund: undefined }, { chainTime: undefined }, { chainTime: BigInt(start + 22) },
    ]) {
      const record = open(order);
      expect(record.observe(reading(record, status, start + 21, patch), start + 21), "unknown");
    }
    const stale = open(order);
    expect(stale.observe(reading(stale, status), start + 81), "unknown");
    const record = open(order);
    const filled = order === dln ? body("Fulfilled") : "filled";
    expect(record.observe(reading(record, filled, start + 23), start + 23), "filled");
    expect(record.observe(reading(record, status), start + 24), "unknown");
  }
  const record = open(swift);
  expect(record.observe(reading(record, "unfilled", start + 22), start + 22), "refundable", "deadline-refund");
  const older = reading(record, "unfilled", start + 23, { chainTime: deadline });
  expect(record.observe(older, start + 23), "unknown");
});

test("restart requires both pinned history and a new observation", () => {
  const original = open(dln);
  const saved = structuredClone(original.observe(reading(original, body("Created")), start + 21));
  refused(saved);
  refused({ ...dln, ...saved });
  refused(dln, evidence, start + 30);
  const now = start + 100;
  const fresh = reading(original, body("Created"), now);
  const resume = (previous: unknown, event: BridgeEscrowReading | null) => {
    const result = recordBridgeUserEscrow(structuredClone(dln),
      { ...evidence, previous } as BridgeEscrowEvidence, now, event);
    assert.ok(result);
    return result;
  };
  expect(resume(saved, fresh), "refundable", "cancel");
  expect(resume(saved, null), "unknown");
  const lost = structuredClone(resume(saved, reading(original, body("Unknown"), now)));
  for (const previous of [undefined, "unknown", lost, { ...saved, action: null }, { ...saved, state: "invented" },
    { ...saved, terms: { ...saved.terms, owner: stranger } }, { ...saved, checkedAt: now + 1 }]) {
    expect(resume(previous, fresh), "unknown");
  }
  const paid = reading(original, body("ClaimedOrderCancel"), now, { refund: credit(dln) });
  expect(resume(lost, paid), "unknown");
  assert.equal(recordBridgeUserEscrow(dln, evidence, start + 21, reading(original, body("Created"))), null);
});

test("immutable snapshots reject getters, hidden fields and inherited data", () => {
  let calls = 0;
  const getter = { enumerable: true, get() { calls++; return owner; } };
  refused(Object.defineProperty({ ...swift }, "owner", getter));
  refused(Object.create(swift));
  refused(Object.defineProperty({ ...swift }, "refundRecipient", { enumerable: false }));
  refused({ ...dln, quote: { ...dlnQuote, recovery: Object.create(dlnQuote.recovery) } });
  refused(dln, Object.defineProperty({ ...evidence }, "account", getter));
  const order = structuredClone(swift);
  const record = open(order);
  order.quote.trade.owner = order.refundRecipient = stranger;
  assert.equal(record.quoted.terms.owner, owner);
  const current = open(swift);
  const event = reading(current, "unfilled");
  expect(current.observe(Object.defineProperty(event, "status", getter), start + 21), "unknown");
  assert.equal(calls, 0);
  const copied = new Proxy({ ...dln }, {
    get() { throw new Error("unexpected property read"); },
    getOwnPropertyDescriptor(target, key) {
      calls++;
      return Reflect.getOwnPropertyDescriptor(target, key);
    },
  });
  assert.equal(open(copied).quoted.terms.owner, owner);
  assert.equal(calls, Object.keys(dln).length);
});

test("Swift binds Solana devnet to the reviewed wallet and mint", async t => {
  // Use the same offline validator as the Mayan client. No runtime package dependency.
  const root = fileURLToPath(new URL("../../../../", import.meta.url));
  const built = mkdtempSync(join(tmpdir(), "bark-escrow-"));
  t.after(() => rmSync(built, { recursive: true, force: true }));
  mkdirSync(join(built, "node_modules/@bark"), { recursive: true });
  symlinkSync(join(root, "packages/solana"), join(built, "node_modules/@bark/solana"));
  const file = join(built, "bridge-trade.mjs");
  const source = readFileSync(join(root, "packages/venues/src/bridge-trade.ts"), "utf8");
  writeFileSync(file, ts.transpileModule(source, { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
  } }).outputText);
  const { checkBridgeTrade } = await import(pathToFileURL(file).href);
  const payer = "2".repeat(44), mint = "3".repeat(44), program = "4".repeat(44);
  const local: BridgeEscrowEvidence = { previous: "new", checkBridgeTrade, review: terms =>
    terms.owner === program ? "bark" : terms.owner === payer && terms.recipient === recipient ? "user-recoverable" : "unknown" };
  function order(wallet: string, asset: string, units = amount): BridgeEscrowInput {
    return { ...swift, owner: wallet, recoveryAuthority: wallet, refundRecipient: wallet, sourceNetwork: "solana:devnet",
      quote: { ...swiftQuote, trade: { ...trade, sourceChain: "solana", owner: wallet, sourceToken: asset, amount: units } } };
  }
  const record = open(order(payer, mint), local);
  assert.equal(record.quoted.terms.refundRecipient, payer);
  expect(record.observe(reading(record, "unfilled"), start + 21), "refundable", "deadline-refund");
  refused(order(program, mint), local);
  refused(order(program, mint), { ...local, review: () => "user-recoverable" });
  refused(order(payer, mint), { ...local, checkBridgeTrade: undefined });
  refused(order(payer, mint), { ...local, checkBridgeTrade: () => ({ ok: true, trade }) });
  refused(order(payer, mint, 1n << 64n), local);
  for (const bad of [payer, token, "1".repeat(32), "2".repeat(32), "z".repeat(44)]) refused(order(payer, bad), local);
});

test("old clocks cannot turn expired evidence into a fresh label", () => {
  const current = open(swift);
  const at = start + 95;
  const eligible = current.observe(reading(current, "unfilled", at, { chainTime: BigInt(at - 59) }), at);
  expect(eligible, "refundable", "deadline-refund");
  assert.equal(eligible.staleAt, at + 1);
  const expired = open(swift);
  expect(expired.observe(reading(expired, "unfilled", at, { chainTime: BigInt(at - 60) }), at), "unknown");
  const order = open(dln);
  const late = recordBridgeUserEscrow(dln, evidence, start + 10, null);
  assert.ok(late);
  const result = recordBridgeUserEscrow(dln, { ...evidence, previous: late }, start + 11,
    reading(order, body("Fulfilled"), start + 9));
  assert.ok(result);
  expect(result, "unknown");
});

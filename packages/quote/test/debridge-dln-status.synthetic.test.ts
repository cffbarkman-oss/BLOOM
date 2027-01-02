import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import { test } from "node:test";
import type { DeBridgeDlnAccount, DeBridgeDlnQuote } from "../src/debridge-dln-quote.js";
import {
  readDeBridgeDlnStatus,
  type DeBridgeDlnStatusEvidence, type DeBridgeDlnStatusRequest, type DeBridgeDlnStatusTransport,
} from "../src/debridge-dln-status.js";

// Synthetic direct order using the quote suite's exact reserve amounts.
const wallet = (byte: string) => "0x" + byte.repeat(20);
const orderId = "0x" + "ab".repeat(32);
const otherId = orderId.slice(0, -1) + "c";
const source = wallet("b2");
const destination = wallet("d4");
const escrow = wallet("e5");
const bark = wallet("f6");
const thirdParty = wallet("7a");
const nativeFee = "1000000000000000";
const quote = {
  srcChainId: 31337, srcChainTokenIn: wallet("a1"), srcChainTokenInAmount: "90071992547409931234",
  srcChainOrderAuthorityAddress: source, dstChainId: 31338, dstChainTokenOut: wallet("c3"),
  dstChainTokenOutRecipient: destination, dstChainTokenOutAmount: "89999949364890810775",
  allowedTaker: null, barkFeeBps: 0, protocolFee: "36028797018963972", fixedNativeFee: nativeFee,
  solverMargin: "36014385500156386", operatingExpenses: "101",
  recovery: {
    escrow, dstChainOrderAuthorityAddress: destination, srcAllowedCancelBeneficiary: source,
    srcChainTokenRefund: "90071992547409931234", srcChainNativeRefund: nativeFee,
  },
} satisfies DeBridgeDlnQuote;
const input = { orderId, quote };
const pin = {
  kind: "dln-source", unfulfilledRefund: "full-input-and-fixed-fee", protocolFeeBps: "4", fixedNativeFee: nativeFee,
} as const;
const reserve = { kind: "reserve", denomination: "synthetic-usd", decimals: 6 } as const;

function account(chain: number, address: string): DeBridgeDlnAccount {
  if (address === bark) return "bark";
  if (chain === quote.srcChainId) {
    if (address === source) return "user";
    if (address === escrow) return pin;
    if (address === quote.srcChainTokenIn) return reserve;
  }
  if (chain === quote.dstChainId) {
    if (address === destination) return "user";
    if (address === quote.dstChainTokenOut) return reserve;
  }
  return "unknown";
}

function fixture(status = "Created") {
  return {
    status, orderId, externalCallState: "NoExtCall",
    orderStruct: {
      makerOrderNonce: 42, makerSrc: source,
      giveOffer: { chainId: "31337", tokenAddress: wallet("a1"), amount: "90035963750390967262" },
      takeOffer: { chainId: "31338", tokenAddress: wallet("c3"), amount: "89999949364890810775" },
      receiverDst: destination, givePatchAuthoritySrc: source,
      orderAuthorityAddressDst: destination, allowedCancelBeneficiarySrc: source,
      allowedTakerDst: "0x", externalCall: "0x",
    },
  };
}

const claim = {
  status: "confirmed-unclaimed", orderId, srcChainId: 31337, escrow, beneficiary: source,
} as const;
const evidence: DeBridgeDlnStatusEvidence = { account, claim: () => claim };
function transport(body: unknown): DeBridgeDlnStatusTransport {
  return { cluster: "localnet", request: async () => ({ status: 200, body }) };
}
const unknown = (reason: string) => ({ status: "unknown", canCancelAndRecover: false, barkFeeBps: 0, reason });

test("one unsigned GET binds the open order and both user wallets", async () => {
  const request = structuredClone(input);
  const body = fixture();
  request.orderId = "0x" + "AB".repeat(32);
  body.orderStruct.orderAuthorityAddressDst = "0x" + "D4".repeat(20);
  body.orderStruct.allowedCancelBeneficiarySrc = "0x" + "B2".repeat(20);
  const calls: unknown[] = [];
  const result = await readDeBridgeDlnStatus(request, { account }, {
    cluster: "localnet",
    async request({ signal, ...call }) {
      calls.push(call);
      assert.equal(signal.aborted, false);
      request.orderId = otherId;
      request.quote.recovery.srcAllowedCancelBeneficiary = bark;
      return { status: 200, body };
    },
  });
  assert.deepEqual(calls, [{ method: "GET", path: "/v1.0/dln/order/" + orderId, redirect: "error" }]);
  body.orderStruct.allowedCancelBeneficiarySrc = bark;
  assert.deepEqual(result, { status: "open", orderId, providerStatus: "Created", canCancelAndRecover: true, barkFeeBps: 0 });
  assert.ok(Object.isFrozen(result));
});

test("fills and cancellations never offer a second cancellation", async () => {
  const lookups: string[] = [];
  const local = { account, claim: (id: string) => { lookups.push(id); return claim; } };
  for (const [providerStatus, status] of [
    ["Fulfilled", "fulfilled"], ["SentUnlock", "fulfilled"], ["ClaimedUnlock", "fulfilled"],
    ["OrderCancelled", "cancelled"], ["ClaimedOrderCancel", "cancelled"],
    ["SentOrderCancel", "claimable-by-user"],
  ]) {
    const result = await readDeBridgeDlnStatus(input, local, transport(fixture(providerStatus)));
    assert.deepEqual(result, { status, orderId, providerStatus, canCancelAndRecover: false, barkFeeBps: 0 });
  }
  assert.deepEqual(lookups, [orderId]);
});

test("a sent cancellation alone proves no claim readiness", async () => {
  const sent = transport(fixture("SentOrderCancel"));
  for (const local of [{ account }, { account, claim: () => "unknown" as const }]) {
    const result = await readDeBridgeDlnStatus(input, local, sent);
    assert.deepEqual(result, {
      status: "cancelled", orderId, providerStatus: "SentOrderCancel", canCancelAndRecover: false, barkFeeBps: 0,
    });
  }
  for (const change of [
    { orderId: otherId }, { srcChainId: 31338 }, { beneficiary: bark }, { beneficiary: thirdParty },
    { escrow: thirdParty }, { status: "claimed" }, { status: "pending" }, { spent: true },
  ]) {
    const result = await readDeBridgeDlnStatus(input, {
      account, claim: () => ({ ...claim, ...change }) as typeof claim,
    }, sent);
    assert.deepEqual(result, unknown("invalid-response"));
  }
});

async function invalid(body: unknown, why: string) {
  const result = await readDeBridgeDlnStatus(input, evidence, transport(body));
  assert.deepEqual(result, unknown("invalid-response"), why);
}

test("every state requires the requested order ID", async () => {
  let claimCalls = 0;
  for (const status of [
    "Created", "Fulfilled", "SentUnlock", "ClaimedUnlock", "OrderCancelled", "SentOrderCancel", "ClaimedOrderCancel",
  ]) {
    const result = await readDeBridgeDlnStatus(input, {
      account, claim() { claimCalls++; return claim; },
    }, transport({ ...fixture(status), orderId: otherId }));
    assert.deepEqual(result, unknown("invalid-response"), status);
  }
  assert.equal(claimCalls, 0);
  for (const id of [null, undefined, "0x", orderId.slice(2), orderId + "\n", { orderId }]) {
    await invalid({ ...fixture(), orderId: id }, "malformed ID");
  }
});

test("third parties cannot obtain a positive recovery result", async () => {
  for (const status of ["Created", "SentOrderCancel", "ClaimedOrderCancel", "Fulfilled"]) {
    const body = fixture(status);
    for (const key of [
      "orderAuthorityAddressDst", "allowedCancelBeneficiarySrc", "receiverDst", "makerSrc", "givePatchAuthoritySrc",
    ]) {
      for (const value of [thirdParty, bark, wallet("00"), "0x", null, undefined]) {
        await invalid({ ...body, orderStruct: { ...body.orderStruct, [key]: value } }, status + " " + key);
      }
    }
    const diverted = { ...body.orderStruct, allowedCancelBeneficiarySrc: thirdParty };
    await invalid({ ...body, orderStruct: diverted, canCancelAndRecover: true }, "self-attested recovery");
    await invalid({ ...body, orderStruct: { ...diverted, givePatchAuthoritySrc: thirdParty, makerSrc: thirdParty } },
      "substituted source wallet");
    await invalid({ ...body, orderStruct: { ...body.orderStruct, orderAuthorityAddressDst: source,
      allowedCancelBeneficiarySrc: destination } }, "swapped chains");
  }
});

test("an order must match the two offers down to one unit", async () => {
  for (const leg of ["giveOffer", "takeOffer"] as const) {
    for (const change of [
      { amount: leg === "giveOffer" ? "90035963750390967263" : "89999949364890810774" },
      { amount: quote.srcChainTokenInAmount }, { amount: 1 }, { amount: "01" }, { amount: "-1" },
      { amount: (1n << 256n).toString() }, { chainId: 31337 }, { chainId: "1" },
      { chainId: leg === "giveOffer" ? "31338" : "31337" }, { tokenAddress: bark }, { fee: "1" },
    ]) {
      const body = fixture();
      Object.assign(body.orderStruct[leg], change);
      await invalid(body, leg);
    }
  }
});

test("one base unit with rounded zero fees stays recoverable", async () => {
  const tiny = {
    ...quote, srcChainTokenInAmount: "1", dstChainTokenOutAmount: "1", protocolFee: "0",
    solverMargin: "0", operatingExpenses: "0", recovery: { ...quote.recovery, srcChainTokenRefund: "1" },
  };
  const body = fixture();
  body.orderStruct.giveOffer.amount = body.orderStruct.takeOffer.amount = "1";
  const result = await readDeBridgeDlnStatus({ orderId, quote: tiny }, evidence, transport(body));
  assert.equal(result.status, "open");
  assert.equal(result.canCancelAndRecover, true);
});

test("devnet supports restricted takers with chain-specific evidence", async () => {
  const devnet = { ...quote, srcChainId: 84532, dstChainId: 97, allowedTaker: thirdParty };
  const body = fixture();
  body.orderStruct.giveOffer.chainId = "84532";
  body.orderStruct.takeOffer.chainId = "97";
  body.orderStruct.allowedTakerDst = thirdParty;
  const local = {
    account(chain: number, address: string) {
      return account(chain === 84532 ? 31337 : chain === 97 ? 31338 : 0, address);
    },
  };
  const read = () => readDeBridgeDlnStatus({ orderId, quote: devnet }, local, { ...transport(body), cluster: "devnet" });
  assert.equal((await read()).canCancelAndRecover, true);
  body.orderStruct.allowedTakerDst = "0x";
  assert.deepEqual(await read(), unknown("invalid-response"));
  body.orderStruct.allowedTakerDst = devnet.allowedTaker = bark;
  assert.deepEqual(await read(), unknown("invalid-request"));
});

test("both token decimals must match before the status GET", async () => {
  const pinned = { ...quote, srcChainTokenInDecimals: 6, dstChainTokenOutDecimals: 6 };
  let calls = 0;
  const reader: DeBridgeDlnStatusTransport = {
    cluster: "localnet",
    async request() { calls++; return { status: 200, body: fixture() }; },
  };
  for (const change of [
    { srcChainTokenInDecimals: 18 }, { dstChainTokenOutDecimals: 18 },
    { srcChainTokenInDecimals: 18, dstChainTokenOutDecimals: 18 },
    { srcChainTokenInDecimals: "6" }, { dstChainTokenOutDecimals: undefined },
  ]) {
    const changed = { ...pinned, ...change } as DeBridgeDlnQuote;
    assert.deepEqual(await readDeBridgeDlnStatus({ orderId, quote: changed }, evidence, reader), unknown("invalid-request"));
  }
  for (const side of ["srcChainTokenInDecimals", "dstChainTokenOutDecimals"]) {
    const partial = { ...pinned };
    Reflect.deleteProperty(partial, side);
    assert.deepEqual(await readDeBridgeDlnStatus({ orderId, quote: partial }, evidence, reader), unknown("invalid-request"));
  }
  const rescaled: DeBridgeDlnStatusEvidence = {
    account(chain, address) {
      const current = account(chain, address);
      return current === reserve ? { ...reserve, decimals: 18 } : current;
    },
  };
  const saved = { orderId, quote: structuredClone(pinned) };
  assert.deepEqual(await readDeBridgeDlnStatus(saved, rescaled, reader), unknown("invalid-request"));
  assert.equal(calls, 0);
  assert.equal((await readDeBridgeDlnStatus(saved, evidence, reader)).status, "open");
  assert.equal(calls, 1);
});

test("moving one unit between the protocol fee and margin blocks transport", async () => {
  let calls = 0;
  const reader: DeBridgeDlnStatusTransport = {
    cluster: "localnet",
    async request() { calls++; return { status: 200, body: fixture() }; },
  };
  const pinned = { ...quote, srcChainTokenInDecimals: 6, dstChainTokenOutDecimals: 6 };
  for (const delta of [1n, -1n]) {
    const adjusted = {
      ...pinned, protocolFee: String(BigInt(quote.protocolFee) + delta),
      solverMargin: String(BigInt(quote.solverMargin) - delta),
    };
    const result = await readDeBridgeDlnStatus({ orderId, quote: adjusted }, evidence, reader);
    assert.deepEqual(result, unknown("invalid-request"));
  }
  assert.equal(calls, 0);
  assert.equal((await readDeBridgeDlnStatus({ orderId, quote: pinned }, evidence, reader)).status, "open");
  assert.equal(calls, 1);
});

test("invalid routes and unproven refunds never reach transport", async () => {
  let calls = 0;
  async function refused(request: unknown, local = evidence, cluster = "localnet") {
    const result = await readDeBridgeDlnStatus(request as DeBridgeDlnStatusRequest, local, {
      cluster: cluster as DeBridgeDlnStatusTransport["cluster"],
      async request() { calls++; return { status: 200, body: fixture() }; },
    });
    assert.deepEqual(result, unknown("invalid-request"));
  }
  for (const orderId of ["", "0x" + "00".repeat(32), otherId.slice(0, -1), otherId + "/status",
    otherId + "?query", "0x" + "gg".repeat(32), null, 1]) await refused({ orderId, quote });
  for (const change of [
    { srcChainId: 1 }, { dstChainId: 56 }, { srcChainId: 31338 }, { barkFeeBps: 1 }, { allowedTaker: bark },
    { allowedTaker: wallet("00") },
    { srcChainOrderAuthorityAddress: thirdParty }, { dstChainTokenOutRecipient: bark }, { protocolFee: "36028797018963973" },
    { solverMargin: "36014385500156387" }, { operatingExpenses: "100" }, { fixedNativeFee: "0" },
  ]) await refused({ orderId, quote: { ...quote, ...change } });
  for (const change of [
    { escrow: bark }, { dstChainOrderAuthorityAddress: thirdParty }, { srcAllowedCancelBeneficiary: bark },
    { srcChainTokenRefund: "90071992547409931233" }, { srcChainNativeRefund: "1000000000000001" },
  ]) await refused({ orderId, quote: { ...quote, recovery: { ...quote.recovery, ...change } } });
  for (const address of [escrow, destination, source, quote.srcChainTokenIn, quote.dstChainTokenOut]) {
    for (const ownership of ["unknown", "bark"] as const) {
      await refused(input, { account: (chain, wallet) => address === wallet ? ownership : account(chain, wallet) });
    }
  }
  for (const token of [quote.srcChainTokenIn, quote.dstChainTokenOut]) {
    for (const decimals of [18, -1, 256, 6.5, "6", undefined]) {
      await refused(input, { account: (chain, wallet) => wallet === token
        ? { ...reserve, decimals } as DeBridgeDlnAccount : account(chain, wallet) });
    }
  }
  await refused(input, evidence, "mainnet");
  await refused(input, evidence, "devnet");
  await refused({ ...input, recovery: true });
  await refused(Object.create(input));
  await refused(null);
  assert.equal(calls, 0);
});

test("unknown states, side effects and ambiguous records fail closed", async () => {
  const body = fixture();
  for (const status of ["None", "created", "Fulfilled ", "claimable-by-user", "Cancelled", "", null, 1]) {
    await invalid({ ...body, status }, "unsupported status");
  }
  for (const value of [
    null, undefined, [], {}, Object.create(body), { orderId, status: "Fulfilled" },
    { ...body, errorCode: 1 }, { ...body, tx: {} }, { ...body, externalCallState: "Failed" },
    { ...body, cancelBeneficiary: bark }, { ...body, claim }, { ...body, [Symbol("extra")]: 1 },
  ]) await invalid(value, "unexpected response");
  for (const change of [
    { allowedTakerDst: bark }, { allowedTakerDst: wallet("00") }, { externalCall: "0x01" }, { makerOrderNonce: -1 },
    { makerOrderNonce: Number.MAX_SAFE_INTEGER + 1 }, { canCancel: true },
  ]) await invalid({ ...body, orderStruct: { ...body.orderStruct, ...change } }, "unexpected order data");
  let reads = 0;
  const getter = { enumerable: true, get() { reads++; return source; } };
  await invalid(Object.defineProperty(fixture(), "status", getter), "status getter");
  Object.defineProperty(body.orderStruct, "allowedCancelBeneficiarySrc", getter);
  await invalid(body, "refund getter");
  assert.equal(reads, 0);
});

test("a taker that becomes Bark's during the GET makes status unknown", async () => {
  const restricted = { orderId, quote: { ...quote, allowedTaker: thirdParty } };
  const body = fixture();
  body.orderStruct.allowedTakerDst = thirdParty;
  let returned = false;
  let reads = 0;
  const checks: boolean[] = [];
  const current: DeBridgeDlnStatusEvidence["account"] = (chain, address) => {
    if (chain === quote.dstChainId && address === thirdParty) {
      checks.push(returned);
      if (returned) return "bark";
    }
    return account(chain, address);
  };
  const result = await readDeBridgeDlnStatus(restricted, {
    // A second getter read would substitute a stale account lookup.
    get account() { return ++reads === 1 ? current : account; },
  }, {
    cluster: "localnet",
    async request() { returned = true; return { status: 200, body }; },
  });
  assert.deepEqual(result, unknown("invalid-response"));
  assert.deepEqual(checks, [false, true]);
  assert.equal(reads, 1);
});

test("a claim lookup cannot hide a new Bark taker", async () => {
  const restricted = { orderId, quote: { ...quote, allowedTaker: thirdParty } };
  const body = fixture("SentOrderCancel");
  body.orderStruct.allowedTakerDst = thirdParty;
  let changed = false;
  const result = await readDeBridgeDlnStatus(restricted, {
    account: (chain, address) => changed && chain === quote.dstChainId && address === thirdParty
      ? "bark" : account(chain, address),
    claim() { changed = true; return claim; },
  }, transport(body));
  assert.equal(changed, true);
  assert.deepEqual(result, unknown("invalid-response"));
});

test("changed token evidence cannot authorize cancellation, claims or terminal states", async () => {
  for (const stage of ["Created", "SentOrderCancel", "ClaimedOrderCancel", "Fulfilled"]) {
    for (const token of [quote.srcChainTokenIn, quote.dstChainTokenOut, "both"]) {
      let returned = false;
      let claims = 0;
      const result = await readDeBridgeDlnStatus(input, {
        account(chain, address) {
          const found = account(chain, address);
          if (returned && found === reserve && (token === "both" || address === token)) {
            return { ...reserve, decimals: 18 };
          }
          return found;
        },
        claim() { claims++; return claim; },
      }, {
        cluster: "localnet",
        async request() { returned = true; return { status: 200, body: fixture(stage) }; },
      });
      assert.deepEqual(result, unknown("invalid-response"), stage + " " + token);
      assert.equal(claims, 0);
    }
  }
});

test("changed account evidence during a read blocks recovery", async () => {
  const changes: [string, DeBridgeDlnAccount][] = [
    [source, "unknown"], [destination, "bark"], [escrow, "bark"],
    [escrow, { ...pin, fixedNativeFee: "0" }], [escrow, { ...pin, protocolFeeBps: "5" }],
  ];
  for (const [revoked, replacement] of changes) {
    let returned = false;
    const result = await readDeBridgeDlnStatus(input, {
      account: (chain, address) => returned && address === revoked ? replacement : account(chain, address),
    }, {
      cluster: "localnet",
      async request() { returned = true; return { status: 200, body: fixture() }; },
    });
    assert.deepEqual(result, unknown("invalid-response"));
  }
});

test("HTTP errors and exceptions disclose nothing and never retry", async () => {
  for (const status of [204, 302, 429, 500, "throw", "reject"]) {
    let calls = 0;
    const result = await readDeBridgeDlnStatus(input, evidence, {
      cluster: "localnet",
      request() {
        calls++;
        if (status === "throw") throw new Error(source);
        if (status === "reject") return Promise.reject(new Error(bark));
        return Promise.resolve({ status: Number(status), body: fixture("Fulfilled") });
      },
    });
    assert.equal(calls, 1);
    assert.deepEqual(result, unknown(typeof status === "number" ? "http-error" : "transport-error"));
  }
  const failure = await readDeBridgeDlnStatus(input, {
    account, claim() { throw new Error(source); },
  }, transport(fixture("SentOrderCancel")));
  assert.deepEqual(failure, unknown("invalid-response"));
});

test("timeouts and caller aborts settle stalled reads privately", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.mock.method(performance, "now", () => 0);
  for (const reason of ["aborted", "timeout"]) {
    const caller = new AbortController();
    const calls: AbortSignal[] = [];
    const read = () => readDeBridgeDlnStatus(input, evidence, {
      cluster: "localnet",
      request({ signal }) { calls.push(signal); return new Promise(() => {}); },
    }, caller.signal);
    const pending = read();
    t.mock.timers.tick(1499);
    assert.equal(calls[0].aborted, false);
    if (reason === "aborted") caller.abort(source);
    else t.mock.timers.tick(1);
    assert.deepEqual(await pending, unknown(reason));
    assert.equal(calls[0].aborted, true);
    assert.notEqual(calls[0].reason, source);
    assert.equal(getEventListeners(caller.signal, "abort").length, 0);
    caller.abort();
    assert.deepEqual(await read(), unknown("aborted"));
    assert.equal(calls.length, 1);
  }
});

test("late claim evidence cannot override the deadline", async t => {
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const result = await readDeBridgeDlnStatus(input, {
    account, claim() { now = 1500; return claim; },
  }, transport(fixture("SentOrderCancel")));
  assert.deepEqual(result, unknown("timeout"));
});

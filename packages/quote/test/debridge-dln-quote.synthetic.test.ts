import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import { test } from "node:test";
import {
  quoteDeBridgeDln,
  type DeBridgeDlnAccount, type DeBridgeDlnRequest, type DeBridgeDlnTransport,
} from "../src/debridge-dln-quote.js";

// Synthetic local EVM chains, reserve tokens, users and escrow.
const account = (byte: string) => "0x" + byte.repeat(20);
const request = {
  srcChainId: 31337, srcChainTokenIn: account("a1"), srcChainTokenInAmount: "90071992547409931234",
  srcChainOrderAuthorityAddress: account("b2"),
  dstChainId: 31338, dstChainTokenOut: account("c3"), dstChainTokenOutRecipient: account("d4"),
};
const escrow = account("e5");
const bark = account("f6");
const reserve = { kind: "reserve", denomination: "synthetic-usd", decimals: 6 } as const;
const pin = {
  kind: "dln-source", unfulfilledRefund: "full-input-and-fixed-fee",
  protocolFeeBps: "4", fixedNativeFee: "1000000000000000",
} as const;

function lookup(chain: number, wallet: string): DeBridgeDlnAccount {
  if (wallet === bark) return "bark";
  if (chain === request.srcChainId && wallet === escrow) return pin;
  if (chain === request.srcChainId && wallet === request.srcChainTokenIn) return reserve;
  if (chain === request.dstChainId && wallet === request.dstChainTokenOut) return reserve;
  if (chain === request.srcChainId && wallet === request.srcChainOrderAuthorityAddress) return "user";
  if (chain === request.dstChainId && wallet === request.dstChainTokenOutRecipient) return "user";
  return "unknown";
}

// Encode a synthetic standard ABI tuple independently of the client's offsets.
const word = (value: string | number) => BigInt(value).toString(16).padStart(64, "0");
function bytes(hex: string) {
  const raw = hex.slice(2);
  return { dynamic: word(raw.length / 2) + raw.padEnd(Math.ceil(raw.length / 64) * 64, "0") };
}
function tuple(...values: (string | { dynamic: string })[]): string {
  let tail = "";
  const head = values.map(value => {
    if (typeof value === "string") return value;
    const offset = word(values.length * 32 + tail.length / 2);
    tail += value.dynamic;
    return offset;
  });
  return head.join("") + tail;
}

const output = "89999949364890810775";
function orderData({
  source = request.srcChainTokenIn, amount = request.srcChainTokenInAmount,
  target = request.dstChainTokenOut, take = output, chain = request.dstChainId,
  recipient = request.dstChainTokenOutRecipient, patch = request.srcChainOrderAuthorityAddress,
  authority = request.dstChainTokenOutRecipient, beneficiary = request.srcChainOrderAuthorityAddress,
  taker = "0x", hook = "0x", affiliate = "0x", referral = 0, permit = "0x",
} = {}) {
  const order = tuple(word(source), word(amount), bytes(target), word(take), word(chain),
    bytes(recipient), word(patch), bytes(authority), bytes(taker), bytes(hook), bytes(beneficiary));
  return "0xb9303701" + tuple({ dynamic: order }, word(42), bytes(affiliate), word(referral),
    bytes(permit), bytes("0x0102"));
}

function step(type: string, amountIn: string, amountOut: string, feeAmount: string, feeBps?: string) {
  const src = type === "DlnProtocolFee";
  const token = src ? request.srcChainTokenIn : request.dstChainTokenOut;
  return {
    type, chain: String(src ? request.srcChainId : request.dstChainId),
    tokenIn: token, tokenOut: token, amountIn, amountOut,
    payload: {
      feeAmount, ...(feeBps === undefined ? {} : { feeBps }),
      ...(type === "TakerMargin" ? { estimatedVolatilityBps: "35" } : {}),
    },
  };
}

function fixture() {
  return {
    estimation: {
      srcChainTokenIn: {
        chainId: request.srcChainId, address: request.srcChainTokenIn, decimals: 6,
        name: "Synthetic USD", symbol: "SUSD", approximateOperatingExpense: "101",
        approximateUsdValue: 90071992547409.94, originApproximateUsdValue: 90071992547409.94,
        amount: request.srcChainTokenInAmount, mutatedWithOperatingExpense: false,
      },
      dstChainTokenOut: {
        chainId: request.dstChainId, address: request.dstChainTokenOut, decimals: 6,
        name: "Synthetic USD", symbol: "SUSD",
        amount: output, recommendedAmount: output, maxTheoreticalAmount: request.srcChainTokenInAmount,
        withoutAdditionalTakerRewardsAmount: output, withoutAdditionalTakerRewardsApproximateUsdValue: 89999949364890.81,
      },
      costsDetails: [
        step("DlnProtocolFee", "90071992547409931234", "90035963750390967262", "36028797018963972", "4"),
        step("TakerMargin", "90035963750390967262", "89999949364890810876", "36014385500156386", "4"),
        step("EstimatedOperatingExpenses", "89999949364890810876", output, "101"),
      ],
    },
    protocolFee: "36028797018963972", fixFee: pin.fixedNativeFee as string,
    protocolFeeApproximateUsdValue: "36028797018.963972",
    userPoints: 12, integratorPoints: 0, actualUserPoints: 12, actualIntegratorPoints: 0,
    estimatedTransactionFee: {
      total: "600000000000000", approximateUsdValue: 1.5,
      details: {
        gasLimit: "200000", baseFee: "2000000000", maxFeePerGas: "3000000000", maxPriorityFeePerGas: "1000000000",
      },
    },
    orderId: "0x" + "ab".repeat(32),
    order: { salt: 42, metadata: "0x0102", approximateFulfillmentDelay: 3 },
    tx: { data: orderData(), to: escrow, value: pin.fixedNativeFee as string },
  };
}

function transport(body: unknown): DeBridgeDlnTransport {
  return { cluster: "localnet", request: async () => ({ status: 200, body }) };
}
async function invalid(body: unknown, why: string) {
  const result = await quoteDeBridgeDln(request, lookup, transport(body));
  assert.deepEqual(result, { status: "unavailable", reason: "invalid-response" }, why);
}

test("synthetic GET binds one unsigned quote and reconciles every unit", async () => {
  const body = fixture();
  const calls: unknown[] = [];
  const input = { ...request };
  const result = await quoteDeBridgeDln(input, lookup, {
    cluster: "localnet",
    async request({ signal, ...call }) {
      calls.push(call);
      assert.equal(signal.aborted, false);
      assert.ok(Object.isFrozen(call.query));
      input.dstChainTokenOutRecipient = bark;
      return { status: 200, body };
    },
  });
  assert.deepEqual(calls, [{
    method: "GET", path: "/v1.0/dln/order/create-tx", redirect: "error",
    query: {
      ...request, srcChainId: "31337", dstChainId: "31338", dstChainTokenOutAmount: "auto",
      dstChainOrderAuthorityAddress: request.dstChainTokenOutRecipient,
      srcAllowedCancelBeneficiary: request.srcChainOrderAuthorityAddress, prependOperatingExpenses: "false",
    },
  }]);
  body.tx.to = bark;
  body.estimation.costsDetails[0].payload.feeAmount = "1";
  assert.deepEqual(result, {
    status: "indicative", quote: {
      ...request, dstChainTokenOutAmount: output, allowedTaker: null, barkFeeBps: 0,
      srcChainTokenInDecimals: 6, dstChainTokenOutDecimals: 6,
      protocolFee: "36028797018963972", fixedNativeFee: "1000000000000000",
      solverMargin: "36014385500156386", operatingExpenses: "101",
      recovery: {
        escrow, dstChainOrderAuthorityAddress: request.dstChainTokenOutRecipient,
        srcAllowedCancelBeneficiary: request.srcChainOrderAuthorityAddress,
        srcChainTokenRefund: "90071992547409931234", srcChainNativeRefund: "1000000000000000",
      },
    },
  });
  assert.equal(result.status, "indicative");
  assert.ok(Object.isFrozen(result.quote) && Object.isFrozen(result.quote.recovery));
});

test("disclosed costs bind the output to the last base unit", async () => {
  const body = fixture();
  const { costsDetails, dstChainTokenOut } = body.estimation;
  const net = costsDetails.reduce((balance, step) => balance - BigInt(step.payload.feeAmount),
    BigInt(request.srcChainTokenInAmount));
  const take = (net - 1n).toString();
  Object.assign(dstChainTokenOut, { amount: take, recommendedAmount: take, withoutAdditionalTakerRewardsAmount: take });
  body.tx.data = orderData({ take });
  await invalid(body, "estimate and calldata agree one unit below net");

  // Disclosing one more unit of expenses makes this output valid.
  const expenses = costsDetails[2];
  expenses.amountOut = take;
  expenses.payload.feeAmount = body.estimation.srcChainTokenIn.approximateOperatingExpense = "102";
  const result = await quoteDeBridgeDln(request, lookup, transport(body));
  assert.equal(result.status, "indicative");
  assert.equal(result.quote.dstChainTokenOutAmount, take);
  assert.equal(result.quote.operatingExpenses, "102");
  assert.ok("dstChainTokenOutDecimals" in result.quote);
  assert.equal(result.quote.dstChainTokenOutDecimals, reserve.decimals);
});

test("a twenty-byte zero taker is invalid", async () => {
  const body = fixture();
  body.tx.data = orderData({ taker: account("00") });
  await invalid(body, "zero address in a twenty-byte restriction");
});

test("a quote cannot outlive either reserve pin", async () => {
  for (const changed of [request.srcChainTokenIn, request.dstChainTokenOut, "both"]) {
    let returned = false;
    const result = await quoteDeBridgeDln(request, (chain, wallet) => {
      const found = lookup(chain, wallet);
      if (returned && found === reserve && (changed === "both" || changed === wallet)) {
        return { ...reserve, decimals: 18 };
      }
      return found;
    }, {
      cluster: "localnet",
      async request() { returned = true; return { status: 200, body: fixture() }; },
    });
    assert.deepEqual(result, { status: "unavailable", reason: "invalid-response" }, changed);
  }
});

test("reserve decimals include both uint8 boundaries", async () => {
  for (const decimals of [0, 255]) {
    const body = fixture();
    body.estimation.srcChainTokenIn.decimals = body.estimation.dstChainTokenOut.decimals = decimals;
    const result = await quoteDeBridgeDln(request, (chain, wallet) => {
      const current = lookup(chain, wallet);
      return current === reserve ? { ...reserve, decimals } : current;
    }, transport(body));
    assert.equal(result.status, "indicative");
    assert.ok("srcChainTokenInDecimals" in result.quote && "dstChainTokenOutDecimals" in result.quote);
    assert.equal(result.quote.srcChainTokenInDecimals, decimals);
    assert.equal(result.quote.dstChainTokenOutDecimals, decimals);
    assert.equal(result.quote.dstChainTokenOutAmount, output);
  }
});

test("documented display fields reject malformed values and conflicting rewards", async () => {
  const body = fixture();
  for (const [key, value] of Object.entries({
    orderId: "0x01", userPoints: "1", integratorPoints: null, actualUserPoints: NaN,
    actualIntegratorPoints: "0", protocolFeeApproximateUsdValue: 1.5,
  })) await invalid({ ...body, [key]: value }, key);
  await invalid({ ...body, protocolFeeApproximateUsdValue: "1e2" }, "nondecimal USD");
  for (const token of ["srcChainTokenIn", "dstChainTokenOut"] as const) {
    for (const key of ["name", "symbol"]) {
      const bad = fixture();
      Object.assign(bad.estimation[token], { [key]: 1 });
      await invalid(bad, token + " " + key);
    }
  }
  for (const key of ["approximateUsdValue", "originApproximateUsdValue"]) {
    const bad = fixture();
    Object.assign(bad.estimation.srcChainTokenIn, { [key]: "1" });
    await invalid(bad, key);
  }
  const dst = body.estimation.dstChainTokenOut;
  dst.withoutAdditionalTakerRewardsAmount = "89999949364890810774";
  await invalid(body, "different output without rewards");
  dst.withoutAdditionalTakerRewardsAmount = output;
  dst.withoutAdditionalTakerRewardsApproximateUsdValue = Infinity;
  await invalid(body, "nonfinite reward estimate");
});

test("EVM gas estimates require valid fee details and integer units", async () => {
  const body = fixture();
  const fee = body.estimatedTransactionFee;
  const legacy = { ...fee, details: { gasLimit: "200000", gasPrice: "3000000000" } };
  const result = await quoteDeBridgeDln(request, lookup, transport({ ...body, estimatedTransactionFee: legacy }));
  assert.equal(result.status, "indicative");
  assert.equal(result.quote.recovery.srcChainNativeRefund, pin.fixedNativeFee);
  for (const estimatedTransactionFee of [
    null, { total: "1" }, { details: fee.details }, { ...fee, total: "1.5" }, { ...fee, approximateUsdValue: "1" },
    { ...fee, details: [] }, { ...fee, details: { txFee: "1" } },
    ...[...Object.keys(fee.details), "gasPrice"].map(key => ({ ...fee, details: { ...fee.details, [key]: 1 } })),
  ]) await invalid({ ...body, estimatedTransactionFee }, "malformed gas estimate");
});

test("volatility is informational and cost adjustments remain unsupported", async () => {
  for (const [key, value] of Object.entries({
    estimatedVolatilityBps: "3.5", actualFeeAmount: "1", actualFeeBps: "1", subsidyAmount: "1",
    additionalMarginAmount: "1", additionalMarginBps: "1",
  })) {
    const body = fixture();
    Object.assign(body.estimation.costsDetails[1].payload, { [key]: value });
    await invalid(body, key);
  }
});

test("restricted takers must be twenty bytes and outside Bark control", async () => {
  const body = fixture();
  const taker = account("ab");
  body.tx.data = orderData({ taker });
  const result = await quoteDeBridgeDln(request, lookup, transport(body));
  assert.equal(result.status, "indicative");
  assert.equal(result.quote.allowedTaker, taker);
  assert.equal(result.quote.recovery.srcAllowedCancelBeneficiary, request.srcChainOrderAuthorityAddress);
  const blocked = await quoteDeBridgeDln(request, (chain, wallet) =>
    chain === request.dstChainId && wallet === taker ? "bark" : lookup(chain, wallet), transport(body));
  assert.deepEqual(blocked, { status: "unavailable", reason: "invalid-response" });
  for (const changes of [
    { taker: taker.slice(0, -2) }, { taker: taker + "01" }, { taker, beneficiary: bark },
    { taker, hook: "0x01" }, { taker, permit: "0x01" }, { taker, affiliate: "0x01" },
  ]) {
    body.tx.data = orderData(changes);
    await invalid(body, "invalid restricted order");
  }
});

test("mismatched recipient, missing cancel authority and diverted refunds fail", async () => {
  for (const changes of [
    { recipient: account("ab") }, { recipient: bark }, { authority: "0x" }, { authority: bark },
    { authority: request.srcChainOrderAuthorityAddress }, { patch: bark }, { beneficiary: "0x" },
    { beneficiary: bark }, { beneficiary: request.dstChainTokenOutRecipient },
    { chain: 56 }, { source: bark }, { target: bark }, { amount: "90071992547409931235" },
    { take: "89999949364890810774" }, { affiliate: bark }, { referral: 1 }, { permit: "0xff" },
    { hook: "0x01" }, { taker: bark },
  ]) {
    const body = fixture();
    body.tx.data = orderData(changes);
    await invalid(body, Object.keys(changes)[0]);
  }
});

test("every calldata word, dynamic offset and padding byte matters", async () => {
  const body = fixture();
  for (const data of [orderData(), orderData({ taker: account("ab") })]) {
    for (let at = 9; at < data.length; at += 64) {
      body.tx.data = data.slice(0, at) + (data[at] === "0" ? "1" : "0") + data.slice(at + 1);
      await invalid(body, "modified nibble at " + at);
    }
    for (const malformed of [data + "00", data.slice(0, -2), "0x", data.replace("b9303701", "4d8160ba")]) {
      body.tx.data = malformed;
      await invalid(body, "unsupported calldata");
    }
  }
});

test("Bark escrow and unproven refund terms are unavailable", async () => {
  for (const to of [bark, account("11"), request.srcChainOrderAuthorityAddress, request.srcChainTokenIn]) {
    const body = fixture();
    body.tx.to = to;
    await invalid(body, "wrong escrow");
  }
  for (const untrusted of [
    "unknown", "user", { ...pin, unfulfilledRefund: "partial" }, { ...pin, protocolFeeBps: "3" },
    { ...pin, fixedNativeFee: "1000000000000001" }, { ...pin, controller: "bark" },
    { kind: "dln-source" }, null,
  ]) {
    const result = await quoteDeBridgeDln(request,
      (chain, wallet) => wallet === escrow ? untrusted as DeBridgeDlnAccount : lookup(chain, wallet),
      transport(fixture()));
    assert.deepEqual(result, { status: "unavailable", reason: "invalid-response" });
  }
});

test("estimates cannot contradict the request or the unsigned order", async () => {
  const cases: Record<string, (body: ReturnType<typeof fixture>) => void> = {
    "source chain": b => { b.estimation.srcChainTokenIn.chainId = 1; },
    "destination chain": b => { b.estimation.dstChainTokenOut.chainId = 56; },
    "source asset": b => { b.estimation.srcChainTokenIn.address = bark; },
    "destination asset": b => { b.estimation.dstChainTokenOut.address = bark; },
    "source units": b => { b.estimation.srcChainTokenIn.amount = "90071992547409931233"; },
    "destination units": b => { b.estimation.dstChainTokenOut.amount = "89999949364890810774"; },
    "recommendation": b => { b.estimation.dstChainTokenOut.recommendedAmount = "0"; },
    "maximum": b => { b.estimation.dstChainTokenOut.maxTheoreticalAmount = "1"; },
    "different scales": b => { b.estimation.srcChainTokenIn.decimals = 18; },
    "false scale": b => { b.estimation.srcChainTokenIn.decimals = b.estimation.dstChainTokenOut.decimals = 9; },
    "other expense": b => Object.assign(b.estimation.srcChainTokenIn, { approximateOperatingExpense: "102" }),
    "bad expense": b => Object.assign(b.estimation.srcChainTokenIn, { approximateOperatingExpense: "1.5" }),
    "additional debit": b => { b.estimation.srcChainTokenIn.mutatedWithOperatingExpense = true; },
    "pre-swap": b => Object.assign(b.estimation, { srcChainTokenOut: b.estimation.srcChainTokenIn }),
    "fixed fee": b => { b.tx.value = "1000000000000001"; },
    "protocol fee": b => { b.protocolFee = "36028797018963971"; },
    "bad cost asset": b => { b.estimation.costsDetails[1].tokenOut = request.srcChainTokenIn; },
    "bad cost chain": b => { b.estimation.costsDetails[0].chain = "31338"; },
    "amount in": b => { b.estimation.costsDetails[0].amountIn = "90071992547409931235"; },
    "amount out": b => { b.estimation.costsDetails[2].amountOut = "89999949364890810774"; },
    "margin": b => { b.estimation.costsDetails[1].payload.feeAmount = "36014385500156387"; },
    "rate": b => { b.estimation.costsDetails[1].payload.feeBps = "5"; },
    "missing margin": b => { b.estimation.costsDetails.splice(1, 1); },
    "duplicate": b => { b.estimation.costsDetails[1] = b.estimation.costsDetails[0]; },
    "sparse": b => { Reflect.deleteProperty(b.estimation.costsDetails, "1"); },
    "unsupported fee": b => { b.estimation.costsDetails[2].type = "AffiliateFee"; },
    "other recipient": b => Object.assign(b.order, { dstChainTokenOutRecipient: bark }),
    "unreported cost": b => Object.assign(b.estimation.costsDetails[0].payload, { affiliateFee: "1" }),
    "tracking": b => { b.order.salt++; },
    "metadata": b => { b.order.metadata = "0x0103"; },
  };
  for (const [label, change] of Object.entries(cases)) {
    const body = fixture();
    change(body);
    await invalid(body, label);
  }
});

const malformedUnits = [
  "0.5", "00", "-1", "+1", "1e2", "0x01", " 1", "1\n", "", "９", 1, 1n, null, (1n << 256n).toString(),
];

test("non-integer and noncanonical fees fail on every cost leg", async () => {
  for (const value of malformedUnits) {
    for (const index of [0, 1, 2]) {
      const body = fixture();
      Object.assign(body.estimation.costsDetails[index].payload, { feeAmount: value });
      await invalid(body, "bad fee");
    }
    await invalid({ ...fixture(), fixFee: value }, "bad native fee");
  }
});

test("one base unit survives zero rounded fees", async () => {
  const body = fixture();
  const tiny = { ...request, srcChainTokenInAmount: "1" };
  Object.assign(body.estimation.srcChainTokenIn, {
    amount: "1", approximateOperatingExpense: "0", approximateUsdValue: 0.000001, originApproximateUsdValue: 0.000001,
  });
  Object.assign(body.estimation.dstChainTokenOut, {
    amount: "1", recommendedAmount: "1", maxTheoreticalAmount: "1",
    withoutAdditionalTakerRewardsAmount: "1", withoutAdditionalTakerRewardsApproximateUsdValue: 0.000001,
  });
  body.protocolFee = "0";
  body.protocolFeeApproximateUsdValue = "0";
  for (const cost of body.estimation.costsDetails) {
    cost.amountIn = cost.amountOut = "1";
    cost.payload.feeAmount = "0";
  }
  body.tx.data = orderData({ amount: "1", take: "1" });
  const result = await quoteDeBridgeDln(tiny, lookup, transport(body));
  assert.equal(result.status, "indicative");
  assert.equal(result.quote.recovery.srcChainTokenRefund, "1");
  assert.equal(result.quote.solverMargin, "0");
  body.estimation.dstChainTokenOut.amount = "0";
  const zero = await quoteDeBridgeDln(tiny, lookup, transport(body));
  assert.deepEqual(zero, { status: "unavailable", reason: "invalid-response" });
});

test("bad requests, Bark wallets and mainnet never reach transport", async () => {
  let calls = 0;
  async function refused(input: unknown, cluster = "localnet") {
    const result = await quoteDeBridgeDln(input as DeBridgeDlnRequest, lookup, {
      cluster: cluster as DeBridgeDlnTransport["cluster"],
      async request() { calls++; return { status: 200, body: fixture() }; },
    });
    assert.deepEqual(result, { status: "unavailable", reason: "invalid-request" });
  }
  for (const value of ["0", ...malformedUnits]) await refused({ ...request, srcChainTokenInAmount: value });
  for (const change of [
    { srcChainId: 1 }, { dstChainId: 8453 }, { dstChainId: request.srcChainId },
    { srcChainTokenIn: account("00") }, { dstChainTokenOut: "0x01" },
    { srcChainOrderAuthorityAddress: bark }, { dstChainTokenOutRecipient: "0x" + "F6".repeat(20) },
    { dstChainTokenOutRecipient: account("fb") }, { dstChainOrderAuthorityAddress: bark },
    { affiliateFeePercent: "0.1" }, { barkFeeBps: 1 }, { srcAllowedCancelBeneficiary: bark },
  ]) await refused({ ...request, ...change });
  await refused(request, "mainnet");
  await refused(request, "devnet");
  await refused(Object.create(request));
  await refused(null);
  assert.equal(calls, 0);
});

test("both token pins must prove the same reserve denomination", async () => {
  let calls = 0;
  for (const other of ["bark", "unknown", { ...reserve, decimals: 8 }, { ...reserve, denomination: "other" }]) {
    const result = await quoteDeBridgeDln(request, (chain, wallet) =>
      wallet === request.dstChainTokenOut ? other as DeBridgeDlnAccount : lookup(chain, wallet), {
      cluster: "localnet",
      async request() { calls++; return { status: 200, body: fixture() }; },
    });
    assert.deepEqual(result, { status: "unavailable", reason: "invalid-request" });
  }
  assert.equal(calls, 0);
});

test("devnet uses chain-specific pins and canonical addresses", async () => {
  const input = {
    ...request, srcChainId: 84532, dstChainId: 97, dstChainTokenOutRecipient: "0x" + "D4".repeat(20),
  };
  const body = fixture();
  body.estimation.srcChainTokenIn.chainId = input.srcChainId;
  body.estimation.dstChainTokenOut.chainId = input.dstChainId;
  for (const cost of body.estimation.costsDetails) {
    cost.chain = String(cost.type === "DlnProtocolFee" ? input.srcChainId : input.dstChainId);
  }
  body.tx.data = orderData({ chain: input.dstChainId });
  const result = await quoteDeBridgeDln(input, (chain, wallet) => {
    if (chain === input.srcChainId) return lookup(request.srcChainId, wallet);
    if (chain === input.dstChainId) return lookup(request.dstChainId, wallet);
    return "unknown";
  }, { ...transport(body), cluster: "devnet" });
  assert.equal(result.status, "indicative");
  assert.equal(result.quote.dstChainTokenOutRecipient, request.dstChainTokenOutRecipient);
  assert.equal(result.quote.recovery.dstChainOrderAuthorityAddress, request.dstChainTokenOutRecipient);
});

test("missing, mixed and hostile responses never expose provider data", async () => {
  const original = fixture();
  for (const body of [
    null, undefined, [], {}, Object.create(original), { ...original, tx: undefined },
    { ...original, order: null }, { ...original, errorCode: 12 }, { ...original, barkFeeBps: 1 },
    { ...original, escrow: bark }, { ...original, unknown: "opaque" },
    { ...original, tx: { ...original.tx, signer: bark } },
  ]) await invalid(body, "unexpected response");
  let reads = 0;
  const getter = { enumerable: true, get() { reads++; return original.tx; } };
  await invalid(Object.defineProperty(fixture(), "tx", getter), "provider getter");
  const body = fixture();
  Object.defineProperty(body.estimation.costsDetails, "0", getter);
  await invalid(body, "fee getter");
  const sparse = fixture();
  sparse.estimation.costsDetails.length = 4;
  sparse.estimation.costsDetails = new Proxy(sparse.estimation.costsDetails, {
    get(target, key) {
      if (key === "length") { reads++; return 3; }
      return Reflect.get(target, key);
    },
  });
  await invalid(sparse, "a forged length hides an empty cost slot");
  assert.equal(reads, 0);
});

test("HTTP and transport failures stop after one attempt", async () => {
  for (const failure of [302, 429, 503, "throw", "reject"]) {
    let calls = 0;
    const result = await quoteDeBridgeDln(request, lookup, {
      cluster: "localnet",
      request() {
        calls++;
        if (failure === "throw") throw new Error(escrow);
        if (failure === "reject") return Promise.reject(new Error(bark));
        return Promise.resolve({ status: Number(failure), body: fixture() });
      },
    });
    assert.equal(calls, 1);
    assert.deepEqual(result, {
      status: "unavailable", reason: typeof failure === "number" ? "http-error" : "transport-error",
    });
  }
});

test("timeout settles even when transport ignores abort", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.mock.method(performance, "now", () => 0);
  const caller = new AbortController();
  const calls: AbortSignal[] = [];
  const pending = quoteDeBridgeDln(request, lookup, {
    cluster: "localnet",
    request({ signal }) { calls.push(signal); return new Promise(() => {}); },
  }, caller.signal);
  t.mock.timers.tick(1499);
  assert.equal(calls[0].aborted, false);
  t.mock.timers.tick(1);
  assert.deepEqual(await pending, { status: "unavailable", reason: "timeout" });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].aborted, true);
  assert.equal(getEventListeners(caller.signal, "abort").length, 0);
});

test("caller abort stops pending reads and prevents new ones", async () => {
  const caller = new AbortController();
  const calls: AbortSignal[] = [];
  const stalled: DeBridgeDlnTransport = {
    cluster: "localnet",
    request({ signal }) { calls.push(signal); return new Promise(() => {}); },
  };
  const pending = quoteDeBridgeDln(request, lookup, stalled, caller.signal);
  caller.abort(bark);
  const stopped = { status: "unavailable", reason: "aborted" };
  assert.deepEqual(await pending, stopped);
  assert.deepEqual(await quoteDeBridgeDln(request, lookup, stalled, caller.signal), stopped);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].aborted, true);
  assert.notEqual(calls[0].reason, bark);
  assert.equal(getEventListeners(caller.signal, "abort").length, 0);
});

test("late answers and aborts during validation cannot win", async t => {
  let now = 0;
  t.mock.method(performance, "now", () => now);
  for (const reason of ["timeout", "aborted"]) {
    const caller = new AbortController();
    const result = await quoteDeBridgeDln(request, (chain, wallet) => {
      if (wallet === escrow) {
        if (reason === "timeout") now += 1_500;
        else caller.abort();
      }
      return lookup(chain, wallet);
    }, transport(fixture()), caller.signal);
    assert.deepEqual(result, { status: "unavailable", reason });
    assert.equal(getEventListeners(caller.signal, "abort").length, 0);
  }
});

/**
 * Indicative quotes for direct, same-denomination ERC-20 reserve transfers only.
 * DLN pairs its estimate with unsigned order data. Only the latter binds the
 * recipient and cancellation rights. Inspect it locally and never return it.
 * No host, signer, persistence, execution or fallback provider lives here.
 */
export interface DeBridgeDlnRequest {
  readonly srcChainId: number;
  readonly srcChainTokenIn: string;
  readonly srcChainTokenInAmount: string;
  readonly srcChainOrderAuthorityAddress: string;
  readonly dstChainId: number;
  readonly dstChainTokenOut: string;
  readonly dstChainTokenOutRecipient: string;
}

/**
 * The host supplies independent, chain-specific account evidence.
 * "user" identifies the current user's own wallet. A reserve must transfer
 * exact units without taxes or rebasing. Its denomination is a trusted asset
 * identifier shared across chains, never a provider-supplied ticker.
 * A source pin attests to user cancellation and the complete refund.
 * Unknown or conflicting ownership must fail closed.
 */
export type DeBridgeDlnAccount = "user" | "bark" | "unknown" | {
  readonly kind: "reserve";
  readonly denomination: string;
  readonly decimals: number;
} | {
  readonly kind: "dln-source";
  readonly unfulfilledRefund: "full-input-and-fixed-fee";
  readonly protocolFeeBps: string;
  readonly fixedNativeFee: string;
};

type Query = Readonly<Omit<DeBridgeDlnRequest, "srcChainId" | "dstChainId"> & {
  srcChainId: string;
  dstChainId: string;
  dstChainTokenOutAmount: "auto";
  dstChainOrderAuthorityAddress: string;
  srcAllowedCancelBeneficiary: string;
  prependOperatingExpenses: "false";
}>;

export interface DeBridgeDlnTransport {
  readonly cluster: "localnet" | "devnet";
  /** One isolated GET including bounded JSON reading. Reject duplicate keys and redirects. */
  request(call: {
    readonly method: "GET";
    readonly path: "/v1.0/dln/order/create-tx";
    readonly query: Query;
    readonly redirect: "error";
    readonly signal: AbortSignal;
  }): Promise<{ readonly status: number; readonly body: unknown }>;
}

interface QuoteTerms extends DeBridgeDlnRequest {
  readonly dstChainTokenOutAmount: string;
  /** Destination taker restriction, or null for open fulfillment. */
  readonly allowedTaker: string | null;
  readonly barkFeeBps: 0;
  /** Included in the source token input. */
  readonly protocolFee: string;
  /** Separate debit in source native units. */
  readonly fixedNativeFee: string;
  /** Both in destination token units, already deducted from the output. */
  readonly solverMargin: string;
  readonly operatingExpenses: string;
  readonly recovery: {
    readonly escrow: string;
    readonly dstChainOrderAuthorityAddress: string;
    readonly srcAllowedCancelBeneficiary: string;
    readonly srcChainTokenRefund: string;
    readonly srcChainNativeRefund: string;
  };
}

interface PinnedQuote extends QuoteTerms {
  readonly srcChainTokenInDecimals: number;
  readonly dstChainTokenOutDecimals: number;
}

/** Older base-unit orders omit both decimals. New quotes always carry both. */
export type DeBridgeDlnQuote = PinnedQuote | (QuoteTerms & {
  readonly srcChainTokenInDecimals?: never;
  readonly dstChainTokenOutDecimals?: never;
});

export type DeBridgeDlnResult =
  | { readonly status: "indicative"; readonly quote: PinnedQuote }
  | { readonly status: "unavailable"; readonly reason:
    "invalid-request" | "invalid-response" | "http-error" | "transport-error" | "timeout" | "aborted" };

const TIMEOUT_MS = 1_500;
const U256_MAX = (1n << 256n) - 1n;

function check(ok: unknown): asserts ok {
  if (!ok) throw new TypeError("Invalid DLN data");
}

// Only own enumerable data. Snapshot each field once, without executing accessors.
function fields(value: unknown, keys: readonly string[]): Record<string, unknown> {
  check(value !== null && typeof value === "object" && !Array.isArray(value));
  const prototype = Object.getPrototypeOf(value);
  check(prototype === Object.prototype || prototype === null);
  const copy = Object.create(null) as Record<string, unknown>;
  for (const key of Reflect.ownKeys(value)) {
    check(typeof key === "string" && keys.includes(key));
    const property = Object.getOwnPropertyDescriptor(value, key);
    check(property?.enumerable && Object.hasOwn(property, "value"));
    copy[key] = property.value;
  }
  return copy;
}

function address(value: unknown): string {
  check(typeof value === "string" && /^0x[0-9a-fA-F]{40}$/.test(value) && !/^0x0+$/.test(value));
  return value.toLowerCase();
}

function units(value: unknown): bigint {
  check(typeof value === "string" && /^(0|[1-9][0-9]{0,77})$/.test(value));
  const amount = BigInt(value);
  check(amount <= U256_MAX);
  return amount;
}

type Lookup = (chainId: number, address: string) => DeBridgeDlnAccount;

const requestFields = Object.freeze([
  "srcChainId", "srcChainTokenIn", "srcChainTokenInAmount", "srcChainOrderAuthorityAddress",
  "dstChainId", "dstChainTokenOut", "dstChainTokenOutRecipient",
]);

interface ReservePin {
  readonly denomination: string;
  readonly decimals: number;
}

function checkAccounts(route: DeBridgeDlnRequest, lookup: Lookup, prior?: ReservePin): ReservePin {
  const { srcChainId, dstChainId, srcChainOrderAuthorityAddress, dstChainTokenOutRecipient } = route;
  check(lookup(srcChainId, srcChainOrderAuthorityAddress) === "user");
  check(lookup(dstChainId, dstChainTokenOutRecipient) === "user");
  const reserveKeys = ["kind", "denomination", "decimals"];
  const src = fields(lookup(srcChainId, route.srcChainTokenIn), reserveKeys);
  const dst = fields(lookup(dstChainId, route.dstChainTokenOut), reserveKeys);
  const { denomination, decimals } = src;
  check(src.kind === "reserve" && dst.kind === "reserve");
  check(typeof denomination === "string" && denomination.trim() !== "" && denomination === dst.denomination);
  check(typeof decimals === "number" && Number.isInteger(decimals) && decimals >= 0 && decimals <= 255);
  check(decimals === dst.decimals);
  // Both reserves could change together while the GET is pending.
  if (prior) check(denomination === prior.denomination && decimals === prior.decimals);
  return { denomination, decimals };
}

function prepare(request: Record<string, unknown>, cluster: string, lookup: Lookup) {
  const { srcChainId, dstChainId } = request;
  // Local EVM pair or isolated Base Sepolia and BNB testnet fixtures.
  const allowed = cluster === "localnet" ? [31337, 31338] : cluster === "devnet" ? [84532, 97] : [];
  check(typeof srcChainId === "number" && typeof dstChainId === "number" && srcChainId !== dstChainId);
  check(allowed.includes(srcChainId) && allowed.includes(dstChainId));
  const srcChainTokenIn = address(request.srcChainTokenIn);
  const dstChainTokenOut = address(request.dstChainTokenOut);
  const srcChainTokenInAmount = units(request.srcChainTokenInAmount);
  const srcChainOrderAuthorityAddress = address(request.srcChainOrderAuthorityAddress);
  const dstChainTokenOutRecipient = address(request.dstChainTokenOutRecipient);
  check(srcChainTokenInAmount > 0n && srcChainOrderAuthorityAddress !== srcChainTokenIn);
  check(dstChainTokenOutRecipient !== dstChainTokenOut);
  const route = {
    srcChainId, srcChainTokenIn, srcChainTokenInAmount: srcChainTokenInAmount.toString(),
    srcChainOrderAuthorityAddress, dstChainId, dstChainTokenOut, dstChainTokenOutRecipient,
  };
  return { request: route, reserve: checkAccounts(route, lookup) };
}

function queryFor(request: DeBridgeDlnRequest): Query {
  return Object.freeze({
    ...request, srcChainId: String(request.srcChainId), dstChainId: String(request.dstChainId),
    dstChainTokenOutAmount: "auto", prependOperatingExpenses: "false",
    srcAllowedCancelBeneficiary: request.srcChainOrderAuthorityAddress,
    dstChainOrderAuthorityAddress: request.dstChainTokenOutRecipient,
  });
}

/**
 * Direct DlnSource.createSaltedOrder only. Check the canonical ABI layout,
 * including offsets, padding and empty bytes. Reject substituted dynamic
 * fields and trailing instructions.
 */
function checkOrder(
  data: unknown, order: unknown, request: DeBridgeDlnRequest, output: bigint, lookup: Lookup,
): string | null {
  const details = fields(order, ["salt", "metadata", "approximateFulfillmentDelay"]);
  const { salt, metadata } = details;
  check(typeof salt === "number" && Number.isSafeInteger(salt) && salt >= 0);
  check(typeof metadata === "string" && metadata.length <= 2050 && /^0x(?:[a-fA-F0-9]{2})*$/.test(metadata));
  if ("approximateFulfillmentDelay" in details) {
    const delay = details.approximateFulfillmentDelay;
    check(typeof delay === "number" && Number.isSafeInteger(delay) && delay >= 0);
  }
  const bytes = metadata.slice(2).toLowerCase();
  const padded = bytes.padEnd(Math.ceil(bytes.length / 64) * 64, "0");
  const openLength = 10 + 30 * 64 + padded.length;
  check(typeof data === "string" && (data.length === openLength || data.length === openLength + 64));
  check(/^0xb9303701[0-9a-fA-F]+$/.test(data));
  const args = data.slice(10).toLowerCase();
  const word = (at: number) => args.slice(at * 64, (at + 1) * 64);
  const integer = (at: number) => BigInt("0x" + word(at));
  const dynamicAddress = (at: number, expected: string) => {
    check(integer(at) === 20n && word(at + 1) === expected.slice(2).padEnd(64, "0"));
  };

  // A restricted taker adds one padded word after word 23.
  const restricted = data.length !== openLength;
  const shifted = (at: number) => restricted ? at + 1 : at;
  const shiftedOffset = (at: number) => BigInt(shifted(at) * 32);

  // Tuple, salt, empty affiliate fee, no referral, empty permit, metadata.
  check(integer(0) === 6n * 32n && integer(1) === BigInt(salt));
  check(integer(2) === shiftedOffset(27) && integer(3) === 0n && integer(4) === shiftedOffset(28));
  check(integer(5) === shiftedOffset(29) && integer(shifted(27)) === 0n && integer(shifted(28)) === 0n);
  check(integer(shifted(29)) === BigInt(bytes.length / 2) && args.slice(shifted(30) * 64) === padded);

  // OrderCreation. Dynamic offsets here are relative to the tuple at word six.
  check(word(6) === request.srcChainTokenIn.slice(2).padStart(64, "0"));
  check(integer(7) === units(request.srcChainTokenInAmount));
  check(integer(8) === 11n * 32n && integer(9) === output && integer(10) === BigInt(request.dstChainId));
  check(integer(11) === 13n * 32n);
  check(word(12) === request.srcChainOrderAuthorityAddress.slice(2).padStart(64, "0"));
  check(integer(13) === 15n * 32n && integer(14) === 17n * 32n);
  check(integer(15) === shiftedOffset(18) && integer(16) === shiftedOffset(19));
  dynamicAddress(17, request.dstChainTokenOut);
  dynamicAddress(19, request.dstChainTokenOutRecipient);
  dynamicAddress(21, request.dstChainTokenOutRecipient); // Only this user can initiate cancellation.
  check(integer(shifted(24)) === 0n); // No external call.
  dynamicAddress(shifted(25), request.srcChainOrderAuthorityAddress);
  if (!restricted) {
    check(integer(23) === 0n);
    return null;
  }
  const allowedTaker = address("0x" + word(24).slice(0, 40));
  dynamicAddress(23, allowedTaker);
  check(lookup(request.dstChainId, allowedTaker) !== "bark");
  return allowedTaker;
}

function checkDisplayFields(record: Record<string, unknown>, names: readonly string[]): void {
  for (const name of names) {
    if (!(name in record)) continue;
    const value = record[name];
    check(typeof value === "number" && Number.isFinite(value));
  }
}

function checkUsd(value: unknown): void {
  check(typeof value === "string" && /^[0-9]+(?:\.[0-9]+)?$/.test(value));
}

function checkTransactionFee(value: unknown): void {
  const fee = fields(value, ["total", "details", "approximateUsdValue"]);
  units(fee.total);
  checkDisplayFields(fee, ["approximateUsdValue"]);
  const details = fields(fee.details, ["gasLimit", "gasPrice", "baseFee", "maxFeePerGas", "maxPriorityFeePerGas"]);
  for (const amount of Object.values(details)) units(amount);
}

function token(value: unknown, chain: number, expected: string, decimals: number, source: boolean) {
  const display = source ? ["approximateUsdValue", "originApproximateUsdValue"]
    : ["approximateUsdValue", "recommendedApproximateUsdValue", "maxTheoreticalApproximateUsdValue",
      "withoutAdditionalTakerRewardsApproximateUsdValue"];
  const extra = source ? ["approximateOperatingExpense", "mutatedWithOperatingExpense"]
    : ["recommendedAmount", "maxTheoreticalAmount", "withoutAdditionalTakerRewardsAmount"];
  const asset = fields(value, ["chainId", "address", "amount", "decimals", "name", "symbol", ...display, ...extra]);
  check(asset.chainId === chain && address(asset.address) === expected && asset.decimals === decimals);
  for (const key of ["name", "symbol"]) {
    if (key in asset) check(typeof asset[key] === "string");
  }
  checkDisplayFields(asset, display);
  const amount = units(asset.amount);
  check(amount > 0n);
  if ("mutatedWithOperatingExpense" in asset) check(asset.mutatedWithOperatingExpense === false);
  if (!source) {
    check(units(asset.recommendedAmount) === amount);
    if ("withoutAdditionalTakerRewardsAmount" in asset) {
      check(units(asset.withoutAdditionalTakerRewardsAmount) === amount);
    }
    if ("maxTheoreticalAmount" in asset) check(units(asset.maxTheoreticalAmount) >= amount);
  }
  const expense = "approximateOperatingExpense" in asset ? units(asset.approximateOperatingExpense) : undefined;
  return { amount, expense };
}

function costs(value: unknown, request: DeBridgeDlnRequest, output: bigint, protocolBps: bigint) {
  // DLN's REST response example uses estimation.costsDetails and string chain ids.
  check(Array.isArray(value) && Object.getPrototypeOf(value) === Array.prototype);
  const length = Object.getOwnPropertyDescriptor(value, "length");
  check(length?.value === 3 && Reflect.ownKeys(value).length === 4);
  let balance = units(request.srcChainTokenInAmount);
  function deduct(index: number, type: string, chain: number, asset: string): string {
    const item = Object.getOwnPropertyDescriptor(value, index);
    check(item?.enumerable && Object.hasOwn(item, "value"));
    const step = fields(item.value, ["type", "chain", "tokenIn", "tokenOut", "amountIn", "amountOut", "payload"]);
    check(step.type === type && step.chain === String(chain));
    check(address(step.tokenIn) === asset && address(step.tokenOut) === asset);
    const payload = fields(step.payload, ["feeAmount", "feeBps", "feeApproximateUsdValue", "estimatedVolatilityBps"]);
    const fee = units(payload.feeAmount);
    check(units(step.amountIn) === balance && fee < balance && units(step.amountOut) === balance - fee);
    if (index === 0 || "feeBps" in payload) {
      const rate = units(payload.feeBps);
      check(rate <= 10_000n && fee === balance * rate / 10_000n);
      if (index === 0) check(rate === protocolBps);
    }
    if ("feeApproximateUsdValue" in payload) checkUsd(payload.feeApproximateUsdValue);
    if ("estimatedVolatilityBps" in payload) units(payload.estimatedVolatilityBps);
    balance -= fee;
    return fee.toString();
  }
  const protocolFee = deduct(0, "DlnProtocolFee", request.srcChainId, request.srcChainTokenIn);
  const solverMargin = deduct(1, "TakerMargin", request.dstChainId, request.dstChainTokenOut);
  const operatingExpenses = deduct(2, "EstimatedOperatingExpenses", request.dstChainId, request.dstChainTokenOut);
  check(balance === output);
  return { protocolFee, solverMargin, operatingExpenses };
}

function sourcePin(escrow: string, request: DeBridgeDlnRequest, lookup: Lookup) {
  check(escrow !== request.srcChainOrderAuthorityAddress && escrow !== request.srcChainTokenIn);
  const pin = fields(lookup(request.srcChainId, escrow), [
    "kind", "unfulfilledRefund", "protocolFeeBps", "fixedNativeFee",
  ]);
  check(pin.kind === "dln-source" && pin.unfulfilledRefund === "full-input-and-fixed-fee");
  return { protocolFeeBps: units(pin.protocolFeeBps), fixedNativeFee: units(pin.fixedNativeFee) };
}

function readQuote(value: unknown, request: DeBridgeDlnRequest, reserve: ReservePin, lookup: Lookup): PinnedQuote {
  const { decimals } = reserve;
  const display = ["userPoints", "integratorPoints", "actualUserPoints", "actualIntegratorPoints", "usdPriceImpact"];
  const body = fields(value, [
    "estimation", "tx", "order", "orderId", "fixFee", "protocolFee", "protocolFeeApproximateUsdValue",
    "estimatedTransactionFee", ...display,
  ]);
  checkDisplayFields(body, display);
  if ("protocolFeeApproximateUsdValue" in body) checkUsd(body.protocolFeeApproximateUsdValue);
  if ("estimatedTransactionFee" in body) checkTransactionFee(body.estimatedTransactionFee);
  // An opaque tracking id never establishes identity or grants authority.
  if ("orderId" in body) check(typeof body.orderId === "string" && /^0x[0-9a-fA-F]{64}$/.test(body.orderId));
  const tx = fields(body.tx, ["data", "to", "value"]);
  const escrow = address(tx.to);
  const pin = sourcePin(escrow, request, lookup);
  const fixedNativeFee = units(body.fixFee);
  check(fixedNativeFee === units(tx.value) && fixedNativeFee === pin.fixedNativeFee);

  const estimate = fields(body.estimation, [
    "srcChainTokenIn", "dstChainTokenOut", "costsDetails", "recommendedSlippage",
  ]);
  checkDisplayFields(estimate, ["recommendedSlippage"]);
  const src = token(estimate.srcChainTokenIn, request.srcChainId, request.srcChainTokenIn, decimals, true);
  const dst = token(estimate.dstChainTokenOut, request.dstChainId, request.dstChainTokenOut, decimals, false);
  check(src.amount === units(request.srcChainTokenInAmount));
  const fees = costs(estimate.costsDetails, request, dst.amount, pin.protocolFeeBps);
  if (src.expense !== undefined) check(src.expense === units(fees.operatingExpenses));
  if ("protocolFee" in body) check(body.protocolFee === fees.protocolFee);
  checkAccounts(request, lookup, reserve);
  const allowedTaker = checkOrder(tx.data, body.order, request, dst.amount, lookup);

  // The protocol fee is inside the gross input. Margin and operating costs
  // reduce a fill only. Cancellation restores the gross input plus native fee.
  return Object.freeze({
    ...request, dstChainTokenOutAmount: dst.amount.toString(), allowedTaker, barkFeeBps: 0,
    srcChainTokenInDecimals: decimals, dstChainTokenOutDecimals: decimals,
    ...fees, fixedNativeFee: fixedNativeFee.toString(),
    recovery: Object.freeze({
      escrow, dstChainOrderAuthorityAddress: request.dstChainTokenOutRecipient,
      srcAllowedCancelBeneficiary: request.srcChainOrderAuthorityAddress,
      srcChainTokenRefund: request.srcChainTokenInAmount, srcChainNativeRefund: fixedNativeFee.toString(),
    }),
  });
}

// Shared by the DLN clients, bridge selector and escrow reader. Internal to this package.
export {
  address, check, checkAccounts, fields, prepare, requestFields, sourcePin, TIMEOUT_MS, units, type Lookup, type ReservePin,
};
type Unavailable = Extract<DeBridgeDlnResult, { status: "unavailable" }>;

/** One deadline covers preparation, transport and validation for either read. */
export async function readDln<T>(start: () => {
  request(signal: AbortSignal): ReturnType<DeBridgeDlnTransport["request"]>;
  parse(body: unknown): T;
}, signal?: AbortSignal): Promise<T | Unavailable> {
  const controller = new AbortController();
  const deadline = performance.now() + TIMEOUT_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Resolve independently of the transport. Keep the caller's abort reason private.
  let interrupt: () => void;
  const cancelled = new Promise<void>(resolve => { interrupt = resolve; });
  const cancel = () => {
    interrupt();
    controller.abort();
  };
  let listening = false;
  let failure: "invalid-request" | "transport-error" | "invalid-response" = "invalid-request";
  function stopped(): Unavailable | undefined {
    if (signal?.aborted) return { status: "unavailable", reason: "aborted" };
    if (controller.signal.aborted || performance.now() >= deadline) {
      controller.abort();
      return { status: "unavailable", reason: "timeout" };
    }
  }
  try {
    if (signal !== undefined && !(signal instanceof AbortSignal)) return { status: "unavailable", reason: failure };
    if (signal?.aborted) return { status: "unavailable", reason: "aborted" };
    const operation = start();
    const before = stopped();
    if (before) return before;
    signal?.addEventListener("abort", cancel, { once: true });
    listening = true;
    timer = setTimeout(cancel, Math.ceil(deadline - performance.now()));
    failure = "transport-error";
    const response = await Promise.race([operation.request(controller.signal), cancelled]);
    const after = stopped();
    if (after) return after;
    failure = "invalid-response";
    const { status, body } = fields(response, ["status", "body"]);
    if (status !== 200) return { status: "unavailable", reason: "http-error" };
    const result = operation.parse(body);
    return stopped() ?? result;
  } catch {
    return stopped() ?? { status: "unavailable", reason: failure };
  } finally {
    clearTimeout(timer);
    if (listening) signal?.removeEventListener("abort", cancel);
  }
}

export async function quoteDeBridgeDln(
  input: DeBridgeDlnRequest, lookup: Lookup, transport: DeBridgeDlnTransport, signal?: AbortSignal,
): Promise<DeBridgeDlnResult> {
  return readDln(() => {
    const { request, reserve } = prepare(fields(input, requestFields), transport.cluster, lookup);
    const query = queryFor(request);
    return {
      request: signal => transport.request({
        method: "GET", path: "/v1.0/dln/order/create-tx", query, redirect: "error", signal,
      }),
      parse: body => ({ status: "indicative" as const, quote: readQuote(body, request, reserve, lookup) }),
    };
  }, signal);
}

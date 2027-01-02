import {
  address, check, checkAccounts, fields, prepare, readDln, requestFields, sourcePin, units,
  type DeBridgeDlnQuote, type DeBridgeDlnResult, type DeBridgeDlnTransport, type Lookup,
} from "./debridge-dln-quote.js";

export interface DeBridgeDlnStatusRequest {
  /** Supply the observed creation ID and its original direct quote together.
   * The indicative provider tracking ID alone cannot establish this binding. */
  readonly orderId: string;
  readonly quote: DeBridgeDlnQuote;
}

export interface DeBridgeDlnStatusTransport {
  readonly cluster: DeBridgeDlnTransport["cluster"];
  /** One isolated GET with bounded JSON reading. Reject duplicate keys and redirects. */
  request(call: {
    readonly method: "GET";
    readonly path: `/v1.0/dln/order/${string}`;
    readonly redirect: "error";
    readonly signal: AbortSignal;
  }): Promise<{ readonly status: number; readonly body: unknown }>;
}

export interface DeBridgeDlnStatusEvidence {
  readonly account: Lookup;
  /**
   * Independent local evidence for the cancellation message at read time.
   * The host must verify its contents, validator quorum and unspent status.
   * A sent message alone cannot prove claim readiness.
   */
  readonly claim?: (orderId: string) => "unknown" | {
    readonly status: "confirmed-unclaimed";
    readonly orderId: string;
    readonly srcChainId: number;
    readonly escrow: string;
    readonly beneficiary: string;
  };
}

type Failure = Extract<DeBridgeDlnResult, { status: "unavailable" }>["reason"];
type Observation =
  | { status: "open"; providerStatus: "Created"; canCancelAndRecover: true }
  | { status: "fulfilled"; providerStatus: "Fulfilled" | "SentUnlock" | "ClaimedUnlock"; canCancelAndRecover: false }
  | { status: "cancelled"; providerStatus: "OrderCancelled" | "SentOrderCancel" | "ClaimedOrderCancel";
      canCancelAndRecover: false }
  | { status: "claimable-by-user"; providerStatus: "SentOrderCancel"; canCancelAndRecover: false };

/** A cancellation can only start once. Claim eligibility never implies receipt. */
export type DeBridgeDlnStatus = Readonly<{ barkFeeBps: 0 } & (
  | ({ orderId: string } & Observation)
  | { status: "unknown"; canCancelAndRecover: false; reason: Failure }
)>;

function id(value: unknown): string {
  check(typeof value === "string" && /^0x[0-9a-fA-F]{64}$/.test(value) && !/^0x0+$/.test(value));
  return value.toLowerCase();
}

/** Snapshot the quoted terms before yielding control to the transport. */
function expectedOrder(input: DeBridgeDlnStatusRequest, cluster: string, lookup: Lookup) {
  const request = fields(input, ["orderId", "quote"]);
  const orderId = id(request.orderId);
  const quote = fields(request.quote, [
    ...requestFields, "dstChainTokenOutAmount", "allowedTaker", "barkFeeBps", "protocolFee",
    "fixedNativeFee", "solverMargin", "operatingExpenses", "recovery",
    "srcChainTokenInDecimals", "dstChainTokenOutDecimals",
  ]);
  const { request: route, reserve } = prepare(quote, cluster, lookup);
  // DLN offers carry integer units alone. Always require both host pins.
  if ("srcChainTokenInDecimals" in quote || "dstChainTokenOutDecimals" in quote) {
    check(quote.srcChainTokenInDecimals === reserve.decimals && quote.dstChainTokenOutDecimals === reserve.decimals);
  }
  const recovery = fields(quote.recovery, [
    "escrow", "dstChainOrderAuthorityAddress", "srcAllowedCancelBeneficiary",
    "srcChainTokenRefund", "srcChainNativeRefund",
  ]);
  const escrow = address(recovery.escrow);
  const pin = sourcePin(escrow, route, lookup);
  check(address(recovery.dstChainOrderAuthorityAddress) === route.dstChainTokenOutRecipient);
  check(address(recovery.srcAllowedCancelBeneficiary) === route.srcChainOrderAuthorityAddress);
  check(recovery.srcChainTokenRefund === route.srcChainTokenInAmount);
  check(units(quote.fixedNativeFee) === pin.fixedNativeFee && recovery.srcChainNativeRefund === quote.fixedNativeFee);
  check(quote.barkFeeBps === 0 && pin.protocolFeeBps <= 10_000n);

  // The direct order's give offer excludes the refundable protocol fee.
  const gross = units(route.srcChainTokenInAmount);
  const fee = units(quote.protocolFee);
  check(fee === gross * pin.protocolFeeBps / 10_000n);
  const give = gross - fee;
  const take = units(quote.dstChainTokenOutAmount);
  check(take > 0n && take + units(quote.solverMargin) + units(quote.operatingExpenses) === give);
  const taker = quote.allowedTaker === null ? null : address(quote.allowedTaker);
  if (taker !== null) check(lookup(route.dstChainId, taker) !== "bark");
  return { orderId, route, reserve, escrow, pin, give, take, taker, lookup };
}

type Expected = ReturnType<typeof expectedOrder> & { makerOrderNonce?: number };

function checkOffer(value: unknown, chain: number, token: string, amount: bigint): void {
  const offer = fields(value, ["chainId", "tokenAddress", "amount"]);
  check(offer.chainId === String(chain) && address(offer.tokenAddress) === token && units(offer.amount) === amount);
}

// Query fresh evidence through the same lookup used before the GET.
function recheck(expected: Expected): void {
  const { route, reserve, escrow, pin, taker, lookup } = expected;
  checkAccounts(route, lookup, reserve);
  const current = sourcePin(escrow, route, lookup);
  check(current.fixedNativeFee === pin.fixedNativeFee && current.protocolFeeBps === pin.protocolFeeBps);
  if (taker !== null) check(lookup(route.dstChainId, taker) !== "bark");
}

function checkOrder(value: unknown, expected: Expected): void {
  const { route, give, take, taker } = expected;
  const order = fields(value, [
    "makerOrderNonce", "makerSrc", "giveOffer", "receiverDst", "takeOffer", "givePatchAuthoritySrc",
    "orderAuthorityAddressDst", "allowedTakerDst", "allowedCancelBeneficiarySrc", "externalCall",
  ]);
  const { makerOrderNonce, allowedTakerDst } = order;
  check(typeof makerOrderNonce === "number" && Number.isSafeInteger(makerOrderNonce) && makerOrderNonce >= 0);
  if (Object.hasOwn(expected, "makerOrderNonce")) check(makerOrderNonce === expected.makerOrderNonce);
  check(!("externalCall" in order) || order.externalCall === null || order.externalCall === "0x");
  const unrestricted = !("allowedTakerDst" in order) || allowedTakerDst === null || allowedTakerDst === "0x";
  check((unrestricted ? null : address(allowedTakerDst)) === taker);
  checkOffer(order.giveOffer, route.srcChainId, route.srcChainTokenIn, give);
  checkOffer(order.takeOffer, route.dstChainId, route.dstChainTokenOut, take);

  const authority = address(order.orderAuthorityAddressDst);
  const beneficiary = address(order.allowedCancelBeneficiarySrc);
  check(authority === route.dstChainTokenOutRecipient && address(order.receiverDst) === authority);
  check(beneficiary === route.srcChainOrderAuthorityAddress && address(order.givePatchAuthoritySrc) === beneficiary);
  check(address(order.makerSrc) === beneficiary);
  recheck(expected);
}

function claimReady(expected: Expected, evidence: DeBridgeDlnStatusEvidence): boolean {
  const { claim: readClaim } = evidence;
  if (readClaim === undefined) return false;
  const proof = Reflect.apply(readClaim, evidence, [expected.orderId]);
  if (proof !== "unknown") {
    const claim = fields(proof, ["status", "orderId", "srcChainId", "escrow", "beneficiary"]);
    check(claim.status === "confirmed-unclaimed" && id(claim.orderId) === expected.orderId);
    check(claim.srcChainId === expected.route.srcChainId && address(claim.escrow) === expected.escrow);
    check(address(claim.beneficiary) === expected.route.srcChainOrderAuthorityAddress);
  }
  // The host may refresh account evidence while checking the claim.
  recheck(expected);
  return proof !== "unknown";
}

function observe(value: unknown, expected: Expected, evidence: DeBridgeDlnStatusEvidence): Observation {
  const body = fields(value, ["orderId", "status", "orderStruct", "externalCallState"]);
  check(id(body.orderId) === expected.orderId);
  check(!("externalCallState" in body) || body.externalCallState === "NoExtCall");
  checkOrder(body.orderStruct, expected);
  const providerStatus = body.status;
  switch (providerStatus) {
    case "Created":
      return { status: "open", providerStatus, canCancelAndRecover: true };
    case "Fulfilled":
    case "SentUnlock":
    case "ClaimedUnlock":
      return { status: "fulfilled", providerStatus, canCancelAndRecover: false };
    case "SentOrderCancel":
      return { status: claimReady(expected, evidence) ? "claimable-by-user" : "cancelled",
        providerStatus, canCancelAndRecover: false };
    case "OrderCancelled":
    case "ClaimedOrderCancel":
      return { status: "cancelled", providerStatus, canCancelAndRecover: false };
    default:
      throw new TypeError("Unknown DLN status");
  }
}

// The offline escrow reader checks the same full order without making a request.
export { claimReady, expectedOrder, observe };

/** Read the full order. The compact status endpoint omits recovery rights. */
export async function readDeBridgeDlnStatus(
  input: DeBridgeDlnStatusRequest, evidence: DeBridgeDlnStatusEvidence,
  transport: DeBridgeDlnStatusTransport, signal?: AbortSignal,
): Promise<DeBridgeDlnStatus> {
  const result = await readDln(() => {
    const expected = expectedOrder(input, transport.cluster, evidence.account);
    const { orderId } = expected;
    return {
      request: signal => transport.request({
        method: "GET", path: `/v1.0/dln/order/${orderId}`, redirect: "error", signal,
      }),
      parse: body => ({ ...observe(body, expected, evidence), orderId, barkFeeBps: 0 as const }),
    };
  }, signal);
  if (result.status === "unavailable") {
    return Object.freeze({ status: "unknown", canCancelAndRecover: false, barkFeeBps: 0, reason: result.reason });
  }
  return Object.freeze(result);
}

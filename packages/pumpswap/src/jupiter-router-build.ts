/**
 * Jupiter Router v2, ExactIn. Only a host-supplied test transport can run.
 * The result contains untrusted instructions for checkJupiterRouterBuild.
 * Actual on-chain effects still need independent verification.
 */
import { applyBps, PublicKey } from "@bark/solana";

export interface JupiterRouterBuildRequest {
  readonly inputMint: string;
  readonly outputMint: string;
  readonly amount: string;
  readonly taker: string;
  readonly slippageBps?: number;
}

type Query = Readonly<Omit<JupiterRouterBuildRequest, "slippageBps"> & {
  slippageBps?: string;
  transactionVersion: "0";
}>;

export interface JupiterRouterTransport {
  readonly cluster: "localnet" | "devnet";
  /** One attempt, including reading the JSON body. No redirects or retries. */
  request(call: {
    readonly method: "GET";
    readonly path: "/swap/v2/build";
    readonly query: Query;
    readonly redirect: "error";
    readonly signal: AbortSignal;
  }): Promise<{ status: number; body: unknown }>;
}

export interface JupiterRouterInstruction {
  readonly programId: string;
  readonly accounts: readonly { readonly pubkey: string; readonly isSigner: boolean; readonly isWritable: boolean }[];
  readonly data: string;
}

export interface JupiterRouterBuild {
  readonly inputMint: string;
  readonly outputMint: string;
  readonly inAmount: string;
  readonly outAmount: string;
  readonly otherAmountThreshold: string;
  readonly swapMode: "ExactIn";
  readonly slippageBps: number;
  readonly taker: string;
  readonly barkFeeBps: 0;
  readonly transactionVersion: 0;
  readonly computeBudgetInstructions: readonly JupiterRouterInstruction[];
  readonly setupInstructions: readonly JupiterRouterInstruction[];
  readonly swapInstruction: JupiterRouterInstruction;
  readonly cleanupInstruction: JupiterRouterInstruction | null;
  readonly otherInstructions: readonly JupiterRouterInstruction[];
  readonly tipInstruction: null;
  readonly addressesByLookupTableAddress: Readonly<Record<string, readonly string[]>> | null;
  readonly blockhashWithMetadata: {
    readonly blockhash: readonly number[];
    readonly lastValidBlockHeight: number;
  };
}

export type JupiterRouterBuildResult =
  | { ok: true; build: JupiterRouterBuild }
  | { ok: false; reason: "invalid-request" | "invalid-response" | "http-error" | "transport-error" | "timeout" };

const BUDGET_MS = 1_500;
const DEFAULT_SLIPPAGE_BPS = 50;
const U64_MAX = (1n << 64n) - 1n;

function check(condition: unknown): asserts condition {
  if (!condition) throw new TypeError("Invalid Router data");
}

// Snapshot own data properties without invoking getters.
function fields(value: unknown, allowed?: readonly string[]): Record<string, unknown> {
  check(value !== null && typeof value === "object" && !Array.isArray(value));
  const proto = Object.getPrototypeOf(value);
  check(proto === Object.prototype || proto === null);
  const copy: Record<string, unknown> = Object.create(null);
  for (const key of Reflect.ownKeys(value)) {
    check(typeof key === "string" && (!allowed || allowed.includes(key)));
    const property = Object.getOwnPropertyDescriptor(value, key);
    check(property && "value" in property && property.enumerable);
    copy[key] = property.value;
  }
  return copy;
}

function publicKey(value: unknown): string {
  check(typeof value === "string" && value.length >= 32 && value.length <= 44);
  return new PublicKey(value).toBase58();
}

function parseUnits(value: unknown): bigint {
  check(typeof value === "string" && /^(0|[1-9][0-9]{0,19})$/.test(value));
  const amount = BigInt(value);
  check(amount <= U64_MAX);
  return amount;
}

function buildQuery(request: JupiterRouterBuildRequest): Query {
  // Refuse even inherited fee and payer controls before selecting the wire fields.
  for (const field of ["platformFeeBps", "feeAccount", "referralAccount", "referralFee", "tipAmount", "payer"]) {
    check(!(field in request));
  }
  const { inputMint, outputMint, amount, taker, slippageBps } = fields(request, [
    "inputMint", "outputMint", "amount", "taker", "slippageBps",
  ]);
  check(inputMint !== outputMint && typeof amount === "string" && parseUnits(amount) > 0n);
  check(slippageBps === undefined || (typeof slippageBps === "number" &&
    Number.isInteger(slippageBps) && slippageBps >= 0 && slippageBps <= 10_000));
  return Object.freeze({
    inputMint: publicKey(inputMint), outputMint: publicKey(outputMint), amount, taker: publicKey(taker),
    transactionVersion: "0",
    ...(slippageBps === undefined ? {} : { slippageBps: String(slippageBps) }),
  });
}

function isZero(value: unknown): boolean {
  return value === 0 || value === "0";
}

// /build normally omits platform fees. Check every supplied representation independently.
function checkFees(body: Record<string, unknown>): void {
  for (const name of ["platformFeeBps", "platformFeeAmount", "feeBps"]) {
    if (name in body) check(isZero(body[name]));
  }
  if (!("platformFee" in body) || body.platformFee === null || isZero(body.platformFee)) return;
  const fee = fields(body.platformFee, ["amount", "feeBps"]);
  check(Object.keys(fee).length > 0 && Object.values(fee).every(isZero));
}

function list<T>(value: unknown, item: (entry: unknown) => T): T[] {
  check(Array.isArray(value) && Object.getPrototypeOf(value) === Array.prototype);
  const length: number = Object.getOwnPropertyDescriptor(value, "length")!.value;
  // Only dense JSON arrays. Never discard attached signatures or fee fields.
  check(length <= 256 && Reflect.ownKeys(value).length === length + 1);
  return Array.from({ length }, (_, index) => {
    const entry = Object.getOwnPropertyDescriptor(value, index);
    check(entry && "value" in entry && entry.enumerable);
    return item(entry.value);
  });
}

// Check discarded metadata too. Only the documented containers may nest.
const FEE_FIELDS = ["platformFee", "platformFeeBps", "platformFeeAmount", "feeBps"];

function routeFields(value: unknown, scalars: string[], containers: string[] = []) {
  const data = fields(value, [...scalars, ...containers, ...FEE_FIELDS]);
  checkFees(data);
  for (const name of scalars) {
    const field = data[name];
    check(field === undefined || field === null || typeof field === "string" || Number.isFinite(field));
  }
  return data;
}

function checkRoutePlan(value: unknown): void {
  list(value, step => {
    const hop = routeFields(step, ["percent", "bps", "usdValue", "hopSlippageBps"], ["swapInfo", "candidateSwaps"]);
    routeFields(hop.swapInfo, ["ammKey", "label", "inputMint", "outputMint", "inAmount", "outAmount", "feeAmount", "feeMint"]);
    if (hop.candidateSwaps != null) {
      list(hop.candidateSwaps, candidate => routeFields(candidate, ["ammKey", "label", "outAmount", "bps"]));
    }
  });
}

function parseInstruction(value: unknown, taker: string): JupiterRouterInstruction {
  const { programId, accounts, data } = fields(value, ["programId", "accounts", "data"]);
  // No instruction may exceed the Solana packet limit, even before assembly.
  check(typeof data === "string" && data.length <= 1644);
  const bytes = atob(data);
  check(bytes.length <= 1232 && btoa(bytes) === data);
  return {
    programId: publicKey(programId),
    accounts: list(accounts, entry => {
      const { pubkey, isSigner, isWritable } = fields(entry, ["pubkey", "isSigner", "isWritable"]);
      check(typeof isSigner === "boolean" && typeof isWritable === "boolean");
      check(!isSigner || pubkey === taker);
      return { pubkey: publicKey(pubkey), isSigner, isWritable };
    }),
    data,
  };
}

function parseLookupTables(value: unknown): JupiterRouterBuild["addressesByLookupTableAddress"] {
  if (value === null) return null;
  const tables = Object.entries(fields(value));
  check(tables.length <= 256);
  return Object.fromEntries(tables.map(([table, addresses]) => [publicKey(table), list(addresses, publicKey)]));
}

function parseBlockhashMetadata(value: unknown): JupiterRouterBuild["blockhashWithMetadata"] {
  const { blockhash, lastValidBlockHeight, fetchedAt } = fields(value, ["blockhash", "lastValidBlockHeight", "fetchedAt"]);
  if (fetchedAt != null) {
    const time = fields(fetchedAt, ["secs_since_epoch", "nanos_since_epoch"]);
    check(Number.isSafeInteger(time.secs_since_epoch) && Number.isSafeInteger(time.nanos_since_epoch));
  }
  check(typeof lastValidBlockHeight === "number" && Number.isSafeInteger(lastValidBlockHeight) && lastValidBlockHeight > 0);
  const bytes = list(blockhash, byte => {
    check(typeof byte === "number" && Number.isInteger(byte) && byte >= 0 && byte <= 255);
    return byte;
  });
  check(bytes.length === 32);
  return { blockhash: bytes, lastValidBlockHeight };
}

function parseRouterBuild(value: unknown, query: Query): JupiterRouterBuild {
  const body = fields(value, [
    "inputMint", "outputMint", "inAmount", "taker", "swapMode", "slippageBps", "outAmount", "otherAmountThreshold",
    "transactionVersion", "priceImpactPct", "routePlan", "computeBudgetInstructions", "setupInstructions",
    "swapInstruction", "cleanupInstruction", "otherInstructions", "tipInstruction", "addressesByLookupTableAddress",
    "blockhashWithMetadata", ...FEE_FIELDS,
  ]);
  checkFees(body);
  if ("priceImpactPct" in body) check(typeof body.priceImpactPct === "string");
  if ("routePlan" in body) checkRoutePlan(body.routePlan);
  const { inputMint, outputMint, taker, amount } = query;
  const { outAmount, otherAmountThreshold, slippageBps } = body;
  check(body.transactionVersion === 0 && body.swapMode === "ExactIn");
  check(body.inputMint === inputMint && body.outputMint === outputMint && body.inAmount === amount);
  check(!("taker" in body) || body.taker === taker);
  check(slippageBps === (query.slippageBps === undefined ? DEFAULT_SLIPPAGE_BPS : Number(query.slippageBps)));
  check(typeof outAmount === "string" && typeof otherAmountThreshold === "string");
  const out = parseUnits(outAmount);
  const minimum = parseUnits(otherAmountThreshold);
  const floor = applyBps(out, 10_000 - slippageBps, "floor");
  check(out > 0n && (minimum === floor || minimum === applyBps(out, 10_000 - slippageBps, "ceil")));
  check(minimum > 0n || slippageBps === 10_000);
  check(!("tipInstruction" in body) || body.tipInstruction === null);

  const readInstruction = (entry: unknown) => parseInstruction(entry, taker);
  const swapInstruction = readInstruction(body.swapInstruction);
  check(swapInstruction.data.length > 0 && swapInstruction.accounts.some(account => account.isSigner));
  return {
    inputMint, outputMint, inAmount: amount, outAmount, otherAmountThreshold, taker, slippageBps,
    swapMode: "ExactIn", transactionVersion: 0, barkFeeBps: 0,
    computeBudgetInstructions: list(body.computeBudgetInstructions, readInstruction),
    setupInstructions: list(body.setupInstructions, readInstruction),
    swapInstruction,
    cleanupInstruction: body.cleanupInstruction === null ? null : readInstruction(body.cleanupInstruction),
    otherInstructions: list(body.otherInstructions, readInstruction),
    tipInstruction: null,
    addressesByLookupTableAddress: parseLookupTables(body.addressesByLookupTableAddress),
    blockhashWithMetadata: parseBlockhashMetadata(body.blockhashWithMetadata),
  };
}

/** @internal Recheck the adapter output and host inputs at the point of inspection. */
export function snapshotRouterCheckInputs(request: JupiterRouterBuildRequest, value: unknown, policy: unknown) {
  const query = buildQuery(request);
  const { cluster, payer, barkFeeAccounts } = fields(policy, ["cluster", "payer", "barkFeeAccounts"]);
  check(cluster === "devnet" || cluster === "localnet");
  check(payer === query.taker);
  const accounts = list(barkFeeAccounts, publicKey);
  check(accounts.length > 0);

  // Only the adapter supplies barkFeeBps. Never accept that field on the wire.
  const { barkFeeBps, ...body } = fields(value);
  check(barkFeeBps === 0 && body.taker === query.taker && body.tipInstruction === null);
  const build = parseRouterBuild(body, query);
  return { build, payer: query.taker, barkFeeAccounts: accounts };
}

/** No default host, signing, submission or alternative route. Errors omit provider and wallet data. */
export async function buildJupiterRouter(
  request: JupiterRouterBuildRequest,
  transport: JupiterRouterTransport,
): Promise<JupiterRouterBuildResult> {
  let query: Query;
  try {
    check(transport.cluster === "localnet" || transport.cluster === "devnet");
    query = buildQuery(request);
  } catch {
    return { ok: false, reason: "invalid-request" };
  }

  const controller = new AbortController();
  const { signal } = controller;
  const deadline = performance.now() + BUDGET_MS;
  // Aborting alone leaves a non-cooperative transport pending indefinitely.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>(resolve => {
    timer = setTimeout(() => {
      resolve();
      controller.abort();
    }, BUDGET_MS);
  });
  try {
    const response = await Promise.race([
      transport.request({ method: "GET", path: "/swap/v2/build", query, redirect: "error", signal }),
      timeout,
    ]);
    if (signal.aborted || performance.now() >= deadline) return { ok: false, reason: "timeout" };
    if (!response) return { ok: false, reason: "transport-error" };
    if (response.status !== 200) return { ok: false, reason: "http-error" };
    try {
      const build = parseRouterBuild(response.body, query);
      if (performance.now() >= deadline) return { ok: false, reason: "timeout" };
      return { ok: true, build };
    } catch {
      return { ok: false, reason: "invalid-response" };
    }
  } catch {
    return { ok: false, reason: signal.aborted || performance.now() >= deadline ? "timeout" : "transport-error" };
  } finally {
    clearTimeout(timer);
  }
}

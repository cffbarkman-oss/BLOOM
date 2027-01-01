import {
  address, check, fields, quoteDeBridgeDln, TIMEOUT_MS, units, type DeBridgeDlnAccount, type DeBridgeDlnQuote,
  type DeBridgeDlnRequest, type DeBridgeDlnResult, type DeBridgeDlnTransport, type Lookup,
} from "./debridge-dln-quote.js";

/**
 * Picks the bridge quote for one transfer between two test networks: Mayan Swift first, deBridge DLN second.
 *
 *   const choice = await selectBridgeQuote(request, {
 *     mayan: {
 *       ask: (trade, settings) => requestMayanSwiftQuote(trade, { ...settings, transport }), // @bark/venues
 *       escrow: (quote) => ownReviewOf(quote),
 *     },
 *     dln: { lookup, transport: dlnTransport },
 *   }, { budgetMs: 5_000, nowSeconds, signal });
 *
 * The order is the owner's (BRIDGE2, 24 Dec 2026), not a price ranking. deBridge is asked only when Mayan gave
 * no quote in time, or one whose escrow the user may be unable to recover (BRIDGE1, same day). The two amounts
 * are never compared. Both bridges get the same transfer and the same floor, from one checked copy of the request.
 *
 * One time budget covers everything. Part of it is kept back for deBridge, so a silent Mayan cannot use it up.
 * The limit holds even when a client ignores its signal. The answer is frozen, and a late reply is never read.
 *
 * A selected quote is a price to show, not an order. Nothing here signs, sends, retries, stores or logs.
 * Not checked here:
 *   - Which deployment answers. A Mayan quote names no network, so the host must ask a test deployment.
 *   - Whether the host's own evidence is right: `escrow` for Mayan and `lookup` for deBridge.
 *   - What happens later. Before consent, check the age of the quote and the deadline of a Mayan one again.
 */

/** Test networks only, so a mainnet is refused. `mayan` is a chain name, `dln` a chain id where DLN has one. */
const NETWORKS = {
  "solana:devnet": { mayan: "solana", dln: null },
  "solana:testnet": { mayan: "solana", dln: null },
  "solana:localnet": { mayan: "solana", dln: null },
  "eip155:11155111": { mayan: "ethereum", dln: null },
  "eip155:97": { mayan: "bnb", dln: 97 },
  "eip155:421614": { mayan: "arbitrum", dln: null },
  "eip155:84532": { mayan: "base", dln: 84532 },
  "eip155:998": { mayan: "hyperevm", dln: null },
} as const;
export type BridgeQuoteNetwork = keyof typeof NETWORKS;

/** `token` is the mint on Solana and the token contract on an EVM chain. */
export type BridgeQuoteAsset = Readonly<{ network: BridgeQuoteNetwork; token: string; decimals: number }>;

/** Exactly these fields, the ones of `BridgeSessionRequest` in @bark/api-client. Amounts are in base units. */
export type BridgeQuoteRequest = Readonly<{
  from: BridgeQuoteAsset; to: BridgeQuoteAsset;
  /** What leaves the sender. */
  amount: bigint;
  /** Both are the user's own wallets. Only the sender may be refunded. */
  sender: string; recipient: string;
  /** The user's own floor for what arrives. */
  acceptAtLeast: bigint;
  /** Only Mayan Swift uses it. */
  slippageBps: number;
}>;

/** The trade as the Mayan client takes it. Amounts are base units. EVM addresses are in lower case. */
export type BridgeMayanTrade = Readonly<
  Record<"sourceChain" | "sourceToken" | "destinationChain" | "destinationToken" | "owner" | "recipient", string>
  & Record<"sourceDecimals" | "destinationDecimals" | "slippageBps", number> & Record<"amount" | "minReceive", bigint>>;

/** What is read of a `MayanSwiftQuote`. The caller gets its other fields back unchanged.
 * `deadline` is in Unix seconds. The two fees are what a refund costs, and null means not reported. */
export type BridgeMayanQuote = Readonly<{
  provider: "mayan-swift"; trade: BridgeMayanTrade; expectedReceive: bigint; minReceive: bigint; deadline: bigint;
  cancelFee: bigint | null; refundFee: bigint | null; barkFeeBps: 0; signable: false;
}>;

/** What is read of a `MayanSwiftResult`. */
export type BridgeMayanResult<Quote> = { readonly ok: true; readonly quote: Quote }
  | { readonly ok: false; readonly reason: string; readonly field: string | null };

/** `budgetMs` covers both bridges together. It is an integer from 2 to 30,000, the limit of the Mayan client.
 * `nowSeconds` gives the current Unix time in whole seconds. It is read after Mayan's reply. */
export type BridgeQuoteOptions = Readonly<{ budgetMs: number; nowSeconds: () => number; signal?: AbortSignal | undefined }>;

export interface BridgeQuoteSources<Quote extends BridgeMayanQuote = BridgeMayanQuote> {
  readonly mayan: {
    /** Asks the Mayan client once, with Mayan's share of the budget. Pass the client's result on unchanged. */
    readonly ask: (trade: BridgeMayanTrade, settings: BridgeQuoteOptions & { readonly signal: AbortSignal }) =>
      Promise<BridgeMayanResult<Quote>>;
    /** The host's own finding for this quote. A Mayan quote proves no refund, so the provider's word does not count.
     * - user-recoverable: both wallets in `quote.trade` are the user's. An unfilled order pays the same token
     *   back to `owner`, less only the two reported costs. Bark has no key and no role in it.
     * - bark: Bark controls the escrow or one of the wallets.
     * - unknown: not proven. BRIDGE1 leaves two cases open: escrow that needs validator signatures, and a refund
     *   in another token. Report both as unknown until the owner decides. */
    readonly escrow: (quote: Quote) => "user-recoverable" | "bark" | "unknown";
  };
  /** As in `quoteDeBridgeDln`, which checks the wallets, the escrow and the refund itself. */
  readonly dln: { readonly lookup: Lookup; readonly transport: DeBridgeDlnTransport };
}

/** Why a bridge was passed over.
 * - unsupported-networks: it does not connect these networks, so it was not asked.
 * - timeout: no answer within its time. That says nothing about whether it has a route.
 * - unavailable: its client gave no quote or failed. `detail` is the client's reason code.
 * - invalid-quote: the quote contradicts the request or itself, has expired, or names a Bark fee.
 * - not-recoverable: nothing proves that the user gets the funds back. `detail` says what is missing. */
export type BridgeQuoteSkip = Readonly<{
  provider: "mayan-swift" | "debridge-dln"; detail: string | null;
  reason: "unsupported-networks" | "timeout" | "unavailable" | "invalid-quote" | "not-recoverable";
}>;

/** `skipped` lists the bridges passed over, in order. When nothing was selected, `reason` is one of these:
 * - invalid-request: the request or a setting is wrong. Asking again with the same input cannot help.
 * - cancelled: the caller's signal fired.
 * - no-route: no bridge gave a usable quote now. `skipped` says why for each of the two. */
export type BridgeQuoteSelection<Quote extends BridgeMayanQuote = BridgeMayanQuote> = Readonly<
  { skipped: readonly BridgeQuoteSkip[] }
  & ({ status: "indicative" } & Found<Quote> | { status: "unavailable"; reason: Refusal | "no-route" })>;

type Found<Quote> = Readonly<{ provider: "mayan-swift"; quote: Quote } | { provider: "debridge-dln"; quote: DeBridgeDlnQuote }>;
/** Ends the whole selection. No other bridge is asked. */
type Refusal = "invalid-request" | "cancelled";
type Miss = Readonly<{ reason: BridgeQuoteSkip["reason"] | Refusal; detail: string | null }>;
const miss = (reason: Miss["reason"], detail: string | null = null): Miss => ({ reason, detail });

/** A reason code of Bark's own client. Any other text could be a provider's and is dropped. */
const REASON_CODE = /^(?=.{1,40}$)[a-z]+(?:-[a-z]+)*$/;

/** Never throws. Every wrong or missing input ends in a labelled "unavailable". */
export async function selectBridgeQuote<Quote extends BridgeMayanQuote>(
  request: BridgeQuoteRequest, sources: BridgeQuoteSources<Quote>, options: BridgeQuoteOptions,
): Promise<BridgeQuoteSelection<Quote>> {
  const start = performance.now();
  const skipped: BridgeQuoteSkip[] = [];
  const none = (reason: Refusal | "no-route") =>
    Object.freeze({ status: "unavailable" as const, reason, skipped: Object.freeze(skipped) });
  let plan;
  try {
    plan = planAsks(request, sources, options);
  } catch {
    return none("invalid-request");
  }
  const { trade, dln, mayan, lookup, transport, budgetMs, nowSeconds, signal } = plan;
  const end = start + budgetMs;
  const reserved = dln === null ? 0 : Math.min(TIMEOUT_MS, Math.floor(budgetMs / 2));
  const asks = {
    "mayan-swift": () => within<BridgeMayanResult<Quote>, Quote>(end - reserved, signal,
      (own, leftMs) => mayan.ask(trade, { budgetMs: leftMs, nowSeconds, signal: own }),
      (answer) => readMayan(answer, trade, nowSeconds, mayan.escrow)),
    "debridge-dln": () => dln === null ? miss("unsupported-networks") : within<DeBridgeDlnResult, Quote>(end, signal,
      (own) => quoteDeBridgeDln(dln, lookup, transport, own), (answer) => readDln(answer, trade.minReceive)),
  };
  for (const provider of ["mayan-swift", "debridge-dln"] as const) {
    const result = await asks[provider]();
    if ("quote" in result) return Object.freeze({ status: "indicative", ...result, skipped: Object.freeze(skipped) });
    const { reason, detail } = result;
    if (reason === "invalid-request" || reason === "cancelled") return none(reason);
    skipped.push(Object.freeze({ provider, reason, detail }));
  }
  return none("no-route");
}

/** Checked copies of everything the two asks need. Throws for input that no bridge should see. */
function planAsks<Quote extends BridgeMayanQuote>(
  request: BridgeQuoteRequest, sources: BridgeQuoteSources<Quote>, options: BridgeQuoteOptions,
) {
  const { budgetMs, nowSeconds, signal } = copyOf(options, ["budgetMs", "nowSeconds", "signal"]);
  check(Number.isInteger(budgetMs) && budgetMs >= 2 && budgetMs <= 30_000 && typeof nowSeconds === "function");
  check(signal === undefined || signal instanceof AbortSignal && typeof signal.aborted === "boolean");
  const source = copyOf(sources, ["mayan", "dln"]);
  const mayan = copyOf(source.mayan, ["ask", "escrow"]);
  const { lookup, transport } = copyOf(source.dln, ["lookup", "transport"]);
  check(typeof mayan.ask === "function" && typeof mayan.escrow === "function" && typeof lookup === "function");

  const asked = copyOf(request, ["from", "to", "amount", "sender", "recipient", "acceptAtLeast", "slippageBps"]);
  const from = readAsset(asked.from), to = readAsset(asked.to);
  const { amount, acceptAtLeast, slippageBps } = asked;
  check(from.mayan !== to.mayan && Number.isInteger(slippageBps) && slippageBps >= 0 && slippageBps <= 10_000);
  check(typeof amount === "bigint" && amount > 0n && typeof acceptAtLeast === "bigint" && acceptAtLeast > 0n);
  const trade: BridgeMayanTrade = Object.freeze({
    sourceChain: from.mayan, sourceToken: from.token, sourceDecimals: from.decimals,
    destinationChain: to.mayan, destinationToken: to.token, destinationDecimals: to.decimals,
    amount, owner: from.account(asked.sender), recipient: to.account(asked.recipient), slippageBps, minReceive: acceptAtLeast,
  });
  const dln: DeBridgeDlnRequest | null = from.dln === null || to.dln === null ? null : {
    srcChainId: from.dln, srcChainTokenIn: from.token, srcChainTokenInAmount: amount.toString(),
    srcChainOrderAuthorityAddress: trade.owner,
    dstChainId: to.dln, dstChainTokenOut: to.token, dstChainTokenOutRecipient: trade.recipient,
  };
  // The DLN client never hears the decimals of the request, so they are held to the host's evidence here.
  const lookupAsAsked: Lookup = (chain, account) => {
    const found = lookup(chain, account);
    const asset = [from, to].find((side) => side.dln === chain && side.token === account);
    if (asset === undefined) return found;
    const reserve = fields(found, ["kind", "denomination", "decimals"]);
    check(reserve.decimals === asset.decimals);
    return reserve as DeBridgeDlnAccount;
  };
  return { trade, dln, mayan, lookup: lookupAsAsked, transport, budgetMs, nowSeconds, signal };
}

/** Plain data only. Each field is read once, and an accessor or an unknown field is refused. */
const copyOf = <T extends object>(value: T, keys: readonly (keyof T & string)[]): T => fields(value, keys) as unknown as T;

function readAsset(value: BridgeQuoteAsset) {
  const { network, token, decimals } = copyOf(value, ["network", "token", "decimals"]);
  check(typeof network === "string" && Object.hasOwn(NETWORKS, network) && Number.isInteger(decimals) && decimals >= 0);
  // The Mayan client checks a Solana address in full. The DLN client takes none.
  const account = (text: string): string => {
    check(typeof text === "string");
    return network.startsWith("eip155:") ? address(text) : text;
  };
  return { ...NETWORKS[network], decimals, token: account(token), account };
}

/** Asks once and holds the limit. Only an answer in time is read, and its reading must end in time as well. */
async function within<Answer, Quote>(
  until: number, caller: AbortSignal | undefined,
  ask: (signal: AbortSignal, leftMs: number) => Promise<Answer>, read: (answer: Answer) => Found<Quote> | Miss,
): Promise<Found<Quote> | Miss> {
  const request = new AbortController();
  const stop = (): void => request.abort();
  // The clock counts as well as the timer, which comes late when the process is busy.
  const stopped = (): Miss | null => {
    if (caller?.aborted) return miss("cancelled");
    if (!request.signal.aborted && performance.now() < until) return null;
    stop();
    return miss("timeout");
  };
  const early = stopped();
  if (early !== null) return early;
  const leftMs = Math.ceil(until - performance.now());
  const halted = new Promise((resolve) => request.signal.addEventListener("abort", resolve, { once: true }));
  const timer = setTimeout(stop, leftMs);
  caller?.addEventListener("abort", stop, { once: true });
  let problem = miss("unavailable");
  try {
    const answer = await Promise.race([ask(request.signal, leftMs), halted]);
    const late = stopped();
    if (late !== null) return late;
    problem = miss("invalid-quote");
    const reading = read(answer as Answer);
    return stopped() ?? reading;
  } catch {
    // The error can quote a provider, so it stops here.
    return stopped() ?? problem;
  } finally {
    clearTimeout(timer);
    caller?.removeEventListener("abort", stop);
  }
}

/** Throws for a quote that breaks what the Mayan client promises. */
function readMayan<Quote extends BridgeMayanQuote>(
  answer: BridgeMayanResult<Quote>, trade: BridgeMayanTrade, nowSeconds: () => number,
  escrow: BridgeQuoteSources<Quote>["mayan"]["escrow"],
): Found<Quote> | Miss {
  const { ok, reason, quote: raw } = fields(answer, ["ok", "reason", "field", "quote"]);
  if (ok === false) {
    // A trade that Bark's own check refuses goes to no other bridge.
    if (reason === "invalid-trade") return miss("invalid-request");
    if (reason === "timeout") return miss("timeout");
    return miss("unavailable", typeof reason === "string" && REASON_CODE.test(reason) ? reason : null);
  }
  check(ok === true && typeof raw === "object" && raw !== null);
  const quote = copyOf(raw as Quote, Object.keys(raw) as (keyof Quote & string)[]);
  const quoted = fields(quote.trade, Object.keys(trade));
  for (const [name, asked] of Object.entries(trade)) check(quoted[name] === asked);
  const { minReceive, expectedReceive, deadline, cancelFee, refundFee } = quote;
  check(quote.provider === "mayan-swift" && quote.barkFeeBps === 0 && quote.signable === false);
  check(typeof minReceive === "bigint" && typeof expectedReceive === "bigint" && typeof deadline === "bigint");
  check(minReceive >= trade.minReceive && expectedReceive >= minReceive);
  const now = nowSeconds();
  check(Number.isSafeInteger(now) && now >= 0 && deadline > now);

  // A cost that nobody reported could take the whole refund. It is unknown, never zero.
  if (typeof cancelFee !== "bigint" || typeof refundFee !== "bigint") return miss("not-recoverable", "refund-cost-unknown");
  if (cancelFee < 0n || refundFee < 0n || cancelFee + refundFee >= trade.amount) return miss("not-recoverable", "refund-cost");
  const copy: Quote = Object.freeze({ ...quote, trade });
  let finding: unknown;
  try {
    finding = escrow(copy);
  } catch {
    // A failed review proves nothing, so the escrow stays unknown.
  }
  if (finding === "user-recoverable") return { provider: "mayan-swift", quote: copy };
  return miss("not-recoverable", finding === "bark" ? "bark-escrow" : "escrow-unknown");
}

/** An indicative DLN quote already proved its escrow, its wallets and its full refund. Only the floor is left. */
function readDln(answer: DeBridgeDlnResult, floor: bigint): Found<never> | Miss {
  if (answer.status !== "indicative") {
    return answer.reason === "timeout" ? miss("timeout") : miss("unavailable", answer.reason);
  }
  if (units(answer.quote.dstChainTokenOutAmount) < floor) return miss("unavailable", "below-floor");
  return { provider: "debridge-dln", quote: answer.quote };
}

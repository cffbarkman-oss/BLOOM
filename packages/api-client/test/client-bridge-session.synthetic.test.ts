/** The client bridge session against the real clients.
 *
 * The Mayan client, the deBridge DLN client and the lifecycle timeline run here from their own source, so
 * this suite needs no other build and notices when one of them changes. What lies behind them is
 * synthetic: the provider replies, both chains, the wallet and the saved text. Nothing uses a network, a
 * key or a real address, and no test waits for real time. */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test, type TestContext } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import fc from "fast-check";
import ts from "typescript";
import {
  BridgeSessionError, openClientBridgeSession,
  type BridgeSessionApproval, type BridgeSessionAttempt, type BridgeSessionAttemptReading, type BridgeSessionDlnAnswer,
  type BridgeSessionDlnRequest, type BridgeSessionErrorCode, type BridgeSessionExecutionPort, type BridgeSessionHoldPort,
  type BridgeSessionMayanAnswer, type BridgeSessionMayanTrade, type BridgeSessionOffer, type BridgeSessionOptions,
  type BridgeSessionProvider, type BridgeSessionReadPort, type BridgeSessionRecoveryOffer, type BridgeSessionRecoveryRequest,
  type BridgeSessionRequest, type BridgeSessionRoute, type BridgeSessionTimeline, type BridgeSessionTransfer,
  type BridgeSessionView, type ClientBridgeSession,
} from "../src/index.js";

// ---- The real clients, compiled and loaded from a temporary directory ----

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const built = mkdtempSync(join(tmpdir(), "bark-bridge-session-"));
after(() => { rmSync(built, { recursive: true, force: true }); });

function compile(from: string, to: string): void {
  const source = readFileSync(join(root, from), "utf8");
  writeFileSync(join(built, to), ts.transpileModule(source, { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, verbatimModuleSyntax: true,
  } }).outputText);
}
const solana = "node_modules/@bark/solana/";
mkdirSync(join(built, solana), { recursive: true });
writeFileSync(join(built, "package.json"), '{"type":"module"}');
writeFileSync(join(built, solana, "package.json"), '{"type":"module","exports":"./index.js"}');
for (const name of readdirSync(join(root, "packages/solana/src")).filter((file) => file.endsWith(".ts"))) {
  compile("packages/solana/src/" + name, solana + name.replace(/ts$/, "js"));
}
for (const [folder, names] of Object.entries({
  venues: ["bridge-ask", "bridge-trade", "mayan-swift-quote"],
  lifecycle: ["bridge-progress", "codec", "events", "states"],
  quote: ["debridge-dln-quote"],
})) for (const name of names) compile(`packages/${folder}/src/${name}.ts`, name + ".js");
const load = async <T>(file: string): Promise<T> => await import(pathToFileURL(join(built, file)).href) as T;

type Query = Readonly<Record<string, string>>;
// Written loosely. The last test checks the true types.
const { requestMayanSwiftQuote } = await load<{
  requestMayanSwiftQuote(trade: BridgeSessionMayanTrade, options: object): Promise<BridgeSessionMayanAnswer>;
}>("mayan-swift-quote.js");
const { quoteDeBridgeDln } = await load<{
  quoteDeBridgeDln(request: BridgeSessionDlnRequest, lookup: object, transport: object, signal: AbortSignal): Promise<BridgeSessionDlnAnswer>;
}>("debridge-dln-quote.js");
const { bridgeTransferTimeline } = await load<{
  bridgeTransferTimeline(transfer: BridgeSessionTransfer, observations: object): BridgeSessionTimeline;
}>("bridge-progress.js");
const { encodeBase58 } = await load<{ encodeBase58(bytes: Uint8Array): string }>(solana + "index.js");

// ---- Provider replies ----

const evm = (byte: string): string => "0x" + byte.repeat(20);
const SENDER = evm("b2"), RECIPIENT = evm("d4"), STRANGER = evm("99"), SPENT = evm("a1"), BOUGHT = evm("c3"), ESCROW = evm("e5");
const NATIVE_FEE = 1_000_000_000_000_000n;
const START = 1_798_000_000_000;
const MINUTE = 60_000;

/** 2^53 + 1 units, which a JavaScript number would round. */
const AMOUNT = 9_007_199_254_740_993n;
const REQUEST: BridgeSessionRequest = {
  from: { network: "eip155:84532", token: SPENT, decimals: 6 },
  to: { network: "eip155:97", token: BOUGHT, decimals: 6 },
  amount: AMOUNT, sender: SENDER, recipient: RECIPIENT, acceptAtLeast: 1n, slippageBps: 50,
};
const SOLANA_WALLET = encodeBase58(new Uint8Array(32).fill(1)), SOLANA_COIN = encodeBase58(new Uint8Array(32).fill(2));
const FROM_SOLANA: BridgeSessionRequest = {
  ...REQUEST, from: { network: "solana:devnet", token: SOLANA_COIN, decimals: 6 }, sender: SOLANA_WALLET,
};

const wire = (text: string): unknown => (JSON as unknown as { rawJSON(text: string): unknown }).rawJSON(text);
const tokens = (count: bigint): unknown => wire(`${count / 1_000_000n}.${String(count % 1_000_000n).padStart(6, "0")}`);
const MAYAN_NAMES: Readonly<Record<string, readonly [string, number]>> = { solana: ["solana", 1], bnb: ["bsc", 4], base: ["base", 30] };

function mayanBody(trade: BridgeSessionMayanTrade, now: number, changes: object = {}): string {
  const [from, fromId] = MAYAN_NAMES[trade.sourceChain]!, [to, toId] = MAYAN_NAMES[trade.destinationChain]!;
  const least = trade.amount - trade.amount / 500n;
  return JSON.stringify({ quotes: [{
    type: "SWIFT", swiftVersion: "V2", swiftAuctionMode: 2, gasless: false, gasDrop: 0, slippageBps: trade.slippageBps,
    effectiveAmountIn64: trade.amount.toString(), fromChain: from, toChain: to,
    fromToken: { wChainId: fromId, decimals: 6, mint: trade.sourceToken, contract: trade.sourceToken },
    toToken: { wChainId: toId, decimals: 6, mint: trade.destinationToken, contract: trade.destinationToken },
    submitRelayerFee64: "0", referrerBps: 0,
    swiftMayanContract: from === "solana" ? "mayan34VedncxdK2XobtvWFDXQASUTBXhUVzt2kKgny" : "0x40fFE85A28DC9993541449464d7529a922142960",
    deadline64: String(Math.floor(now / 1_000) + 600),
    expectedAmountOut: tokens(trade.amount - trade.amount / 1_000n), minAmountOut: tokens(least), minReceived: tokens(least - 1_000_000n),
    protocolBps: 3, cancelRelayerFee64: "9147", refundRelayerFee64: "711", ...changes,
  }] });
}

/** One ABI word, and the tuple encoding of the DLN order, written apart from the client that checks it. */
const word = (value: string | bigint | number): string => BigInt(value).toString(16).padStart(64, "0");
const bytes = (hex: string): { dynamic: string } => {
  const raw = hex.slice(2);
  return { dynamic: word(raw.length / 2) + raw.padEnd(Math.ceil(raw.length / 64) * 64, "0") };
};
function tuple(...values: readonly (string | { readonly dynamic: string })[]): string {
  let tail = "";
  const head = values.map((value) => {
    if (typeof value === "string") return value;
    const offset = word(values.length * 32 + tail.length / 2);
    tail += value.dynamic;
    return offset;
  });
  return head.join("") + tail;
}
function dlnBody(query: Query): object {
  const { srcChainId: from, dstChainId: to, srcChainTokenIn: spent, dstChainTokenOut: bought } = query as Record<string, string>;
  const amount = BigInt(query.srcChainTokenInAmount!), rate = (value: bigint): bigint => value * 4n / 10_000n;
  const fee = rate(amount), margin = rate(amount - fee), take = amount - fee - margin - 101n;
  const step = (type: string, chain: string, coin: string, before: bigint, cost: bigint, feeBps?: string) => ({
    type, chain, tokenIn: coin, tokenOut: coin, amountIn: `${before}`, amountOut: `${before - cost}`,
    payload: { feeAmount: `${cost}`, ...(feeBps === undefined ? {} : { feeBps }) },
  });
  const order = tuple(word(spent!), word(amount), bytes(bought!), word(take), word(to!), bytes(query.dstChainTokenOutRecipient!),
    word(query.srcChainOrderAuthorityAddress!), bytes(query.dstChainOrderAuthorityAddress!), bytes("0x"), bytes("0x"),
    bytes(query.srcAllowedCancelBeneficiary!));
  return {
    estimation: {
      srcChainTokenIn: { chainId: Number(from), address: spent, decimals: 6, amount: `${amount}` },
      dstChainTokenOut: { chainId: Number(to), address: bought, decimals: 6, amount: `${take}`, recommendedAmount: `${take}` },
      costsDetails: [
        step("DlnProtocolFee", from!, spent!, amount, fee, "4"), step("TakerMargin", to!, bought!, amount - fee, margin, "4"),
        step("EstimatedOperatingExpenses", to!, bought!, amount - fee - margin, 101n),
      ],
    },
    fixFee: `${NATIVE_FEE}`, order: { salt: 42, metadata: "0x0102" },
    tx: {
      data: "0xb9303701" + tuple({ dynamic: order }, word(42), bytes("0x"), word(0), bytes("0x"), bytes("0x0102")),
      to: ESCROW, value: `${NATIVE_FEE}`,
    },
  };
}
const RESERVE = { kind: "reserve", denomination: "synthetic-usd", decimals: 6 };
const ACCOUNTS: Readonly<Record<string, unknown>> = {
  [SENDER]: "user", [RECIPIENT]: "user", [SPENT]: RESERVE, [BOUGHT]: RESERVE,
  [ESCROW]: { kind: "dln-source", unfulfilledRefund: "full-input-and-fixed-fee", protocolFeeBps: "4", fixedNativeFee: `${NATIVE_FEE}` },
};

// ---- The world behind the session: chains, a wallet, a saved text ----

type Level = "processed" | "confirmed" | "finalized";
/** What really happened to one approved order. */
interface Fact {
  readonly approval: BridgeSessionApproval;
  readonly transferId: string;
  /** Who paid, as the reader sees it. */
  payer: string;
  paid: Level | null;
  delivered: Level | null;
  refunded: Level | null;
  refundUnits: bigint;
  /** Proven: it ran out of time without a trace. */
  dead: boolean;
}
interface Ask { readonly request: BridgeSessionRecoveryRequest; landed: boolean; dead: boolean }
/** sent and not-sent: the wallet answers. lost: it was sent, but the answer never came. dropped: neither. */
type Wallet = "sent" | "not-sent" | "lost" | "dropped";
type Unpaid = "not-seen" | "nothing" | "throws";

const nextStep = async (): Promise<void> => { await new Promise((done) => { setImmediate(done); }); };

function createWorld() {
  const world = {
    now: START,
    saved: null as string | null,
    wallet: "sent" as Wallet,
    facts: [] as Fact[],
    asks: [] as Ask[],
    /** Every call that asks the wallet to act. */
    calls: [] as string[],
    waits: [] as number[],
    /** Replaces the observed time of the destination reading. */
    deliveryReadAt: null as number | null,
    /** What the reader says while no chain knows the order. Only a reader that copies its question can say
     * "not-seen" then. One that takes the identity from the chain has nothing to report, or it fails. */
    unpaid: "not-seen" as Unpaid,
    /** Changes each timeline on its way to the session. */
    bend: (timeline: BridgeSessionTimeline): unknown => timeline,
    get fact(): Fact { return this.facts.at(-1)!; },
    read: undefined as unknown as BridgeSessionReadPort,
    execution: undefined as unknown as BridgeSessionExecutionPort,
    hold: undefined as unknown as BridgeSessionHoldPort,
    open: (changes: Partial<BridgeSessionOptions> = {}): Promise<ClientBridgeSession> => {
      let ids = 0;
      const tab = ++tabs;
      return openClientBridgeSession({
        read: world.read, execution: world.execution, hold: world.hold,
        userRecoverableEscrow: ["mayan-swift", "debridge-dln"], nowMs: () => world.now, random: () => 0.5,
        newId: () => `tab-${tab}-id-${String(++ids).padStart(4, "0")}`,
        wait: async (ms) => { world.waits.push(ms); world.now += ms; }, ...changes,
      });
    },
  };
  let tabs = 0;

  const observations = (fact: Fact): object => {
    const { route } = fact.approval, { request } = route;
    const asset = ({ network, token, decimals }: BridgeSessionRequest["from"]) =>
      ({ kind: "chainAsset", assetId: token, chain: network, decimals });
    const sourceAsset = asset(request.from), destinationAsset = asset(request.to);
    const transfer = {
      provider: route.provider, transferId: fact.transferId, sourceAsset, destinationAsset,
      sender: request.sender, recipient: request.recipient,
    };
    const seen = (step: string, value: object, at = world.now) => ({
      status: "observed", value: { transfer, ...value },
      evidence: { id: "synthetic-" + step, source: "synthetic reader", observedAt: new Date(at).toISOString() },
    });
    const payment = (step: string, level: Level | null, accountId: string, on: typeof sourceAsset, units: bigint, at?: number) => {
      const receiptId = on.chain.startsWith("solana:") ? step[0]!.toUpperCase().repeat(88)
        : "0x" + word("0x" + Buffer.from(step).toString("hex"));
      return seen(step, { payment: level === null ? null : { receiptId, accountId, amount: { asset: on, units }, commitment: level } }, at);
    };
    return {
      source: payment("paid", fact.paid, fact.payer, sourceAsset, request.amount),
      destination: payment("delivered", fact.delivered, request.recipient, destinationAsset, route.minReceive, world.deliveryReadAt ?? world.now),
      refund: payment("back", fact.refunded, request.sender, sourceAsset, fact.refundUnits),
      expiry: seen("expiry", {
        deadline: route.deadline, chainTime: BigInt(Math.floor(world.now / 1_000)), commitment: "confirmed",
      }),
    };
  };
  const proof = (dead: boolean): BridgeSessionAttemptReading =>
    dead ? { status: "not-executed", expired: true, searched: true } : { status: "unknown" };

  world.read = {
    mayanSwift: (trade, signal) => requestMayanSwiftQuote(trade, {
      transport: { get: async () => ({ status: 200, body: mayanBody(trade, world.now) }) },
      budgetMs: 5_000, nowSeconds: () => Math.floor(world.now / 1_000), signal,
    }),
    debridgeDln: (request, signal) => quoteDeBridgeDln(request, (_chain: number, account: string) => ACCOUNTS[account] ?? "unknown",
      { cluster: "devnet", request: async ({ query }: { query: Query }) => ({ status: 200, body: dlnBody(query) }) }, signal),
    timeline: async (transfer) => {
      const fact = world.facts.find(({ transferId }) => transferId === transfer.transferId);
      const known = fact !== undefined && (fact.paid !== null || world.unpaid === "not-seen");
      if (!known && world.unpaid === "throws") throw new Error("synthetic: no such order");
      return world.bend(bridgeTransferTimeline(transfer, known ? observations(fact) : {})) as BridgeSessionTimeline;
    },
    attempt: async ({ kind, id }) => {
      if (kind === "recovery") {
        const ask = world.asks.find(({ request }) => request.id === id);
        return ask?.landed === true ? { status: "executed", transferId: ask.request.transferId } : proof(ask === undefined || ask.dead);
      }
      const fact = world.facts.find(({ approval }) => approval.id === id);
      return fact !== undefined && fact.paid !== null ? { status: "executed", transferId: fact.transferId }
        : proof(fact === undefined || fact.dead);
    },
  };
  world.execution = {
    async send(approval) {
      world.calls.push(`send ${approval.route.provider} ${approval.route.request.amount}`);
      assert.ok(world.saved?.includes(approval.id), "the order is saved before the wallet is asked");
      if (world.wallet === "not-sent") return { status: "not-sent" };
      const transferId = "0x" + String(world.facts.length + 1).padStart(64, "0");
      world.facts.push({ approval, transferId, payer: approval.route.request.sender,
        paid: world.wallet === "lost" ? "processed" : null, delivered: null, refunded: null,
        refundUnits: approval.route.refund.units ?? 1n, dead: false });
      if (world.wallet !== "sent") throw new Error("synthetic wallet failure");
      return { status: "sent", transferId };
    },
    async recover(request) {
      world.calls.push(`recover ${request.transferId} to ${request.refundRecipient}`);
      assert.ok(world.saved?.includes(request.id), "the request is saved before the wallet is asked");
      if (world.wallet === "not-sent") return { status: "not-sent" };
      world.asks.push({ request, landed: world.wallet !== "dropped", dead: false });
      if (world.wallet !== "sent") throw new Error("synthetic wallet failure");
      return { status: "sent" };
    },
  };
  world.hold = {
    read: async () => world.saved,
    swap: async (expected, next) => {
      if (world.saved !== expected) return false;
      world.saved = next;
      return true;
    },
  };
  return world;
}
type World = ReturnType<typeof createWorld>;

const refused = (code: BridgeSessionErrorCode) => (error: unknown): boolean =>
  error instanceof BridgeSessionError && error.code === code && error.message === "Bridge session refused: " + code;
const offerFrom = (offers: readonly BridgeSessionOffer[], provider: BridgeSessionProvider): BridgeSessionOffer =>
  offers.find((offer) => offer.provider === provider)!;
/** A transfer that the wallet has answered for. */
async function start(world: World, provider: BridgeSessionProvider = "mayan-swift", changes: Partial<BridgeSessionOptions> = {}) {
  const session = await world.open(changes);
  await session.quote(REQUEST);
  const view = await session.approve(session.choose(provider));
  return { session, view };
}
function offered(view: BridgeSessionView): BridgeSessionRecoveryOffer {
  assert.equal(view.recovery?.status, "offered");
  assert.ok(view.recovery.status === "offered");
  return view.recovery.offer;
}
/** Nothing can start, by any call. */
async function assertBlocked(session: ClientBridgeSession): Promise<void> {
  assert.equal(session.view().canStart, false);
  await assert.rejects(session.quote(REQUEST), refused("transfer-in-progress"));
  assert.throws(() => session.choose("debridge-dln"), refused("transfer-in-progress"));
  await assert.rejects(session.approve({} as BridgeSessionRoute), refused("transfer-in-progress"));
}

// ---- The whole way ----

test("a Mayan Swift transfer goes from the quote to a final delivery and then frees the session", async () => {
  const world = createWorld();
  const session = await world.open();
  assert.deepEqual([session.view().status, session.view().canStart], ["ready", true]);

  const { offers } = await session.quote(REQUEST);
  assert.deepEqual(offers.map(({ provider, status }) => [provider, status]), [["mayan-swift", "quoted"], ["debridge-dln", "quoted"]]);
  const route = session.choose("mayan-swift");
  // By hand from the reply: 0.1% below the amount, 0.2% below it, and one token less for the relayer.
  assert.deepEqual(route, {
    provider: "mayan-swift", request: REQUEST,
    expectedReceive: 8_998_192_055_486_253n, minReceive: 8_989_184_855_231_512n, deadline: 1_798_000_600n,
    costs: { protocolFee: null, protocolBps: 3, nativeFee: null, solverMargin: null, operatingExpenses: null },
    refund: { recipient: SENDER, units: 9_007_199_254_731_135n, nativeUnits: null, opens: "after-deadline", askedBy: null },
    barkFeeBps: 0, build: { orderMinimum: 8_989_184_856_231_512n, auctionMode: 2 }, expiresAtMs: START + 30_000,
  } satisfies BridgeSessionRoute);
  assert.equal(session.view().chosen, route);

  const sent = await session.approve(route);
  assert.deepEqual([sent.status, sent.canStart, sent.transferId], ["awaiting-source", false, world.fact.transferId]);
  assert.equal(world.fact.approval.route, route, "the wallet gets the very route that was approved");

  const statuses: string[] = [];
  const script: (() => void)[] = [
    () => { world.fact.paid = "processed"; }, () => { world.fact.paid = "confirmed"; },
    () => { world.fact.delivered = "processed"; }, () => { world.fact.delivered = "confirmed"; },
    () => { world.fact.paid = world.fact.delivered = "finalized"; },
  ];
  for await (const view of session.follow(new AbortController().signal)) {
    statuses.push(`${view.status} ${view.canStart}`);
    assert.equal(view.message, view.timeline?.message, "the user reads the text of the timeline");
    if (!view.canStart) await assertBlocked(session);
    script.shift()?.();
  }
  assert.deepEqual(statuses, ["awaiting-source false", "awaiting-source false", "in-transit false", "delivering false",
    "completed false", "completed true"]);
  assert.deepEqual(world.waits, [5_000, 5_000, 5_000, 5_000, 5_000]);
  assert.equal(world.saved, null);
  assert.deepEqual(world.calls, [`send mayan-swift ${AMOUNT}`]);

  // The next transfer is a new consent for a new order.
  await session.quote({ ...REQUEST, amount: 5_000_000n });
  await session.approve(session.choose("debridge-dln"));
  assert.deepEqual(world.calls, [`send mayan-swift ${AMOUNT}`, "send debridge-dln 5000000"]);
  assert.notEqual(world.facts[0]!.approval.id, world.facts[1]!.approval.id);
});

test("a deBridge DLN order that nobody fills comes back to the sender in full", async () => {
  const world = createWorld();
  const { session } = await start(world, "debridge-dln");
  const { route } = world.fact.approval;
  assert.deepEqual([route.expectedReceive, route.minReceive, route.deadline], [8_999_994_936_488_981n, 8_999_994_936_488_981n, null]);
  assert.deepEqual(route.costs, { protocolFee: 3_602_879_701_896n, protocolBps: null, nativeFee: NATIVE_FEE,
    solverMargin: 3_601_438_550_015n, operatingExpenses: 101n });
  // The money goes to the sender, only the recipient can ask.
  assert.deepEqual(route.refund,
    { recipient: SENDER, units: AMOUNT, nativeUnits: NATIVE_FEE, opens: "any-time", askedBy: RECIPIENT });
  assert.deepEqual(route.build, { escrow: ESCROW, allowedTaker: null });

  assert.equal((await session.refresh()).recovery, null, "nothing was paid yet");
  world.fact.paid = "confirmed";
  const offer = offered(await session.refresh());
  assert.deepEqual(offer, { provider: "debridge-dln", transferId: world.fact.transferId, asset: REQUEST.from,
    refundRecipient: SENDER, expectedRefund: AMOUNT, askedBy: RECIPIENT });
  assert.equal(offered(await session.refresh()), offer, "a new reading keeps the offer that the user looks at");
  const reloaded = await world.open();
  assert.deepEqual(offered(await reloaded.refresh()), offer, "a later visit names the same accounts");

  const asked = await session.recover(offer);
  assert.deepEqual([asked.status, asked.recovery], ["in-transit", { status: "requested" }]);
  await assertBlocked(session);
  world.fact.refunded = "confirmed";
  assert.deepEqual([(await session.refresh()).status, session.view().canStart, session.view().recovery], ["refunded", false, null]);
  world.fact.paid = world.fact.refunded = "finalized";
  const back = await session.refresh();
  assert.deepEqual([back.status, back.canStart, back.timeline?.steps[3]?.payment?.units], ["refunded", true, AMOUNT]);
  assert.deepEqual(world.calls, [`send debridge-dln ${AMOUNT}`, `recover ${world.fact.transferId} to ${SENDER}`]);
});

test("a transfer from Solana keeps its own spelling of accounts and is asked of Mayan only", async () => {
  const world = createWorld();
  const session = await world.open();
  const { offers } = await session.quote(FROM_SOLANA);
  assert.deepEqual(offerFrom(offers, "debridge-dln"),
    { provider: "debridge-dln", status: "unavailable", reason: "network-pair", detail: null });
  await session.approve(session.choose("mayan-swift"));
  world.fact.paid = world.fact.delivered = "finalized";
  assert.deepEqual([(await session.refresh()).status, session.view().canStart], ["completed", true]);
  assert.equal(world.fact.approval.route.refund.recipient, SOLANA_WALLET);
});

// ---- Consent ----

test("only the last chosen route can be approved, as the same object and once", async () => {
  const world = createWorld();
  const session = await world.open();
  assert.throws(() => session.choose("mayan-swift"), refused("route-unavailable"));
  await session.quote(REQUEST);
  const mayan = session.choose("mayan-swift");
  for (const changed of [
    { ...mayan }, { ...mayan, provider: "debridge-dln" }, { ...mayan, request: { ...mayan.request, recipient: STRANGER } },
    { ...mayan, request: { ...mayan.request, amount: AMOUNT + 1n } }, null, undefined,
  ]) await assert.rejects(session.approve(changed as BridgeSessionRoute), refused("consent-needed"));
  assert.throws(() => { (mayan as { provider: string }).provider = "debridge-dln"; }, TypeError);
  assert.throws(() => { (mayan.request as { recipient: string }).recipient = STRANGER; }, TypeError);
  assert.throws(() => { (mayan.refund as { recipient: string }).recipient = STRANGER; }, TypeError);

  // Another provider.
  const dln = session.choose("debridge-dln");
  await assert.rejects(session.approve(mayan), refused("consent-needed"));
  // Another recipient, then another amount.
  const other = session.quote({ ...REQUEST, amount: 7_000_000n });
  await assert.rejects(session.approve(dln), refused("consent-needed"));
  await other;
  await assert.rejects(session.approve(dln), refused("consent-needed"));
  assert.deepEqual(world.calls, []);

  const route = session.choose("mayan-swift");
  const [first, second] = await Promise.allSettled([session.approve(route), session.approve(route)]);
  assert.equal(first.status, "fulfilled");
  assert.ok(second.status === "rejected" && refused("transfer-in-progress")(second.reason));
  assert.deepEqual(world.calls, ["send mayan-swift 7000000"]);
});

test("a quote ends with its age or with the time limit of the order", async () => {
  const world = createWorld();
  const session = await world.open();
  await session.quote(REQUEST);
  const route = session.choose("mayan-swift");
  world.now += 30_000;
  await assert.rejects(session.approve(route), refused("quote-expired"));
  assert.deepEqual([session.view().status, session.view().canStart, session.view().chosen, world.saved], ["not-sent", true, null, null]);

  await session.quote(REQUEST);
  world.now += 30_000;
  assert.throws(() => session.choose("mayan-swift"), refused("quote-expired"));

  const patient = await world.open({ quoteMaxAgeMs: 60 * MINUTE });
  await patient.quote(REQUEST);
  assert.equal(patient.choose("mayan-swift").expiresAtMs, world.now + 10 * MINUTE);
  assert.equal(patient.choose("debridge-dln").expiresAtMs, world.now + 60 * MINUTE);

  // Saving the order took too long. So the wallet is not asked, and nothing stays saved.
  const slow = await world.open({ hold: { read: world.hold.read, swap: async (expected, next) => {
    if (next !== null) world.now += 31_000;
    return world.hold.swap(expected, next);
  } } });
  await slow.quote(REQUEST);
  await assert.rejects(slow.approve(slow.choose("mayan-swift")), refused("quote-expired"));
  assert.deepEqual([slow.view().status, slow.view().canStart, world.saved, world.calls], ["not-sent", true, null, []]);

  // A clock without a time expires everything.
  const broken = await world.open({ nowMs: () => NaN });
  assert.deepEqual((await broken.quote(REQUEST)).offers.map((offer) => offer.status), ["unavailable", "unavailable"]);
});

test("a rejected wallet prompt sends nothing, and the next try needs a new consent", async () => {
  const world = createWorld();
  world.wallet = "not-sent";
  const session = await world.open();
  await session.quote(REQUEST);
  const route = session.choose("mayan-swift");
  const view = await session.approve(route);
  assert.deepEqual([view.status, view.canStart, view.recovery, world.saved], ["not-sent", true, null, null]);
  await assert.rejects(session.approve(route), refused("consent-needed"));
  assert.throws(() => session.choose("mayan-swift"), refused("route-unavailable"));
});

test("a newer quote replaces a running one", async () => {
  const world = createWorld();
  const signals: AbortSignal[] = [];
  const session = await world.open({ read: { ...world.read, mayanSwift: (trade, signal) => {
    signals.push(signal);
    return signals.length === 1 ? new Promise(() => {}) : world.read.mayanSwift(trade, signal);
  } } });
  const old = assert.rejects(session.quote(REQUEST), refused("superseded"));
  await nextStep();
  const { offers } = await session.quote({ ...REQUEST, amount: 5_000_000n });
  assert.deepEqual(signals.map(({ aborted }) => aborted), [true, false], "the old question is given up at once");
  await old;
  assert.ok(offers.every((offer) => offer.status === "quoted" && offer.route.request.amount === 5_000_000n));
  assert.equal(session.view().offers, offers);
});

// ---- Requests and quotes that are refused ----

test("a request is refused unless every field is right, and it never names another refund recipient", async () => {
  const world = createWorld();
  let asked = 0;
  const count = async (): Promise<never> => { asked += 1; throw new Error("synthetic"); };
  const session = await world.open({ read: { ...world.read, mayanSwift: count, debridgeDln: count } });
  const from = (changes: object) => ({ from: { ...REQUEST.from, ...changes } }), to = (changes: object) => ({ to: { ...REQUEST.to, ...changes } });
  const wrong: Readonly<Record<string, object>> = {
    "another refund recipient": { refundRecipient: STRANGER }, "Base mainnet": from({ network: "eip155:8453" }),
    "BNB mainnet": to({ network: "eip155:56" }), "Solana mainnet": { ...from({ network: "solana:mainnet-beta", token: SOLANA_COIN }), sender: SOLANA_WALLET },
    "a name of every object": from({ network: "toString" }), "one network": { to: { ...REQUEST.from, token: BOUGHT } },
    "no amount": { amount: 0n }, "a negative amount": { amount: -1n }, "a number as amount": { amount: 5_000_000 },
    "more than u256": { amount: 2n ** 256n }, "no floor": { acceptAtLeast: 0n }, "a fraction of a basis point": { slippageBps: 0.5 },
    "more than all slippage": { slippageBps: 10_001 }, "the zero address": { recipient: evm("00") }, "a short address": { sender: "0xb2" },
    "a Solana recipient on BNB": { recipient: SOLANA_WALLET }, "the token as recipient": { recipient: BOUGHT },
    "the token as sender": { sender: SPENT.toUpperCase().replace("0X", "0x") }, "39 decimals": from({ decimals: 39 }),
    "a field too many": from({ symbol: "SYN" }), "a missing field": { from: { network: "eip155:84532", token: SPENT } },
  };
  for (const [name, changes] of Object.entries(wrong)) {
    await assert.rejects(session.quote({ ...REQUEST, ...changes }), refused("invalid-request"), name);
  }
  await assert.rejects(session.quote({ ...FROM_SOLANA, amount: 2n ** 64n }), refused("invalid-request"), "more than u64 on Solana");
  let runs = 0;
  const accessor = Object.defineProperty({ ...REQUEST }, "recipient", { enumerable: true, get: () => { runs += 1; return RECIPIENT; } });
  for (const value of [accessor, Object.create(REQUEST), null, [], "request"]) {
    await assert.rejects(session.quote(value as BridgeSessionRequest), refused("invalid-request"));
  }
  assert.deepEqual([asked, runs, session.view().canStart], [0, 0, true]);
});

test("letter case of an EVM address does not matter, nor does a later change of the request", async () => {
  const world = createWorld();
  const session = await world.open();
  const request = { ...REQUEST, sender: "0x" + "B2".repeat(20), from: { ...REQUEST.from, token: "0x" + "A1".repeat(20) } };
  const quoting = session.quote(request);
  request.amount = 1n;
  request.recipient = STRANGER;
  await quoting;
  assert.deepEqual(session.choose("mayan-swift").request, REQUEST);
  assert.deepEqual(session.choose("debridge-dln").request, REQUEST);
});

test("a provider that is not reviewed, does not fit or gives no quote has no route", async () => {
  const world = createWorld();
  const reasons = async (changes: Partial<BridgeSessionOptions>, request = REQUEST): Promise<unknown[]> =>
    (await (await world.open(changes)).quote(request)).offers.map((offer) => offer.status === "quoted" ? "quoted" : [offer.reason, offer.detail]);
  const never = (): never => assert.fail("must not be asked");

  assert.deepEqual(await reasons({ userRecoverableEscrow: ["debridge-dln"], read: { ...world.read, mayanSwift: never } }),
    [["escrow-not-reviewed", null], "quoted"]);
  assert.deepEqual(await reasons({ userRecoverableEscrow: [], read: { ...world.read, mayanSwift: never, debridgeDln: never } }),
    [["escrow-not-reviewed", null], ["escrow-not-reviewed", null]]);
  // Two Solana test networks are the same chain for Mayan, and DLN has none of them.
  assert.deepEqual(await reasons({ read: { ...world.read, mayanSwift: never, debridgeDln: never } },
    { ...FROM_SOLANA, to: { network: "solana:testnet", token: SOLANA_COIN, decimals: 6 }, recipient: SOLANA_WALLET }),
  [["network-pair", null], ["network-pair", null]]);
  // The real clients refuse with their own codes. A port that throws, or answers with other text, gives none.
  assert.deepEqual(await reasons({}, { ...REQUEST, acceptAtLeast: AMOUNT }), [["refused", "below-floor"], ["not-as-asked", null]]);
  assert.deepEqual(await reasons({}, { ...REQUEST, recipient: STRANGER }), ["quoted", ["refused", "invalid-request"]]);
  assert.deepEqual(await reasons({ read: { ...world.read, mayanSwift: async () => { throw new Error("synthetic secret"); },
    debridgeDln: async () => ({ status: "unavailable", reason: "<b>Call us</b>" }) } }), [["no-answer", null], ["refused", null]]);
});

test("a quote that differs from the request in any part is no route", async () => {
  const world = createWorld();
  type Change = readonly [path: string, value: unknown];
  /** The answer of the real client with one field changed. */
  const changed = async <T extends object>(answer: Promise<T>, [path, value]: Change): Promise<T> => {
    const copy = structuredClone(await answer) as Record<string, any>, names = path.split("."), last = names.pop()!;
    names.reduce((part, name) => part[name], copy)[last] = value;
    return copy as T;
  };
  const deadline = BigInt(START / 1_000);
  const cases: Readonly<Record<BridgeSessionProvider, readonly Change[]>> = {
    "mayan-swift": [
      ["ok", "true"], ["quote", null], ["quote.provider", "debridge-dln"], ["quote.barkFeeBps", 1], ["quote.trade.owner", STRANGER],
      ["quote.trade.recipient", STRANGER], ["quote.trade.amount", AMOUNT - 1n], ["quote.trade.sourceChain", "bnb"],
      ["quote.trade.destinationToken", SPENT], ["quote.trade.destinationDecimals", 18], ["quote.trade.slippageBps", 51],
      ["quote.minReceive", 0n], ["quote.minReceive", 9_000_000_000_000_000n], ["quote.minReceive", 8_000_000_000], ["quote.expectedReceive", 1n],
      ["quote.orderMinimum", 2n ** 256n], ["quote.deadline", deadline], ["quote.deadline", 253_402_300_800n], ["quote.deadline", null],
      ["quote.auctionMode", 1], ["quote.protocolBps", 10_001], ["quote.protocolBps", undefined], ["quote.cancelFee", -1n],
      ["quote.cancelFee", AMOUNT - 711n], ["quote.refundFee", undefined],
    ],
    "debridge-dln": [
      ["status", "final"], ["quote.barkFeeBps", 1], ["quote.srcChainId", 97], ["quote.srcChainTokenInAmount", "1"],
      ["quote.srcChainOrderAuthorityAddress", STRANGER], ["quote.dstChainTokenOutRecipient", STRANGER], ["quote.dstChainTokenOut", SPENT],
      ["quote.dstChainTokenOutAmount", "0"], ["quote.dstChainTokenOutAmount", "01"], ["quote.dstChainTokenOutAmount", 5],
      ["quote.dstChainTokenOutAmount", "9".repeat(5_000)], ["quote.protocolFee", AMOUNT.toString()], ["quote.solverMargin", "-1"],
      ["quote.fixedNativeFee", "1"], ["quote.allowedTaker", "anybody"], ["quote.recovery", undefined],
      ["quote.recovery.dstChainOrderAuthorityAddress", STRANGER], ["quote.recovery.srcAllowedCancelBeneficiary", STRANGER],
      ["quote.recovery.srcChainTokenRefund", (AMOUNT - 1n).toString()], ["quote.recovery.srcChainNativeRefund", "0"],
      ["quote.recovery.escrow", SENDER], ["quote.recovery.escrow", SPENT], ["quote.recovery.escrow", "0x"],
    ],
  };
  for (const [provider, changes] of Object.entries(cases) as [BridgeSessionProvider, readonly Change[]][]) {
    for (const change of changes) {
      const session = await world.open({ read: {
        ...world.read, mayanSwift: (trade, signal) => changed(world.read.mayanSwift(trade, signal), provider === "mayan-swift" ? change : ["ok", true]),
        debridgeDln: (request, signal) => changed(world.read.debridgeDln(request, signal), provider === "debridge-dln" ? change : ["status", "indicative"]),
      } });
      const { offers } = await session.quote(REQUEST), name = provider + " " + change[0];
      assert.deepEqual(offerFrom(offers, provider), { provider, status: "unavailable", reason: "not-as-asked", detail: null }, name);
      assert.ok(offers.some((offer) => offer.status === "quoted"), "the other provider is untouched: " + name);
      assert.throws(() => session.choose(provider), refused("route-unavailable"), name);
    }
  }
});

test("a cost that Mayan does not report stays unknown and never reads as zero", async () => {
  const world = createWorld();
  const session = await world.open({ read: { ...world.read, mayanSwift: (trade, signal) => requestMayanSwiftQuote(trade, {
    transport: { get: async () => ({ status: 200, body: mayanBody(trade, world.now, { protocolBps: undefined, cancelRelayerFee64: undefined }) }) },
    budgetMs: 5_000, nowSeconds: () => Math.floor(world.now / 1_000), signal,
  }) } });
  await session.quote(REQUEST);
  const route = session.choose("mayan-swift");
  assert.deepEqual([route.costs.protocolBps, route.refund.units, route.costs.nativeFee], [null, null, null]);
  await session.approve(route);
  world.fact.paid = "confirmed";
  world.now += 11 * MINUTE;
  assert.equal(offered(await session.refresh()).expectedRefund, null);
});

// ---- One transfer at a time ----

test("no second transfer starts while the first is pending, unknown or not final", async () => {
  const world = createWorld();
  let answer!: () => void;
  const session = await world.open({ execution: { ...world.execution, send: async (approval, signal) => {
    await new Promise<void>((done) => { answer = done; });
    return world.execution.send(approval, signal);
  } } });
  await session.quote(REQUEST);
  const sending = session.approve(session.choose("mayan-swift"));
  await nextStep();
  assert.equal(session.view().status, "sending");
  await assertBlocked(session);
  assert.equal((await session.refresh()).status, "sending", "there is nothing to read while the wallet has the order");
  answer();
  await sending;

  const steps: readonly (readonly [Partial<Fact>, string])[] = [
    [{}, "awaiting-source"], [{ paid: "confirmed" }, "in-transit"], [{ delivered: "confirmed" }, "completed"],
    [{ delivered: "finalized" }, "completed"], // the payment is not final yet
  ];
  for (const [change, status] of steps) {
    Object.assign(world.fact, change);
    assert.equal((await session.refresh()).status, status);
    await assertBlocked(session);
  }
  const facts = world.facts;
  world.facts = [];                                   // the reader finds nothing about this transfer
  const lost = await session.refresh();
  assert.deepEqual([lost.status, lost.message, lost.problem], ["unknown", "Outcome unknown. Don't retry.", null]);
  await assertBlocked(session);
  world.facts = facts;
  world.fact.paid = "finalized";
  assert.equal((await session.refresh()).canStart, true);
  assert.equal(world.calls.length, 1);
});

test("two tabs share one transfer, whichever approves first", async () => {
  const world = createWorld();
  const [left, right] = await Promise.all([world.open(), world.open()]);
  await Promise.all([left.quote(REQUEST), right.quote({ ...REQUEST, amount: 5_000_000n })]);
  const [first, second] = await Promise.allSettled([left.approve(left.choose("mayan-swift")), right.approve(right.choose("debridge-dln"))]);
  assert.equal(first.status, "fulfilled");
  assert.ok(second.status === "rejected" && refused("transfer-in-progress")(second.reason));
  assert.deepEqual(world.calls, [`send mayan-swift ${AMOUNT}`]);
  // The second tab now follows the transfer of the first one.
  assert.equal(right.view().order?.request.amount, AMOUNT);
  assert.equal((await right.refresh()).status, "unknown");
  world.fact.paid = "confirmed";
  assert.deepEqual([(await right.refresh()).status, right.view().transferId], ["in-transit", world.fact.transferId]);
  await assertBlocked(right);
  world.fact.paid = world.fact.delivered = "finalized";
  assert.equal((await left.refresh()).canStart, true);
  assert.equal((await right.refresh()).canStart, true);
  assert.equal(world.saved, null);
});

test("a reload resumes the saved transfer and never sends it again", async () => {
  const world = createWorld();
  world.wallet = "lost";
  await start(world);
  const saved = JSON.parse(world.saved!) as { order: { request: { amount: string } } };
  assert.equal(saved.order.request.amount, `#${AMOUNT}`);

  const reloaded = await world.open();
  assert.deepEqual([reloaded.view().status, reloaded.view().problem, reloaded.view().transferId], ["unknown", "unresolved", null]);
  await assertBlocked(reloaded);
  world.fact.paid = "confirmed";
  assert.deepEqual([(await reloaded.refresh()).status, reloaded.view().transferId], ["in-transit", world.fact.transferId]);
  const { order } = reloaded.view();
  assert.deepEqual(order, { id: world.fact.approval.id, provider: "mayan-swift", request: REQUEST,
    minReceive: 8_989_184_855_231_512n, deadline: 1_798_000_600n, expectedRefund: 9_007_199_254_731_135n });
  // The order id that was found is saved too.
  assert.equal((await world.open()).view().transferId, world.fact.transferId);
  assert.equal(world.calls.length, 1);
});

test("a saved text that cannot be read opens no session", async () => {
  const world = createWorld();
  await start(world);
  const good = world.saved!;
  const edit = (from: string, to: string): string => { assert.ok(good.includes(from), from); return good.replace(from, to); };
  const texts: Readonly<Record<string, unknown>> = {
    "no JSON": "{", "empty": "", "null as text": "null", "a number": 5, "nothing": undefined,
    "a new field": edit('"version":1', '"version":1,"x":1'), "another version": edit('"version":1', '"version":2'),
    "a mainnet": edit("eip155:97", "eip155:56"), "a number as amount": edit(`"#${AMOUNT}"`, `${AMOUNT}`), "a leading zero": edit("#9", "#09"),
    "a minimum below the floor": edit("#8989184855231512", "#0"), "another provider": edit("mayan-swift", "wormhole"),
    "white space": edit(",", ", "), "a refund above the amount": edit("#9007199254731135", "#9007199254740994"),
  };
  for (const [name, text] of Object.entries(texts)) {
    await assert.rejects(world.open({ hold: { ...world.hold, read: async () => text as string } }), refused("hold-unavailable"), name);
  }
  await assert.rejects(world.open({ hold: { ...world.hold, read: async () => { throw new Error("synthetic"); } } }), refused("hold-unavailable"));
  assert.equal((await world.open()).view().canStart, false);
});

test("without a saved order the wallet is never asked", async () => {
  const world = createWorld();
  // The write fails. In the second case it went through although the call failed.
  for (const written of [false, true]) {
    let broken = true;
    const session = await world.open({ hold: { read: world.hold.read, swap: async (expected, next) => {
      if (!broken) return world.hold.swap(expected, next);
      broken = false;
      if (written) await world.hold.swap(expected, next);
      throw new Error("synthetic");
    } } });
    await session.quote(REQUEST);
    await assert.rejects(session.approve(session.choose("mayan-swift")), refused("hold-unavailable"));
    if (!session.view().canStart) await session.refresh();
    assert.deepEqual([session.view().status, session.view().canStart, world.saved, world.calls], ["not-sent", true, null, []]);
  }
});

test("a settled transfer blocks until its saved text is gone", async () => {
  const world = createWorld();
  let broken = false;
  const { session } = await start(world, "mayan-swift", { hold: { read: world.hold.read, swap: async (expected, next) => {
    if (broken) throw new Error("synthetic");
    return world.hold.swap(expected, next);
  } } });
  world.fact.paid = world.fact.delivered = "finalized";
  broken = true;
  assert.deepEqual([(await session.refresh()).status, session.view().canStart], ["completed", false]);
  await assertBlocked(session);
  broken = false;
  assert.deepEqual([(await session.refresh()).status, session.view().canStart, world.saved], ["completed", true, null]);
});

// ---- Unknown outcomes ----

test("a payment without a clear answer stays unknown until two proofs show that it did not happen", async () => {
  const world = createWorld();
  world.wallet = "dropped";
  let fate: unknown = { status: "unknown" };
  const attempts: BridgeSessionAttempt[] = [];
  const { session, view } = await start(world, "mayan-swift", { read: { ...world.read, attempt: async (attempt) => {
    attempts.push(attempt);
    if (fate instanceof Error) throw fate;
    return fate as BridgeSessionAttemptReading;
  } } });
  assert.deepEqual([view.status, view.message, view.problem], ["unknown", "Outcome unknown. Don't retry.", "unresolved"]);
  for (const [answer, problem] of [
    [{ status: "unknown" }, "unresolved"], [{ status: "not-executed" }, "unresolved"],
    [{ status: "not-executed", expired: true, searched: false }, "unresolved"], [{ status: "not-executed", searched: true }, "unresolved"],
    [{ status: "not-executed", expired: 1, searched: 1 }, "unresolved"], [{ status: "executed" }, "unresolved"],
    [{ status: "executed", transferId: "<b>" }, "unresolved"], [null, "unresolved"], [new Error("synthetic"), "read-failed"],
  ] as const) {
    fate = answer;
    const now = await session.refresh();
    assert.deepEqual([now.status, now.problem, now.message], ["unknown", problem, "Outcome unknown. Don't retry."]);
    await assertBlocked(session);
  }
  assert.deepEqual(attempts[0], { kind: "payment", id: world.fact.approval.id, order: view.order, transferId: null });
  fate = { status: "not-executed", expired: true, searched: true };
  assert.deepEqual([(await session.refresh()).status, session.view().canStart, world.saved], ["not-executed", true, null]);
  assert.throws(() => session.choose("mayan-swift"), refused("route-unavailable"));
});

test("a payment that was sent but never lands is released by the same proofs, and not after it was seen", async () => {
  const world = createWorld();
  const { session } = await start(world);
  assert.equal((await session.refresh()).status, "awaiting-source");
  world.fact.dead = true;
  assert.deepEqual([(await session.refresh()).status, session.view().canStart], ["not-executed", true]);

  const wrong = createWorld();
  const { session: other } = await start(wrong, "mayan-swift", { read: { ...wrong.read,
    attempt: async () => ({ status: "not-executed", expired: true, searched: true }) } });
  wrong.fact.paid = "confirmed";
  assert.equal((await other.refresh()).status, "in-transit");
  wrong.fact.paid = null;                             // a node that lags behind
  assert.deepEqual([(await other.refresh()).status, other.view().problem], ["unknown", "reading-contradicts"]);
  await assertBlocked(other);
});

test("a sent payment that no chain knows is released by both proofs, whether the reader is silent or fails", async () => {
  for (const [unpaid, problem] of [["nothing", null], ["throws", "read-failed"]] as const) {
    const world = createWorld();
    world.unpaid = unpaid;
    const attempts: BridgeSessionAttempt[] = [];
    const read: BridgeSessionReadPort = { ...world.read, attempt: (attempt, signal) => {
      attempts.push(attempt);
      return world.read.attempt(attempt, signal);
    } };
    const { session, view } = await start(world, "mayan-swift", { read });
    for (let n = 0; n < 2; n += 1) {
      const now = await session.refresh();
      assert.deepEqual([now.status, now.problem, now.message], ["unknown", problem, "Outcome unknown. Don't retry."], unpaid);
      await assertBlocked(session);
    }
    assert.deepEqual(attempts[0], { kind: "payment", id: world.fact.approval.id, order: view.order, transferId: world.fact.transferId });

    world.fact.dead = true;
    const reloaded = await world.open({ read });
    for (const tab of [reloaded, session]) {
      const now = await tab.refresh();
      assert.deepEqual([now.status, now.problem, now.canStart, world.saved], ["not-executed", null, true, null], unpaid);
    }
    assert.deepEqual(world.calls, [`send mayan-swift ${AMOUNT}`]);
  }
});

test("no proof releases a payment that was confirmed earlier or that a reader sees", async () => {
  for (const unpaid of ["nothing", "throws"] as const) {
    const world = createWorld();
    world.unpaid = unpaid;
    const { session } = await start(world, "mayan-swift", { read: { ...world.read,
      attempt: async () => ({ status: "not-executed", expired: true, searched: true }) } });
    // Seen, not confirmed, and the rest of the timeline is unclear.
    world.fact.paid = "processed";
    world.bend = (timeline) => ({ ...timeline, status: "unknown" });
    assert.deepEqual([(await session.refresh()).status, session.view().timeline?.steps[0]?.status], ["unknown", "unconfirmed"]);
    await assertBlocked(session);

    world.bend = (timeline) => timeline;
    // The timeline hides a payment from another account, but something was paid under this order id.
    world.fact.payer = STRANGER;
    const { status, timeline } = await session.refresh();
    assert.deepEqual([status, timeline?.steps[0]?.status, timeline?.steps[0]?.payment], ["unknown", "mismatched", null]);
    await assertBlocked(session);

    Object.assign(world.fact, { payer: SENDER, paid: "confirmed" } satisfies Partial<Fact>);
    assert.equal((await session.refresh()).status, "in-transit");
    world.fact.paid = null;                           // a node that lags behind
    assert.equal((await session.refresh()).status, "unknown", unpaid);
    await assertBlocked(session);
  }
});

test("a wallet or a reader that never answers is given up in time", async (t: TestContext) => {
  const world = createWorld();
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const signals: AbortSignal[] = [];
  const hang = (_value: unknown, signal: AbortSignal): Promise<never> => { signals.push(signal); return new Promise(() => {}); };
  const session = await world.open({ execution: { ...world.execution, send: hang }, read: { ...world.read, attempt: hang } });
  await session.quote(REQUEST);
  const sending = session.approve(session.choose("mayan-swift"));
  await nextStep();
  t.mock.timers.tick(119_999);
  await nextStep();
  assert.deepEqual([session.view().status, signals[0]?.aborted], ["sending", false]);
  t.mock.timers.tick(1);
  assert.deepEqual([(await sending).status, signals[0]?.aborted], ["unknown", true]);
  const reading = session.refresh();
  assert.equal(session.refresh(), reading, "readings at the same time are one");
  await nextStep();
  t.mock.timers.tick(15_000);
  assert.deepEqual([(await reading).problem, signals[1]?.aborted, signals.length], ["read-failed", true, 2]);

  const silent = await createWorld().open({ read: { ...world.read, mayanSwift: hang, debridgeDln: hang } });
  const quoting = silent.quote(REQUEST);
  await nextStep();
  t.mock.timers.tick(15_000);
  assert.deepEqual((await quoting).offers.map((offer) => offer.status === "unavailable" && offer.reason), ["no-answer", "no-answer"]);
  const stuck = assert.rejects(world.open({ hold: { ...world.hold, read: () => new Promise(() => {}) } }), refused("hold-unavailable"));
  await nextStep();
  t.mock.timers.tick(15_000);
  await stuck;
});

// ---- Recovery ----

test("a Mayan refund is offered only after the time limit and while nothing was delivered or refunded", async () => {
  const cases: readonly (readonly [string, Partial<Fact>, number, boolean])[] = [
    ["not paid", {}, 11, false],
    ["the payment is not confirmed", { paid: "processed" }, 11, false],
    ["before the time limit", { paid: "finalized" }, 5, false],
    ["in the last second", { paid: "finalized" }, 10, false],
    ["after the time limit", { paid: "confirmed" }, 11, true],
    ["paid for good", { paid: "finalized" }, 11, true],
    ["a delivery was seen", { paid: "finalized", delivered: "processed" }, 11, false],
    ["delivered", { paid: "finalized", delivered: "confirmed" }, 11, false],
    ["a refund was seen", { paid: "finalized", refunded: "processed" }, 11, false],
    ["refunded", { paid: "finalized", refunded: "finalized" }, 11, false],
    ["both", { paid: "finalized", delivered: "processed", refunded: "processed" }, 11, false],
  ];
  for (const [name, change, minutes, expected] of cases) {
    const world = createWorld();
    const { session } = await start(world);
    Object.assign(world.fact, change);
    world.now = START + minutes * MINUTE;
    const view = await session.refresh();
    assert.equal(view.recovery?.status === "offered", expected, name);
    if (expected) {
      const { refundRecipient, expectedRefund, askedBy } = offered(view);
      assert.deepEqual([refundRecipient, expectedRefund, askedBy], [SENDER, 9_007_199_254_731_135n, null]);
    }
    await assert.rejects(session.recover({} as BridgeSessionRecoveryOffer), refused("recovery-not-permitted"));
    assert.equal(world.calls.length, 1, name);
  }
});

test("a delivery side that was read before the time limit offers no refund", async () => {
  const world = createWorld();
  const { session } = await start(world);
  world.fact.paid = "finalized";
  world.now = START + 11 * MINUTE;
  world.deliveryReadAt = START + 10 * MINUTE + 999;   // still inside the last second
  assert.deepEqual([(await session.refresh()).status, session.view().recovery], ["expired", null]);
  world.deliveryReadAt += 1;
  assert.equal((await session.refresh()).recovery?.status, "offered");
});

test("a recovery request reads again first, and stops when a delivery has arrived", async () => {
  const world = createWorld();
  const { session } = await start(world, "debridge-dln");
  world.fact.paid = "confirmed";
  const offer = offered(await session.refresh());
  await assert.rejects(session.recover({ ...offer }), refused("recovery-not-permitted"));
  await assert.rejects(session.recover({ ...offer, refundRecipient: STRANGER }), refused("recovery-not-permitted"));
  world.fact.delivered = "processed";
  await assert.rejects(session.recover(offer), refused("recovery-not-permitted"));
  assert.deepEqual([session.view().status, session.view().recovery, world.calls.length], ["delivering", null, 1]);
  // The chain dropped the delivery. The old offer stays used up, and a new one needs a new yes.
  world.fact.delivered = null;
  assert.notEqual(offered(await session.refresh()), offer);
  await assert.rejects(session.recover(offer), refused("recovery-not-permitted"));
  // The same when the read itself fails.
  world.bend = () => { throw new Error("synthetic"); };
  await assert.rejects(session.recover(offered(session.view())), refused("recovery-not-permitted"));
  assert.deepEqual([session.view().status, session.view().problem, world.calls.length], ["unknown", "read-failed", 1]);
});

test("one yes sends one recovery request, even with two clicks, tabs or reloads", async () => {
  const world = createWorld();
  const { session } = await start(world, "debridge-dln");
  world.fact.paid = "confirmed";
  const offer = offered(await session.refresh());
  const other = await world.open();
  const twin = offered(await other.refresh());
  world.wallet = "lost";
  const results = await Promise.allSettled([session.recover(offer), session.recover(offer), other.recover(twin)]);
  assert.deepEqual(results.map(({ status }) => status), ["fulfilled", "rejected", "rejected"]);
  assert.deepEqual(world.calls.slice(1), [`recover ${world.fact.transferId} to ${SENDER}`]);
  assert.deepEqual([session.view().recovery, other.view().recovery], [{ status: "unknown" }, { status: "unknown" }]);
  const reloaded = await world.open();
  assert.deepEqual((await reloaded.refresh()).recovery, { status: "requested" }, "the lost request was found on the chain");
  assert.equal(world.calls.length, 2);
});

test("a recovery request without a clear answer is offered again only after both proofs", async () => {
  const world = createWorld();
  const { session } = await start(world, "debridge-dln");
  world.fact.paid = "confirmed";
  world.wallet = "dropped";
  assert.deepEqual((await session.recover(offered(await session.refresh()))).recovery, { status: "unknown" });
  assert.deepEqual((await session.refresh()).recovery, { status: "unknown" });
  assert.deepEqual((await (await world.open()).refresh()).recovery, { status: "unknown" }, "a reload does not forget it");
  world.asks[0]!.dead = true;
  const again = offered(await session.refresh());
  world.wallet = "not-sent";
  const declined = await session.recover(again);
  assert.notEqual(offered(declined), again);
  world.wallet = "sent";
  assert.deepEqual((await session.recover(offered(declined))).recovery, { status: "requested" });
  const ids = [world.asks[0]!.request.id, world.asks[1]!.request.id];
  assert.notEqual(ids[0], ids[1]);
  assert.ok(world.asks.every(({ request }) => request.refundRecipient === SENDER && request.order.request.sender === SENDER));
});

test("no refund is offered on the word of the status alone", async () => {
  type Draft = { status: string; steps: { status: string; payment: unknown; evidence: unknown }[] };
  const bends: Readonly<Record<string, (timeline: Draft) => void>> = {
    "the payment is not confirmed": (it) => { it.steps[0]!.status = "unconfirmed"; },
    "the delivery side was not read": (it) => { it.steps[1]!.status = "unavailable"; },
    "the refund was not read": (it) => { it.steps[3]!.status = "absent"; },
    "the time limit is open": (it) => { it.steps[2]!.status = "open"; },
    "the time limit is not confirmed": (it) => { it.steps[2]!.status = "reached-unconfirmed"; },
    "the time of the delivery reading is missing": (it) => { it.steps[1]!.evidence = null; },
    "the status is another one": (it) => { it.status = "in-transit"; },
    "the status is unknown": (it) => { it.status = "unknown"; },
  };
  for (const [name, bend] of Object.entries(bends)) {
    const world = createWorld();
    const { session } = await start(world);
    world.fact.paid = "confirmed";
    world.now += 11 * MINUTE;
    const offer = offered(await session.refresh());
    world.bend = (timeline) => { const draft = structuredClone(timeline) as unknown as Draft; bend(draft); return draft; };
    await assert.rejects(session.recover(offer), refused("recovery-not-permitted"), name);
    assert.deepEqual([(await session.refresh()).recovery, world.calls.length], [null, 1], name);
  }
});

test("while the wallet has a recovery request, readings go on without a second offer", async () => {
  const world = createWorld();
  let answer!: () => void;
  const { session } = await start(world, "debridge-dln", { execution: { ...world.execution, recover: async (request, signal) => {
    await new Promise<void>((done) => { answer = done; });
    return world.execution.recover(request, signal);
  } } });
  world.fact.paid = "finalized";
  const asking = session.recover(offered(await session.refresh()));
  for (let n = 0; n < 5; n += 1) await nextStep();
  assert.deepEqual([session.view().recovery, (await session.refresh()).recovery], [{ status: "sending" }, { status: "sending" }]);
  // A solver was faster. The answer of the wallet changes nothing any more.
  world.fact.delivered = "finalized";
  assert.deepEqual([(await session.refresh()).status, session.view().canStart], ["completed", true]);
  await session.quote({ ...REQUEST, amount: 5_000_000n });
  const saved = JSON.stringify([world.saved, session.view().status]);
  answer();
  assert.equal((await asking).status, "ready");
  assert.equal(JSON.stringify([world.saved, session.view().status]), saved);
});

test("an old offer does nothing after another tab moved on to the next transfer", async () => {
  const world = createWorld();
  world.wallet = "lost";
  let broken = false;
  const { session } = await start(world, "debridge-dln", { hold: { read: world.hold.read, swap: async (expected, next) => {
    if (broken) throw new Error("synthetic");
    return world.hold.swap(expected, next);
  } } });
  world.fact.paid = "confirmed";
  broken = true;                                      // this tab finds the order id, but cannot save it
  const offer = offered(await session.refresh());
  broken = false;
  // The other tab sees the delivery and starts again. This tab still reads from a node that lags behind.
  const before = { ...world.fact }, other = await world.open();
  world.fact.paid = world.fact.delivered = "finalized";
  assert.equal((await other.refresh()).canStart, true);
  world.wallet = "sent";
  await other.quote({ ...REQUEST, amount: 5_000_000n });
  await other.approve(other.choose("mayan-swift"));
  world.facts[0] = before;
  const saved = world.saved;
  const results = await Promise.allSettled([session.refresh(), session.recover(offer)]);
  assert.ok(results[1].status === "rejected" && refused("recovery-not-permitted")(results[1].reason));
  assert.deepEqual([session.view().order?.request.amount, world.saved, world.asks], [5_000_000n, saved, []]);
});

test("a recovery request that cannot be saved is not sent", async () => {
  const world = createWorld();
  let broken = false;
  const { session } = await start(world, "debridge-dln", { hold: { read: world.hold.read, swap: async (expected, next) => {
    if (broken) throw new Error("synthetic");
    return world.hold.swap(expected, next);
  } } });
  world.fact.paid = "confirmed";
  const offer = offered(await session.refresh());
  broken = true;
  await assert.rejects(session.recover(offer), refused("hold-unavailable"));
  assert.equal(world.calls.length, 1);
  broken = false;
  await session.recover(offered(await session.refresh()));
  assert.equal(world.calls.length, 2);
});

// ---- Readings ----

test("a timeline that is not about this transfer, or does not carry its own claim, settles nothing", async () => {
  type Draft = { -readonly [K in keyof BridgeSessionTimeline]: any };
  const bends: Readonly<Record<string, (timeline: Draft) => unknown>> = {
    "nothing": () => null, "text": () => "completed", "an empty object": () => ({}),
    "another order": (it) => { it.transfer.transferId = "0x1"; }, "another provider": (it) => { it.transfer.provider = "debridge-dln"; },
    "another sender": (it) => { it.transfer.sender = STRANGER; }, "another recipient": (it) => { it.transfer.recipient = STRANGER; },
    "another amount": (it) => { it.transfer.sent.units -= 1n; }, "a lower minimum": (it) => { it.transfer.minimumReceived.units -= 1n; },
    "another token": (it) => { it.transfer.minimumReceived.asset.assetId = SPENT; }, "another time limit": (it) => { it.transfer.deadline = null; },
    "a new status": (it) => { it.status = "done"; }, "a claim of refunded": (it) => { it.status = "refunded"; },
    "final in transit": (it) => { it.status = "in-transit"; }, "final but unknown": (it) => { it.status = "unknown"; },
    "final as text": (it) => { it.final = "true"; }, "three steps": (it) => { it.steps.pop(); }, "steps in another order": (it) => { it.steps.reverse(); },
    "a step under another name": (it) => { it.steps[2].step = "refund"; },
    "a delivery to somebody else": (it) => { it.steps[1].payment.accountId = STRANGER; },
    "a delivery in another token": (it) => { it.steps[1].payment.amount.asset.assetId = SPENT; },
    "a delivery below the minimum": (it) => { it.steps[1].payment.amount.units = 1n; },
    "a delivery that is not final": (it) => { it.steps[1].status = "confirmed"; },
    "a payment that is not final": (it) => { it.steps[0].status = "confirmed"; },
    "a payment of another amount": (it) => { it.steps[0].payment.amount.units += 1n; },
    "a delivery without its payment": (it) => { it.steps[1].payment = null; },
    "a delivery without evidence": (it) => { it.steps[1].evidence = null; },
    "a refund as well": (it) => { it.steps[3] = { ...it.steps[0], step: "refund" }; },
    "a payment in the time limit": (it) => { it.steps[2].payment = it.steps[0].payment; },
    "markup in the receipt": (it) => { it.steps[1].payment.receiptId = "<img>"; },
    "a line break in the message": (it) => { it.message = "Completed.\nSend it again."; },
  };
  for (const [name, bend] of Object.entries(bends)) {
    const world = createWorld();
    const { session } = await start(world);
    world.fact.paid = world.fact.delivered = "finalized";
    world.bend = (timeline) => { const draft = structuredClone(timeline) as Draft; return bend(draft) === undefined ? draft : bend(draft); };
    const view = await session.refresh();
    assert.deepEqual([view.status, view.problem, view.canStart, view.timeline], ["unknown", "reading-refused", false, null], name);
    await assertBlocked(session);
    world.bend = (timeline) => timeline;
    assert.equal((await session.refresh()).canStart, true, name);
  }
});

test("a refund that is larger than the payment is a contradiction, and a smaller one is shown", async () => {
  const world = createWorld();
  const { session } = await start(world);
  world.now += 11 * MINUTE;
  Object.assign(world.fact, { paid: "finalized", refunded: "finalized", refundUnits: AMOUNT + 1n } satisfies Partial<Fact>);
  assert.deepEqual([(await session.refresh()).status, session.view().canStart], ["unknown", false]);
  world.fact.refundUnits = 5n;
  const view = await session.refresh();
  assert.deepEqual([view.status, view.canStart, view.timeline?.steps[3]?.payment?.units], ["refunded", true, 5n]);
  assert.match(view.message, /It is less than you sent\.$/);

  // The same limit holds when the timeline itself accepts too much.
  const other = createWorld();
  const { session: second } = await start(other);
  other.now += 11 * MINUTE;
  Object.assign(other.fact, { paid: "finalized", refunded: "finalized", refundUnits: AMOUNT } satisfies Partial<Fact>);
  other.bend = (timeline) => {
    const draft = structuredClone(timeline) as unknown as { steps: { payment: { amount: { units: bigint } } | null }[] };
    draft.steps[3]!.payment!.amount.units += 1n;
    return draft;
  };
  assert.deepEqual([(await second.refresh()).problem, second.view().canStart], ["reading-refused", false]);
  other.bend = (timeline) => timeline;
  assert.equal((await second.refresh()).canStart, true);
});

test("follow slows down while readings fail and ends when the caller stops it", async () => {
  const world = createWorld();
  const { session } = await start(world);
  world.bend = () => { throw new Error("synthetic"); };
  const stop = new AbortController();
  let seen = 0;
  for await (const view of session.follow(stop.signal)) {
    assert.equal(view.problem, "read-failed");
    if (++seen === 5) world.bend = (timeline) => timeline;
    if (seen === 5) break;
  }
  // Half of windows of 2, 4, 8 and 16 seconds, and never below the normal pause.
  assert.deepEqual(world.waits, [5_000, 5_000, 5_000, 8_000]);
  for await (const view of session.follow(stop.signal)) { assert.equal(view.status, "awaiting-source"); stop.abort(); }
  for await (const view of session.follow(stop.signal)) assert.fail("stopped before the first reading: " + view.status);
  // Without an open transfer there is one view and no reading.
  const idle: string[] = [];
  for await (const view of (await createWorld().open()).follow(new AbortController().signal)) idle.push(view.status);
  assert.deepEqual(idle, ["ready"]);
});

test("the default pause ends early on abort", async (t: TestContext) => {
  const world = createWorld();
  await start(world);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const session = await openClientBridgeSession({ read: world.read, execution: world.execution, hold: world.hold, userRecoverableEscrow: [] });
  const stop = new AbortController();
  let views = 0;
  const following = (async () => { for await (const view of session.follow(stop.signal)) { views += 1; assert.equal(view.canStart, false); } })();
  for (let n = 0; n < 5; n += 1) await nextStep();
  t.mock.timers.tick(4_999);
  for (let n = 0; n < 5; n += 1) await nextStep();
  assert.equal(views, 1);
  t.mock.timers.tick(1);
  for (let n = 0; n < 5; n += 1) await nextStep();
  assert.equal(views, 2);
  stop.abort();
  await following;
});

test("a session needs every port, usable times and known providers", async () => {
  const world = createWorld();
  for (const changes of [
    { read: { ...world.read, attempt: undefined } }, { execution: undefined }, { hold: { read: world.hold.read } }, { userRecoverableEscrow: undefined },
    { userRecoverableEscrow: ["wormhole"] }, { pollMs: 0 }, { sendTimeoutMs: 2 ** 31 }, { readTimeoutMs: 1.5 }, { quoteMaxAgeMs: Infinity }, { nowMs: 5 },
  ]) await assert.rejects(world.open(changes as unknown as Partial<BridgeSessionOptions>), TypeError);
  const session = await world.open({ newId: () => "no" });
  await session.quote(REQUEST);
  await assert.rejects(session.approve(session.choose("mayan-swift")), TypeError);
  assert.deepEqual([world.calls, world.saved], [[], null]);
});

// ---- Any order of events ----

test("no order of clicks, tabs, failures and lagging nodes pays twice or recovers wrongly", async () => {
  const tally = { sends: 0, recoveries: 0, delivered: 0, refunded: 0, released: 0, blocked: 0 };
  const settled = (fact: Fact): boolean => fact.dead
    || (fact.paid === "finalized" && (fact.delivered === "finalized" || fact.refunded === "finalized"));
  const up = (level: Level | null): Level => level === null ? "processed" : level === "processed" ? "confirmed" : "finalized";

  const operation = fc.record({
    tab: fc.nat({ max: 1 }), wallet: fc.constantFrom<Wallet>("sent", "not-sent", "lost", "dropped"),
    provider: fc.constantFrom<BridgeSessionProvider>("mayan-swift", "debridge-dln"),
    act: fc.constantFrom("start", "start", "refresh", "recover", "recover", "recover", "both", "reload", "pay", "pay", "pay", "deliver",
      "refund", "refund", "time", "prove", "lag", "saving"),
  });
  const reader = fc.constantFrom<Unpaid>("not-seen", "nothing", "throws");
  await fc.assert(fc.asyncProperty(fc.array(operation, { minLength: 10, maxLength: 60 }), reader, async (operations, unpaid) => {
    const world = createWorld();
    world.unpaid = unpaid;
    /** `old` is what a lagging node will answer once. `lagged` tells whether that happened in this step. */
    let failSaving = false, lagged = false, old: Fact | undefined;
    const { send, recover } = world.execution, { swap } = world.hold, { timeline } = world.read;
    world.execution = {
      async send(approval, signal) {
        assert.ok(world.facts.every(settled), "a second transfer started beside an open one");
        tally.sends += 1;
        return send(approval, signal);
      },
      async recover(request, signal) {
        const fact = world.facts.find(({ transferId }) => transferId === request.transferId)!;
        assert.equal(request.refundRecipient, SENDER);
        assert.ok(fact.paid === "confirmed" || fact.paid === "finalized");
        assert.ok(fact.approval.route.deadline === null || world.now / 1_000 > Number(fact.approval.route.deadline), "too early for a refund");
        assert.ok(world.asks.every((ask) => ask.request.transferId !== request.transferId || ask.dead), "a second recovery request");
        if (!lagged) assert.ok(fact.delivered === null && fact.refunded === null, "a delivery or a refund could be seen");
        tally.recoveries += 1;
        return recover(request, signal);
      },
    };
    world.hold = { read: world.hold.read, swap: async (expected, next) => {
      if (!failSaving) return swap(expected, next);
      failSaving = false;
      throw new Error("synthetic");
    } };
    world.read = { ...world.read, timeline: (transfer, signal) => {
      if (old?.transferId !== transfer.transferId) return timeline(transfer, signal);
      const { facts } = world;
      world.facts = [old];
      const answer = timeline(transfer, signal);      // it looks at the facts before its first pause
      world.facts = facts;
      old = undefined;
      lagged = true;
      return answer;
    } };
    const tabs = [await world.open(), await world.open()];
    const quietly = async (call: Promise<unknown>): Promise<void> => {
      try { await call; } catch (error) {
        if (!(error instanceof BridgeSessionError)) throw error;
        tally.blocked += 1;
      }
    };
    const begin = async (tab: ClientBridgeSession, provider: BridgeSessionProvider): Promise<void> => {
      await tab.quote(REQUEST);
      await tab.approve(tab.choose(provider));
    };
    const askBack = async (tab: ClientBridgeSession): Promise<void> => {
      const { recovery } = await tab.refresh();
      if (recovery?.status === "offered") await tab.recover(recovery.offer);
    };
    for (const { tab: at, wallet, provider, act } of operations) {
      const tab = tabs[at]!, fact = world.facts.at(-1), open = fact !== undefined && !fact.dead ? fact : undefined;
      world.wallet = wallet;
      lagged = false;
      if (act === "start") await quietly(begin(tab, provider));
      else if (act === "refresh") await tab.refresh();
      else if (act === "recover") await quietly(askBack(tab));
      else if (act === "both") await Promise.all([quietly(begin(tabs[0]!, provider)), quietly(begin(tabs[1]!, "mayan-swift")),
        quietly(askBack(tab)), tab.refresh()]);
      else if (act === "reload") tabs[at] = await world.open();
      else if (act === "time") world.now += 7 * MINUTE;
      else if (act === "saving") failSaving = true;
      else if (act === "lag" && open !== undefined) old = { ...open };
      else if (act === "pay" && open !== undefined) open.paid = up(open.paid);
      else if (act === "prove") {
        if (fact !== undefined && fact.paid === null) fact.dead = true;
        for (const ask of world.asks) if (!ask.landed) ask.dead = true;
      } else if (act === "deliver" && open !== undefined && open.paid !== null && open.paid !== "processed" && open.refunded === null
        && (open.delivered !== null || open.approval.route.deadline === null || world.now / 1_000 <= Number(open.approval.route.deadline))) {
        open.delivered = up(open.delivered);
      } else if (act === "refund" && open !== undefined && open.delivered === null
        && world.asks.some((ask) => ask.landed && ask.request.transferId === open.transferId)) open.refunded = up(open.refunded);
      for (const session of tabs) {
        const view = session.view();
        if (view.status === "unknown") assert.equal(view.message, "Outcome unknown. Don't retry.");
        if (view.recovery?.status === "offered") assert.equal(view.recovery.offer.refundRecipient, SENDER);
      }
    }
    // Whatever happened, the user gets out again after both chains settle.
    failSaving = false;
    old = undefined;
    const last = world.facts.at(-1);
    if (last !== undefined && last.paid === null) last.dead = true;
    if (last !== undefined && !last.dead) {
      last.paid = "finalized";
      const asked = last.delivered === null && world.asks.some((ask) => ask.landed && ask.request.transferId === last.transferId);
      last[asked || last.refunded !== null ? "refunded" : "delivered"] = "finalized";
      tally[last.refunded === null ? "delivered" : "refunded"] += 1;
    } else tally.released += 1;
    const reloaded = await world.open();
    assert.equal((await reloaded.refresh()).canStart, true);
    for (const session of tabs) {
      await session.refresh();
      assert.equal((await session.refresh()).canStart, true);
    }
    assert.equal(world.saved, null);
  }), { numRuns: 400, seed: 20_261_230 });
  for (const [name, count] of Object.entries(tally)) assert.ok(count >= 20, `${name} happened only ${count} times`);
});

// ---- Types ----

test("the ports take the real clients and the real timeline without a cast", () => {
  const file = join(root, "packages/api-client/test/fit.ts");
  const check = (extra: string): readonly string[] => {
    const source = `
      import type { MayanSwiftOptions, requestMayanSwiftQuote } from "../../venues/src/mayan-swift-quote.js";
      import type { DeBridgeDlnTransport, quoteDeBridgeDln } from "../../quote/src/debridge-dln-quote.js";
      import type { BridgeObservations, bridgeTransferTimeline } from "../../lifecycle/src/bridge-progress.js";
      import type { BridgeSessionReadPort } from "../src/client-bridge-session.js";
      declare const mayan: typeof requestMayanSwiftQuote, dln: typeof quoteDeBridgeDln, timeline: typeof bridgeTransferTimeline;
      declare const options: MayanSwiftOptions, transport: DeBridgeDlnTransport, seen: BridgeObservations;
      declare const lookup: Parameters<typeof quoteDeBridgeDln>[1];
      export const read: BridgeSessionReadPort = {
        mayanSwift: (trade, signal) => mayan(trade, { ...options, signal }),
        debridgeDln: (request, signal) => dln(request, lookup, transport, signal),
        timeline: async (transfer) => timeline(transfer, seen),
        attempt: async () => ({ status: "unknown" }),
      };
      ${extra}`;
    const options: ts.CompilerOptions = {
      target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.NodeNext, moduleResolution: ts.ModuleResolutionKind.NodeNext,
      strict: true, noEmit: true, skipLibCheck: true, types: ["node"], lib: ["lib.es2022.d.ts"],
      baseUrl: root, paths: { "@bark/*": ["packages/*/src/index.ts"] },
    };
    const host = ts.createCompilerHost(options), { getSourceFile, fileExists } = host;
    host.fileExists = (name) => name === file || fileExists.call(host, name);
    host.getSourceFile = (name, ...rest) => name === file ? ts.createSourceFile(name, source, ts.ScriptTarget.ES2022) : getSourceFile.call(host, name, ...rest);
    const program = ts.createProgram([file], options, host);
    return program.getSemanticDiagnostics(program.getSourceFile(file)).map(({ messageText }) => ts.flattenDiagnosticMessageText(messageText, "\n"));
  };
  // The second line proves that the check sees errors at all.
  assert.deepEqual(check(`export const wrong: Parameters<BridgeSessionReadPort["timeline"]>[0]["deadline"] = 5;`),
    ["Type 'number' is not assignable to type 'bigint'."]);
});

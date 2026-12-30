/** The DLN recovery view against the real status reader.
 *
 * The reader of @bark/quote runs here from its own source. So this suite needs no other build, and it
 * notices when the reader changes. The orders, wallets, amounts and provider replies are all made up. */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import {
  BRIDGE_STATUS_NOTICE,
  dlnRecoveryEmbedView,
  type BridgeRecovery,
  type BridgeStatusEmbedView,
  type BridgeStatusTransfer,
  type BridgeStatusUnavailableReason,
  type DlnRecoveryReading,
} from "../src/index.js";

// ---- The real reader, compiled and loaded from a temporary directory ----

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const built = mkdtempSync(join(tmpdir(), "bark-embed-dln-"));
after(() => { rmSync(built, { recursive: true, force: true }); });
writeFileSync(join(built, "package.json"), '{"type":"module"}');
for (const name of ["debridge-dln-quote", "debridge-dln-status"]) {
  const source = readFileSync(join(root, "packages/quote/src", name + ".ts"), "utf8");
  writeFileSync(join(built, name + ".js"), ts.transpileModule(source, { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, verbatimModuleSyntax: true,
  } }).outputText);
}
// Written loosely. The last test checks the true types.
const { readDeBridgeDlnStatus } = await import(pathToFileURL(join(built, "debridge-dln-status.js")).href) as {
  readDeBridgeDlnStatus(input: object, evidence: object, transport: object): Promise<DlnRecoveryReading["status"]>;
};

// ---- One order from Base Sepolia to the BNB testnet ----

const NOW = 1_798_600_000;
const wallet = (byte: string): string => "0x" + byte.repeat(20);
const ORDER = "0x" + "ab".repeat(32), OTHER_ORDER = "0x" + "ab".repeat(31) + "ac";
const PAYER = wallet("b2"), RECIPIENT = wallet("d4"), STRANGER = wallet("7a"), ESCROW = wallet("e5");
const SPENT = wallet("a1"), BOUGHT = wallet("c3");
const NATIVE_FEE = "1000000000000000";
const QUOTE = {
  srcChainId: 84532, srcChainTokenIn: SPENT, srcChainTokenInAmount: "90071992547409931234", srcChainOrderAuthorityAddress: PAYER,
  dstChainId: 97, dstChainTokenOut: BOUGHT, dstChainTokenOutRecipient: RECIPIENT, dstChainTokenOutAmount: "89999949364890810775",
  allowedTaker: null, barkFeeBps: 0, protocolFee: "36028797018963972", fixedNativeFee: NATIVE_FEE,
  solverMargin: "36014385500156386", operatingExpenses: "101",
  recovery: {
    escrow: ESCROW, dstChainOrderAuthorityAddress: RECIPIENT, srcAllowedCancelBeneficiary: PAYER,
    srcChainTokenRefund: "90071992547409931234", srcChainNativeRefund: NATIVE_FEE,
  },
};
const REQUEST = { orderId: ORDER, quote: QUOTE };
const TRANSFER: BridgeStatusTransfer = {
  provider: "debridge-dln", transferId: ORDER, sourceNetwork: "eip155:84532", destinationNetwork: "eip155:97",
};
const CLAIM = { status: "confirmed-unclaimed", orderId: ORDER, srcChainId: 84532, escrow: ESCROW, beneficiary: PAYER };

const ACCOUNTS: Readonly<Record<string, unknown>> = {
  ["84532 " + PAYER]: "user", ["97 " + RECIPIENT]: "user",
  ["84532 " + SPENT]: { kind: "reserve", denomination: "synthetic-usd", decimals: 6 },
  ["97 " + BOUGHT]: { kind: "reserve", denomination: "synthetic-usd", decimals: 6 },
  ["84532 " + ESCROW]: { kind: "dln-source", unfulfilledRefund: "full-input-and-fixed-fee", protocolFeeBps: "4", fixedNativeFee: NATIVE_FEE },
};

interface Reply {
  readonly claim?: unknown;
  /** Changes to the provider's order. */
  readonly order?: Record<string, unknown>;
  /** Account evidence that is different once the reply has arrived. */
  readonly later?: Record<string, unknown>;
  readonly http?: number;
}

/** What the real reader returns when the provider reports this stage. */
async function read(stage: string, { claim = "unknown", order = {}, later = {}, http = 200 }: Reply = {}): Promise<DlnRecoveryReading["status"]> {
  let known = ACCOUNTS;
  return readDeBridgeDlnStatus(REQUEST, {
    account: (chain: number, address: string) => known[chain + " " + address] ?? "unknown",
    claim: () => claim,
  }, {
    cluster: "devnet",
    request: async () => {
      known = { ...ACCOUNTS, ...later };
      return { status: http, body: { status: stage, orderId: ORDER, externalCallState: "NoExtCall", orderStruct: {
        makerOrderNonce: 42, makerSrc: PAYER, receiverDst: RECIPIENT, givePatchAuthoritySrc: PAYER,
        giveOffer: { chainId: "84532", tokenAddress: SPENT, amount: "90035963750390967262" },
        takeOffer: { chainId: "97", tokenAddress: BOUGHT, amount: "89999949364890810775" },
        orderAuthorityAddressDst: RECIPIENT, allowedCancelBeneficiarySrc: PAYER, allowedTakerDst: "0x", externalCall: "0x", ...order,
      } } };
    },
  });
}

const OPEN = { status: "open", orderId: ORDER, providerStatus: "Created", canCancelAndRecover: true, barkFeeBps: 0 };
const READING = { provider: "debridge-dln", request: REQUEST, status: OPEN, observedAt: NOW - 5, escrow: "user-recoverable" };

/** The view after untyped changes, as hostile decoded data would arrive. */
function view(
  reading: Record<string, unknown> = {}, transfer: Record<string, unknown> = {}, now: unknown = NOW,
): BridgeStatusEmbedView {
  return dlnRecoveryEmbedView(
    { ...READING, ...reading } as unknown as DlnRecoveryReading, { ...TRANSFER, ...transfer } as BridgeStatusTransfer, now as number);
}

type Shown = Extract<BridgeStatusEmbedView, { state: "status" }>;

function shown(result: BridgeStatusEmbedView): Shown {
  assert.equal(result.state, "status");
  return result as Shown;
}

function unavailable(reason: BridgeStatusUnavailableReason): BridgeStatusEmbedView {
  return { state: "unavailable", reason, message: "Bridge status unavailable. Outcome unknown. Don't retry." };
}

const UNKNOWN_HEADLINE = "Outcome unknown. Don't retry.";
const REFUND_UNKNOWN = "It is unknown whether a refund is still possible.";
const CAUTION = "Don't send this transfer again.";
const NO_LONGER = "After a delivery, a refund is no longer possible.";
const NOT_SETTLED = [REFUND_UNKNOWN, "The evidence does not show where the funds are."];
const TOO_OLD = [REFUND_UNKNOWN, "The last check is too old to rely on."];
const NO_TIME = [REFUND_UNKNOWN, "It is unknown when this transfer was last checked."];

function assertUnknown(result: BridgeStatusEmbedView, details: readonly string[], label: string): void {
  const { recovery, headline, details: lines, staleAt } = shown(result);
  assert.deepEqual({ recovery, headline, lines, staleAt }, { recovery: "unknown", headline: UNKNOWN_HEADLINE, lines: details, staleAt: null }, label);
}

interface Answer {
  readonly stage: string;
  readonly claim?: unknown;
  readonly status: string;
  readonly recovery: BridgeRecovery;
  readonly headline: string;
  readonly details: readonly string[];
}

const CANCELLED = "deBridge DLN reports that the order was cancelled. No refund was seen on Base Sepolia yet.";
const DELIVERED = {
  status: "fulfilled", recovery: "delivered", headline: "deBridge DLN reports that the funds were delivered.",
  details: [CAUTION, "The delivery on BNB Smart Chain testnet is not verified on the network.", NO_LONGER],
} as const;

/** The answer that a user must get for each stage that the reader settles. */
const ANSWERS: readonly Answer[] = [
  { stage: "Created", status: "open", recovery: "recoverable", headline: "A refund is still possible.", details: [
    CAUTION, "deBridge DLN does not refund by itself. You have to cancel the order there first.",
    "deBridge DLN reports the order as open. No delivery was seen on BNB Smart Chain testnet yet.", NO_LONGER] },
  { stage: "Fulfilled", ...DELIVERED },
  { stage: "SentUnlock", ...DELIVERED },
  { stage: "ClaimedUnlock", ...DELIVERED },
  { stage: "OrderCancelled", status: "cancelled", recovery: "unknown", headline: UNKNOWN_HEADLINE, details: [REFUND_UNKNOWN, CANCELLED] },
  { stage: "SentOrderCancel", status: "cancelled", recovery: "unknown", headline: UNKNOWN_HEADLINE, details: [REFUND_UNKNOWN, CANCELLED] },
  { stage: "ClaimedOrderCancel", status: "cancelled", recovery: "refunding", headline: "A refund was seen, but it is not confirmed.", details: [
    CAUTION, "deBridge DLN reports that the refund was claimed on Base Sepolia. It is not verified that it arrived."] },
  { stage: "SentOrderCancel", claim: CLAIM, status: "claimable-by-user", recovery: "recoverable", headline: "The refund is ready to claim.", details: [
    CAUTION, "The order was cancelled. The refund on Base Sepolia is not claimed yet."] },
];

test("an open order shows its bridge, both networks and that a refund is possible", async () => {
  assert.deepEqual(view({ status: await read("Created") }), {
    state: "status",
    bridge: { id: "debridge-dln", name: "deBridge DLN" },
    source: { id: "eip155:84532", name: "Base Sepolia" },
    destination: { id: "eip155:97", name: "BNB Smart Chain testnet" },
    recovery: "recoverable",
    headline: "A refund is still possible.",
    details: ANSWERS[0].details,
    observedAt: NOW - 5,
    staleAt: NOW + 55,
    notice: "Read-only view of a test network transfer. It cannot cancel the transfer or move funds.",
  });
});

test("each of the five states of the reader has its own answer about recovery", async () => {
  const states = new Set<string>();
  for (const { stage, claim, status, recovery, headline, details } of ANSWERS) {
    const reading = await read(stage, { claim });
    assert.equal(reading.status, status, stage);
    states.add(reading.status);
    const result = shown(view({ status: reading }));
    assert.deepEqual([result.recovery, result.headline, result.details], [recovery, headline, details], stage + " as " + status);
    // The reader cannot see finality, so every answer runs out.
    assert.deepEqual([result.observedAt, result.staleAt, result.notice], [NOW - 5, NOW + 55, BRIDGE_STATUS_NOTICE], stage);
  }
  for (const [stage, reply] of [["Created", { http: 500 }], ["None", {}]] as const) {
    const reading = await read(stage, reply);
    states.add(reading.status);
    assertUnknown(view({ status: reading }), NOT_SETTLED, stage);
  }
  assert.deepEqual([...states].sort(), ["cancelled", "claimable-by-user", "fulfilled", "open", "unknown"]);
});

test("a third party or a changed owner never shows as recoverable", async () => {
  const stages = ["Created", "SentOrderCancel", "ClaimedOrderCancel", "Fulfilled"];
  for (const stage of stages) {
    // Without the change, the same reply does get an answer.
    assert.notDeepEqual(shown(view({ status: await read(stage, { claim: CLAIM }) })).details, NOT_SETTLED, stage);
    const replies: readonly Reply[] = [
      ...["orderAuthorityAddressDst", "allowedCancelBeneficiarySrc", "receiverDst", "makerSrc", "givePatchAuthoritySrc"]
        .map(key => ({ claim: CLAIM, order: { [key]: STRANGER } })),
      // During the read, a wallet or the escrow turned out to have another owner.
      ...["84532 " + PAYER, "97 " + RECIPIENT, "84532 " + ESCROW].flatMap(owned =>
        ["unknown", "bark"].map(owner => ({ claim: CLAIM, later: { [owned]: owner } }))),
    ];
    for (const reply of replies) {
      assertUnknown(view({ status: await read(stage, reply) }), NOT_SETTLED, stage + " " + JSON.stringify(reply));
    }
  }
  for (const change of [{ beneficiary: STRANGER }, { escrow: STRANGER }, { orderId: OTHER_ORDER }, { status: "claimed" }]) {
    assertUnknown(view({ status: await read("SentOrderCancel", { claim: { ...CLAIM, ...change } }) }), NOT_SETTLED, JSON.stringify(change));
  }
});

test("a cancellation alone never shows as recoverable", async () => {
  for (const stage of ["OrderCancelled", "SentOrderCancel", "ClaimedOrderCancel"]) {
    const reading = await read(stage);
    assert.notEqual(shown(view({ status: reading })).recovery, "recoverable", stage);
    assertUnknown(view({ status: { ...reading, canCancelAndRecover: true } }), NOT_SETTLED, stage);
  }
});

test("only the combinations that the reader returns get an answer", () => {
  const odd: readonly unknown[] = ["", "safe", "OPEN", "open ", "constructor", "__proto__", "toString", 0, true, null, undefined, ["open"], { status: "open" }];
  const states = ["open", "claimable-by-user", "cancelled", "fulfilled", "unknown", "claimable-by-third-party", ...odd];
  const stages = ["Created", "Fulfilled", "SentUnlock", "ClaimedUnlock", "OrderCancelled", "SentOrderCancel", "ClaimedOrderCancel", "None", ...odd];
  let answered = 0;
  for (const status of states) {
    for (const providerStatus of stages) {
      for (const canCancelAndRecover of [true, false, undefined, 1, 0, "true", null]) {
        const label = [status, providerStatus, canCancelAndRecover].map(String).join(" ");
        const result = view({ status: { status, orderId: ORDER, providerStatus, canCancelAndRecover, barkFeeBps: 0 } });
        const answer = ANSWERS.find(known => known.status === status && known.stage === providerStatus
          && canCancelAndRecover === (status === "open"));
        if (answer === undefined) assertUnknown(result, NOT_SETTLED, label);
        else {
          answered += 1;
          assert.equal(shown(result).recovery, answer.recovery, label);
        }
      }
    }
  }
  assert.equal(answered, ANSWERS.length);
  for (const status of [undefined, null, "open", 1, [], {}, () => OPEN]) assertUnknown(view({ status }), NOT_SETTLED, String(status));
  // A settled status has to repeat the order id.
  const { orderId, ...unbound } = OPEN;
  assertUnknown(view({ status: unbound }), NOT_SETTLED, "without " + orderId.length + " characters of an id");
});

test("a reading for another order shows nothing", async () => {
  const failed = await read("Created", { http: 500 });
  for (const orderId of [OTHER_ORDER, ORDER.slice(0, -1), ORDER + "0", ORDER + "\n", ORDER.slice(2), "", null, undefined, 1, [ORDER]]) {
    const label = String(orderId);
    for (const status of [OPEN, failed]) {
      assert.deepEqual(view({ request: { ...REQUEST, orderId }, status }), unavailable("other-transfer"), label);
    }
    if (orderId !== undefined) assert.deepEqual(view({ status: { ...OPEN, orderId } }), unavailable("other-transfer"), label);
  }
  // The request and the status agree, but on another order.
  assert.deepEqual(view({ request: { ...REQUEST, orderId: OTHER_ORDER }, status: { ...OPEN, orderId: OTHER_ORDER } }), unavailable("other-transfer"));
  assert.deepEqual(view({}, { transferId: OTHER_ORDER }), unavailable("other-transfer"));
});

test("a reading for another bridge shows nothing", () => {
  for (const provider of ["mayan-swift", "deBridge DLN", "DEBRIDGE-DLN", "", null, undefined, ["debridge-dln"]]) {
    assert.deepEqual(view({ provider }), unavailable("other-transfer"), String(provider));
  }
  // The page is about a Mayan transfer, whatever the reading says.
  for (const provider of ["debridge-dln", "mayan-swift"]) {
    assert.deepEqual(view({ provider }, { provider: "mayan-swift" }), unavailable("other-transfer"), provider);
  }
});

test("a reading for another network shows nothing", async () => {
  const failed = await read("Created", { http: 500 });
  const on = (srcChainId: unknown, dstChainId: unknown, status: unknown = OPEN) => view({ status, request: { orderId: ORDER, quote: { srcChainId, dstChainId } } });
  assert.equal(on(84532, 97).state, "status");
  for (const other of [8453, 56, 1, 421614, 31337, "84532", "97", 84532n, [97], null, undefined, Number.NaN]) {
    for (const status of [OPEN, failed]) {
      assert.deepEqual(on(other, 97, status), unavailable("other-network"), String(other));
      assert.deepEqual(on(84532, other, status), unavailable("other-network"), String(other));
    }
  }
  // The way back between the same two networks is a different transfer as well.
  assert.deepEqual(on(97, 84532), unavailable("other-network"));
  assert.deepEqual(view({ request: { orderId: ORDER } }), unavailable("other-network"));
});

test("a mainnet is refused even when the reading agrees", () => {
  for (const chain of [1, 10, 56, 137, 8453, 42161, 999, 7565164, 31337]) {
    const network = "eip155:" + chain;
    assert.deepEqual(view({ request: { orderId: ORDER, quote: { srcChainId: chain, dstChainId: 97 } } }, { sourceNetwork: network }),
      unavailable("unsupported-network"), network);
    assert.deepEqual(view({ request: { orderId: ORDER, quote: { srcChainId: 84532, dstChainId: chain } } }, { destinationNetwork: network }),
      unavailable("unsupported-network"), network);
  }
  assert.deepEqual(view({}, { sourceNetwork: "solana:mainnet" }), unavailable("unsupported-network"));
});

test("an order id counts in either letter case, and only in the form of an id", () => {
  const upper = "0x" + "AB".repeat(32);
  assert.deepEqual(view({ request: { ...REQUEST, orderId: upper } }, { transferId: upper }), view());
  // The same bad id everywhere: agreement must not stand in for an order id.
  for (const orderId of ["synthetic-order-1", "0x" + "00".repeat(32), "0X" + "ab".repeat(32), ORDER + "ab", "0x" + "f".repeat(1_000_000)]) {
    assert.deepEqual(view({ request: { ...REQUEST, orderId }, status: { ...OPEN, orderId } }, { transferId: orderId }),
      unavailable("invalid-transfer"), orderId.slice(0, 20));
  }
});

test("an open refund needs escrow that the user provably controls", async () => {
  for (const { stage, claim, recovery, details } of ANSWERS) {
    const status = await read(stage, { claim });
    for (const escrow of ["unknown", "provider", "User-Recoverable", "", true, 1, null, undefined, ["user-recoverable"]]) {
      const result = shown(view({ status, escrow }));
      if (recovery === "recoverable") {
        const fact = details.find(line => line.includes("No delivery was seen") || line.includes("not claimed yet"));
        assert.deepEqual([result.recovery, result.headline, result.details, result.staleAt],
          ["unknown", UNKNOWN_HEADLINE, [REFUND_UNKNOWN, fact, "It is not verified that you can get a refund."], NOW + 55], stage);
      } else assert.deepEqual([result.recovery, result.details], [recovery, details], stage);
    }
    assert.deepEqual(view({ status, escrow: "bark" }), unavailable("bark-holds-escrow"), stage);
  }
});

test("every answer ends one minute after its read began", async () => {
  for (const { stage, claim, recovery } of ANSWERS) {
    const status = await read(stage, { claim });
    const at = (now: number) => view({ status, observedAt: NOW }, {}, now);
    assert.deepEqual([shown(at(NOW + 59)).recovery, shown(at(NOW + 59)).staleAt], [recovery, NOW + 60], stage);
    assertUnknown(at(NOW + 60), TOO_OLD, stage);
    assertUnknown(at(Number.MAX_SAFE_INTEGER), TOO_OLD, stage);
    assert.equal(shown(at(NOW + 60)).observedAt, NOW, "an old check still shows its date");
  }
});

test("a read without a usable time never supports an answer", async () => {
  assert.equal(shown(view({ observedAt: NOW + 2 })).recovery, "recoverable");
  for (const { stage, claim } of ANSWERS) {
    const status = await read(stage, { claim });
    // Over two seconds ahead of the server clock, or not a Unix second.
    for (const observedAt of [NOW + 3, NOW * 1000, NOW - 0.5, -1, Number.NaN, Infinity, String(NOW), BigInt(NOW), new Date(NOW * 1000), null, undefined]) {
      const result = view({ status, observedAt });
      assertUnknown(result, NO_TIME, stage + " " + String(observedAt));
      assert.equal(shown(result).observedAt, null);
    }
  }
});

/** Every text of a value, at any depth. */
function texts(value: unknown): readonly string[] {
  if (typeof value === "string") return [value];
  return value !== null && typeof value === "object" ? Object.values(value).flatMap(texts) : [];
}

test("no order id, wallet, amount or evidence text reaches the page", async () => {
  const mark = "<img src=x onerror=alert(1)>";
  const secret = [...texts(REQUEST), ...texts(CLAIM), ...ANSWERS.map(({ stage }) => stage), mark, "84532", "97", "confirmed-unclaimed"];
  const act = () => assert.fail("a view must never run code of the reading");
  const extras = { message: mark, reason: mark, cancel: act, onClaim: act, href: "https://bridge.example/cancel", transaction: "AQAAAA==" };
  const statuses: unknown[] = [{ status: mark, orderId: ORDER, providerStatus: mark, canCancelAndRecover: true }];
  for (const { stage, claim } of ANSWERS) statuses.push(await read(stage, { claim }));
  statuses.push(await read("Created", { http: 500 }));
  for (const status of statuses) {
    for (const escrow of ["user-recoverable", "unknown"]) {
      const result = shown(view({ ...extras, status: { ...status as object, ...extras }, escrow, request: { ...REQUEST, ...extras } }, extras));
      assert.deepEqual(result, view({ status, escrow }));
      assert.deepEqual(Object.keys(result), ["state", "bridge", "source", "destination", "recovery", "headline", "details", "observedAt", "staleAt", "notice"]);
      const { observedAt, staleAt, source, destination, bridge, ...rest } = result;
      const written = [...texts(rest), source.name, destination.name, bridge.name];
      for (const text of written) assert.match(text, /^[A-Za-z ,.'-]+$/);
      for (const text of secret) assert.ok(!written.some(line => line.includes(text)), text.slice(0, 10));
      assert.ok(!JSON.stringify(result).includes(ORDER));
      // Functions and bigints do not survive JSON, so an equal copy proves that the view holds neither.
      assert.deepEqual(JSON.parse(JSON.stringify(result)), result);
      for (const part of [result, bridge, source, destination, result.details]) assert.ok(Object.isFrozen(part));
    }
  }
});

test("a refused reading repeats nothing of the input", () => {
  const mark = "marker-from-the-input";
  for (const result of [
    ...["provider", "transferId", "sourceNetwork", "destinationNetwork"].map(key => view({}, { [key]: mark })),
    view({ provider: mark }), view({ request: mark }), view({ request: { ...REQUEST, orderId: mark } }),
    view({ status: { ...OPEN, orderId: mark } }), view({ request: { ...REQUEST, quote: { srcChainId: mark } } }), view({}, {}, mark),
  ]) {
    assert.deepEqual(Object.keys(result), ["state", "reason", "message"]);
    assert.ok(!JSON.stringify(result).includes(mark) && Object.isFrozen(result));
  }
});

test("no getter is run and no inherited field is read", () => {
  const paths = ["provider", "observedAt", "escrow", "status", "status.status", "status.providerStatus", "status.canCancelAndRecover", "status.orderId",
    "request", "request.orderId", "request.quote", "request.quote.srcChainId", "request.quote.dstChainId",
    "transfer.provider", "transfer.transferId", "transfer.sourceNetwork", "transfer.destinationNetwork"];
  for (const path of paths) {
    for (const bend of ["accessor", "inherited"]) {
      const input = structuredClone({ ...READING, transfer: TRANSFER });
      const parents = path.split("."), key = parents.pop() as string;
      const parent = parents.reduce<Record<string, unknown>>((part, name) => part[name] as Record<string, unknown>, input);
      const value = parent[key];
      delete parent[key];
      if (bend === "accessor") Object.defineProperty(parent, key, { enumerable: true, get: () => assert.fail("getter run for " + path) });
      else Object.setPrototypeOf(parent, { [key]: value });
      const result = dlnRecoveryEmbedView(input as unknown as DlnRecoveryReading, input.transfer, NOW);
      assert.ok(result.state === "unavailable" || result.recovery === "unknown", bend + " " + path);
    }
  }
});

test("malformed input or an unusable clock gives a reason instead of an exception", () => {
  for (const value of [undefined, null, "reading", 1, true, () => READING, [], {}]) {
    assert.deepEqual(dlnRecoveryEmbedView(value as unknown as DlnRecoveryReading, TRANSFER, NOW), unavailable("invalid-reading"));
    assert.deepEqual(dlnRecoveryEmbedView(READING as DlnRecoveryReading, value as unknown as BridgeStatusTransfer, NOW), unavailable("unsupported-bridge"));
  }
  for (const request of [undefined, null, ORDER, 1]) assert.deepEqual(view({ request }), unavailable("invalid-reading"), String(request));
  for (const now of [null, String(NOW), BigInt(NOW), NOW + 0.5, -1, Number.NaN, Infinity, 2 ** 53]) {
    assert.deepEqual(view({}, {}, now), unavailable("invalid-clock"), String(now));
  }
});

test("the view takes the request and the result of the reader without a cast", () => {
  const file = join(root, "packages/embed/test/fit.ts");
  const source = `
    import type { DeBridgeDlnStatusRequest, readDeBridgeDlnStatus } from "../../quote/src/debridge-dln-status.js";
    import type { DlnRecoveryReading } from "../src/embed-dln-recovery-view.js";
    declare const request: DeBridgeDlnStatusRequest, status: Awaited<ReturnType<typeof readDeBridgeDlnStatus>>;
    export const reading: DlnRecoveryReading = { provider: "debridge-dln", request, status, observedAt: 0, escrow: "unknown" };
    export const wrong: DlnRecoveryReading["observedAt"] = status.status;`;
  const options: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.NodeNext, moduleResolution: ts.ModuleResolutionKind.NodeNext,
    strict: true, noEmit: true, skipLibCheck: true, types: ["node"], lib: ["lib.es2022.d.ts"],
  };
  const host = ts.createCompilerHost(options), { getSourceFile, fileExists } = host;
  host.fileExists = name => name === file || fileExists.call(host, name);
  host.getSourceFile = (name, ...rest) => name === file ? ts.createSourceFile(name, source, ts.ScriptTarget.ES2022) : getSourceFile.call(host, name, ...rest);
  const program = ts.createProgram([file], options, host);
  const errors = program.getSemanticDiagnostics(program.getSourceFile(file)).map(({ messageText }) => ts.flattenDiagnosticMessageText(messageText, "\n").split("\n")[0]);
  // The only error is the planted one. It proves that the check sees errors at all.
  assert.deepEqual(errors, ["Type 'string' is not assignable to type 'number'."]);
});

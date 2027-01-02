import assert from "node:assert/strict";
import { test } from "node:test";
import {
  FeePreviewError, openMarketplaceOrder, OrderEntry, OrderEntryError, resumeMarketplaceOrder,
  type FeePreviewInput, type MarketBuyQuote, type MarketBuyTicket, type MarketplaceOrderAttempt, type MarketplaceOrderConfirmation,
  type MarketplaceOrderInput, type MarketplaceOrderPorts, type MarketplaceOrderSession, type MarketplaceSellTicket,
} from "../src/index.js";

// Synthetic data only. No key signs anything here, and no port reaches a network.
const DEVNET = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const MAINNET = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
const U64_MAX = (1n << 64n) - 1n;
const START = 1_700_000_000;
const END = START + 30;
const LAST = 5_000n;
const QUOTE_MINT = "2".repeat(44);
const TOKEN_MINT = "1".repeat(31) + "3";

// An encoder of its own, so the module's base58 is not checked against itself.
function encoded(bytes: Uint8Array): string {
  let value = BigInt("0x" + Buffer.from(bytes).toString("hex"));
  const digits: string[] = [];
  while (value > 0n) {
    digits.unshift("123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"[Number(value % 58n)]);
    value /= 58n;
  }
  return "1".repeat(bytes.findIndex(byte => byte !== 0)) + digits.join("");
}

const ownerBytes = Uint8Array.from({ length: 32 }, (_, at) => at + 1);
const OWNER = encoded(ownerBytes);
// A leading zero byte must survive as a leading "1".
const signatureBytes = Uint8Array.from({ length: 64 }, (_, at) => at * 3);
const SIGNATURE = encoded(signatureBytes);

/** One empty signature slot, a header for one signer, three accounts, a blockhash and one instruction. */
function transaction({ version = [] as number[], payer = ownerBytes, mark = 9 } = {}): Uint8Array {
  return Uint8Array.from([1, ...new Uint8Array(64), ...version, 1, 0, 1, 3, ...payer, ...new Uint8Array(64).fill(7),
    ...new Uint8Array(32).fill(mark), 1, 2, 1, 1, 2, 5, 6]);
}
function edited(bytes: Uint8Array, at: number, value: number): Uint8Array {
  const copy = new Uint8Array(bytes);
  copy[at] = value;
  return copy;
}
function signedBy(unsigned: Uint8Array, signature = signatureBytes): Uint8Array {
  const signed = new Uint8Array(unsigned);
  signed.set(signature, 1);
  return signed;
}

const buyQuote: MarketBuyQuote = {
  requestId: "synthetic-buy", network: "devnet", side: "buy", state: "observed", quoteMint: QUOTE_MINT, tokenMint: TOKEN_MINT,
  amount: 25_001n, expectedOut: 10_001n, minOut: 9_999n, totalLamports: 5_400n, barkFeeBps: 0n,
  lastValidBlockHeight: LAST, quotedAt: START, expiresAt: END,
};
/** The ticket of the existing review, prepared from its exact preview. */
function buyTicket(change: Partial<MarketBuyQuote> = {}): MarketBuyTicket {
  const review = OrderEntry.marketBuy({ ...buyQuote, ...change });
  return review.prepareTicket(1n, START, review.preview);
}
const sellTicket: MarketplaceSellTicket = {
  unsigned: true, network: "devnet", side: "sell", requestId: "synthetic-sell", tokenMint: TOKEN_MINT, quoteMint: QUOTE_MINT,
  amount: "10001", barkFeeBps: 0,
  quote: { state: "observed", expectedOutput: "24800", worstOutput: "24500", quotedAt: START, expiresAt: END },
};
const costs: FeePreviewInput = {
  cluster: "devnet",
  barkFee: { bps: 0n, asset: QUOTE_MINT, source: "zero-fee policy" },
  venueFees: [{ label: "Venue fee", recipient: "unknown", asset: QUOTE_MINT, source: "none", cost: { status: "unknown", reason: "not reported" } }],
  networkFee: { status: "observed", units: 5_000n },
  priorityFee: { status: "observed", units: 0n },
  rentDeposit: { status: "observed", units: 400n },
  transactionSource: "built message",
};
const input = (change: Partial<MarketplaceOrderInput> = {}): MarketplaceOrderInput =>
  ({ owner: OWNER, ticket: buyTicket(), transaction: transaction(), lastValidBlockHeight: LAST, fees: costs, ...change });

type Calls = {
  now: () => number; genesis: () => unknown; height: () => unknown; check: () => unknown; claim: (attempt: MarketplaceOrderAttempt) => unknown;
  release: (bytes: Uint8Array) => unknown; wallet: (bytes: Uint8Array) => unknown; signed: () => unknown; send: () => unknown; confirm: () => unknown;
};
/** Healthy ports. A test replaces single answers. Each call is logged with the status that was shown. */
function host(change: Partial<Calls> = {}) {
  const log: string[] = [];
  const seen = { checks: [] as unknown[], uses: [] as unknown[], wallet: [] as unknown[], saved: [] as MarketplaceOrderAttempt[], sent: [] as Uint8Array[], confirmed: [] as string[] };
  const shared = { session: undefined as MarketplaceOrderSession | undefined };
  const note = (name: string) => log.push(name + ":" + (shared.session?.view().status ?? "none"));
  const calls: Calls = {
    now: () => START + 1, genesis: () => DEVNET, height: () => 100n, check: () => null,
    claim: attempt => !seen.saved.some(saved => saved.id === attempt.id),
    release: bytes => ({ ok: true, transaction: bytes.slice() }),
    wallet: bytes => ({ status: "signed", transaction: signedBy(bytes) }),
    signed: () => undefined, send: () => SIGNATURE, confirm: () => ({ outcome: "confirmed", slot: 77 }), ...change,
  };
  const ports = {
    now: () => calls.now(),
    async check(request: Parameters<MarketplaceOrderPorts["check"]>[0]) {
      note("check");
      seen.checks.push(request);
      return await calls.check() ?? { ok: true, release(use: { transaction: Uint8Array }) {
        note("release");
        seen.uses.push({ ...use, transaction: use.transaction.slice() });
        return calls.release(use.transaction);
      } };
    },
    wallet: { async signTransaction(request: { transaction: Uint8Array }) {
      note("wallet");
      seen.wallet.push({ ...request, transaction: request.transaction.slice() });
      return calls.wallet(request.transaction);
    } },
    attempts: {
      async claim(attempt: MarketplaceOrderAttempt) {
        note("claim");
        const first = calls.claim(attempt);
        if (first === true) seen.saved.push(attempt); // No await in between, so the claim is atomic.
        return first;
      },
      async signed(attempt: MarketplaceOrderAttempt) {
        note("signed");
        await calls.signed();
        seen.saved.push(attempt);
      },
    },
    transport: {
      async getGenesisHash() { note("genesis"); return calls.genesis(); },
      async getBlockHeight() { note("height"); return calls.height(); },
      async sendTransaction(signed: Uint8Array) { note("send"); seen.sent.push(signed.slice()); return calls.send(); },
      async confirm(signature: string) { note("confirm"); seen.confirmed.push(signature); return calls.confirm(); },
    },
  } as unknown as MarketplaceOrderPorts;
  const open = (change: Partial<MarketplaceOrderInput> = {}) => shared.session = openMarketplaceOrder(input(change), ports);
  const count = (name: string) => log.filter(line => line.startsWith(name + ":")).length;
  return { calls, log, seen, ports, open, count };
}
function gate<T>() {
  let open!: (value: T) => void;
  let fail!: (error: Error) => void;
  const promise = new Promise<T>((resolve, reject) => { open = resolve; fail = reject; });
  return { promise, open, fail };
}
const turn = () => new Promise<void>(resolve => setImmediate(resolve));
const boom = (): never => { throw new Error("https://rpc.invalid/?api-key=synthetic"); };

test("an approved buy runs from its ticket to a finalized result", async () => {
  const { open, log, seen } = host();
  const session = open();
  const before = session.view();
  assert.equal(before.status, "ready");
  assert.equal(before.signature, null);

  const sent = await session.submit(session.confirmation);
  assert.equal(sent.status, "submitted");
  assert.equal(sent.signature, SIGNATURE);
  assert.equal(sent.slot, null);
  const done = await session.reconcile();
  assert.deepEqual(done, { ...sent, status: "confirmed", reason: "confirmed", slot: 77,
    message: "Confirmed. The transaction succeeded on Solana devnet and is final. Its amounts are not checked here." });
  assert.deepEqual(session.view(), done);

  // The order of the calls, and what the user saw during each one.
  assert.deepEqual(log, ["genesis:checking", "check:checking", "claim:checking", "height:checking", "release:checking",
    "wallet:signing", "signed:signed", "height:signed", "send:sending", "confirm:submitted"]);
  const { status: _status, checkedAt: _at, checkedBlockHeight: _height, slippageBps: _bps, sentence: _text, ...trade } = buyTicket();
  assert.deepEqual(seen.checks, [{ trade, wallet: OWNER, transaction: transaction() }]);
  assert.deepEqual(seen.uses, [{ transaction: transaction(), wallet: OWNER, genesisHash: DEVNET }]);
  assert.deepEqual(seen.wallet, [{ owner: OWNER, network: "devnet", transaction: transaction() }]);
  assert.deepEqual(seen.sent, [signedBy(transaction())]);
  assert.deepEqual(seen.confirmed, [SIGNATURE]);
  assert.deepEqual(seen.saved.map(({ signature }) => signature), [null, SIGNATURE]);
});

test("the confirmation shows what is spent and received with a zero Bark fee", () => {
  const { confirmation } = host().open();
  assert.equal(confirmation.spendMint, QUOTE_MINT);
  assert.equal(confirmation.amount, 25_001n);
  assert.equal(confirmation.receiveMint, TOKEN_MINT);
  assert.equal(confirmation.expectedOut, 10_001n);
  assert.equal(confirmation.minOut, 9_999n);
  assert.equal(confirmation.slippageBps, 2);
  assert.equal(confirmation.barkFeeBps, 0n);
  assert.equal(confirmation.owner, OWNER);
  assert.equal(confirmation.expiresAt, END);
  assert.deepEqual(confirmation.fees.rows[0], { label: "Bark fee", recipient: "Bark", asset: QUOTE_MINT,
    cost: { status: "configured", units: 0n }, source: "zero-fee policy", counted: "in-total" });
  assert.equal(confirmation.sentence, [
    `buy on devnet: spend 25001 base units of ${QUOTE_MINT} for ${TOKEN_MINT}`,
    "receive about 10001", "at least 9999 (up to 2 bps of slippage); wallet needs 5400 lamports for fees and rent; all-in cost: " +
      `Bark fee 0 ${QUOTE_MINT} (0 bps); Venue fee unknown (not reported); Network fee 5000 lamports`,
    "including Priority fee 0 lamports; Rent deposit 400 lamports; " + "total incomplete (Venue fee unknown)",
    `at least 0 ${QUOTE_MINT} and 5400 lamports`,
  ].join(", "));
  // An unreported venue fee stays unknown, and nobody can edit what was shown.
  assert.equal(confirmation.fees.total.complete, false);
  for (const part of [confirmation, confirmation.fees, confirmation.fees.rows, confirmation.fees.rows[0], confirmation.fees.rows[0].cost]) {
    assert.ok(Object.isFrozen(part));
  }
});

test("an approved sell spends the token and can end as failed", async () => {
  const { open, seen } = host({ confirm: () => ({ outcome: "failed", slot: 0 }) });
  const session = open({ ticket: sellTicket, lastValidBlockHeight: 900n });
  const { confirmation } = session;
  assert.deepEqual([confirmation.side, confirmation.spendMint, confirmation.amount, confirmation.receiveMint, confirmation.expectedOut, confirmation.minOut],
    ["sell", TOKEN_MINT, 10_001n, QUOTE_MINT, 24_800n, 24_500n]);
  // 300 of 24800 is 120.97 bps. The user sees the next whole one.
  assert.equal(confirmation.slippageBps, 121);
  assert.equal(confirmation.totalLamports, 5_400n);
  assert.equal(confirmation.barkFeeBps, 0n);
  assert.ok(confirmation.sentence.startsWith(`sell on devnet: spend 10001 base units of ${TOKEN_MINT} for ${QUOTE_MINT}, receive about 24800`));
  assert.ok(confirmation.sentence.includes(`Bark fee 0 ${QUOTE_MINT} (0 bps)`));
  assert.equal((await session.submit(confirmation)).status, "submitted");
  const done = await session.reconcile();
  assert.deepEqual([done.status, done.slot, done.side, done.tokenMint], ["failed", 0, "sell", TOKEN_MINT]);
  assert.equal(seen.sent.length, 1);
  assert.deepEqual((seen.checks[0] as { trade: unknown }).trade, {
    network: "devnet", side: "sell", state: "observed", requestId: "synthetic-sell", quoteMint: QUOTE_MINT, tokenMint: TOKEN_MINT,
    amount: 10_001n, expectedOut: 24_800n, minOut: 24_500n, totalLamports: 5_400n, barkFeeBps: 0n, lastValidBlockHeight: 900n,
    quotedAt: START, expiresAt: END,
  });
});

test("a v0 transaction is accepted and keeps its version byte", async () => {
  const { open, seen } = host();
  const bytes = transaction({ version: [0x80] });
  const session = open({ transaction: bytes });
  assert.equal((await session.submit(session.confirmation)).status, "submitted");
  assert.deepEqual(seen.sent, [signedBy(bytes)]);
});

test("concurrent and repeated approvals dispatch one attempt", async () => {
  const reply = gate<unknown>();
  const { open, count } = host({ wallet: () => reply.promise });
  const session = open();
  const first = session.submit(session.confirmation);
  const second = assert.rejects(session.submit(session.confirmation), /already used/);
  await second;
  await turn();
  assert.equal(session.view().status, "signing");
  await assert.rejects(session.submit(session.confirmation), /already used/);
  reply.open({ status: "signed", transaction: signedBy(transaction()) });
  assert.equal((await first).status, "submitted");
  await assert.rejects(session.submit(session.confirmation), /already used/);
  await session.reconcile();
  await assert.rejects(session.submit(session.confirmation), /already used/);
  assert.deepEqual([count("claim"), count("wallet"), count("send")], [1, 1, 1]);
});

test("one ticket cannot be approved twice, even with a rebuilt transaction", async () => {
  for (const ticket of [buyTicket(), sellTicket]) {
    const { open, count } = host();
    const first = open({ ticket });
    await first.submit(first.confirmation);
    // A second session stands for another tab or a restart. Only the saved attempts are shared.
    for (const change of [{}, { ticket: structuredClone(ticket) }, { transaction: transaction({ mark: 8 }), lastValidBlockHeight: LAST - 1n },
      { fees: { ...costs, rentDeposit: { status: "observed", units: 0n } } as const }]) {
      const again = open({ ticket, ...change });
      const refused = await again.submit(again.confirmation);
      assert.deepEqual([refused.status, refused.reason, refused.signature], ["rejected", "approval-used", null]);
    }
    assert.deepEqual([count("wallet"), count("send")], [1, 1]);
  }
});

test("two sessions that race for one ticket send once", async () => {
  const { open, count } = host();
  const ticket = buyTicket();
  const sessions = [open({ ticket }), open({ ticket })];
  const views = await Promise.all(sessions.map(session => session.submit(session.confirmation)));
  assert.deepEqual(views.map(({ reason }) => reason).sort(), ["approval-used", "submitted"]);
  assert.deepEqual([count("wallet"), count("send")], [1, 1]);
});

test("every approved term is part of the approval", async () => {
  const otherOwner = ownerBytes.map(byte => byte + 1);
  const { open } = host();
  const ids = new Set([open().view().id]);
  const changes: Partial<MarketBuyQuote>[] = [
    { requestId: "synthetic-next" }, { quoteMint: "3".repeat(44) }, { tokenMint: "1".repeat(31) + "4" }, { amount: 25_002n },
    { expectedOut: 10_002n }, { minOut: 9_998n }, { expiresAt: END - 1 },
    // Differs from the one before only in its quote time. Both stay within the longest lifetime of a buy quote.
    { quotedAt: START - 1, expiresAt: END - 1 },
  ];
  for (const change of changes) ids.add(open({ ticket: buyTicket(change) }).view().id);
  ids.add(open({ owner: encoded(otherOwner), transaction: transaction({ payer: otherOwner }) }).view().id);
  ids.add(open({ ticket: { ...sellTicket, requestId: "synthetic-buy", amount: "25001",
    quote: { ...sellTicket.quote, expectedOutput: "10001", worstOutput: "9999" } } }).view().id);
  assert.equal(ids.size, changes.length + 3);

  // Each output counts on its own, also when the rounded slippage stays the same.
  const close = [{ expectedOut: 1_000_000n, minOut: 999_950n }, { expectedOut: 1_000_001n, minOut: 999_950n }, { expectedOut: 1_000_000n, minOut: 999_951n }]
    .map(change => open({ ticket: buyTicket(change) }).view());
  assert.deepEqual(close.map(({ slippageBps }) => slippageBps), [1, 1, 1]);
  assert.equal(new Set(close.map(({ id }) => id)).size, 3);
});

test("only the exact confirmation of this order is an approval", async () => {
  const { open, count, log } = host();
  const foreign = open().confirmation;
  const session = open();
  const { confirmation } = session;
  assert.deepEqual(foreign, confirmation);
  for (const other of [undefined, null, foreign, { ...confirmation }, structuredClone(confirmation), new Proxy(confirmation, {}),
    { ...confirmation, minOut: 1n }]) {
    await assert.rejects(session.submit(other as MarketplaceOrderConfirmation), /exact confirmation/);
  }
  assert.deepEqual(log, []);
  assert.equal((await session.submit(confirmation)).status, "submitted");
  assert.equal(count("send"), 1);
});

test("a changed quote needs a new approval", async () => {
  const { open, count, log } = host();
  const old = open();
  assert.deepEqual([old.cancel().status, old.view().reason], ["rejected", "cancelled"]);
  await assert.rejects(old.submit(old.confirmation), /already used or has ended/);
  assert.throws(() => old.cancel(), /waits for approval/);
  const current = open({ ticket: buyTicket({ minOut: 9_990n }) });
  await assert.rejects(current.submit(old.confirmation), /exact confirmation/);
  assert.deepEqual(log, []);
  const sent = await current.submit(current.confirmation);
  assert.deepEqual([sent.status, sent.minOut], ["submitted", 9_990n]);
  assert.throws(() => current.cancel(), /waits for approval/);
  assert.equal(current.view().status, "submitted");
  assert.equal(count("send"), 1);
});

test("a quote that expires before signing never reaches the wallet", async () => {
  // On screen, without any call.
  const shown = host();
  const waiting = shown.open();
  shown.calls.now = () => END - 1;
  assert.equal(waiting.view().status, "ready");
  shown.calls.now = () => END;
  assert.equal(waiting.view().status, "expired");
  shown.calls.now = () => START;
  assert.equal(waiting.view().status, "expired");
  await assert.rejects(waiting.submit(waiting.confirmation), /has ended/);

  // At the approval itself.
  const approved = host({ now: () => END });
  const session = approved.open();
  assert.equal((await session.submit(session.confirmation)).status, "expired");
  assert.deepEqual(approved.log, []);

  // During each read before the wallet, by time. The last valid block is checked as well.
  for (const slow of ["genesis", "check", "claim", "height"] as const) {
    const late = host();
    const answer = late.calls[slow] as (attempt?: MarketplaceOrderAttempt) => unknown;
    Object.assign(late.calls, { [slow]: (attempt?: MarketplaceOrderAttempt) => { late.calls.now = () => END; return answer(attempt); } });
    const order = late.open();
    assert.equal((await order.submit(order.confirmation)).status, "expired", slow);
    assert.equal(late.count("wallet"), 0, slow);
  }
  for (const [height, limit, status] of [[LAST, LAST, "submitted"], [LAST + 1n, LAST + 9n, "expired"], [LAST - 1n, LAST - 2n, "expired"]] as const) {
    const past = host({ height: () => height });
    const order = past.open({ lastValidBlockHeight: limit });
    assert.equal((await order.submit(order.confirmation)).status, status);
    assert.equal(past.count("wallet"), status === "expired" ? 0 : 1);
  }
});

test("an unusable clock never proves that a quote is fresh", async () => {
  for (const now of [START - 1, Number.NaN, Number.POSITIVE_INFINITY, START + 0.5, undefined, String(START + 1), BigInt(START + 1)]) {
    const { open, log, calls } = host({ now: () => now as number });
    assert.equal(open().view().reason, "check-unavailable");
    const session = open();
    assert.equal((await session.submit(session.confirmation)).status, "rejected");
    assert.deepEqual(log, []);
    calls.now = () => START + 1;
    assert.equal(session.view().status, "rejected");
  }
});

test("a failed check before signing ends the order without the wallet", async () => {
  const cases: [Partial<Calls>, string][] = [
    [{ genesis: () => MAINNET }, "wrong-network"], [{ genesis: () => undefined }, "wrong-network"], [{ genesis: boom }, "check-unavailable"],
    [{ check: () => ({ ok: false, reason: "unapproved-debit" }) }, "transaction-refused"], [{ check: () => ({ ok: "yes" }) }, "transaction-refused"],
    [{ check: boom }, "check-unavailable"], [{ check: () => ({ ok: true }) }, "check-unavailable"],
    [{ claim: () => false }, "approval-used"], [{ claim: () => undefined }, "approval-used"], [{ claim: boom }, "check-unavailable"],
    [{ height: () => undefined }, "check-unavailable"], [{ height: () => 100 }, "check-unavailable"], [{ height: () => -1n }, "check-unavailable"],
    [{ height: boom }, "check-unavailable"],
    [{ release: () => ({ ok: false, reason: "expired" }) }, "check-unavailable"], [{ release: boom }, "check-unavailable"],
    [{ release: () => ({ ok: true, transaction: transaction({ mark: 8 }) }) }, "transaction-refused"],
    [{ release: bytes => ({ ok: true, transaction: bytes.slice(0, -1) }) }, "transaction-refused"],
    [{ release: () => ({ ok: true, transaction: [1, 2, 3] }) }, "check-unavailable"],
    // The gate edits the bytes that it was given and hands them back.
    [{ release: bytes => { bytes[bytes.length - 1]! ^= 1; return { ok: true, transaction: bytes }; } }, "transaction-refused"],
  ];
  for (const [change, reason] of cases) {
    const { open, count } = host(change);
    const session = open();
    const ended = await session.submit(session.confirmation);
    assert.deepEqual([ended.status, ended.reason, ended.signature, ended.retry], ["rejected", reason, null, false], reason);
    assert.match(ended.message, /^Not sent/);
    assert.equal(ended.message.includes("api-key"), false);
    assert.deepEqual(await session.reconcile(), ended);
    assert.deepEqual([count("wallet"), count("send"), count("confirm")], [0, 0, 0], reason);
  }
});

test("only a real refusal is shown as a refused transaction", async () => {
  // The answers of `gateTradeSimulation` and its release. The clock may move while either one runs.
  const unavailable = (reason: string) => ({ ok: false, status: "unavailable", reason });
  const refused = (reason: string) => ({ ok: false, status: "refused", reason });
  const cases: ["check" | "release", object, number, string][] = [
    ["check", unavailable("port-failed"), START + 1, "check-unavailable"], ["check", unavailable("stale-state"), START + 1, "check-unavailable"],
    ["check", unavailable("clock-unusable"), Number.NaN, "check-unavailable"], ["check", unavailable("timed-out"), END, "expired"],
    ["check", refused("expired"), END, "expired"], ["check", refused("expired"), END - 1, "check-unavailable"],
    ["release", { ok: false, reason: "expired" }, END, "expired"], ["release", { ok: false, reason: "expired" }, END - 1, "check-unavailable"],
    ["release", { ok: false, reason: "clock-unusable" }, START - 1, "check-unavailable"],
    // A refused transaction keeps its label, also when the quote has expired by then.
    ["check", refused("unapproved-debit"), START + 1, "transaction-refused"], ["check", refused("unapproved-debit"), END, "transaction-refused"],
    ["release", { ok: false, reason: "other-transaction" }, END, "transaction-refused"],
  ];
  for (const [port, answer, now, reason] of cases) {
    const target = host();
    target.calls[port] = () => { target.calls.now = () => now; return answer; };
    const session = target.open();
    const ended = await session.submit(session.confirmation);
    const label = [port, JSON.stringify(answer), now].join(" ");
    assert.deepEqual([ended.status, ended.reason, ended.signature], [reason === "expired" ? "expired" : "rejected", reason, null], label);
    assert.deepEqual(session.view(), ended, label);
    assert.deepEqual([target.count("wallet"), target.count("send")], [0, 0], label);
  }
});

test("a clear refusal by the wallet ends the order", async () => {
  const { open, count } = host({ wallet: () => ({ status: "declined" }) });
  const session = open();
  const ended = await session.submit(session.confirmation);
  assert.deepEqual([ended.status, ended.reason, ended.signature], ["rejected", "declined", null]);
  assert.deepEqual(await session.reconcile(), ended);
  await assert.rejects(session.submit(session.confirmation), /already used/);
  assert.deepEqual([count("wallet"), count("signed"), count("send")], [1, 0, 0]);
});

test("an unclear wallet answer is unknown and is never sent", async () => {
  const other = transaction({ mark: 8 });
  const cases: [Calls["wallet"], string][] = [
    [boom, "wallet-unanswered"], [() => undefined, "wallet-unanswered"], [() => ({ status: "timeout" }), "wallet-unanswered"],
    [() => ({ status: "signed" }), "wallet-unanswered"], [() => ({ status: "signed", transaction: "bytes" }), "wallet-unanswered"],
    [() => ({ status: "signed", transaction: signedBy(other) }), "wallet-changed-order"],
    [bytes => ({ status: "signed", transaction: bytes }), "wallet-changed-order"],
    [bytes => ({ status: "signed", transaction: signedBy(bytes).slice(0, -1) }), "wallet-changed-order"],
    [bytes => ({ status: "signed", transaction: Uint8Array.from([...signedBy(bytes), 0]) }), "wallet-changed-order"],
    [bytes => ({ status: "signed", transaction: edited(signedBy(bytes), 0, 2) }), "wallet-changed-order"],
    // The wallet edits the bytes it was given and returns them.
    [bytes => { bytes[bytes.length - 1]! ^= 1; return { status: "signed", transaction: signedBy(bytes) }; }, "wallet-changed-order"],
  ];
  for (const [wallet, reason] of cases) {
    const { open, count } = host({ wallet });
    const session = open();
    const held = await session.submit(session.confirmation);
    assert.deepEqual([held.status, held.reason, held.signature], ["unknown", reason, null]);
    assert.match(held.message, /^Outcome unknown\. Don't retry\./);
    // Without a signature there is nothing to look up, so the order stays unknown.
    assert.deepEqual(await session.reconcile(), held);
    await assert.rejects(session.submit(session.confirmation), /already used/);
    assert.deepEqual([count("wallet"), count("signed"), count("send"), count("confirm")], [1, 0, 0, 0]);
  }
});

test("a signed order that may not be sent any more is held and can be looked up", async () => {
  // Each problem starts in the wallet, after all checks before signing have passed.
  const problems: [(calls: Calls) => void, string][] = [
    [calls => { calls.now = () => END; }, "time"], [calls => { calls.height = () => LAST + 1n; }, "height"],
    [calls => { calls.height = () => undefined; }, "no height"], [calls => { calls.height = boom; }, "failed height"],
    [calls => { calls.now = () => Number.NaN; }, "no clock"], [calls => { calls.signed = boom; }, "not saved"],
  ];
  for (const [start, label] of problems) {
    const target = host({ confirm: () => ({ outcome: "unknown" }) });
    target.calls.wallet = bytes => { start(target.calls); return { status: "signed", transaction: signedBy(bytes) }; };
    const session = target.open();
    const held = await session.submit(session.confirmation);
    assert.deepEqual([held.status, held.reason, held.signature], ["unknown", "signed-not-sent", SIGNATURE], label);
    assert.equal((await session.reconcile()).status, "unknown", label);
    // The wallet may have sent it by itself. A finalized result still counts.
    target.calls.confirm = () => ({ outcome: "confirmed", slot: 5 });
    assert.equal((await session.reconcile()).status, "confirmed", label);
    assert.deepEqual([target.count("wallet"), target.count("send")], [1, 0], label);
  }
});

test("an unknown submission outcome stays unknown and is never retried", async () => {
  const replies: [() => unknown, string][] = [[boom, "error"], [() => undefined, "no id"], [() => encoded(edited(signatureBytes, 5, 99)), "other id"]];
  for (const [send, label] of replies) {
    const { open, calls, count, seen } = host({ send, confirm: () => ({ outcome: "unknown" }) });
    const session = open();
    const held = await session.submit(session.confirmation);
    assert.deepEqual([held.status, held.reason, held.signature, held.slot, held.retry], ["unknown", "send-unanswered", SIGNATURE, null, false], label);
    assert.equal(held.message, "Outcome unknown. Don't retry. The send gave no clear answer.");
    for (const confirm of [() => ({ outcome: "unknown" }), boom, () => null, () => ({ outcome: "finalized", slot: 1 }), () => ({ outcome: "confirmed" }),
      () => ({ outcome: "confirmed", slot: -1 }), () => ({ outcome: "failed", slot: 1.5 }), () => ({ outcome: "confirmed", slot: "77" }), () => "confirmed"]) {
      calls.confirm = confirm;
      const read = await session.reconcile();
      assert.deepEqual([read.status, read.reason, read.slot], ["unknown", "no-final-result", null], label);
    }
    await assert.rejects(session.submit(session.confirmation), /already used/);
    calls.confirm = () => ({ outcome: "confirmed", slot: 78 });
    assert.deepEqual([(await session.reconcile()).status, session.view().slot], ["confirmed", 78]);
    assert.deepEqual([count("wallet"), count("send"), count("confirm")], [1, 1, 10], label);
    assert.deepEqual(new Set(seen.confirmed), new Set([SIGNATURE]));
  }
});

test("late and older answers never move an order back", async () => {
  // The send hangs. It answers only after the user has read the result.
  for (const [result, settle, status] of [
    [{ outcome: "confirmed", slot: 9 }, "fail", "confirmed"], [{ outcome: "failed", slot: 9 }, "open", "failed"],
    [{ outcome: "unknown" }, "open", "unknown"], [{ outcome: "unknown" }, "fail", "unknown"],
  ] as const) {
    const answer = gate<unknown>();
    const { open, count } = host({ send: () => answer.promise, confirm: () => result });
    const session = open();
    const running = session.submit(session.confirmation);
    await turn();
    assert.equal(session.view().status, "sending");
    assert.equal((await session.reconcile()).status, status);
    if (settle === "open") answer.open(SIGNATURE); else answer.fail(new Error("reset"));
    assert.equal((await running).status, status);
    assert.equal(session.view().status, status);
    assert.equal(count("send"), 1);
  }

  // Two reads at once share one answer. A final order is not read again.
  const answer = gate<unknown>();
  const { open, calls, count } = host({ confirm: () => answer.promise });
  const session = open();
  await session.submit(session.confirmation);
  const reads = [session.reconcile(), session.reconcile()];
  answer.open({ outcome: "confirmed", slot: 9 });
  assert.deepEqual((await Promise.all(reads)).map(({ status }) => status), ["confirmed", "confirmed"]);
  calls.confirm = () => ({ outcome: "failed", slot: 10 });
  assert.deepEqual([(await session.reconcile()).status, session.view().slot], ["confirmed", 9]);
  assert.equal(count("confirm"), 1);
});

test("nothing is read or sent while the order waits for approval", async () => {
  const { open, log } = host();
  const session = open();
  assert.equal((await session.reconcile()).status, "ready");
  assert.deepEqual(log, []);
  assert.deepEqual(Reflect.ownKeys(session).sort(), ["cancel", "confirmation", "reconcile", "submit", "view"]);
  assert.ok(Object.isFrozen(session));
  assert.ok(Object.isFrozen(session.view()));
});

test("a saved attempt is followed after a restart without the wallet", async () => {
  // The process stops during the send, and only the saved attempt is left.
  const { open, seen } = host({ send: () => new Promise(() => {}) });
  const session = open();
  void session.submit(session.confirmation);
  await turn();
  const [claimed, signed] = seen.saved;
  assert.deepEqual([claimed.signature, signed.signature, claimed.id], [null, SIGNATURE, signed.id]);

  let result: unknown = { outcome: "unknown" };
  const reads: string[] = [];
  const transport = { confirm: async (signature: string) => { reads.push(signature); return result; } } as MarketplaceOrderPorts["transport"];
  const resumed = resumeMarketplaceOrder(structuredClone(signed), transport);
  assert.deepEqual(Reflect.ownKeys(resumed).sort(), ["reconcile", "view"]);
  assert.deepEqual(resumed.view(), { ...signed, status: "unknown", reason: "no-final-result",
    message: "Outcome unknown. Don't retry. No final result is known yet.", slot: null, retry: false });
  assert.equal((await resumed.reconcile()).status, "unknown");
  result = { outcome: "failed", slot: 12 };
  assert.deepEqual([(await resumed.reconcile()).status, resumed.view().slot], ["failed", 12]);
  assert.deepEqual(reads, [SIGNATURE, SIGNATURE]);

  // The wallet was asked, but no signature was saved. It may still have signed.
  const unanswered = resumeMarketplaceOrder(claimed, transport);
  assert.equal((await unanswered.reconcile()).status, "unknown");
  assert.equal(reads.length, 2);

  for (const change of [{ amount: 1n }, { owner: QUOTE_MINT }, { side: "sell" }, { network: "mainnet-beta" }, { id: "" }, { signature: "" },
    { amount: "25001" }, { signature: undefined }, { signature: [SIGNATURE] }, { signature: "1".repeat(64) }]) {
    assert.throws(() => resumeMarketplaceOrder({ ...signed, ...change } as MarketplaceOrderAttempt, transport), /cannot be read/, Object.keys(change)[0]);
  }
  // A record of another network is refused, even if its id fits its terms.
  const elsewhere = { ...signed, network: "mainnet-beta", id: signed.id.replace("devnet", "mainnet-beta") } as unknown as MarketplaceOrderAttempt;
  assert.throws(() => resumeMarketplaceOrder(elsewhere, transport), /cannot be read/);
});

test("a Bark fee other than an exact zero is refused on both sides", () => {
  const { open } = host();
  for (const barkFeeBps of [1n, -1n, 0, "0", null, undefined]) {
    assert.throws(() => open({ ticket: { ...buyTicket(), barkFeeBps } as MarketBuyTicket }), /Bark fee/);
  }
  for (const barkFeeBps of [1, -1, 1n, "0", null, undefined, Number.NaN]) {
    assert.throws(() => open({ ticket: { ...sellTicket, barkFeeBps } as unknown as MarketplaceSellTicket }), /Bark fee/);
  }
  assert.throws(() => open({ fees: { ...costs, barkFee: { ...costs.barkFee, bps: 1n } } }), FeePreviewError);
  assert.throws(() => open({ fees: { ...costs, venueFees: [{ label: "Platform", recipient: "Bark", asset: QUOTE_MINT, source: "none",
    cost: { status: "observed", units: 1n } }] } }), FeePreviewError);
});

test("a ticket, a transaction and costs that disagree are refused", () => {
  const { open, log } = host();
  const fee = (change: Partial<FeePreviewInput>) => ({ fees: { ...costs, ...change } });
  const sell = (change: object, quote: object = {}) => ({ ticket: { ...sellTicket, ...change, quote: { ...sellTicket.quote, ...quote } } as MarketplaceSellTicket });
  const buy = (change: object) => ({ ticket: { ...buyTicket(), ...change } as MarketBuyTicket });
  const refusals: [Partial<MarketplaceOrderInput>, RegExp][] = [
    // One lamport above the approved ticket. The equal case is the healthy fixture.
    [fee({ rentDeposit: { status: "observed", units: 401n } }), /costs more/],
    [fee({ networkFee: { status: "unknown", reason: "not read" } }), /must be known/],
    [fee({ rentDeposit: { status: "unavailable", reason: "not read", units: 0n } as never }), /must be known/],
    [fee({ cluster: "localnet" }), /devnet costs/], [fee({ cluster: "mainnet-beta" as never }), /devnet and localnet only/],
    [{ owner: QUOTE_MINT }, /only signer/], [{ owner: undefined as never }, /only signer/],
    [{ transaction: signedBy(transaction()) }, /only signer/], [{ transaction: edited(transaction(), 65, 2) }, /only signer/],
    [{ transaction: edited(transaction(), 0, 2) }, /only signer/], [{ transaction: transaction({ version: [0x81] }) }, /only signer/],
    [{ transaction: transaction().slice(0, 100) }, /only signer/], [{ transaction: Uint8Array.from([...transaction(), ...new Uint8Array(1_200)]) }, /only signer/],
    [{ transaction: new Uint8Array() }, /only signer/], [{ transaction: [...transaction()] as never }, /bytes are missing/],
    [{ lastValidBlockHeight: undefined as never }, /last valid block/], [{ lastValidBlockHeight: 0n }, /valid expiry block/],
    [buy({ status: "signed" }), /unsigned ticket/], [buy({ network: "mainnet-beta" }), /devnet buy/], [buy({ amount: 0n }), /positive u64/],
    [buy({ amount: U64_MAX + 1n }), /positive u64/], [buy({ amount: 25_001 }), /positive u64/], [buy({ minOut: 0n }), /0 < minimum/],
    [buy({ minOut: 10_002n }), /0 < minimum/], [buy({ tokenMint: QUOTE_MINT }), /distinct mint/], [buy({ expiresAt: START }), /lifetime/],
    [sell({ unsigned: false }), /unsigned ticket/], [sell({ side: "swap" }), /devnet sell/], [sell({ network: "localnet" }), /devnet sell/],
    [sell({}, { state: "unknown" }), /observed devnet sell/], [sell({ quoteMint: TOKEN_MINT }), /distinct mint/], [sell({ requestId: " " }), /request id/],
    [sell({ amount: 10_001n }), /whole positive/], [sell({ amount: "0" }), /whole positive/], [sell({ amount: "010" }), /whole positive/],
    [sell({ amount: "1.5" }), /whole positive/], [sell({ amount: String(U64_MAX + 1n) }), /positive u64/],
    [sell({}, { worstOutput: "24801" }), /0 < minimum/], [sell({}, { expectedOutput: "1e5" }), /whole positive/],
  ];
  refusals.forEach(([change, message], at) => assert.throws(() => open(change), message, "case " + at));
  assert.deepEqual(log, []);
});

test("the largest amounts stay exact", async () => {
  const { open, seen } = host();
  const session = open({ ticket: { ...sellTicket, amount: String(U64_MAX),
    quote: { ...sellTicket.quote, expectedOutput: String(U64_MAX), worstOutput: String(U64_MAX - 1n) } } });
  const sent = await session.submit(session.confirmation);
  assert.deepEqual([sent.amount, sent.expectedOut, sent.minOut, sent.slippageBps], [U64_MAX, U64_MAX, U64_MAX - 1n, 1]);
  assert.ok(session.confirmation.sentence.includes("spend 18446744073709551615 base units"));
  assert.equal(seen.saved[0].amount, U64_MAX);
});

test("caller data is read once and later edits change nothing", async () => {
  const { open, seen } = host({ check: () => null });
  let reads = 0;
  const bytes = transaction();
  const ticket = { ...buyTicket() } as { -readonly [Key in keyof MarketBuyTicket]: MarketBuyTicket[Key] };
  Object.defineProperty(ticket, "amount", { enumerable: true, get: () => { reads++; return reads === 1 ? 25_001n : U64_MAX; } });
  const fees = structuredClone(costs) as { networkFee: unknown } & FeePreviewInput;
  const session = open({ ticket, transaction: bytes, fees });
  assert.equal(reads, 1);
  bytes.fill(0);
  Object.assign(ticket, { minOut: 1n, barkFeeBps: 5n, expiresAt: END + 999 });
  fees.networkFee = { status: "observed", units: 0n };
  const sent = await session.submit(session.confirmation);
  assert.deepEqual([sent.status, sent.amount, sent.minOut, sent.barkFeeBps, sent.expiresAt], ["submitted", 25_001n, 9_999n, 0n, END]);
  assert.deepEqual(seen.sent, [signedBy(transaction())]);
  assert.equal(session.confirmation.totalLamports, 5_400n);
});

test("a check that edits its copy cannot change what is signed", async () => {
  const { open, seen, ports } = host();
  const check = ports.check.bind(ports);
  const hostile = { ...ports, check: async (request: Parameters<typeof check>[0]) => {
    const answer = await check(request);
    request.transaction.fill(0);
    return answer;
  } };
  const session = openMarketplaceOrder(input(), hostile);
  assert.equal((await session.submit(session.confirmation)).status, "submitted");
  assert.deepEqual((seen.wallet[0] as { transaction: Uint8Array }).transaction, transaction());
  assert.equal(open().view().status, "ready");
});

test("a missing port is refused before anything is shown", () => {
  const { ports } = host();
  const { wallet, transport, attempts, check: _check, ...clock } = ports;
  const incomplete = [{}, { ...clock }, { ...ports, check: undefined }, { ...ports, now: 5 }, { ...ports, wallet: {} }, { ...ports, wallet: null },
    { ...ports, attempts: { claim: attempts.claim } }, { ...ports, attempts: { signed: attempts.signed } },
    ...["getGenesisHash", "getBlockHeight", "sendTransaction", "confirm"].map(name => ({ ...ports, transport: { ...transport, [name]: undefined } }))];
  for (const partial of incomplete) {
    assert.throws(() => openMarketplaceOrder(input(), partial as MarketplaceOrderPorts), OrderEntryError);
  }
  assert.equal(openMarketplaceOrder(input(), { ...ports, wallet }).view().status, "ready");
});

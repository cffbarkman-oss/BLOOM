// synthetic: true
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import test from "node:test";
import { promisify } from "node:util";
// The published subpath, so these tests also prove that a consumer can load it.
import {
  confirmDevnetSend, reconcileDevnetSettlement,
  type DevnetSettlementIntent, type SettlementClaim, type SettlementClaims,
} from "@bark/frontier-settlement/devnet-settlement";
import { encodeBase58, NATIVE_SOL_MINT, type FetchLike } from "@bark/solana";

// Public cluster identities. Every address, signature and balance below is synthetic.
const DEVNET = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const MAINNET = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
const TESTNET = "4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY";
const address = (fill: number) => encodeBase58(new Uint8Array(32).fill(fill));
const signature = encodeBase58(new Uint8Array(64).fill(7));
const secondSignature = encodeBase58(new Uint8Array(64).fill(8));
const [operator, source, user, attacker, mint, otherMint] = [1, 2, 3, 4, 5, 6].map(address);
const [vault, userTokens, otherTokens, spareTokens] = [11, 12, 13, 14].map(address);
const systemProgram = encodeBase58(new Uint8Array(32));
const AMOUNT = 9_007_199_254_740_993n; // 2^53 + 1, which a JavaScript number can't hold.
const RENT = 2_039_280;
const FEE = 5_000;
const slot = 412;
const warning = "Outcome unknown. Don't retry.";

const settlement: DevnetSettlementIntent = {
  cluster: "devnet", kind: "settlement", intentId: "order-1", source, originalUser: user, mint, amount: AMOUNT,
};
const refund: DevnetSettlementIntent = { ...settlement, kind: "refund", intentId: "refund-1" };

/** One account of a transaction. `units` holds the token balance before and after, or null for no token account. */
interface Account {
  key: string;
  sol: [number, number];
  owner?: string;
  mint?: string;
  units?: [bigint | null, bigint | null];
}
const payer: Account = { key: operator, sol: [1_000_000, 1_000_000 - FEE] };
const tokens = (key: string, owner: string, before: bigint | null, after: bigint | null, of = mint): Account => ({
  key, owner, mint: of, units: [before, after], sol: [before === null ? 0 : RENT, after === null ? 0 : RENT],
});
const paid = [payer, tokens(vault, source, AMOUNT + 9n, 9n), tokens(userTokens, user, 4n, AMOUNT + 4n)];

/** A finalized getTransaction reply in the published "json" shape. */
function receiptOf(accounts: readonly Account[], err: unknown = null, signed = signature) {
  const side = (at: 0 | 1) => accounts.flatMap(({ owner, mint, units }, accountIndex) => {
    const amount = units?.[at];
    return amount === null || amount === undefined ? [] : [{
      accountIndex, mint, owner, programId: address(20),
      uiTokenAmount: { amount: amount.toString(), decimals: 0, uiAmount: Number(amount), uiAmountString: amount.toString() },
    }];
  });
  return {
    slot, blockTime: 1_798_761_600, version: 0 as unknown,
    transaction: {
      signatures: [signed],
      message: {
        header: { numRequiredSignatures: 1, numReadonlySignedAccounts: 0, numReadonlyUnsignedAccounts: 0 },
        accountKeys: accounts.map(({ key }) => key), recentBlockhash: address(21), instructions: [], addressTableLookups: [],
      },
    },
    meta: {
      err, fee: FEE, status: err === null ? { Ok: null } : { Err: err }, innerInstructions: [], logMessages: [], rewards: [],
      loadedAddresses: { writable: [] as string[], readonly: [] as string[] }, computeUnitsConsumed: 300,
      preBalances: accounts.map(({ sol }) => sol[0]), postBalances: accounts.map(({ sol }) => sol[1]),
      preTokenBalances: side(0), postTokenBalances: side(1),
    },
  };
}

/** Counts every request. A reply that is a function builds its own response. */
function node(reply: unknown, genesis = DEVNET) {
  const methods: string[] = [];
  const fetch: FetchLike = async (_, init) => {
    const { id, method } = JSON.parse(String(init?.body));
    methods.push(method);
    if (method === "getGenesisHash") return Response.json({ jsonrpc: "2.0", id, result: genesis });
    return typeof reply === "function" ? reply(id) : Response.json({ jsonrpc: "2.0", id, result: reply });
  };
  return { methods, transport: { endpoint: "https://synthetic.invalid/", fetch } };
}

/** A claim store over `disk`. A second store on the same disk is the host after a restart. */
function store(disk: string[] = []) {
  const asked: SettlementClaim[] = [];
  const claims: SettlementClaims = {
    async claim(claim) {
      asked.push(claim);
      const related = () => disk.map(line => JSON.parse(line) as SettlementClaim)
        .filter(kept => kept.signature === claim.signature || kept.intentId === claim.intentId);
      if (related().length === 0) disk.push(JSON.stringify(claim));
      return related();
    },
  };
  return { asked, claims, disk };
}

/** One check with a new claim store. Every check, whatever its answer, makes at most the two reads. */
async function check(reply: unknown, intent: DevnetSettlementIntent = settlement) {
  const { methods, transport } = node(reply);
  const { asked, claims } = store();
  const result = await reconcileDevnetSettlement(intent, signature, transport, claims);
  assert.deepEqual(methods, ["getGenesisHash", "getTransaction"]);
  assert.equal(result.retry, false);
  assert.ok(Object.isFrozen(result));
  // Only a complete match may use up the signature.
  assert.equal(asked.length, result.status === "reconciled" ? 1 : 0);
  return result;
}
const refusedFor = (reason: string) => ({ status: "refused", reason, retry: false });
const unknownFor = (reason: string) => ({ status: "unknown", reason, retry: false, message: warning });
const reconciled = (intent: DevnetSettlementIntent, signed = signature) =>
  ({ ...intent, status: "reconciled", signature: signed, slot, retry: false });

test("an exact settlement or refund reconciles to the original user", async () => {
  for (const intent of [settlement, refund]) {
    assert.deepEqual(await check(receiptOf(paid), intent), reconciled(intent));
  }
});

test("only the one exact pair of balance changes reconciles", async () => {
  const steps = [-AMOUNT, 0n, AMOUNT];
  const base = 2n * AMOUNT;
  let accepted = 0;
  for (const a of steps) for (const b of steps) for (const c of steps) for (const d of steps) {
    const result = await check(receiptOf([payer, tokens(vault, source, base, base + a), tokens(userTokens, user, base, base + b),
      tokens(otherTokens, attacker, base, base + c), tokens(spareTokens, user, base, base + d, otherMint)]));
    const exact = a === -AMOUNT && b === AMOUNT && c === 0n && d === 0n;
    assert.equal(result.status, exact ? "reconciled" : "refused", [a, b, c, d].join());
    if (exact) accepted++;
  }
  assert.equal(accepted, 1);
});

test("opened, closed and split token accounts still count per owner", async () => {
  const half = AMOUNT / 2n;
  const closing: Account = { ...payer, sol: [1_000_000, 1_000_000 - FEE + RENT] };
  const opening: Account = { ...payer, sol: [3_000_000, 3_000_000 - FEE - RENT] };
  for (const accounts of [
    [opening, paid[1], tokens(userTokens, user, null, AMOUNT)],
    [closing, tokens(vault, source, AMOUNT, null), paid[2]],
    [payer, paid[1], tokens(userTokens, user, 0n, half), tokens(spareTokens, user, 5n, 5n + AMOUNT - half)],
    // The user moved its own tokens as well. Its total is what counts.
    [payer, paid[1], tokens(userTokens, user, 50n, 0n), tokens(spareTokens, user, 0n, AMOUNT + 50n)],
  ]) assert.deepEqual(await check(receiptOf(accounts)), reconciled(settlement));
});

test("accounts from lookup tables keep their place in the balance lists", async () => {
  // The user is loaded as writable, and `lost` lamports of it go to the operator.
  const loaded = (lost: number) => {
    const receipt = receiptOf([{ key: operator, sol: [1_000_000, 1_000_000 - FEE + lost] }, paid[1], paid[2],
      { key: user, sol: [10, 10 - lost] }, { key: mint, sol: [1, 1] }]);
    receipt.transaction.message.accountKeys = [operator];
    receipt.meta.loadedAddresses = { writable: [vault, userTokens, user], readonly: [mint] };
    return receipt;
  };
  const receipt = loaded(0);
  assert.deepEqual(await check(receipt), reconciled(settlement));
  assert.deepEqual(await check(loaded(1)), refusedFor("user-charged"));
  // Without the loaded keys, the balances can't be tied to accounts.
  const { loadedAddresses, ...meta } = receipt.meta;
  assert.deepEqual(await check({ ...receipt, meta }), unknownFor("balances-unreadable"));
  assert.deepEqual(await check({ ...receiptOf(paid), version: "legacy" }), reconciled(settlement));
});

test("a settlement or refund to any address but the original user's is refused", async () => {
  for (const intent of [settlement, refund]) {
    for (const receiver of [attacker, operator, mint, systemProgram]) {
      const theirs = tokens(otherTokens, receiver, 0n, AMOUNT);
      assert.deepEqual(await check(receiptOf([payer, paid[1], theirs]), intent), refusedFor("wrong-recipient"));
      // The user was paid in full, and so was somebody else.
      const both = [payer, tokens(vault, source, 2n * AMOUNT, 0n), paid[2], theirs];
      assert.deepEqual(await check(receiptOf(both), intent), refusedFor("wrong-recipient"));
    }
  }
  // The token account changes hands in the same transaction, so the user doesn't keep the tokens.
  const receipt = receiptOf(paid);
  receipt.meta.postTokenBalances[1].owner = attacker;
  assert.deepEqual(await check(receipt), refusedFor("wrong-recipient"));
});

test("another mint, source or amount is refused", async () => {
  const [, from, to] = paid;
  const otherVault = tokens(otherTokens, source, AMOUNT, 0n, otherMint);
  const otherGain = tokens(spareTokens, user, 0n, AMOUNT, otherMint);
  const both = (units: bigint) => [payer, tokens(vault, source, units, 0n), tokens(userTokens, user, 0n, units)];
  const cases: [string, Account[]][] = [
    ["wrong-mint", [payer, otherVault, otherGain]],
    ["wrong-mint", [payer, from, to, otherVault, otherGain]],
    ["wrong-mint", [payer, from, to, tokens(spareTokens, user, 1n, 0n, otherMint)]],
    ["wrong-source", [payer, tokens(vault, attacker, AMOUNT, 0n), to]],
    ["wrong-source", [payer, tokens(vault, source, AMOUNT, 1n), tokens(otherTokens, attacker, 1n, 0n), to]],
    ["wrong-amount", both(AMOUNT - 1n)],
    ["wrong-amount", both(AMOUNT + 1n)],
    ["wrong-amount", both((1n << 64n) - 1n)],
    // A transfer fee was withheld on the way.
    ["wrong-amount", [payer, tokens(vault, source, AMOUNT + 1n, 0n), to]],
    ["wrong-amount", [payer, tokens(vault, source, AMOUNT, 0n), tokens(userTokens, user, 0n, AMOUNT - 1n)]],
    // The mint also issued new tokens to the user.
    ["wrong-amount", [payer, from, tokens(userTokens, user, 4n, AMOUNT + 5n)]],
    ["wrong-amount", [payer, to]],
    ["wrong-amount", [payer]],
  ];
  for (const [reason, accounts] of cases) assert.deepEqual(await check(receiptOf(accounts)), refusedFor(reason));
});

test("the original user can't lose SOL beyond the fee and its own rent", async () => {
  const wallet = (before: number, after: number): Account => ({ key: user, sol: [before, after] });
  const opened = tokens(userTokens, user, null, AMOUNT);
  // The user pays the network fee, and the rent of a new token account that it owns.
  assert.deepEqual(await check(receiptOf([wallet(9_000_000, 9_000_000 - FEE - RENT), paid[1], opened])), reconciled(settlement));
  // One lamport more goes to somebody else.
  const thief: Account = { key: attacker, sol: [0, 1] };
  assert.deepEqual(await check(receiptOf([wallet(9_000_000, 9_000_000 - FEE - RENT - 1), paid[1], opened, thief])),
    refusedFor("user-charged"));
  assert.deepEqual(await check(receiptOf([...paid, wallet(100, 99), thief])), refusedFor("user-charged"));
});

test("arriving wrapped SOL can't hide SOL that the user lost", async () => {
  const wrapped: DevnetSettlementIntent = { ...refund, mint: NATIVE_SOL_MINT, amount: 1_000n };
  const moved = (lost: number): Account[] => [
    payer,
    { ...tokens(vault, source, 1_000n, 0n, NATIVE_SOL_MINT), sol: [RENT + 1_000, RENT] },
    { ...tokens(userTokens, user, 0n, 1_000n, NATIVE_SOL_MINT), sol: [RENT, RENT + 1_000] },
    { key: user, sol: [5_000, 5_000 - lost] },
    { key: attacker, sol: [0, lost] },
  ];
  assert.deepEqual(await check(receiptOf(moved(0)), wrapped), reconciled(wrapped));
  for (const lost of [1, 999, 1_000]) assert.deepEqual(await check(receiptOf(moved(lost)), wrapped), refusedFor("user-charged"));
});

test("another network is refused before the receipt is read", async () => {
  for (const cluster of ["mainnet-beta", "mainnet", "testnet", "localnet", "Devnet", "", undefined]) {
    const { methods, transport } = node(receiptOf(paid));
    const { asked, claims } = store();
    const intent = { ...settlement, cluster } as unknown as DevnetSettlementIntent;
    assert.deepEqual(await reconcileDevnetSettlement(intent, signature, transport, claims), refusedFor("wrong-network"));
    assert.deepEqual([methods, asked], [[], []]);
  }
  for (const genesis of [MAINNET, TESTNET]) {
    const { methods, transport } = node(receiptOf(paid), genesis);
    const { asked, claims } = store();
    assert.deepEqual(await reconcileDevnetSettlement(settlement, signature, transport, claims), refusedFor("wrong-network"));
    assert.deepEqual([methods, asked], [["getGenesisHash"], []]);
  }
});

test("a malformed intent is refused without any read", async () => {
  const wrong: unknown[] = [
    null, undefined, "order-1", [], [settlement], {}, new Proxy(settlement, {}), Object.create(settlement),
    { ...settlement, recipient: attacker }, { ...settlement, note: () => 1 },
    { ...settlement, kind: "payout" }, { ...settlement, kind: undefined },
    { ...settlement, intentId: "" }, { ...settlement, intentId: "order 1" }, { ...settlement, intentId: "order-1\n" },
    { ...settlement, intentId: "x".repeat(129) }, { ...settlement, intentId: 1 },
    { ...settlement, source: user }, { ...settlement, source: "" }, { ...settlement, source: systemProgram },
    { ...settlement, originalUser: systemProgram }, { ...settlement, originalUser: signature },
    { ...settlement, originalUser: user.slice(1) }, { ...settlement, originalUser: [user] },
    { ...settlement, mint: "SOL" }, { ...settlement, mint: null },
    ...[0n, -1n, 1n << 64n, 5, "5", null, undefined].map(amount => ({ ...settlement, amount })),
  ];
  for (const intent of wrong) {
    const { methods, transport } = node(receiptOf(paid));
    const { asked, claims } = store();
    assert.deepEqual(
      await reconcileDevnetSettlement(intent as DevnetSettlementIntent, signature, transport, claims), refusedFor("invalid-intent"));
    assert.deepEqual([methods, asked], [[], []]);
  }
});

test("an unconfirmed transaction stays unknown", async () => {
  for (const reply of [
    null, {}, { ...receiptOf(paid), meta: null }, receiptOf(paid, null, secondSignature), { ...receiptOf(paid), slot: -1 },
    () => { throw Error("synthetic transport detail"); },
    () => new Response(null, { status: 429 }),
    (id: number) => Response.json({ jsonrpc: "2.0", id, error: { code: -32005, message: "synthetic node behind" } }),
  ]) assert.deepEqual(await check(reply), unknownFor("unconfirmed"));

  const { asked, claims } = store();
  const { methods, transport } = node(receiptOf(paid));
  for (const id of ["", "1".repeat(64), user, null]) {
    assert.deepEqual(await reconcileDevnetSettlement(settlement, id as string, transport, claims), unknownFor("unconfirmed"));
  }
  assert.deepEqual([methods, asked], [[], []]);
});

test("missing, partial or contradictory balances stay unknown", async () => {
  type Receipt = ReturnType<typeof receiptOf>;
  const without = (name: keyof Receipt["meta"]) => (receipt: Receipt) => { Reflect.deleteProperty(receipt.meta, name); };
  const gone = (name: keyof Receipt["meta"]) => (receipt: Receipt) => { Reflect.set(receipt.meta, name, null); };
  const amount = (units: unknown) => ({ meta }: Receipt) => { Reflect.set(meta.postTokenBalances[1].uiTokenAmount, "amount", units); };
  const entry = (name: string, value: unknown) => ({ meta }: Receipt) => { Reflect.set(meta.postTokenBalances[1], name, value); };
  const breaks: ((receipt: Receipt) => void)[] = [
    ...(["fee", "preBalances", "postBalances", "preTokenBalances", "postTokenBalances"] as const)
      .flatMap(name => [without(name), gone(name)]),
    // The node left out the balance of one account, on one side or on all of them.
    ({ meta }) => { meta.preTokenBalances.pop(); },
    ({ meta }) => { meta.postTokenBalances.pop(); },
    ({ meta }) => { meta.preTokenBalances = []; },
    ({ meta }) => { meta.postTokenBalances = []; },
    ({ meta }) => { Object.assign(meta, { preTokenBalances: null, postTokenBalances: null }); },
    ({ meta }) => { meta.postTokenBalances.push(meta.postTokenBalances[1]); },
    // Both sides name an account that the transaction doesn't have.
    ({ meta }) => { for (const side of [meta.preTokenBalances, meta.postTokenBalances]) side[1].accountIndex = 3; },
    entry("owner", undefined), entry("owner", null), entry("owner", "user"), entry("mint", undefined),
    entry("accountIndex", 3), entry("accountIndex", -1), entry("accountIndex", "2"), entry("uiTokenAmount", null),
    ...[undefined, null, Number(AMOUNT), "", "-1", "+1", "01", "1.0", "1e3", " 1", (1n << 64n).toString()].map(amount),
    // One lamport appears from nowhere.
    ({ meta }) => { meta.postBalances[0] += 1; },
    ({ meta }) => { meta.postBalances[1] = Number.MAX_SAFE_INTEGER + 1; },
    ({ meta }) => { meta.preBalances.pop(); },
    ({ meta }) => { meta.fee = 0.5; },
    ({ transaction }) => { transaction.message.accountKeys.pop(); },
    ({ transaction }) => { transaction.message.accountKeys[2] = vault; },
    ({ transaction }) => { transaction.message.accountKeys[2] = "synthetic"; },
    ({ meta }) => { Reflect.set(meta.loadedAddresses, "writable", "synthetic"); },
    ({ transaction }) => { Reflect.set(transaction.message, "accountKeys", operator); },
    ({ transaction }) => { Reflect.deleteProperty(transaction, "message"); },
  ];
  for (const [at, break_] of breaks.entries()) {
    const receipt = receiptOf(paid);
    break_(receipt);
    assert.deepEqual(await check(receipt), unknownFor("balances-unreadable"), "case " + at);
  }
  // An empty account is missing from the balances only. The totals still add up.
  const short = receiptOf([...paid, { key: attacker, sol: [0, 0] }]);
  assert.deepEqual(await check(short), reconciled(settlement));
  for (const list of [short.meta.preBalances, short.meta.postBalances]) list.pop();
  assert.deepEqual(await check(short), unknownFor("balances-unreadable"));
});

test("a receipt names at most 256 accounts", async () => {
  const many = (count: number) => [...paid, ...Array.from({ length: count - paid.length }, (_, at): Account => {
    const bytes = new Uint8Array(32).fill(99);
    new DataView(bytes.buffer).setUint16(0, at);
    return { key: encodeBase58(bytes), sol: [1, 1] };
  })];
  assert.deepEqual(await check(receiptOf(many(256))), reconciled(settlement));
  const over = receiptOf(many(257));
  assert.deepEqual(await check(over), unknownFor("balances-unreadable"));
  // The same limit holds for accounts from a lookup table.
  over.meta.loadedAddresses.writable = over.transaction.message.accountKeys.splice(100);
  assert.deepEqual(await check(over), unknownFor("balances-unreadable"));
});

test("holes, accessors and proxies in a reply never throw", async () => {
  const reply = (change: (receipt: ReturnType<typeof receiptOf>) => void) => (id: number) => {
    const result = receiptOf(paid);
    change(result);
    const response = new Response();
    response.json = async () => ({ jsonrpc: "2.0", id, result });
    return response;
  };
  for (const change of [
    ({ meta }) => { Reflect.deleteProperty(meta.preBalances, 1); },
    ({ meta }) => { Reflect.deleteProperty(meta.postTokenBalances, 0); },
    ({ meta }) => { meta.preTokenBalances = new Proxy(meta.preTokenBalances, {}); },
    ({ meta }) => { Object.defineProperty(meta, "fee", { enumerable: true, get() { throw Error("synthetic"); } }); },
    ({ meta }) => { meta.postTokenBalances[1] = Object.create(meta.postTokenBalances[1]); },
  ] as ((receipt: ReturnType<typeof receiptOf>) => void)[]) {
    assert.deepEqual(await check(reply(change)), unknownFor("balances-unreadable"));
  }
});

test("a failed transaction is failed only when no token moved", async () => {
  const err = { InstructionError: [0, { Custom: 7 }] };
  const still = [payer, tokens(vault, source, AMOUNT, AMOUNT), tokens(userTokens, user, 4n, 4n)];
  assert.deepEqual(await check(receiptOf(still, err)), { status: "failed", slot, retry: false });
  assert.deepEqual(await check(receiptOf(paid, err)), unknownFor("balances-unreadable"));
  const receipt = receiptOf(still, err);
  Reflect.set(receipt.meta, "postTokenBalances", null);
  assert.deepEqual(await check(receipt), unknownFor("balances-unreadable"));
});

test("one signature settles one intent, also after a restart", async () => {
  const { transport } = node(receiptOf(paid));
  const first = store();
  const settle = (intent: DevnetSettlementIntent, claims: SettlementClaims) =>
    reconcileDevnetSettlement(intent, signature, transport, claims);
  assert.deepEqual(await settle(settlement, first.claims), reconciled(settlement));

  const { claims } = store(first.disk);
  assert.deepEqual(await settle(settlement, claims), reconciled(settlement));
  for (const other of [
    refund, { ...settlement, intentId: "order-2" },
    // An edited intent under the old name isn't the intent that was settled.
    { ...settlement, kind: "refund" as const },
  ]) assert.deepEqual(await settle(other, claims), refusedFor("signature-already-used"));
  assert.equal(first.disk.length, 1);
});

test("two intents that race for one signature can't both settle", async () => {
  const { transport } = node(receiptOf(paid));
  const { claims, disk } = store();
  const results = await Promise.all([settlement, refund].map(intent =>
    reconcileDevnetSettlement(intent, signature, transport, claims)));
  assert.deepEqual(results.map(result => result.status).sort(), ["reconciled", "refused"]);
  assert.equal(disk.length, 1);
});

test("a second payment of one intent is refused", async () => {
  const { claims, disk } = store();
  const settle = (signed: string) =>
    reconcileDevnetSettlement(refund, signed, node(receiptOf(paid, null, signed)).transport, claims);
  assert.deepEqual(await settle(signature), reconciled(refund));
  assert.deepEqual(await settle(secondSignature), refusedFor("intent-already-settled"));
  assert.equal(disk.length, 1);
});

test("the claim carries a digest of every intent field", async () => {
  const digests = new Set<string>();
  for (const intent of [settlement, { ...settlement, kind: "refund" as const }, { ...settlement, intentId: "order-2" }]) {
    const { asked, claims } = store();
    await reconcileDevnetSettlement(intent, signature, node(receiptOf(paid)).transport, claims);
    const [{ intentDigest, ...named }] = asked;
    assert.deepEqual(named, { signature, intentId: intent.intentId });
    assert.match(intentDigest, /^[0-9a-f]{64}$/);
    digests.add(intentDigest);
  }
  assert.equal(digests.size, 3);
});

test("without a usable claim record a matching payment stays unknown", async () => {
  const own = (claim: SettlementClaim) => ({ ...claim });
  const answers: ((claim: SettlementClaim) => unknown)[] = [
    () => { throw Error("synthetic disk detail"); }, () => Promise.reject(Error("synthetic disk detail")),
    () => undefined, () => true, () => [], () => ({}), () => [null], claim => new Proxy([own(claim)], {}),
    claim => [{ ...own(claim), signature: secondSignature, intentId: "order-2" }],
    claim => [own(claim), {}], claim => [own(claim), own(claim), own(claim)],
  ];
  for (const [at, answer] of answers.entries()) {
    let asked = 0;
    const claims = { claim: async (claim: SettlementClaim) => { asked++; return answer(claim); } } as unknown as SettlementClaims;
    const { methods, transport } = node(receiptOf(paid));
    assert.deepEqual(await reconcileDevnetSettlement(settlement, signature, transport, claims),
      unknownFor("claim-unrecorded"), "case " + at);
    assert.deepEqual([asked, methods.length], [1, 2]);
  }
  for (const claims of [undefined, {}]) {
    assert.deepEqual(await reconcileDevnetSettlement(settlement, signature, node(receiptOf(paid)).transport,
      claims as unknown as SettlementClaims), unknownFor("claim-unrecorded"));
  }
});

test("a claim record that holds a conflict never settles", async () => {
  const conflicts: [string, (claim: SettlementClaim) => SettlementClaim[]][] = [
    ["signature-already-used", claim => [{ ...claim, intentDigest: "0".repeat(64) }]],
    ["signature-already-used", claim => [claim, { ...claim, intentId: "order-2" }]],
    ["intent-already-settled", claim => [claim, { ...claim, signature: secondSignature }]],
    ["intent-already-settled", claim => [{ ...claim, signature: secondSignature }, claim]],
  ];
  for (const [reason, answer] of conflicts) {
    const claims: SettlementClaims = { claim: async claim => answer(claim) };
    assert.deepEqual(await reconcileDevnetSettlement(settlement, signature, node(receiptOf(paid)).transport, claims), refusedFor(reason));
  }
});

test("a later read settles an unknown answer and a failed read settles nothing", async () => {
  const { claims, disk } = store();
  const look = (reply: unknown, intent = refund) =>
    reconcileDevnetSettlement(intent, signature, node(reply).transport, claims);
  assert.deepEqual(await look(null), unknownFor("unconfirmed"));
  assert.equal(disk.length, 0);
  assert.deepEqual(await look(receiptOf(paid)), reconciled(refund));
  // A later outage answers unknown and leaves the recorded claim alone.
  assert.deepEqual(await look(null), unknownFor("unconfirmed"));
  assert.deepEqual(await look(receiptOf(paid), settlement), refusedFor("signature-already-used"));
  assert.equal(disk.length, 1);
});

test("the intent is read once and before the first request", async () => {
  let reads = 0;
  const shifting = { ...settlement, get originalUser() { return reads++ === 0 ? user : attacker; } };
  assert.deepEqual(await check(receiptOf(paid), shifting), reconciled(settlement));
  assert.equal(reads, 1);

  const intent = { ...settlement };
  const { transport } = node(() => {
    Object.assign(intent, { originalUser: attacker });
    return Response.json({ result: receiptOf([payer, paid[1], tokens(otherTokens, attacker, 0n, AMOUNT)]) });
  });
  assert.deepEqual(await reconcileDevnetSettlement(intent, signature, transport, store().claims), refusedFor("wrong-recipient"));
});

test("a confirmed send alone is no settlement", async () => {
  const stolen = receiptOf([payer, paid[1], tokens(otherTokens, attacker, 0n, AMOUNT)]);
  assert.deepEqual(await confirmDevnetSend("devnet", signature, node(stolen).transport), { outcome: "confirmed", slot, retry: false });
  assert.deepEqual(await check(stolen), refusedFor("wrong-recipient"));
});

test("the subpath has its own gate and the root stays closed", async () => {
  const load = async (path: string, settings: Record<string, string>) => {
    const script = `console.log(Object.keys(await import("@bark/frontier-settlement${path}")).sort().join())`;
    try {
      const { stdout } = await promisify(execFile)(process.execPath, ["--input-type=module", "-e", script],
        { env: settings, cwd: import.meta.dirname, timeout: 60_000 });
      return stdout.trim();
    } catch (error) {
      return /OwnerDecisionPending/.test(String(error)) ? "refused" : String(error);
    }
  };
  const open = "confirmDevnetSend,reconcileDevnetSettlement";
  const [test_, devnet, localnet, unset, flag, root, rootDevnet] = await Promise.all([
    load("/devnet-settlement", { BARK_FRONTIER_PROFILE: "test" }),
    load("/devnet-settlement", { BARK_FRONTIER_PROFILE: "devnet" }),
    load("/devnet-settlement", { BARK_FRONTIER_PROFILE: "localnet" }),
    load("/devnet-settlement", {}),
    load("/devnet-settlement", { BARK_FRONTIER_PROFILE: "devnet", BARK_FRONTIER_F10: "devnet" }),
    load("", { BARK_FRONTIER_PROFILE: "test" }),
    load("", { BARK_FRONTIER_PROFILE: "devnet" }),
  ]);
  assert.deepEqual({ test_, devnet, localnet, unset, flag, root, rootDevnet },
    { test_: open, devnet: open, localnet: "refused", unset: "refused", flag: "refused", root: "", rootDevnet: "refused" });
});

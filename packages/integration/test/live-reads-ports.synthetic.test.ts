/**
 * The live reads as ports of the multi-market feed and of the live clock.
 *
 * Synthetic and offline. A fake node speaks JSON-RPC through the injected fetch. Everything above it is real: the reads,
 * the feed, the pump.fun decoder, the balance reader and the clock. Timers are virtual, so nothing sleeps.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createLiveClock, startMultiMarketFeed,
  type LiveClockEndpoint, type MultiMarketBatch, type MultiMarketEndpoint, type MultiMarketFailure, type MultiMarketRpc,
} from "@bark/indexer";
import { decodePumpfunTransactionDetailed, deriveBondingCurveAddress, PUMP_PROGRAM_ID } from "@bark/pumpfun";
import { readTransactionBalances } from "@bark/projection";
import { createLiveReads, type FetchLike, type LiveReads, type LiveTransaction } from "@bark/rpc";
import { PublicKey } from "@bark/solana";

const DEVNET = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const MAINNET = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
const PUMP = PUMP_PROGRAM_ID.toBase58();
/** Made-up addresses. Only the curve is derived, because the decoder looks for it among the accounts. */
const [TRADER, TRADER_TOKENS, CURVE_TOKENS, MINT, TABLE] = ["A", "B", "C", "D", "E"].map((letter) => letter.repeat(43)) as
  [string, string, string, string, string];
const CURVE = deriveBondingCurveAddress(MINT).address.toBase58();
/** Two slots and a half per second. */
const secondOf = (slot: number) => 1_700_000_000 + Math.floor((slot * 2) / 5);
/** A made-up signature of 64 bytes for a number from 2 to 9. */
const sig = (n: number) => "2".repeat(87) + String(n);

interface Buy { readonly n: number; readonly slot: number; readonly lamports: bigint; readonly tokens: bigint }
const SUPPLY = 10_000_000_000_000_000n;
/** Above 2^53, where a JavaScript number is already wrong. */
const FIRST: Buy = { n: 2, slot: 1_000, lamports: 9_007_199_254_740_993n, tokens: 9_007_199_254_740_995n };
const SECOND: Buy = { n: 3, slot: 1_120, lamports: 5_000_000_001n, tokens: 77n };

/** A pump.fun buy as a node returns it. A lookup table holds the curve, its tokens and the mint. */
function transactionOf({ n, slot, lamports, tokens }: Buy) {
  const event = Buffer.alloc(8 + 217);
  event.set(Buffer.from("bddb7fd34ee661ee", "hex"));
  event.set(new PublicKey(MINT).toBytes(), 8);
  event.writeBigUInt64LE(lamports, 40);
  event.writeBigUInt64LE(tokens, 48);
  event[56] = 1;
  event.set(new PublicKey(TRADER).toBytes(), 57);
  event.writeBigInt64LE(BigInt(secondOf(slot)), 89);
  const row = (accountIndex: number, owner: string, amount: bigint) =>
    ({ accountIndex, mint: MINT, owner, uiTokenAmount: { amount: String(amount), decimals: 6, uiAmount: null, uiAmountString: "" } });
  return {
    slot, blockTime: secondOf(slot), version: 0,
    transaction: { signatures: [sig(n)], message: {
      accountKeys: [TRADER, TRADER_TOKENS, PUMP],
      instructions: [{ programIdIndex: 2, accounts: [5, 3, 4, 1, 0], data: "synthetic" }],
      addressTableLookups: [{ accountKey: TABLE, writableIndexes: [1, 2], readonlyIndexes: [0] }],
    } },
    meta: {
      err: null, innerInstructions: [], loadedAddresses: { readonly: [MINT], writable: [CURVE, CURVE_TOKENS] },
      logMessages: [`Program ${PUMP} invoke [1]`, "Program data: " + event.toString("base64"), `Program ${PUMP} success`],
      preTokenBalances: [row(4, CURVE, SUPPLY)], postTokenBalances: [row(1, TRADER, tokens), row(4, CURVE, SUPPLY - tokens)],
    },
  };
}

/** One node. What it shows depends on the commitment: slots above `finalized` are only confirmed yet. */
function fakeNode(genesis: string, buys: readonly Buy[]) {
  const node = { finalized: 1_100, confirmed: 1_132, skipped: [] as number[], asked: [] as { method: string; commitment?: string }[] };
  const answer = (method: string, params: readonly any[]): unknown => {
    const config = params.at(-1) as { commitment?: "confirmed" | "finalized"; limit: number; before?: string } | undefined;
    node.asked.push({ method, commitment: config?.commitment });
    const tip = config?.commitment === "finalized" ? node.finalized : node.confirmed;
    const shown = buys.filter(({ slot }) => slot <= tip).sort((a, b) => b.slot - a.slot);
    switch (method) {
      case "getGenesisHash": return genesis;
      case "getSlot": return tip;
      case "getBlockTime": return secondOf(params[0] as number);
      case "getSignaturesForAddress": {
        const from = shown.findIndex(({ n }) => sig(n) === config!.before) + 1;
        return params[0] !== CURVE ? [] : shown.slice(from, from + config!.limit)
          .map(({ n, slot }) => ({ signature: sig(n), slot, err: null, memo: null, blockTime: secondOf(slot), confirmationStatus: config!.commitment }));
      }
      case "getTransaction": {
        const found = shown.find(({ n }) => sig(n) === params[0]);
        return found === undefined ? null : transactionOf(found);
      }
      default: return assert.fail("the node was asked for " + method);
    }
  };
  const fetchImpl: FetchLike = async (_url, { body }) => {
    const { id, method, params } = JSON.parse(body) as { id: number; method: string; params: readonly any[] };
    const result = answer(method, params);
    const isSkipped = method === "getBlockTime" && node.skipped.includes(params[0] as number);
    const reply = isSkipped ? { error: { code: -32_007, message: "Slot was skipped" } } : { result };
    return { ok: true, status: 200, text: async () => JSON.stringify({ jsonrpc: "2.0", id, ...reply }) };
  };
  return { node, reads: createLiveReads({ url: "https://rpc.example.invalid", fetchImpl, genesisHash: DEVNET }) };
}

/** All that a host writes to use the reads as ports. It states the commitment that the feed and the clock need. */
const portsOf = (reads: LiveReads): MultiMarketRpc & LiveClockEndpoint["rpc"] => ({
  getGenesisHash: reads.getGenesisHash,
  getBlockTime: reads.getBlockTime,
  getSlot: (signal) => reads.getSlot("finalized", signal),
  getSignaturesForAddress: (request, signal) => reads.getSignaturesForAddress(request, "finalized", signal),
  getTransaction: (signature, signal) => reads.getTransaction(signature, "finalized", signal),
});

/** Virtual timers. `until` fires those that are due one by one until the condition holds. */
function virtualTimers() {
  const active = new Map<number, { readonly at: number; readonly run: () => void }>();
  let [id, now] = [0, 0];
  return {
    timers: {
      set(run: () => void, ms: number): number { active.set((id += 1), { at: now + ms, run }); return id; },
      clear: (timer: unknown) => void active.delete(timer as number),
    },
    async until(condition: () => boolean, what: string): Promise<void> {
      for (let i = 0; i < 20_000; i += 1) {
        await new Promise<void>((resolve) => void setImmediate(resolve));
        if (condition()) return;
        const next = [...active].sort(([, a], [, b]) => a.at - b.at)[0];
        if (next === undefined) break;
        active.delete(next[0]);
        now = next[1].at;
        next[1].run();
      }
      assert.fail("never happened: " + what);
    },
  };
}

/** The real feed and the real clock on the same reads. */
function start(reads: LiveReads) {
  const virtual = virtualTimers();
  const batches: MultiMarketBatch[] = [];
  const decoded: unknown[] = [];
  const failures: MultiMarketFailure[] = [];
  let announce = (_: { readonly signature: string; readonly slot: number }): void => {};
  const subscriptions: MultiMarketEndpoint["subscriptions"] = {
    async subscribeLogs(_, { onLogs }) { announce = onLogs; return { close: () => {} }; },
  };
  const endpoint = { id: "node-a", rpc: portsOf(reads), subscriptions };
  let checkpoint: string | null = null;
  const onFailure = (failure: MultiMarketFailure) => void failures.push(failure);
  const feed = startMultiMarketFeed({
    cluster: "devnet", endpoints: [endpoint], confirmQuietMarkets: true, timers: virtual.timers, limits: { settleSlots: 0 }, onFailure,
    markets: [{ address: CURVE, source: "pumpfun", checkpoint: { read: () => checkpoint, write: (next) => void (checkpoint = next) } }],
    indexers: { pumpfun: { decode: (transaction) => {
      decoded.push(transaction);
      const { trades, reason, unreadable } = decodePumpfunTransactionDetailed(transaction);
      return { trades, reason, unreadable };
    } } },
    commit: (batch) => void batches.push(batch),
  });
  const clock = createLiveClock({ feed, markets: [CURVE], endpoints: [endpoint], timers: virtual.timers, nowSeconds: () => 1_800_000_000, onFailure });
  const market = () => feed.status().markets[0]!;
  const confirmedTo = (slot: number) => virtual.until(() => market().confirmed?.to === slot, "slot " + slot + " is confirmed");
  return {
    feed, clock, virtual, decoded, failures, market, confirmedTo, announce: ({ n, slot }: Buy) => announce({ signature: sig(n), slot }),
    events: () => batches.flatMap(({ events }) => events), gaps: () => batches.flatMap(({ markets }) => markets.flatMap((part) => part.gaps)),
  };
}

test("one finalized trade is committed once in full, and the clock claims its seconds", async () => {
  const { node, reads } = fakeNode(DEVNET, [FIRST]);
  const { feed, clock, decoded, failures, confirmedTo, events, gaps } = start(reads);
  await confirmedTo(1_100);

  const [event, ...others] = events();
  assert.deepEqual(others, []);
  assert.deepEqual([event!.signature, event!.slot, event!.blockTime, event!.mint], [sig(2), 1_000, secondOf(1_000), MINT]);
  // The decoder names the pool only when it finds the curve among the accounts. Here only the lookup table has it.
  assert.equal(event!.pool, CURVE);
  const { baseSize, quoteSize, side, trader } = event!.payload as Record<string, unknown>;
  assert.deepEqual({ baseSize, quoteSize, side, trader }, { baseSize: FIRST.tokens, quoteSize: FIRST.lamports, side: "buy", trader: TRADER });

  // The balances refer to accounts by index, so a loaded account in the wrong place would get the tokens of another one.
  assert.equal(decoded.length, 1);
  assert.deepEqual(readTransactionBalances(decoded[0])?.balances?.map(({ address, owner, before, after }) => ({ address, owner, before, after })), [
    { address: TRADER_TOKENS, owner: TRADER, before: 0n, after: FIRST.tokens },
    { address: CURVE_TOKENS, owner: CURVE, before: SUPPLY, after: SUPPLY - FIRST.tokens },
  ]);
  const { accountKeys, instructions } = (decoded[0] as LiveTransaction).transaction.message;
  const [instruction] = instructions as { readonly programIdIndex: number; readonly accounts: readonly number[] }[];
  assert.deepEqual([instruction!.programIdIndex, ...instruction!.accounts].map((at) => accountKeys[at]), [PUMP, MINT, CURVE, CURVE_TOKENS, TRADER_TOKENS, TRADER]);

  const claim = { fromSeconds: secondOf(1_000) + 1, throughSeconds: secondOf(1_100) - 1 };
  assert.deepEqual(await clock.read(), claim);
  const asked = node.asked.length;
  assert.deepEqual([await clock.read(), node.asked.length], [claim, asked], "the same answer, and no further request");
  assert.equal(node.asked.filter(({ method }) => method === "getGenesisHash").length, 1, "the feed's own check is the proof");
  assert.ok(node.asked.every(({ method, commitment }) => ["getGenesisHash", "getBlockTime"].includes(method) || commitment === "finalized"));
  assert.deepEqual([failures, gaps()], [[], []]);
  await feed.stop();
});

test("a confirmed trade can be read at once, but the feed commits it only once it is finalized, never before", async () => {
  const { node, reads } = fakeNode(DEVNET, [FIRST, SECOND]);
  const { feed, clock, failures, confirmedTo, announce, events } = start(reads);
  await confirmedTo(1_100);
  assert.deepEqual([await reads.getSlot("confirmed"), await reads.getSlot("finalized")], [1_132, 1_100]);
  const list = async (commitment: "confirmed" | "finalized") =>
    (await reads.getSignaturesForAddress({ address: CURVE, limit: 10 }, commitment)).map(({ signature }) => signature);
  assert.deepEqual([await list("confirmed"), await list("finalized")], [[sig(3), sig(2)], [sig(2)]]);
  assert.equal((await reads.getTransaction(sig(3), "confirmed"))?.slot, 1_120);
  assert.equal(await reads.getTransaction(sig(3), "finalized"), null);
  assert.deepEqual(events().map(({ signature }) => signature), [sig(2)]);

  // Slot 1200 was skipped, so it has no time. That is not a failure. The clock waits for the next slot.
  Object.assign(node, { finalized: 1_200, confirmed: 1_232, skipped: [1_200] });
  announce(SECOND);
  await confirmedTo(1_200);
  assert.deepEqual(events().map(({ signature }) => signature), [sig(2), sig(3)]);
  assert.equal(await clock.read(), null);
  Object.assign(node, { finalized: 1_300, confirmed: 1_332 });
  await confirmedTo(1_300);
  assert.equal((await clock.read())?.throughSeconds, secondOf(1_300) - 1);
  assert.deepEqual(failures, []);
  await feed.stop();
});

test("a node on mainnet is asked for its genesis hash and for nothing else", async () => {
  const { node, reads } = fakeNode(MAINNET, [FIRST]);
  const { feed, clock, virtual, failures, market, events } = start(reads);
  await virtual.until(() => market().place === "failed", "the feed of the market gives up");
  assert.deepEqual(market().feed.refusedEndpoints, ["node-a"]);
  assert.ok(failures.some(({ code }) => code === "cluster-refused"));
  assert.deepEqual([events(), await clock.read()], [[], null]);
  for (const read of [reads.getSlot("finalized"), reads.getBlockTime(1_000), reads.getTransaction(sig(2), "confirmed")]) {
    await assert.rejects(read, { name: "WrongClusterError" });
  }
  assert.deepEqual([...new Set(node.asked.map(({ method }) => method))], ["getGenesisHash"]);
  await feed.stop();
});

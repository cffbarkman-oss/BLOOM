import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { isDeepStrictEqual } from "node:util";
import fc from "fast-check";
import { PUMP_PROGRAM_ID } from "@bark/pumpfun";
import { PUMPSWAP_PROGRAM_ID } from "@bark/pumpswap";
import { encodeBase58, NATIVE_SOL_MINT } from "@bark/solana";
import { eventId, type EventEnvelope, type SlotRange } from "@bark/stream";
import {
  liveHolderFact, LIVE_PROJECTION_LIMITS, LiveProjectionFeed, liveTradeFromIndexer, readTransactionBalances,
  type Commitment, type LiveObservation, type LiveProject, type LiveProjectionCounts, type LiveProjectionLimits, type LiveProjectionStatus,
  type LiveProjectionSubscriber, type LiveReadModel,
} from "../src/index.js";
import { frozen } from "../src/projection-live-balances.js";
import {
  addChange, assertLive, compareAge, isSlot, joinCopies, joinTrades, liveProjectId, liveTrack, liveTradeView, mergeSlotRanges, readGaps,
  transactionCopy, type LiveBalanceChange, type LiveHole, type LiveTradeRecord, type LiveTransactionCopy, type LiveTransactionReading,
} from "../src/projection-live-trade-pipeline.js";

/*
 * How much one trade costs `LiveProjectionFeed` and that the result is the one of a full scan. Synthetic and offline: every
 * transaction is hand-built, and addresses and signatures are hashes of a label, not chain data.
 */
const PUMP = PUMP_PROGRAM_ID.toString(), PUMP_SWAP = PUMPSWAP_PROGRAM_ID.toString();
const signature = (label: string | number): string => encodeBase58(createHash("sha512").update("signature " + label).digest());
const address = (label: string | number): string => encodeBase58(createHash("sha256").update("address " + label).digest());
const TRADER = address("trader"), ACCOUNTS = [0, 1, 2, 3].map(n => address("account " + n));
const MINTS = Array.from({ length: 8 }, (_, n) => address("mint " + n));
const SIGNATURES = Array.from({ length: 24 }, (_, n) => signature(n));
const NOW = 1_900_000_000_000;
const blockTime = (slot: number): number => 1_800_000_000 + slot;
const idOf = (mint: string): string => "solana-devnet:" + mint;

interface Trade {
  readonly signature: string;
  readonly slot: number;
  readonly mint: string;
  readonly program?: string;
  readonly baseSize?: bigint;
  /** What one token account holds before and after. Absent: there is no reply, only the event. */
  readonly balance?: { readonly account: number; readonly before: number; readonly after: number } | undefined;
  readonly failed?: boolean;
}
function eventOf({ signature: named, slot, mint, program = PUMP, baseSize = 10n }: Trade): EventEnvelope {
  const source = program === PUMP ? "pumpfun" : "pumpswap";
  return { id: eventId(named, 0, source, "trade"), kind: "trade", source, slot, index: 0, blockTime: blockTime(slot), signature: named, mint,
    payload: { price: 0.5, baseSize, quoteSize: 5n, quoteMint: NATIVE_SOL_MINT, trader: TRADER, side: "buy" } };
}
/** The `getTransaction` reply of a trade. */
function replyOf({ signature: named, slot, mint, balance, failed = false }: Trade) {
  const row = (amount: number) => [{ accountIndex: 0, mint, uiTokenAmount: { amount: String(amount), decimals: 6 } }];
  return { signature: named, slot, blockTime: blockTime(slot),
    transaction: { message: { accountKeys: balance ? [ACCOUNTS[balance.account]] : [] }, signatures: [named] },
    meta: { err: failed ? { InstructionError: [0, "Custom"] } : null, preTokenBalances: balance ? row(balance.before) : [],
      postTokenBalances: balance ? row(balance.after) : [] } };
}
const seenAs = (commitment: Commitment, ...trades: readonly Trade[]): LiveObservation => ({ commitment, programId: trades[0]?.program ?? PUMP,
  events: trades.map(eventOf), transactions: trades.filter(trade => trade.balance || trade.failed).map(replyOf) });
const feed = (limits: Partial<LiveProjectionLimits> = {}): LiveProjectionFeed => new LiveProjectionFeed({ network: "devnet", now: () => NOW, limits });

// ---- The reference: the feed as it was before the indexes. Each limit, expiry, rollback and read scans everything. ----

type Feed = Pick<LiveProjectionFeed, "observe" | "replay" | "finalizedThrough" | "rollback" | "read" | "subscribe" | "status">;
type FirstSeen = Pick<LiveTradeRecord, "id" | "mint" | "observedAt">;
type Accounts = Map<string, readonly LiveBalanceChange[]>;
interface Token {
  readonly trades: Map<string, LiveTradeRecord>;
  readonly accounts: Accounts;
  readonly unfinalized: Set<string>;
  lastSlot: number;
  tradesDropped: boolean;
  accountFloor: number;
}
const keepBelow = (limit: number): number => Math.max(1, Math.floor(limit * 0.9));
const compareText = (a: string, b: string): number => a < b ? -1 : a > b ? 1 : 0;
const mintsOf = (copy: LiveTransactionCopy): readonly string[] => [...new Set(copy.trades.map(trade => trade.mint))];
const slotsOf = (named: ReadonlyMap<string, number>): readonly SlotRange[] => [...named.values()].map(at => ({ from: at, to: at }));

function datedChanges(copy: LiveTransactionCopy, before: readonly FirstSeen[] = []): LiveTransactionCopy {
  const seen = [...copy.trades, ...before];
  return { ...copy, changes: copy.changes && copy.changes.map(change => ({ ...change,
    observedAt: Math.min(change.observedAt, ...seen.filter(trade => trade.mint === change.mint).map(trade => trade.observedAt)) })) };
}
const sinceFirstSeen = (copy: LiveTransactionCopy, before: readonly FirstSeen[]): LiveTransactionCopy =>
  datedChanges({ ...copy, trades: copy.trades.map(trade => ({ ...trade,
    observedAt: Math.min(trade.observedAt, ...before.filter(seen => seen.id === trade.id).map(seen => seen.observedAt)) })) }, before);
function addToAccounts(accounts: Accounts, change: LiveBalanceChange, floor: number): boolean {
  const history = accounts.get(change.address);
  if (!history && change.slot <= floor) return false;
  const next = addChange(history ?? [], change);
  if (next === history) return false;
  accounts.set(change.address, next);
  return true;
}

class ScanningFeed implements Feed {
  private readonly tokens = new Map<string, Token>();
  private readonly unfinalized = new Map<string, readonly LiveTransactionCopy[]>();
  private readonly finalized = new Map<string, { readonly slot: number; readonly programs: Set<string> }>();
  private readonly firstSeen = new Map<string, Map<string, FirstSeen>>();
  private readonly projects = new Map<string, LiveProject>();
  private readonly touched = new Set<string>();
  private readonly missing = new Map<string, Map<string, number>>();
  private readonly subscribers = new Set<LiveProjectionSubscriber>();
  private gaps: readonly SlotRange[] = [];
  private finalizedWindow: SlotRange | null = null;
  private finalizedSlot = -1;
  private horizon = -1;
  private tokenFloor = -1;
  private revision = 0;
  private stale = false;
  private busy = false;
  private readonly counts = { transactions: 0, repeated: 0, superseded: 0, expired: 0, rolledBack: 0, contradictory: 0, forgotten: 0, incomplete: 0,
    subscriberFailures: 0, refused: { "invalid-event": 0, "unsupported-kind": 0, "venue-source-mismatch": 0, "failed-transaction": 0 } };

  constructor(private readonly limits: LiveProjectionLimits, private readonly now: () => number) {}

  observe(observation: LiveObservation): void { this.take(observation, false); }
  replay(observation: LiveObservation): void { this.take(observation, true); }
  finalizedThrough(slot: number): void {
    if (!isSlot(slot)) throw new RangeError("Finalized slot must be a nonnegative safe integer");
    this.publish(() => this.advance(slot));
  }
  rollback({ slot }: { readonly slot: number }): { removed: number; finalizedAboveSlot: number } {
    if (!isSlot(slot)) throw new RangeError("Rollback slot must be a nonnegative safe integer");
    let removed = 0;
    this.publish(() => {
      removed = this.drop(copy => copy.slot > slot);
      this.counts.rolledBack += removed;
    });
    return { removed, finalizedAboveSlot: [...this.finalized.values()].filter(final => final.slot > slot).length };
  }
  read(): LiveReadModel {
    const slots = [...this.unfinalized.values()].flat().map(copy => copy.slot);
    if (this.finalizedWindow) slots.push(this.finalizedWindow.from, this.finalizedWindow.to);
    const gaps = mergeSlotRanges([...this.gaps, ...[...this.missing.values()].flatMap(slotsOf)], Infinity);
    const coverage = { chain: "solana-devnet", coverage: "partial", gaps, missingTransactions: this.missing.size } as const;
    return { synthetic: false, network: "devnet", chain: "solana-devnet", revision: this.revision,
      finalizedSlot: this.finalizedSlot < 0 ? null : this.finalizedSlot,
      projects: new Map([...this.projects.values()].sort((a, b) => compareText(a.id, b.id)).map(project => [project.id, project])),
      streamCoverage: [{ ...coverage, commitment: "confirmed", window: slots.length === 0 ? null : { from: Math.min(...slots), to: Math.max(...slots) } },
        { ...coverage, commitment: "finalized", window: this.finalizedWindow }] };
  }
  subscribe(listener: LiveProjectionSubscriber): () => void {
    this.exclusively(() => {
      const model = this.read();
      listener(model, { changed: [...model.projects.keys()], removed: [] });
      this.subscribers.add(listener);
    });
    return () => { this.subscribers.delete(listener); };
  }
  status(): LiveProjectionStatus {
    return { network: "devnet", revision: this.revision, finalizedSlot: this.finalizedSlot < 0 ? null : this.finalizedSlot,
      tokens: this.projects.size, unfinalizedTransactions: this.unfinalized.size, counts: structuredClone(this.counts) };
  }

  private take(observation: LiveObservation, replayed: boolean): void {
    assertLive(observation, "observation");
    const { transactions = [], programId, commitment, events, gaps = [], incomplete } = observation;
    const readings = new Map<string, readonly LiveTransactionReading[]>();
    for (const transaction of transactions) {
      assertLive(transaction, "transaction");
      const reading = readTransactionBalances(transaction);
      if (!reading) continue;
      const known = readings.get(reading.signature) ?? [];
      readings.set(reading.signature, known.some(other => isDeepStrictEqual(other, reading)) ? known : [...known, reading]);
    }
    if (!Array.isArray(events)) throw new TypeError("Live events must be an array");
    const { ranges, holes, incomplete: unread } = readGaps(gaps, incomplete);
    if (commitment !== "confirmed" && commitment !== "finalized") throw new RangeError("Live observations need an explicit commitment");
    const observedAt = replayed ? 0 : this.now();
    if (Number.isNaN(new Date(observedAt).getTime())) throw new RangeError("Live projection clock is not a valid time");
    if (programId !== PUMP && programId !== PUMP_SWAP) throw new Error("Unknown or disabled live program");
    const binding = { programId, sources: [programId === PUMP ? "pumpfun" : "pumpswap"] as const, commitment, observedAt };
    const refused: (keyof LiveProjectionCounts["refused"])[] = [];
    const copies = new Map<string, LiveTransactionCopy>();
    for (const event of events as readonly EventEnvelope[]) {
      const found = liveTradeFromIndexer(event, binding);
      if (typeof found === "string") { refused.push(found); continue; }
      const trade = replayed ? { ...found, observedAt: found.blockTime * 1000 } : found;
      const replies = readings.get(trade.signature) ?? [];
      if (replies.some(reply => reply.failed)) { refused.push("failed-transaction"); continue; }
      const key = trade.signature + " " + trade.slot;
      for (const reply of replies.length > 0 ? replies : [undefined]) {
        const copy = transactionCopy(trade, reply), previous = copies.get(key);
        copies.set(key, previous ? joinCopies(previous, copy) : copy);
      }
    }
    this.publish(() => {
      for (const reason of refused) this.counts.refused[reason]++;
      this.counts.incomplete += unread;
      for (const copy of copies.values()) {
        this.counts.transactions++;
        if (!(commitment === "finalized" ? this.settle(copy) : this.confirm(copy))) this.counts.repeated++;
      }
      this.report(programId, ranges, holes);
      if (commitment === "finalized") {
        for (const [named, replies] of readings) {
          if (holes.some(hole => hole.signature === named)) continue;
          this.deliver(named, replies[0]!.slot, programId);
          this.forget(named, () => true);
        }
        this.advance(Math.max(-1, ...[...copies.values()].map(copy => copy.slot)));
      }
      this.limitTransactions();
      this.limitTokens();
    });
  }

  private token(mint: string, slot: number): Token | null {
    let token = this.tokens.get(mint);
    if (!token) {
      if (slot <= this.tokenFloor) return null;
      token = { trades: new Map(), accounts: new Map(), unfinalized: new Set(), lastSlot: slot, tradesDropped: this.tokenFloor >= 0,
        accountFloor: this.tokenFloor };
      this.tokens.set(mint, token);
    }
    token.lastSlot = Math.max(token.lastSlot, slot);
    return token;
  }
  private confirm(copy: LiveTransactionCopy): boolean {
    if (this.finalized.has(copy.signature) || copy.trades.some(trade => this.tokens.get(trade.mint)?.trades.has(trade.id))) {
      this.counts.superseded++;
      const before = this.seenBefore(copy);
      this.remember(copy);
      return this.backdate(copy, before);
    }
    if (copy.slot <= this.horizon) { this.counts.expired++; return false; }
    const copies = this.unfinalized.get(copy.signature) ?? [];
    const previous = copies.find(other => other.slot === copy.slot);
    const combined = previous ? joinCopies(previous, copy) : copy;
    if (combined === previous) return false;
    const joined = datedChanges(combined);
    let known = false;
    for (const mint of mintsOf(joined)) {
      const token = this.token(mint, copy.slot);
      if (!token) continue;
      known = true;
      token.unfinalized.add(copy.signature);
    }
    if (!known) { this.counts.forgotten++; return false; }
    this.unfinalized.set(copy.signature, [...copies.filter(other => other !== previous), joined].sort((a, b) => b.slot - a.slot));
    this.touch([joined, ...copies]);
    return true;
  }
  private settle(delivered: LiveTransactionCopy): boolean {
    const slot = this.finalized.get(delivered.signature)?.slot;
    if (slot !== undefined && slot !== delivered.slot) { this.counts.contradictory++; return false; }
    this.deliver(delivered.signature, delivered.slot, delivered.trades[0]!.programId);
    const before = this.seenBefore(delivered);
    const backdated = this.backdate(delivered, before);
    const copy = sinceFirstSeen(delivered, before);
    const window = { from: Math.min(this.finalizedWindow?.from ?? copy.slot, copy.slot), to: Math.max(this.finalizedWindow?.to ?? copy.slot, copy.slot) };
    if (!isDeepStrictEqual(window, this.finalizedWindow)) {
      this.finalizedWindow = window;
      this.stale = true;
    }
    let changed = this.forget(copy.signature, () => true) > 0 || backdated, known = false;
    for (const mint of mintsOf(copy)) {
      const token = this.token(mint, copy.slot);
      if (!token) continue;
      known = true;
      let updated = false;
      for (const trade of copy.trades) if (trade.mint === mint && this.addTrade(token, trade)) updated = true;
      for (const change of copy.changes ?? []) if (change.mint === mint && addToAccounts(token.accounts, change, token.accountFloor)) updated = true;
      this.limitAccounts(token);
      if (updated) { this.touched.add(mint); changed = true; }
    }
    if (!known) this.counts.forgotten++;
    return changed;
  }
  private remember({ signature: named, slot, trades }: LiveTransactionCopy): void {
    if (this.finalized.get(named)?.slot !== slot) return;
    const times = this.firstSeen.get(named) ?? new Map<string, FirstSeen>();
    for (const { id, mint, observedAt } of trades) if (observedAt < (times.get(id)?.observedAt ?? Infinity)) times.set(id, { id, mint, observedAt });
    this.firstSeen.set(named, times);
  }
  private seenBefore(copy: LiveTransactionCopy): readonly FirstSeen[] {
    const settled = mintsOf(copy).flatMap(mint => [...this.tokens.get(mint)?.trades.values() ?? []])
      .filter(trade => trade.signature === copy.signature && trade.slot === copy.slot);
    return [...settled, ...this.firstSeen.get(copy.signature)?.values() ?? []];
  }
  private backdate({ signature: named, slot, trades }: LiveTransactionCopy, before: readonly FirstSeen[]): boolean {
    let changed = false;
    for (const { id, mint, observedAt } of trades) {
      const token = this.tokens.get(mint), settled = token?.trades.get(id);
      const isLate = (record: LiveTradeRecord | LiveBalanceChange) => record.signature === named && record.slot === slot && record.observedAt > observedAt;
      if (!token || !before.some(seen => seen.mint === mint && seen.observedAt > observedAt)) continue;
      let updated = false;
      if (settled && isLate(settled)) {
        token.trades.set(id, { ...settled, observedAt });
        updated = true;
      }
      for (const [at, history] of token.accounts) {
        if (!history.some(isLate)) continue;
        token.accounts.set(at, history.map(change => isLate(change) ? { ...change, observedAt } : change));
        updated = true;
      }
      if (!updated) continue;
      this.touched.add(mint);
      changed = true;
    }
    return changed;
  }
  private deliver(named: string, slot: number, programId: string): void {
    const final = this.finalized.get(named) ?? { slot, programs: new Set<string>() };
    final.programs.add(programId);
    this.finalized.set(named, final);
    for (const copy of this.unfinalized.get(named) ?? []) this.remember(copy);
    const waiting = this.missing.get(named);
    if (!waiting?.delete(programId)) return;
    if (waiting.size === 0) this.missing.delete(named);
    this.stale = true;
  }
  private forget(named: string, matches: (copy: LiveTransactionCopy) => boolean): number {
    const copies = this.unfinalized.get(named) ?? [];
    const kept = copies.filter(copy => !matches(copy));
    if (kept.length === copies.length) return 0;
    this.touch(copies);
    if (kept.length > 0) this.unfinalized.set(named, kept);
    else this.unfinalized.delete(named);
    const mints = new Set(kept.flatMap(mintsOf));
    for (const mint of copies.flatMap(mintsOf)) if (!mints.has(mint)) this.tokens.get(mint)?.unfinalized.delete(named);
    return copies.length - kept.length;
  }
  private drop(matches: (copy: LiveTransactionCopy) => boolean): number {
    let dropped = 0;
    for (const named of [...this.unfinalized.keys()]) dropped += this.forget(named, matches);
    return dropped;
  }
  private touch(copies: readonly LiveTransactionCopy[]): void {
    for (const mint of copies.flatMap(mintsOf)) this.touched.add(mint);
    this.stale = true;
  }
  private advance(slot: number): void {
    if (slot <= this.finalizedSlot) return;
    this.finalizedSlot = slot;
    this.stale = true;
    this.expire(slot - this.limits.maxUnfinalizedSlots);
    this.letGo(this.horizon - this.limits.maxUnfinalizedSlots);
  }
  private letGo(slot: number): void {
    for (const [named, final] of this.finalized) {
      if (final.slot > slot) continue;
      this.finalized.delete(named);
      this.firstSeen.delete(named);
    }
  }
  private expire(horizon: number): void {
    if (horizon <= this.horizon) return;
    this.horizon = horizon;
    this.counts.expired += this.drop(copy => copy.slot <= horizon);
  }
  private report(programId: string, ranges: readonly SlotRange[], holes: readonly LiveHole[]): void {
    let added = [...ranges];
    for (const { signature: named, slot } of holes) {
      const waiting = this.missing.get(named) ?? new Map<string, number>();
      if (this.finalized.get(named)?.programs.has(programId) || waiting.has(programId)) continue;
      this.missing.set(named, waiting.set(programId, slot));
      this.stale = true;
    }
    if (this.missing.size > this.limits.maxGaps) {
      const oldest = [...this.missing].sort(([, a], [, b]) => Math.min(...a.values()) - Math.min(...b.values()))
        .slice(0, this.missing.size - keepBelow(this.limits.maxGaps));
      for (const [named] of oldest) this.missing.delete(named);
      added = [...added, ...oldest.flatMap(([, waiting]) => slotsOf(waiting))];
    }
    if (added.length === 0) return;
    const merged = mergeSlotRanges([...this.gaps, ...added], this.limits.maxGaps);
    if (!isDeepStrictEqual(merged, this.gaps)) this.stale = true;
    this.gaps = merged;
  }
  private limitTransactions(): void {
    const { maxTransactions } = this.limits;
    const cutoff = (slots: readonly number[]): number => slots.length <= maxTransactions ? -1
      : [...slots].sort((a, b) => a - b)[slots.length - keepBelow(maxTransactions) - 1]!;
    this.expire(cutoff([...this.unfinalized.values()].flat().map(copy => copy.slot)));
    const oldest = cutoff([...this.finalized.values()].map(final => final.slot));
    if (oldest < 0) return;
    this.expire(oldest);
    this.letGo(oldest);
  }
  private addTrade(token: Token, trade: LiveTradeRecord): boolean {
    const { trades } = token, previous = trades.get(trade.id);
    if (previous) {
      const joined = joinTrades(previous, trade);
      trades.set(trade.id, joined);
      return joined !== previous;
    }
    if (trades.size >= this.limits.maxTradesPerToken) {
      const oldest = [...trades.values()].sort(compareAge)[0]!, first = !token.tradesDropped;
      token.tradesDropped = true;
      if (compareAge(trade, oldest) < 0) return first;
      trades.delete(oldest.id);
    }
    trades.set(trade.id, trade);
    return true;
  }
  private limitAccounts(token: Token): void {
    const { maxAccountsPerToken } = this.limits;
    if (token.accounts.size <= maxAccountsPerToken) return;
    const rows = [...token.accounts].map(([at, history]) => {
      const slot = Math.max(...history.map(change => change.slot));
      return { at, slot, amount: history.reduce((most, change) => change.slot === slot && change.after > most ? change.after : most, 0n) };
    }).sort((a, b) => a.amount === b.amount ? a.slot - b.slot || compareText(a.at, b.at) : a.amount < b.amount ? -1 : 1);
    for (const { at, slot } of rows.slice(0, rows.length - keepBelow(maxAccountsPerToken))) {
      token.accounts.delete(at);
      token.accountFloor = Math.max(token.accountFloor, slot);
    }
  }
  private limitTokens(): void {
    const { maxTokens } = this.limits;
    if (this.tokens.size <= maxTokens) return;
    const oldest = [...this.tokens].sort(([a, left], [b, right]) => left.lastSlot - right.lastSlot || compareText(a, b));
    for (const [mint, token] of oldest.slice(0, this.tokens.size - keepBelow(maxTokens))) {
      this.tokens.delete(mint);
      this.tokenFloor = Math.max(this.tokenFloor, token.lastSlot);
      this.touched.add(mint);
    }
  }
  private project(mint: string, token: Token): LiveProject | null {
    const overlay = [...token.unfinalized].flatMap(named => this.unfinalized.get(named)?.[0] ?? []);
    const finalizedTrades = [...token.trades.values()];
    const confirmedTrades = [...finalizedTrades, ...overlay.flatMap(copy => copy.trades).filter(trade => trade.mint === mint)];
    if (confirmedTrades.length === 0) return null;
    const accounts = new Map(token.accounts);
    for (const change of overlay.flatMap(copy => copy.changes ?? [])) if (change.mint === mint) addToAccounts(accounts, change, token.accountFloor);
    const track = (commitment: Commitment, trades: readonly LiveTradeRecord[], balances: Accounts) => liveTrack({
      chain: "solana-devnet", mint, commitment, trades, maxTrades: this.limits.maxTradesPerToken, tradesDropped: token.tradesDropped,
      isCurve: programId => programId === PUMP, view: liveTradeView,
      holders: unreadTrades => liveHolderFact([...balances.values()], { commitment, truncated: token.accountFloor >= 0, unreadTrades }),
    });
    return frozen({ synthetic: false, id: liveProjectId("solana-devnet", mint), network: "devnet",
      confirmed: track("confirmed", confirmedTrades, accounts), finalized: track("finalized", finalizedTrades, token.accounts) });
  }
  private exclusively(action: () => void): void {
    if (this.busy) throw new Error("Reentrant projection publication");
    this.busy = true;
    try { action(); } finally { this.busy = false; }
  }
  private publish(change: () => void): void {
    this.exclusively(() => {
      change();
      const changed: string[] = [], removed: string[] = [];
      for (const mint of [...this.touched].sort(compareText)) {
        const token = this.tokens.get(mint);
        if (token && token.trades.size === 0 && token.unfinalized.size === 0) this.tokens.delete(mint);
        const project = token ? this.project(mint, token) : null;
        if (project) {
          this.projects.set(mint, project);
          changed.push(project.id);
        } else if (this.projects.delete(mint)) removed.push(idOf(mint));
      }
      this.touched.clear();
      if (changed.length === 0 && removed.length === 0 && !this.stale) return;
      this.stale = false;
      this.revision++;
      for (const listener of [...this.subscribers]) {
        try { listener(this.read(), { changed: [...changed], removed: [...removed] }); }
        catch { this.counts.subscriberFailures++; }
      }
    });
  }
}

// ---- Same results as the reference ----

const LIMIT = fc.integer({ min: 3, max: 30 });
const LIMITS: fc.Arbitrary<LiveProjectionLimits> = fc.record({ maxUnfinalizedSlots: LIMIT, maxTransactions: LIMIT, maxTokens: LIMIT,
  maxTradesPerToken: LIMIT, maxAccountsPerToken: LIMIT, maxGaps: LIMIT });
/** Slots are relative to the place of the step in the run, so that a run moves on and still looks back. */
const TRADE = fc.record({ tx: fc.nat(SIGNATURES.length - 1), at: fc.integer({ min: -9, max: 3 }), mint: fc.nat(MINTS.length - 1),
  size: fc.constantFrom(10n, 10n, 10n, 11n), failed: fc.integer({ min: 0, max: 19 }).map(chance => chance === 0),
  balance: fc.option(fc.record({ account: fc.nat(ACCOUNTS.length - 1), before: fc.nat(3), after: fc.nat(3) }), { nil: undefined }) });
const STEP = fc.oneof(
  { weight: 12, arbitrary: fc.record({ kind: fc.constant("trades" as const), how: fc.constantFrom("observe" as const, "observe" as const, "replay" as const),
    commitment: fc.constantFrom<Commitment>("confirmed", "confirmed", "finalized"), program: fc.constantFrom(PUMP, PUMP, PUMP_SWAP),
    trades: fc.array(TRADE, { maxLength: 4 }), hole: fc.option(fc.nat(SIGNATURES.length - 1)), noTrade: fc.option(fc.nat(SIGNATURES.length - 1)) }) },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant("rollback" as const), at: fc.integer({ min: -9, max: 2 }) }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant("finalizedThrough" as const), at: fc.integer({ min: -9, max: 2 }) }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant("refused" as const), which: fc.nat(6) }) });
type Step = typeof STEP extends fc.Arbitrary<infer T> ? T : never;

/** One step on one feed: what it returned, or the error that it threw. */
function outcome(live: Feed, step: Step, place: number): unknown {
  const slotAt = (at: number): number => Math.max(0, 5 + Math.floor(place / 2) + at);
  try {
    if (step.kind === "rollback") return live.rollback({ slot: slotAt(step.at) });
    if (step.kind === "finalizedThrough") return live.finalizedThrough(slotAt(step.at));
    if (step.kind === "refused") return refuse(live, step.which, slotAt(0));
    const trades = step.trades.map(({ tx, at, mint, size, balance, failed }): Trade =>
      ({ signature: SIGNATURES[tx]!, slot: slotAt(at), mint: MINTS[mint]!, program: step.program, baseSize: size, balance, failed }));
    const observation = seenAs(step.commitment, ...trades);
    const slot = slotAt(-1), hole = step.hole === null ? [] : [{ range: { from: slot, to: slot }, holes: [{ signature: SIGNATURES[step.hole]!, slot }] }];
    const empty = step.noTrade === null ? [] : [replyOf({ signature: SIGNATURES[step.noTrade]!, slot, mint: MINTS[0]! })];
    return live[step.how]({ ...observation, programId: step.program, gaps: hole, transactions: [...observation.transactions!, ...empty] });
  } catch (error) {
    assert.ok(error instanceof Error);
    return error.name + ": " + error.message;
  }
}
/** An observation or a notice that is not usable. */
function refuse(live: Feed, which: number, slot: number): unknown {
  const good = seenAs("finalized", { signature: SIGNATURES[0]!, slot, mint: MINTS[0]! });
  const bad: readonly (() => unknown)[] = [
    () => live.observe({ ...good, commitment: "processed" as never }), () => live.observe({ ...good, gaps: [{ range: { from: slot + 1, to: slot } }] }),
    () => live.observe({ ...good, events: [...good.events, { ...good.events[0]!, synthetic: true } as never] }), () => live.observe({ ...good, programId: MINTS[0]! }),
    () => live.replay({ ...good, events: "events" as never }), () => live.rollback({ slot: -1 }), () => live.finalizedThrough(slot + 0.5),
  ];
  return bad[which]!();
}
interface Shown { readonly projects: readonly (readonly [id: string, project: LiveProject])[]; readonly rest: unknown }
/** Everything that a feed shows. The tokens are a list, because two maps count as equal in any order. */
const shown = (live: Feed): Shown => {
  const { projects, ...model } = live.read();
  return { projects: [...projects], rest: { model, status: live.status() } };
};
/** The projects that were compared. They are deeply frozen, so two that were equal stay equal. */
const compared = new WeakMap<LiveProject, LiveProject>();
function assertSame(actual: Shown, expected: Shown): void {
  assert.deepEqual(actual.rest, expected.rest);
  assert.deepEqual(actual.projects.map(([id]) => id), expected.projects.map(([id]) => id));
  expected.projects.forEach(([, project], at) => {
    const other = actual.projects[at]![1];
    if (compared.get(project) === other) return;
    assert.deepEqual(other, project);
    compared.set(project, other);
  });
}
/** Two listeners on one feed. The first writes down what it hears and then empties its own map. The second often fails. */
function listen(live: Feed): Shown[] {
  const heard: Shown[] = [];
  live.subscribe((model, change) => {
    const { projects, ...rest } = model;
    heard.push({ projects: [...projects], rest: { rest, change } });
    (model.projects as Map<string, unknown>).clear();
  });
  live.subscribe((model, change) => {
    heard.push({ projects: [...model.projects], rest: null });
    if (change.removed.length > 0) live.rollback({ slot: 0 });
  });
  return heard;
}

test("random sequences give the models, notices, counts, results and errors of a full scan", () => {
  const met = { expired: 0, limited: 0, rolledBack: 0, finalizedAbove: 0, superseded: 0, contradictory: 0, forgotten: 0, left: 0, returned: 0, refused: 0, listeners: 0 };
  fc.assert(fc.property(LIMITS, fc.array(STEP, { minLength: 20, maxLength: 70 }), (limits, steps) => {
    let clock = NOW;
    const scanning = new ScanningFeed(limits, () => clock), indexed = new LiveProjectionFeed({ network: "devnet", now: () => clock, limits });
    const expected = listen(scanning), actual = listen(indexed);
    const gone = new Set<string>();
    steps.forEach((step, place) => {
      clock = NOW + (place * 7) % 11; // A clock can go back.
      const before = scanning.status().counts.expired, tokens = [...scanning.read().projects.keys()];
      const result = outcome(scanning, step, place);
      assert.deepEqual(outcome(indexed, step, place), result);
      assertSame(shown(indexed), shown(scanning));
      const now = scanning.read().projects;
      for (const id of tokens) if (!now.has(id)) { met.left++; gone.add(id); }
      for (const id of now.keys()) if (gone.delete(id)) met.returned++;
      if (typeof result === "string") met.refused++;
      else if (typeof result === "object" && (result as { finalizedAboveSlot: number }).finalizedAboveSlot > 0) met.finalizedAbove++;
      if (step.kind === "trades" && step.commitment === "confirmed" && scanning.status().counts.expired > before + step.trades.length) met.limited++;
    });
    assert.equal(actual.length, expected.length);
    expected.forEach((notice, at) => assertSame(actual[at]!, notice));
    const { counts } = scanning.status();
    for (const name of ["expired", "rolledBack", "superseded", "contradictory", "forgotten"] as const) met[name] += counts[name];
    met.listeners += counts.subscriberFailures;
  }), { seed: 20270102, numRuns: 100 });
  for (const [name, times] of Object.entries(met)) assert.ok(times >= 20, "the runs must cover enough of: " + name + ", not " + times);
});

test("a rollback ends one copy of a transaction and keeps the one in a lower slot", () => {
  const live = feed();
  const [twice, other, mint, next] = [SIGNATURES[0]!, SIGNATURES[1]!, MINTS[0]!, MINTS[1]!];
  live.observe(seenAs("confirmed", { signature: twice, slot: 100, mint }, { signature: twice, slot: 105, mint: next }, { signature: other, slot: 105, mint }));
  assert.deepEqual([...live.read().projects.keys()].sort(), [idOf(mint), idOf(next)].sort());
  assert.deepEqual(live.rollback({ slot: 105 }), { removed: 0, finalizedAboveSlot: 0 }, "the slot of the notice stays valid");
  assert.deepEqual(live.rollback({ slot: 102 }), { removed: 2, finalizedAboveSlot: 0 });
  assert.deepEqual([...live.read().projects.keys()], [idOf(mint)]);
  assert.equal(live.status().unfinalizedTransactions, 1);
  assert.deepEqual(live.read().streamCoverage[0]!.window, { from: 100, to: 100 });
  // The kept copy is still in its own slot, and the ended one is in none.
  assert.deepEqual(live.rollback({ slot: 102 }), { removed: 0, finalizedAboveSlot: 0 });
  assert.deepEqual(live.rollback({ slot: 99 }), { removed: 1, finalizedAboveSlot: 0 });
  assert.deepEqual([live.read().projects.size, live.read().streamCoverage[0]!.window], [0, null]);
});

test("maxTransactions counts the copies and not the signatures", () => {
  const live = feed({ maxTransactions: 10 });
  const copies = [0, 1, 2, 3, 4, 0, 1, 2, 3, 4, 5].map((tx, n): Trade => ({ signature: SIGNATURES[tx]!, slot: 100 + n, mint: MINTS[0]! }));
  for (const copy of copies.slice(0, 10)) live.observe(seenAs("confirmed", copy));
  live.observe(seenAs("confirmed", copies[9]!)); // A repeat is the same copy.
  assert.deepEqual([live.status().unfinalizedTransactions, live.status().counts.expired], [5, 0], "ten copies are within the limit");
  live.observe(seenAs("confirmed", copies[10]!));
  // Nine copies stay: the two in the oldest slots went, and each of the six signatures still has one.
  assert.deepEqual([live.status().unfinalizedTransactions, live.status().counts.expired], [6, 2]);
  assert.deepEqual(live.read().streamCoverage[0]!.window, { from: 102, to: 110 });
  live.observe(seenAs("confirmed", copies[1]!));
  assert.equal(live.status().counts.expired, 3, "what the limit ended does not come back");
});

test("a limit ends whole slots, so it can leave fewer copies than it must", () => {
  const live = feed({ maxTransactions: 10 });
  const at = (slot: number, ...txs: readonly number[]) => live.observe(seenAs("confirmed", ...txs.map(tx => ({ signature: SIGNATURES[tx]!, slot, mint: MINTS[0]! }))));
  at(100, 0);
  at(101, 1, 2, 3, 4);
  at(102, 5, 6, 7, 8, 9);
  assert.equal(live.status().unfinalizedTransactions, 10);
  at(103, 10);
  assert.deepEqual([live.status().unfinalizedTransactions, live.status().counts.expired], [6, 5]);
});

test("a rollback below finalized transactions tells how many contradict it", () => {
  const live = feed({ maxUnfinalizedSlots: 20 });
  for (const [tx, slot] of [[0, 100], [1, 103], [2, 103], [3, 110]] as const) live.observe(seenAs("finalized", { signature: SIGNATURES[tx]!, slot, mint: MINTS[tx]! }));
  live.observe(seenAs("finalized", { signature: SIGNATURES[1]!, slot: 103, mint: MINTS[1]! })); // A repeat is not a second one.
  live.observe(seenAs("confirmed", { signature: SIGNATURES[4]!, slot: 104, mint: MINTS[4]! }));
  for (const [slot, finalizedAboveSlot] of [[110, 0], [109, 1], [103, 1], [102, 3], [99, 4], [0, 4]] as const) {
    assert.deepEqual(live.rollback({ slot }), { removed: slot === 103 ? 1 : 0, finalizedAboveSlot }, "down to slot " + slot);
  }
  assert.equal(live.read().projects.size, 4, "finality wins");
  // Forty slots later the two oldest slots are forgotten. Their trades stay.
  live.finalizedThrough(143);
  assert.deepEqual(live.rollback({ slot: 0 }), { removed: 0, finalizedAboveSlot: 1 });
  assert.equal(live.read().projects.size, 4);
});

test("tokens stay in order after one leaves and comes back, and each listener has its own map", () => {
  const live = feed();
  const sorted = MINTS.map(idOf).sort(), middle = MINTS.find(mint => idOf(mint) === sorted[4])!;
  const order = () => [...live.read().projects.keys()];
  const heard: (readonly string[])[] = [[], []], maps = new Set<unknown>();
  for (const own of [0, 1]) {
    live.subscribe(model => {
      heard[own] = [...model.projects.keys()];
      maps.add(model.projects);
      (model.projects as Map<string, unknown>).clear();
    });
  }
  MINTS.forEach((mint, n) => live.observe(seenAs("confirmed", { signature: SIGNATURES[n]!, slot: mint === middle ? 200 : 100 + n, mint })));
  assert.deepEqual(order(), sorted);
  live.rollback({ slot: 199 });
  assert.deepEqual(order(), sorted.filter(id => id !== idOf(middle)));
  live.observe(seenAs("finalized", { signature: SIGNATURES[20]!, slot: 120, mint: middle }));
  assert.deepEqual(order(), sorted);
  assert.deepEqual(heard, [sorted, sorted], "the first listener cannot empty the map of the second");
  assert.equal(maps.size, 2 * (1 + MINTS.length + 2));
  live.rollback({ slot: 0 });
  assert.deepEqual(order(), [idOf(middle)], "only the finalized one is left");
});

test("a refused observation changes nothing, and old slots can be replayed", () => {
  const live = feed({ maxTransactions: 4, maxUnfinalizedSlots: 30 });
  for (const [tx, slot] of [[0, 100], [1, 105]] as const) live.observe(seenAs("confirmed", { signature: SIGNATURES[tx]!, slot, mint: MINTS[tx]! }));
  const before = shown(live);
  for (let which = 0; which < 7; which++) assert.throws(() => refuse(live, which, 101));
  assert.deepEqual(shown(live), before);

  // Stored trades come after the live ones and lie before, between and behind them.
  for (const [tx, slot] of [[2, 90], [3, 102]] as const) live.replay(seenAs("confirmed", { signature: SIGNATURES[tx]!, slot, mint: MINTS[tx]! }));
  assert.deepEqual(live.read().streamCoverage[0]!.window, { from: 90, to: 105 });
  live.replay(seenAs("confirmed", { signature: SIGNATURES[4]!, slot: 107, mint: MINTS[4]! }));
  assert.deepEqual(live.read().streamCoverage[0]!.window, { from: 102, to: 107 }, "the limit ends the oldest slots, not the oldest deliveries");
  assert.equal(live.status().counts.expired, 2);
  live.replay(seenAs("finalized", { signature: SIGNATURES[5]!, slot: 95, mint: MINTS[5]! }));
  assert.deepEqual(live.read().streamCoverage.map(({ window }) => window), [{ from: 95, to: 107 }, { from: 95, to: 95 }]);
  live.finalizedThrough(134);
  assert.deepEqual(live.rollback({ slot: 94 }), { removed: 2, finalizedAboveSlot: 1 });
  assert.deepEqual([...live.read().projects.keys()], [idOf(MINTS[5]!)]);
});

// ---- The cost of one trade ----

const TOKENS = Array.from({ length: 1_000 }, (_, n) => address("token " + n));
const SOME_SIGNATURE = signature("numbered");
let numbered = 0;
/** A transaction that no other call has made. Its signature ends in a counter. That is faster than a hash and just as valid. */
const fresh = (slot: number, mint: string): Trade =>
  ({ signature: SOME_SIGNATURE.slice(0, -7) + String(1_111_111 + numbered++).replaceAll("0", "A"), slot, mint });
/** A feed with this many earlier transactions of 1,000 tokens in 99 slots, and with one listener. */
function filled(count: number, commitment: Commitment): LiveProjectionFeed {
  const live = feed();
  live.observe(seenAs(commitment, ...Array.from({ length: count }, (_, n) => fresh(1_000 + Math.floor(n * 99 / count), TOKENS[n % TOKENS.length]!))));
  assert.equal(live.read().projects.size, TOKENS.length);
  live.subscribe(() => {});
  return live;
}
/** Milliseconds of one call. Another process can only add to the time on the clock, and another thread only to the CPU time. So
 * the smaller one is nearer to the work of the call, and still never below it. */
function cost(call: () => void): number {
  const cpu = process.cpuUsage(), start = process.hrtime.bigint();
  call();
  const clock = Number(process.hrtime.bigint() - start) / 1e6, { user, system } = process.cpuUsage(cpu);
  return Math.min(clock, (user + system) / 1e3);
}
const quantile = (costs: readonly number[], part: number): number => [...costs].sort((a, b) => a - b)[Math.ceil(costs.length * part) - 1]!;

test("a trade costs about the same with 1,200 and with 19,800 remembered transactions", t => {
  for (const commitment of ["confirmed", "finalized"] as const) {
    const few = { live: filled(1_200, commitment), costs: [] as number[] }, many = { live: filled(19_800, commitment), costs: [] as number[] };
    for (let n = 0; n < 190; n++) {
      // In turns, so a slow moment of the machine hits both.
      for (const { live, costs } of n % 2 === 0 ? [few, many] : [many, few]) {
        const observation = seenAs(commitment, fresh(1_100 + Math.floor(n / 50), TOKENS[(n * 7) % TOKENS.length]!));
        const spent = cost(() => live.observe(observation));
        if (n >= 40) costs.push(spent);
      }
    }
    assert.equal(many.live.status().counts.expired, 0, "the limit must not have cut the remembered transactions");
    const [small, large] = [few, many].map(({ costs }) => quantile(costs, 0.5)) as [number, number];
    t.diagnostic(`${commitment}: median ${small.toFixed(3)} ms with 1,200 and ${large.toFixed(3)} ms with 19,800, ratio ${(large / small).toFixed(2)}`);
    assert.ok(large <= 3.5 * small, `${commitment}: ${large} ms is more than 3.5 times ${small} ms`);
  }
});

test("with 1,000 tokens and 20,000 earlier trades, 99 of 100 trades take less than 10 ms", t => {
  const live = filled(LIVE_PROJECTION_LIMITS.maxTransactions, "finalized");
  const rounds: number[] = [];
  let slot = 1_100;
  // Something else on the machine can slow down one round. Work that the feed really does would slow down all three.
  while (rounds.length < 3 && !(Math.min(...rounds) < 10)) {
    const costs: number[] = [];
    for (let n = 0; n < 340; n++) {
      if (n % 50 === 0) slot++;
      const trade = fresh(slot, TOKENS[(n * 7) % TOKENS.length]!);
      for (const commitment of ["confirmed", "finalized"] as const) {
        const observation = seenAs(commitment, trade), spent = cost(() => live.observe(observation));
        if (n >= 40) costs.push(spent);
      }
    }
    rounds.push(quantile(costs, 0.99));
    t.diagnostic(`median ${quantile(costs, 0.5).toFixed(3)} ms, p99 ${quantile(costs, 0.99).toFixed(3)} ms`);
  }
  assert.ok(Math.min(...rounds) < 10, "p99 of each round in ms: " + rounds.join(", "));
});

/** How many items the loops and spreads over maps, sets and lists read during a call. Unlike a time, it is the same on every run. */
function itemsRead(call: () => void): number {
  const kinds = [new Map().values(), new Set().values(), [].values()].map(iterator => Object.getPrototypeOf(iterator) as { next: () => unknown });
  const originals = kinds.map(kind => kind.next);
  let items = 0;
  kinds.forEach((kind, at) => {
    const next = originals[at]!;
    kind.next = function (this: unknown) { items++; return next.call(this); };
  });
  try { call(); } finally { kinds.forEach((kind, at) => { kind.next = originals[at]!; }); }
  return items;
}

// This one comes last. It changes the iterators for a moment, and the engine is slower with them ever after.
test("a trade, a rollback and an expiry read only the transactions that they end", () => {
  const own = address("own token");
  const read = [300, 3_000].map(count => {
    const live = feed();
    for (const commitment of ["confirmed", "finalized"] as const) {
      live.observe(seenAs(commitment, { signature: signature("first " + commitment), slot: 900, mint: own },
        ...Array.from({ length: count }, (_, n) => fresh(1_000 + n % 40, TOKENS[n % 50]!))));
    }
    live.subscribe(() => {});
    const trade: Trade = { signature: signature("new"), slot: 1_050, mint: own }, lost = { ...trade, signature: signature("lost"), slot: 1_051 };
    const items = {
      confirmed: itemsRead(() => live.observe(seenAs("confirmed", trade))),
      finalized: itemsRead(() => live.observe(seenAs("finalized", trade))),
      forked: itemsRead(() => live.observe(seenAs("confirmed", lost))),
      rollback: itemsRead(() => assert.deepEqual(live.rollback({ slot: 1_049 }), { removed: 1, finalizedAboveSlot: 1 })),
      expiry: itemsRead(() => live.finalizedThrough(1_052)),
      read: itemsRead(() => live.read()),
    };
    assert.equal(live.status().counts.expired, 1, "only the first confirmed trade was too old");
    assert.equal(live.status().unfinalizedTransactions, count);
    return items;
  });
  assert.ok(read[0]!.confirmed > 0 && read[0]!.read > 50, "the count must see the loops of the feed");
  assert.deepEqual(read[1], read[0]);
});

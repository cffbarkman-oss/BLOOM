import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import fc from "fast-check";
import { PUMP_PROGRAM_ID } from "@bark/pumpfun";
import { PUMPSWAP_PROGRAM_ID } from "@bark/pumpswap";
import { encodeBase58 } from "@bark/solana";
import { compareEvents, eventId, type EventEnvelope } from "@bark/stream";
import {
  LIVE_PROJECTION_LIMITS, liveHolderFact, LiveProjectionFeed, liveTradeFromIndexer, readTransactionBalances, unknown, type Commitment,
  type LiveObservation, type LiveProject, type LiveProjectionChange, type LiveProjectionLimits, type LiveProjectTrack, type Observation,
} from "../src/index.js";
import {
  addChange, compareAge, joinCopies, joinTrades, transactionCopy, type LiveBalanceChange, type LiveTradeFact, type LiveTradeRecord,
  type LiveTradeView, type LiveTransactionCopy, type LiveTransactionReading,
} from "../src/projection-live-trade-pipeline.js";

/*
 * The lists of finalized trades that `LiveProjectionFeed` keeps in replay order. Synthetic and offline: every transaction is
 * hand-built, and addresses and signatures are hashes of a label, not chain data.
 */
const PUMP = PUMP_PROGRAM_ID.toString(), PUMP_SWAP = PUMPSWAP_PROGRAM_ID.toString();
const signature = (label: string | number): string => encodeBase58(createHash("sha512").update("signature " + label).digest());
const address = (label: string | number): string => encodeBase58(createHash("sha256").update("address " + label).digest());
const MINTS = [0, 1, 2].map(n => address("mint " + n)), ACCOUNTS = [0, 1].map(n => address("account " + n));
const MINT = MINTS[0]!, SIGNATURES = Array.from({ length: 48 }, (_, n) => signature(n));
const NOW = 1_900_000_000_000;
const blockTime = (slot: number): number => 1_800_000_000 + slot;
const idOf = (mint: string): string => "solana-devnet:" + mint;
const compareText = (a: string, b: string): number => a < b ? -1 : a > b ? 1 : 0;

interface Trade {
  readonly signature: string;
  readonly slot: number;
  readonly mint?: string;
  readonly index?: number;
  readonly program?: string;
  /** The block position. Absent when unknown. */
  readonly position?: number | undefined;
  readonly size?: bigint;
  /** What one token account holds after the trade. Absent: there is no reply, only the event. */
  readonly balance?: { readonly account: number; readonly after: number } | undefined;
}
function eventOf({ signature: named, slot, mint = MINT, index = 0, program = PUMP, position, size = 10n }: Trade): EventEnvelope {
  const source = program === PUMP ? "pumpfun" : "pumpswap";
  return { id: eventId(named, index, source, "trade"), kind: "trade", source, slot, index, blockTime: blockTime(slot), signature: named, mint,
    ...(position === undefined ? {} : { transactionIndex: position }), payload: { price: 0.5, baseSize: size, quoteSize: 5n, side: "buy" } };
}
/** The `getTransaction` reply of a trade. */
function replyOf({ signature: named, slot, mint = MINT, balance }: Trade) {
  const row = (amount: number) => [{ accountIndex: 0, mint, uiTokenAmount: { amount: String(amount), decimals: 6 } }];
  return { signature: named, slot, blockTime: blockTime(slot),
    transaction: { message: { accountKeys: balance ? [ACCOUNTS[balance.account]] : [] }, signatures: [named] },
    meta: { err: null, preTokenBalances: balance ? row(0) : [], postTokenBalances: balance ? row(balance.after) : [] } };
}
const seenAs = (commitment: Commitment, ...trades: readonly Trade[]): LiveObservation => ({ commitment, programId: trades[0]?.program ?? PUMP,
  events: trades.map(eventOf), transactions: trades.filter(trade => trade.balance).map(replyOf) });
const feed = (limits: Partial<LiveProjectionLimits> = {}): LiveProjectionFeed => new LiveProjectionFeed({ network: "devnet", now: () => NOW, limits });
const projectOf = (live: Pick<LiveProjectionFeed, "read">, mint = MINT): LiveProject => {
  const project = live.read().projects.get(idOf(mint));
  assert.ok(project, "the feed must show this token");
  return project;
};
function valueOf<T>(observation: Observation<T>): T {
  assert.equal(observation.status, "observed");
  return (observation as { value: T }).value;
}
const signaturesOf = (track: LiveProjectTrack): readonly string[] => valueOf(track.tradeHistory).map(trade => trade.value.signature);
/** A value as text, with the order of its keys and its lists. */
const written = (value: unknown): string => JSON.stringify(value, (_, part: unknown) => typeof part === "bigint" ? part + "n" : part);
function assertDeeplyFrozen(value: unknown, passed = new Set<unknown>()): void {
  if (typeof value !== "object" || value === null || passed.has(value)) return;
  passed.add(value);
  assert.ok(Object.isFrozen(value), "not frozen: " + written(value).slice(0, 80));
  for (const part of Object.values(value)) assertDeeplyFrozen(part, passed);
}

// ---- The reference keeps plain lists. Every change sorts all trades and builds every token again. ----

/** `seen`, `liveTradeView` and `liveTrack` as they were before the kept lists, so that no change to those can hide here. */
function seen<T>(from: LiveTradeRecord, value: T, coverage: "observed" | "partial" | "truncated" = "observed") {
  const { source, programId, slot, commitment, id } = from, observedAt = new Date(from.observedAt).toISOString();
  return { status: "observed" as const, value, coverage, source, programId, slot, commitment, observedAt, evidence: { id, source, observedAt } };
}
function viewOf(record: LiveTradeRecord): LiveTradeView {
  const { evidence, value: _, ...rest } = seen(record, null), reference = { ...rest, evidence, value: evidence };
  if (record.facts === null) {
    return { reference, fact: null, unavailable: { ...rest, evidence, status: "unavailable", coverage: "unknown",
      reason: record.problem === "disputed" ? "Observations of this trade contradict each other" : "Trade payload could not be read" } };
  }
  const fact = <T>(value: T | null): Observation<T> => value === null ? unknown(record.commitment) : seen(record, value);
  const { baseSize, quoteSize, quoteMint, quoteDecimals, price, side, trader, pool, layout } = record.facts;
  const shown: LiveTradeFact = {
    id: record.id, blockTime: record.blockTime, blockTimeSeconds: record.blockTime, signature: record.signature, eventIndex: record.index,
    ...(record.transactionIndex === undefined ? {} : { transactionIndex: record.transactionIndex }),
    baseSize, quoteSize: fact(quoteSize), price: fact(price), side: fact(side), pool: fact(pool), block0Fee: unknown(record.commitment),
    ...(quoteMint === null ? {} : { quoteMint }), ...(quoteDecimals === null ? {} : { quoteDecimals }),
    ...(trader === null ? {} : { trader }), ...(layout === null ? {} : { layout }),
  };
  return { reference, unavailable: null, fact: seen(record, shown) };
}
type Accounts = ReadonlyMap<string, readonly LiveBalanceChange[]>;
function trackOf(mint: string, commitment: Commitment, trades: readonly LiveTradeRecord[], maxTrades: number, dropped: boolean, accounts: Accounts): LiveProjectTrack {
  const nothing = unknown<never>(commitment);
  const unobserved: LiveProjectTrack = {
    tokenId: nothing, stage: nothing, curveProgramId: nothing, poolProgramId: nothing, lastObservedActivity: nothing,
    tradeHistory: nothing, holderSnapshot: nothing, evidenceReferences: [], unavailableEvents: [],
    poolId: nothing, poolLinks: [], poolState: nothing, curveId: nothing, curveState: nothing, launch: nothing,
    migrationObservations: [], migrationTime: nothing, swapState: nothing, createdAtSlot: nothing, taxExemptCreator: nothing,
    globalBlock0TaxBps: nothing, globalMinConfigurableCreatorFeeBps: nothing, risk: nothing,
  };
  const kept = [...trades].sort(compareAge).slice(-maxTrades).sort(compareEvents), newest = kept[kept.length - 1];
  if (newest === undefined) return unobserved;
  const views = kept.map(viewOf), readable = kept.filter(record => record.facts !== null), last = readable[readable.length - 1];
  const programOf = (program: string): Observation<string> => {
    const record = readable.filter(({ programId }) => programId === program).pop();
    return record === undefined ? nothing : seen(record, record.programId);
  };
  const truncated = dropped || trades.length > kept.length;
  return {
    ...unobserved,
    tokenId: seen(newest, { chain: "solana-devnet", address: mint }),
    stage: last?.programId === PUMP ? seen(last, "curve-trading") : nothing,
    curveProgramId: programOf(PUMP), poolProgramId: programOf(PUMP_SWAP),
    lastObservedActivity: last === undefined ? nothing : seen(last, new Date(last.blockTime * 1000).toISOString(), "partial"),
    tradeHistory: last === undefined ? nothing : { ...seen(last, views.flatMap(view => view.fact ?? []), truncated ? "truncated" : "partial"), commitment },
    holderSnapshot: liveHolderFact([...accounts.values()], { commitment, truncated: false, unreadTrades: kept.filter(record => !record.balancesRead).length }),
    evidenceReferences: views.map(view => view.reference), unavailableEvents: views.flatMap(view => view.unavailable ?? []),
  };
}

type Feed = Pick<LiveProjectionFeed, "observe" | "replay" | "finalizedThrough" | "rollback" | "read" | "status" | "subscribe">;
type Sighting = Pick<LiveTradeRecord, "id" | "mint" | "signature" | "slot" | "observedAt">;
const mintsOf = (copy: LiveTransactionCopy): readonly string[] => [...new Set(copy.trades.map(trade => trade.mint))];
/** The feed without limits on transactions, tokens and accounts, without gaps, and with one token for each event id. The reference in
 * `live-projection-work.synthetic.test.ts` covers all of those. */
class RecomputingFeed {
  private trades: LiveTradeRecord[] = [];
  private copies: LiveTransactionCopy[] = [];
  private sightings: Sighting[] = [];
  private readonly accounts = new Map<string, Map<string, readonly LiveBalanceChange[]>>();
  private readonly finals = new Map<string, number>();
  private readonly dropped = new Set<string>();
  private readonly touched = new Set<string>();
  private projects = new Map<string, LiveProject>();
  private window: { from: number; to: number } | null = null;
  private finalizedSlot = -1;
  private horizon = -1;
  private revision = 0;
  private stale = false;
  readonly notices: LiveProjectionChange[] = [];
  readonly counts = { transactions: 0, repeated: 0, superseded: 0, expired: 0, rolledBack: 0, contradictory: 0, forgotten: 0, incomplete: 0,
    subscriberFailures: 0, refused: { "invalid-event": 0, "unsupported-kind": 0, "venue-source-mismatch": 0, "failed-transaction": 0 } };
  /** How often the cases came up that this file is about. */
  readonly met = { moved: 0, backdated: 0, limited: 0, tooOld: 0, unlikeReplayOrder: 0 };

  constructor(private readonly maxTrades: number, private readonly maxUnfinalizedSlots: number, private readonly now: () => number) {}

  observe(observation: LiveObservation): void { this.take(observation, false); }
  replay(observation: LiveObservation): void { this.take(observation, true); }
  finalizedThrough(slot: number): void {
    if (!Number.isSafeInteger(slot) || slot < 0) throw new RangeError("Finalized slot must be a nonnegative safe integer");
    this.advance(slot);
    this.publish();
  }
  rollback({ slot }: { readonly slot: number }) {
    if (!Number.isSafeInteger(slot) || slot < 0) throw new RangeError("Rollback slot must be a nonnegative safe integer");
    const removed = this.forget(copy => copy.slot > slot);
    this.counts.rolledBack += removed;
    this.publish();
    return { removed, finalizedAboveSlot: [...this.finals.values()].filter(at => at > slot).length };
  }
  shown(): Shown {
    const slots = [...this.copies.map(copy => copy.slot), ...this.window ? [this.window.from, this.window.to] : []];
    const coverage = { chain: "solana-devnet", coverage: "partial", gaps: [], missingTransactions: 0 };
    const finalizedSlot = this.finalizedSlot < 0 ? null : this.finalizedSlot, { revision, projects, counts } = this;
    return { projects: [...projects.values()],
      model: { synthetic: false, network: "devnet", chain: "solana-devnet", revision, finalizedSlot, streamCoverage: [
        { ...coverage, commitment: "confirmed", window: slots.length === 0 ? null : { from: Math.min(...slots), to: Math.max(...slots) } },
        { ...coverage, commitment: "finalized", window: this.window }] },
      status: { network: "devnet", revision, finalizedSlot, tokens: projects.size,
        unfinalizedTransactions: new Set(this.copies.map(copy => copy.signature)).size, counts } };
  }

  private take({ programId, commitment, events, transactions = [] }: LiveObservation, replayed: boolean): void {
    if (!Array.isArray(events)) throw new TypeError("Live events must be an array");
    if (commitment !== "confirmed" && commitment !== "finalized") throw new RangeError("Live observations need an explicit commitment");
    if (programId !== PUMP && programId !== PUMP_SWAP) throw new Error("Unknown or disabled live program");
    const replies = new Map<string, LiveTransactionReading>();
    for (const transaction of transactions) {
      const reading = readTransactionBalances(transaction);
      if (reading) replies.set(reading.signature, reading);
    }
    const binding = { programId, sources: [programId === PUMP ? "pumpfun" : "pumpswap"] as const, commitment, observedAt: replayed ? 0 : this.now() };
    const found = (events as readonly EventEnvelope[]).map(event => liveTradeFromIndexer(event, binding)), copies = new Map<string, LiveTransactionCopy>();
    for (const trade of found) {
      if (typeof trade === "string") { this.counts.refused[trade]++; continue; }
      const key = trade.signature + " " + trade.slot, previous = copies.get(key);
      const copy = transactionCopy(replayed ? { ...trade, observedAt: trade.blockTime * 1000 } : trade, replies.get(trade.signature));
      copies.set(key, previous ? joinCopies(previous, copy) : copy);
    }
    for (const copy of copies.values()) {
      this.counts.transactions++;
      if (!(commitment === "finalized" ? this.settle(copy) : this.confirm(copy))) this.counts.repeated++;
    }
    if (commitment === "finalized") {
      for (const { signature: named, slot } of replies.values()) {
        this.deliver(named, slot);
        this.forget(copy => copy.signature === named);
      }
      this.advance(Math.max(-1, ...[...copies.values()].map(copy => copy.slot)));
    }
    this.publish();
  }
  private confirm(copy: LiveTransactionCopy): boolean {
    if (this.finals.has(copy.signature) || copy.trades.some(trade => this.trades.some(other => other.id === trade.id && other.mint === trade.mint))) {
      this.counts.superseded++;
      const before = this.before(copy);
      this.remember(copy);
      return this.backdate(copy, before);
    }
    if (copy.slot <= this.horizon) { this.counts.expired++; return false; }
    const previous = this.copies.find(other => other.signature === copy.signature && other.slot === copy.slot);
    const combined = previous ? joinCopies(previous, copy) : copy;
    if (combined === previous) return false;
    this.touch([combined, ...this.copies.filter(other => other.signature === copy.signature)]);
    this.copies = [...this.copies.filter(other => other !== previous), this.dated(combined, [])];
    return true;
  }
  private settle(delivered: LiveTransactionCopy): boolean {
    const slot = this.finals.get(delivered.signature);
    if (slot !== undefined && slot !== delivered.slot) { this.counts.contradictory++; return false; }
    this.deliver(delivered.signature, delivered.slot);
    const before = this.before(delivered), backdated = this.backdate(delivered, before), copy = this.dated(delivered, before);
    const window = { from: Math.min(this.window?.from ?? copy.slot, copy.slot), to: Math.max(this.window?.to ?? copy.slot, copy.slot) };
    if (written(window) !== written(this.window)) { this.window = window; this.stale = true; }
    let changed = this.forget(other => other.signature === copy.signature) > 0 || backdated;
    const update = (mint: string) => { this.touched.add(mint); changed = true; };
    for (const trade of copy.trades) if (this.addTrade(trade)) update(trade.mint);
    for (const change of copy.changes ?? []) {
      const accounts = this.accounts.get(change.mint) ?? new Map<string, readonly LiveBalanceChange[]>();
      const history = accounts.get(change.address), next = addChange(history ?? [], change);
      this.accounts.set(change.mint, accounts.set(change.address, next));
      if (next !== history) update(change.mint);
    }
    return changed;
  }
  private addTrade(trade: LiveTradeRecord): boolean {
    const held = this.trades.filter(other => other.mint === trade.mint), previous = held.find(other => other.id === trade.id);
    if (previous) {
      const joined = joinTrades(previous, trade), others = held.filter(other => other !== previous);
      if (others.some(other => compareEvents(other, previous) < 0 !== compareEvents(other, joined) < 0)) this.met.moved++;
      this.trades = this.trades.map(other => other === previous ? joined : other);
      return joined !== previous;
    }
    if (held.length >= this.maxTrades) {
      const oldest = [...held].sort(compareAge)[0]!, first = !this.dropped.has(trade.mint);
      this.dropped.add(trade.mint);
      if (compareAge(trade, oldest) < 0) { this.met.tooOld++; return first; }
      this.met.limited++;
      if ([...held].sort(compareEvents)[0] !== oldest) this.met.unlikeReplayOrder++;
      this.trades = this.trades.filter(other => other !== oldest);
    }
    this.trades = [...this.trades, trade];
    return true;
  }
  /** Every trade and balance is as old as the first sighting of it. */
  private dated(copy: LiveTransactionCopy, before: readonly Sighting[]): LiveTransactionCopy {
    const first = (at: number, sightings: readonly Sighting[]) => Math.min(at, ...sightings.map(({ observedAt }) => observedAt));
    const trades = copy.trades.map(trade => ({ ...trade, observedAt: first(trade.observedAt, before.filter(other => other.id === trade.id)) }));
    return { ...copy, trades, changes: copy.changes && copy.changes.map(change =>
      ({ ...change, observedAt: first(change.observedAt, [...trades, ...before].filter(other => other.mint === change.mint)) })) };
  }
  private before(copy: LiveTransactionCopy): readonly Sighting[] {
    return [...this.trades.filter(trade => trade.signature === copy.signature && trade.slot === copy.slot && mintsOf(copy).includes(trade.mint)),
      ...this.sightings.filter(sighting => sighting.signature === copy.signature)];
  }
  private remember(copy: LiveTransactionCopy): void {
    if (this.finals.get(copy.signature) === copy.slot) this.sightings = [...this.sightings, ...copy.trades];
  }
  private backdate({ signature: named, slot, trades }: LiveTransactionCopy, before: readonly Sighting[]): boolean {
    let changed = false;
    for (const { id, mint, observedAt } of trades) {
      if (!before.some(other => other.mint === mint && other.observedAt > observedAt)) continue;
      const isLate = (record: LiveTradeRecord | LiveBalanceChange) => record.signature === named && record.slot === slot && record.observedAt > observedAt;
      const late = this.trades.filter(trade => trade.id === id && trade.mint === mint && isLate(trade)), accounts = this.accounts.get(mint) ?? new Map();
      const changes = [...accounts.values()].flat().filter(isLate);
      if (late.length + changes.length === 0) continue;
      this.trades = this.trades.map(trade => late.includes(trade) ? { ...trade, observedAt } : trade);
      for (const [at, history] of accounts) accounts.set(at, history.map((change: LiveBalanceChange) => isLate(change) ? { ...change, observedAt } : change));
      this.met.backdated += late.length;
      this.touched.add(mint);
      changed = true;
    }
    return changed;
  }
  private deliver(named: string, slot: number): void {
    if (!this.finals.has(named)) this.finals.set(named, slot);
    for (const copy of this.copies) if (copy.signature === named) this.remember(copy);
  }
  private forget(matches: (copy: LiveTransactionCopy) => boolean): number {
    const gone = this.copies.filter(matches), names = new Set(gone.map(copy => copy.signature));
    if (gone.length > 0) this.touch(this.copies.filter(copy => names.has(copy.signature)));
    this.copies = this.copies.filter(copy => !matches(copy));
    return gone.length;
  }
  private touch(copies: readonly LiveTransactionCopy[]): void {
    for (const mint of copies.flatMap(mintsOf)) this.touched.add(mint);
    this.stale = true;
  }
  private advance(slot: number): void {
    if (slot <= this.finalizedSlot) return;
    this.finalizedSlot = slot;
    this.stale = true;
    this.horizon = Math.max(this.horizon, slot - this.maxUnfinalizedSlots);
    this.counts.expired += this.forget(copy => copy.slot <= this.horizon);
    for (const [named, at] of [...this.finals]) if (at <= this.horizon - this.maxUnfinalizedSlots) this.finals.delete(named);
    this.sightings = this.sightings.filter(sighting => this.finals.has(sighting.signature));
  }
  private projectOf(mint: string): LiveProject | null {
    const finalized = this.trades.filter(trade => trade.mint === mint), accounts = new Map(this.accounts.get(mint));
    const overlay = this.copies.filter(copy => !this.copies.some(other => other.signature === copy.signature && other.slot > copy.slot));
    const confirmed = [...finalized, ...overlay.flatMap(copy => copy.trades).filter(trade => trade.mint === mint)];
    if (confirmed.length === 0) return null;
    const settled = new Map(accounts);
    for (const change of overlay.flatMap(copy => copy.changes ?? [])) {
      if (change.mint === mint) accounts.set(change.address, addChange(accounts.get(change.address) ?? [], change));
    }
    return { synthetic: false, id: idOf(mint), network: "devnet",
      confirmed: trackOf(mint, "confirmed", confirmed, this.maxTrades, this.dropped.has(mint), accounts),
      finalized: trackOf(mint, "finalized", finalized, this.maxTrades, this.dropped.has(mint), settled) };
  }
  private publish(): void {
    const before = this.projects, touched = [...this.touched].sort(compareText).map(idOf);
    this.projects = new Map([...MINTS].sort(compareText).flatMap(mint => {
      const project = this.projectOf(mint);
      return project ? [[project.id, project] as const] : [];
    }));
    const changed = touched.filter(id => this.projects.has(id)), removed = touched.filter(id => before.has(id) && !this.projects.has(id));
    this.touched.clear();
    if (changed.length + removed.length === 0 && !this.stale) return;
    this.stale = false;
    this.revision++;
    this.notices.push({ changed, removed });
  }
}

interface Shown { readonly projects: readonly LiveProject[]; readonly model: unknown; readonly status: unknown }
const shownBy = (live: LiveProjectionFeed): Shown => {
  const { projects, ...model } = live.read();
  return { projects: [...projects.values()], model, status: live.status() };
};

// ---- Random steps ----

/** Three transactions have the same slot, and a run moves on from one to the next. Sometimes one of them lands in another slot too. */
const homeOf = (tx: number): number => 5 + Math.floor(tx / 3);
const TRADE = fc.record({ tx: fc.nat(8), at: fc.constantFrom(0, 0, 0, 0, 0, -1, 2), index: fc.nat(2),
  // The block position of a transaction is often unknown at first. Sometimes two observations contradict each other.
  position: fc.constantFrom("unknown" as const, "unknown" as const, "known" as const, "known" as const, "other" as const),
  size: fc.constantFrom(10n, 10n, 10n, 10n, 11n, 0n),
  balance: fc.option(fc.record({ account: fc.nat(ACCOUNTS.length - 1), after: fc.nat(3) }), { nil: undefined }) });
const TRADES = { how: fc.constantFrom("observe" as const, "observe" as const, "replay" as const),
  commitment: fc.constantFrom<Commitment>("confirmed", "finalized", "finalized"), program: fc.constantFrom(PUMP, PUMP, PUMP_SWAP) };
const STEP = fc.oneof(
  { weight: 14, arbitrary: fc.record({ kind: fc.constant("trades" as const), ...TRADES, trades: fc.array(TRADE, { minLength: 1, maxLength: 5 }) }) },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant("rollback" as const), at: fc.integer({ min: -5, max: 1 }) }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant("finalizedThrough" as const), at: fc.integer({ min: -5, max: 1 }) }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant("refused" as const), which: fc.nat(6) }) });
type Step = typeof STEP extends fc.Arbitrary<infer T> ? T : never;

/** Observations and notices that are not usable. Each one throws, except for the last two: those only count what they refuse. */
function refuse(live: Pick<Feed, "observe" | "replay" | "rollback" | "finalizedThrough">, which: number, slot: number): unknown {
  const good = seenAs("finalized", { signature: SIGNATURES[0]!, slot }), event = good.events[0]!;
  const bad: readonly (() => unknown)[] = [
    () => live.observe({ ...good, programId: MINT }), () => live.observe({ ...good, commitment: "processed" as never }),
    () => live.replay({ ...good, events: "events" as never }), () => live.rollback({ slot: -1 }), () => live.finalizedThrough(slot + 0.5),
    () => live.observe({ ...good, events: [{ ...event, id: eventId("short", 0, "pumpfun", "trade"), signature: "short" }] }),
    () => live.observe({ ...good, programId: PUMP_SWAP }),
  ];
  return bad[which]!();
}
/** One step on one feed: what it returned, or the error that it threw. */
function outcome(live: Parameters<typeof refuse>[0], step: Step, place: number): unknown {
  const first = Math.floor(place / 2), slotAt = (at: number): number => homeOf(first + 6) + at;
  try {
    if (step.kind === "rollback") return live.rollback({ slot: slotAt(step.at) });
    if (step.kind === "finalizedThrough") return live.finalizedThrough(slotAt(step.at));
    if (step.kind === "refused") return refuse(live, step.which, slotAt(0));
    // One reply per transaction, as one delivery has it.
    const answered = new Set<string>();
    return live[step.how](seenAs(step.commitment, ...step.trades.map(({ tx: next, at, index, position, size, balance }): Trade => {
      const tx = first + next, named = SIGNATURES[tx]!, isFirst = !answered.has(named);
      if (balance) answered.add(named);
      return { signature: named, slot: homeOf(tx) + at, index, mint: MINTS[[0, 0, 0, 1, 2][(tx + index) % 5]!]!, program: step.program, size, balance: isFirst ? balance : undefined,
        position: position === "unknown" ? undefined : position === "known" ? tx % 5 : 5 + tx % 2 };
    })));
  } catch (error) {
    assert.ok(error instanceof Error);
    return error.name + ": " + error.message;
  }
}

test("random steps give the models, notices, counts and errors of a full recompute", () => {
  const met = { moved: 0, backdated: 0, limited: 0, tooOld: 0, unlikeReplayOrder: 0, rolledBack: 0, expired: 0, superseded: 0, contradictory: 0, errors: 0,
    unavailable: 0, removed: 0, shared: 0, overlaid: 0 };
  fc.assert(fc.property(fc.integer({ min: 1, max: 7 }), fc.integer({ min: 3, max: 9 }), fc.array(STEP, { minLength: 20, maxLength: 60 }),
    (maxTradesPerToken, maxUnfinalizedSlots, steps) => {
      let clock = NOW;
      const reference = new RecomputingFeed(maxTradesPerToken, maxUnfinalizedSlots, () => clock);
      const live = new LiveProjectionFeed({ network: "devnet", now: () => clock, limits: { maxTradesPerToken, maxUnfinalizedSlots } });
      const notices: LiveProjectionChange[] = [], handedOut = new Map<LiveProject, string>();
      live.subscribe((_, change) => { notices.push(change); });
      steps.forEach((step, place) => {
        clock = NOW + (place * 7) % 11; // A clock can go back.
        const result = outcome(reference, step, place);
        assert.deepEqual(outcome(live, step, place), result);
        const expected = reference.shown(), actual = shownBy(live);
        assert.deepEqual(actual.model, expected.model);
        assert.deepEqual(actual.status, expected.status);
        // As text, the order of the keys and lists counts too.
        if (written(actual.projects) !== written(expected.projects)) {
          assert.deepEqual(actual.projects, expected.projects);
          assert.fail("only the order of the keys differs");
        }
        for (const project of actual.projects) {
          if (handedOut.has(project)) continue;
          assertDeeplyFrozen(project);
          handedOut.set(project, written(project));
          met.unavailable += project.finalized.unavailableEvents.length;
          if (project.confirmed.evidenceReferences === project.finalized.evidenceReferences) met.shared++;
          else if (project.finalized.evidenceReferences.length > 0) met.overlaid++;
        }
        if (typeof result === "string") met.errors++;
      });
      for (const [project, before] of handedOut) assert.equal(written(project), before, "a model that was handed out never changes");
      assert.deepEqual(notices.slice(1), reference.notices);
      for (const name of ["rolledBack", "expired", "superseded", "contradictory"] as const) met[name] += reference.counts[name];
      for (const name of ["moved", "backdated", "limited", "tooOld", "unlikeReplayOrder"] as const) met[name] += reference.met[name];
      met.removed += reference.notices.reduce((sum, { removed }) => sum + removed.length, 0);
    }), { seed: 20270102, numRuns: 100 });
  for (const [name, times] of Object.entries(met)) assert.ok(times >= 20, "the runs must cover enough of: " + name + ", not " + times);
});

// ---- Single cases ----

/** Transactions of one token in rising slots. */
const row = (count: number, from: number, label: string): readonly Trade[] =>
  Array.from({ length: count }, (_, n) => ({ signature: signature(label + " " + n), slot: from + n }));

test("trades that arrive in any order stand in replay order", () => {
  const trades: readonly Trade[] = [{ signature: SIGNATURES[0]!, slot: 100, position: 4 }, { signature: SIGNATURES[1]!, slot: 100, position: 9 },
    { signature: SIGNATURES[2]!, slot: 100 }, { signature: SIGNATURES[3]!, slot: 101, position: 0, index: 0 },
    { signature: SIGNATURES[3]!, slot: 101, position: 0, index: 1 }, { signature: SIGNATURES[4]!, slot: 102 }];
  const expected = trades.map(trade => [trade.signature, trade.index ?? 0]);
  for (const order of [[0, 1, 2, 3, 4, 5], [5, 4, 3, 2, 1, 0], [3, 0, 5, 2, 4, 1]]) {
    const live = feed();
    for (const at of order) live.observe(seenAs("finalized", trades[at]!));
    const { confirmed, finalized } = projectOf(live);
    for (const track of [confirmed, finalized]) {
      assert.deepEqual(valueOf(track.tradeHistory).map(({ value }) => [value.signature, value.eventIndex]), expected);
    }
    assert.equal(confirmed.tradeHistory.status === "observed" && confirmed.tradeHistory.value, valueOf(finalized.tradeHistory), "both tracks share one list");
  }
});

test("a block position that becomes known later moves the trade", () => {
  const live = feed(), [first, second, third] = [SIGNATURES[0]!, SIGNATURES[1]!, SIGNATURES[2]!].sort(compareText) as [string, string, string];
  live.observe(seenAs("finalized", { signature: first, slot: 100 }, { signature: second, slot: 100 }, { signature: third, slot: 100, position: 5 }));
  assert.deepEqual(signaturesOf(projectOf(live).finalized), [third, first, second], "unknown positions come last");
  live.observe(seenAs("finalized", { signature: second, slot: 100, position: 2 }));
  assert.deepEqual(signaturesOf(projectOf(live).finalized), [second, third, first]);
  assert.deepEqual(signaturesOf(projectOf(live).confirmed), [second, third, first]);
  assert.equal(valueOf(projectOf(live).finalized.tradeHistory)[0]!.value.transactionIndex, 2);
});

test("a replay after the live copy takes the earlier time", () => {
  const live = feed(), trade: Trade = { signature: signature("live"), slot: 150, balance: { account: 0, after: 3 } };
  const timesOf = (track: LiveProjectTrack) => Object.fromEntries(valueOf(track.tradeHistory).map(({ value, observedAt }) => [value.signature, observedAt]));
  // Older and newer trades stand around it, two of them in the same slot.
  live.observe(seenAs("finalized", ...row(60, 120, "around"), { signature: signature("same slot"), slot: 150 }, trade));
  const before = projectOf(live), liveTime = new Date(NOW).toISOString(), stored = new Date(blockTime(150) * 1000).toISOString();
  assert.equal(timesOf(before.finalized)[trade.signature], liveTime);

  live.replay(seenAs("finalized", { ...trade, balance: undefined })); // A store has the event but not the balances.
  const after = projectOf(live), { revision } = live.read();
  for (const track of [after.confirmed, after.finalized]) {
    assert.deepEqual(timesOf(track), { ...timesOf(before.finalized), [trade.signature]: stored }, "only this trade gets another time");
    assert.deepEqual(signaturesOf(track), signaturesOf(before.finalized));
    assert.equal(track.evidenceReferences.find(({ evidence }) => evidence.id.startsWith(trade.signature))?.observedAt, stored);
    assert.equal(track.holderSnapshot.observedAt, stored, "its balances are not newer than the trade");
  }
  assert.equal(timesOf(before.finalized)[trade.signature], liveTime, "the earlier model keeps its time");

  live.replay(seenAs("finalized", trade));
  live.observe(seenAs("finalized", trade));
  live.observe(seenAs("confirmed", trade));
  assert.equal(projectOf(live), after, "a later sighting changes nothing");
  assert.equal(live.read().revision, revision);
});

test("the 201st trade drops the oldest, which need not be first in replay order", () => {
  const limit = LIVE_PROJECTION_LIMITS.maxTradesPerToken, [low, high] = [SIGNATURES[0]!, SIGNATURES[1]!].sort(compareText) as [string, string];
  const rest = row(limit - 2, 101, "rest"), live = feed();
  assert.equal(limit, 200);
  // Both are in the oldest slot. By age the signature decides, so `low` goes first. In the block it comes second.
  live.observe(seenAs("finalized", { signature: low, slot: 100, position: 7 }, { signature: high, slot: 100, position: 1 }, ...rest));
  const names = rest.map(trade => trade.signature), full = projectOf(live), next = signature("number 201");
  assert.deepEqual(signaturesOf(full.finalized), [high, low, ...names]);
  assert.equal(full.finalized.tradeHistory.coverage, "partial");

  live.observe(seenAs("confirmed", { signature: next, slot: 400 }));
  const overlaid = projectOf(live);
  assert.deepEqual(signaturesOf(overlaid.confirmed), [high, ...names, next]);
  assert.equal(overlaid.confirmed.tradeHistory.coverage, "truncated");
  assert.deepEqual([signaturesOf(overlaid.finalized), overlaid.finalized.tradeHistory.coverage], [[high, low, ...names], "partial"], "it is not finalized yet");

  live.observe(seenAs("finalized", { signature: next, slot: 400 }));
  for (const track of [projectOf(live).confirmed, projectOf(live).finalized]) {
    assert.deepEqual([signaturesOf(track), track.tradeHistory.coverage], [[high, ...names, next], "truncated"]);
    assert.equal(track.evidenceReferences.length, limit);
  }
  const { revision } = live.read();
  live.observe(seenAs("finalized", { signature: signature("too old"), slot: 99 }));
  assert.deepEqual(signaturesOf(projectOf(live).finalized), [high, ...names, next], "a trade that is older than all of them does not come in");
  assert.equal(live.read().revision, revision + 1, "only the window of the stream grew");
  assert.deepEqual(signaturesOf(full.finalized), [high, low, ...names]);
});

test("an old model stays as it was after 100 more trades", () => {
  const live = feed();
  live.observe(seenAs("finalized", ...row(200, 100, "first").map((trade, n) => ({ ...trade, balance: { account: n % 2, after: n } }))));
  live.observe(seenAs("confirmed", { signature: signature("pending"), slot: 300 }));
  const old = live.read(), before = written([...old.projects]);
  assertDeeplyFrozen(projectOf({ read: () => old }));
  for (const trade of row(100, 301, "more")) {
    live.observe(seenAs("confirmed", trade));
    live.observe(seenAs("finalized", trade));
  }
  assert.equal(written([...old.projects]), before);
  assertDeeplyFrozen(projectOf(live));
  const shown = signaturesOf(projectOf(live).finalized);
  assert.equal(shown.length, 200);
  assert.deepEqual(shown.slice(-100), row(100, 301, "more").map(trade => trade.signature));
  assert.throws(() => (valueOf(projectOf(live).finalized.tradeHistory) as unknown[]).push(null), TypeError);
});

test("a wrong program, chain or signature is refused and leaves the lists alone", () => {
  for (const network of ["mainnet", "mainnet-beta", "testnet", "solana-devnet", undefined]) {
    assert.throws(() => new LiveProjectionFeed({ network: network as never }), { name: "RangeError", message: "Live projection supports only devnet and localnet" });
  }
  const live = feed(), held = row(5, 100, "held"), good = seenAs("finalized", { signature: signature("next"), slot: 104 }), event = good.events[0]!;
  live.observe(seenAs("finalized", ...held));
  const before = projectOf(live), { revision } = live.read();
  assert.throws(() => live.observe({ ...good, programId: MINT }), { message: "Unknown or disabled live program" });
  assert.throws(() => live.observe({ ...good, events: [{ ...event, synthetic: true } as never] }), { message: "Synthetic event cannot enter a live read model" });

  const named = (bad: string): EventEnvelope => ({ ...event, signature: bad, id: eventId(bad, 0, "pumpfun", "trade") });
  const short = encodeBase58(new Uint8Array(63).fill(7)), long = encodeBase58(new Uint8Array(65).fill(7)), letters = "0".repeat(88);
  live.observe({ ...good, events: [named(short), named(long), named(letters), { ...event, id: "another id" }] });
  live.observe({ ...good, programId: PUMP_SWAP });
  const { refused } = live.status().counts;
  assert.deepEqual(refused, { "invalid-event": 4, "unsupported-kind": 0, "venue-source-mismatch": 1, "failed-transaction": 0 });
  assert.equal(projectOf(live), before);
  assert.equal(live.read().revision, revision);
  live.observe(good);
  assert.equal(signaturesOf(projectOf(live).finalized).length, 6, "the same event is taken when nothing is wrong with it");
});

// ---- The cost of one trade ----

test("a new trade sorts none of the held trades and formats none of their times again", () => {
  const live = feed();
  live.observe(seenAs("finalized", ...row(200, 100, "held")));
  const { sort } = Array.prototype, { toISOString } = Date.prototype;
  for (const commitment of ["confirmed", "finalized"] as const) {
    const observation = seenAs(commitment, { signature: signature("new"), slot: 290 });
    let longest = 0, times = 0;
    Array.prototype.sort = function (this: unknown[], ...how: []) { longest = Math.max(longest, this.length); return sort.apply(this, how); } as typeof sort;
    Date.prototype.toISOString = function () { times++; return toISOString.call(this); };
    try { live.observe(observation); } finally {
      Array.prototype.sort = sort;
      Date.prototype.toISOString = toISOString;
    }
    assert.equal(projectOf(live)[commitment].evidenceReferences.length, 200);
    assert.ok(longest > 0 && longest <= 2, commitment + ": it sorted a list of " + longest);
    assert.ok(times > 0 && times <= 3, commitment + ": the sighting of the new trade and the last activity of each track, not " + times);
  }
});

const SOME_SIGNATURE = signature("numbered");
let numbered = 0;
/** A transaction that no other call has made. Its signature ends in a counter. That is faster than a hash and just as valid. */
const fresh = (slot: number, mint: string): Trade =>
  ({ signature: SOME_SIGNATURE.slice(0, -7) + String(1_111_111 + numbered++).replaceAll("0", "A"), slot, mint });
/** Milliseconds of one call. Another process can only add to the time on the clock, and another thread only to the CPU time. */
function cost(call: () => void): number {
  const cpu = process.cpuUsage(), start = process.hrtime.bigint();
  call();
  const clock = Number(process.hrtime.bigint() - start) / 1e6, { user, system } = process.cpuUsage(cpu);
  return Math.min(clock, (user + system) / 1e3);
}
/** The slots and signatures of 200 trades, far from replay order. */
const SHUFFLED = Array.from({ length: 200 }, (_, n) => ({ slot: 1_000 + Math.floor(n * 77 % 200 / 2), signature: signature("shuffled " + n) }));
/** Work that is always the same and that the feed has no part in. Only a slower machine takes longer for it. The comparison is used
 * nowhere else: `compareEvents` gets slower once it has met the records of other tests, and then the budget would grow as well. */
const sortLists = (lists: number): void => {
  for (let n = 0; n < lists; n++) [...SHUFFLED].sort((a, b) => a.slot - b.slot || (a.signature < b.signature ? -1 : 1));
};
const median = (costs: readonly number[]): number => [...costs].sort((a, b) => a - b)[Math.floor(costs.length / 2)]!;

test("with 8,000 held trades, 100 trades take less than 8 ms and one takes less than 150 µs", t => {
  const tokens = Array.from({ length: 40 }, (_, n) => address("token " + n)), live = feed();
  live.observe(seenAs("finalized", ...Array.from({ length: 8_000 }, (_, n) => fresh(1_000 + Math.floor(n / 80), tokens[n % 40]!))));
  assert.equal(tokens.reduce((sum, mint) => sum + projectOf(live, mint).finalized.evidenceReferences.length, 0), 8_000);
  let slot = 1_100;
  // A busy or slow machine gets more time, but only as much as the sorts next to each call show that it needs. In sorts of the lists
  // of its tokens, 100 trades take 6 to 11 and one takes 5 to 9. Sorting all trades again for each change took at least 18 and 12.
  for (const { trades, calls, budget, lists, sorts } of [
    { trades: 100, calls: 25, budget: 8, lists: 40, sorts: 14 }, { trades: 1, calls: 300, budget: 0.15, lists: 1, sorts: 10 }]) {
    const rounds: string[] = [];
    let within = false;
    // The first round warms up. Something else on the machine can slow down a round, but work of the feed slows down all of them.
    for (let round = 0; round < 6 && !within; round++) {
      const costs: number[] = [], yardstick: number[] = [];
      for (let n = 0; n < calls; n++) {
        if (n % 20 === 0) slot++;
        const observation = seenAs("finalized", ...Array.from({ length: trades }, (_, k) => fresh(slot, tokens[(n * 7 + k) % 40]!)));
        costs.push(cost(() => live.observe(observation)));
        yardstick.push(cost(() => sortLists(lists)));
      }
      if (round === 0) continue;
      const spent = median(costs), allowed = Math.max(budget, sorts * median(yardstick));
      within = spent < allowed;
      rounds.push(`${spent.toFixed(3)} of ${allowed.toFixed(3)}`);
    }
    t.diagnostic(`${trades} at once: medians in ms ${rounds.join(", ")}`);
    assert.ok(within, `${trades} at once must take less than ${budget} ms, or than ${sorts} times the sorts on a slow machine: ${rounds.join(", ")}`);
  }
});

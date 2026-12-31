import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { isDeepStrictEqual } from "node:util";
import { encodeBase58 } from "@bark/solana";
import { PortfolioStore, type PortfolioBalanceObservation, type PortfolioCandleClose, type PortfolioHolding,
  type PortfolioConflict, type PortfolioPriceObservation, type PortfolioSnapshot,
  type PortfolioTransferObservation } from "../src/portfolio.js";
import { WalletTrackingInputError, WalletTrackingStore } from "../src/store.js";
import type { TrackedWallet } from "../src/types.js";

/** Written out on purpose: changing a source constant must fail here. */
const MAX_AMOUNT = 10n ** 128n - 1n, MAX_TIME = 253402041599, MAX_MINTS = 200, MAX_CLOSES = 200;
const STALE = 30;
const CONFLICT = ["bad_request", "Conflicting synthetic portfolio observation"] as const;
const PRECISION = ["bad_request", "Conflicting portfolio mint precision"] as const;
const CAPACITY = ["conflict", "Synthetic portfolio capacity reached"] as const;
const UNBOUND = ["bad_request", "Unbound synthetic portfolio candle close"] as const;
const OUT_OF_ORDER = ["bad_request", "Out-of-order portfolio candle close"] as const;

const wallet = (value: number) => encodeBase58(new Uint8Array(32).fill(value));
const numbered = (value: number) => encodeBase58(new Uint8Array(32).fill(21).fill(value >> 8, 0, 1).fill(value & 255, 1, 2));
const ADDRESS = wallet(7), OTHER = wallet(8), MINT = wallet(10), SECOND = wallet(11), QUOTE = wallet(13);
const local = { synthetic: true, chain: "solana-localnet" } as const;
const quote = { quoteMint: QUOTE, quoteDecimals: 6 } as const;

type Stored =
  | (PortfolioBalanceObservation & { readonly kind: "balance" })
  | (PortfolioTransferObservation & { readonly kind: "transfer" });
type Step =
  | { readonly op: "position"; readonly fact: Stored }
  | { readonly op: "price"; readonly fact: PortfolioPriceObservation };

const balance = (observedAt: number, amountBaseUnits: bigint | "unknown", decimals: number | "unknown" = 2,
  mint = MINT, address = ADDRESS): Stored & { kind: "balance" } =>
  ({ ...local, address, mint, decimals, amountBaseUnits, observedAt, source: "balances", kind: "balance" });
const transfer = (from: number, observedAt: number, deltaBaseUnits: bigint, complete = true,
  decimals: number | "unknown" = 2, mint = MINT, address = ADDRESS): Stored & { kind: "transfer" } =>
  ({ ...local, address, mint, decimals, from, observedAt, deltaBaseUnits, complete, source: "transfers", kind: "transfer" });
const price = (observedAt: number, numerator: bigint | "unknown", mint = MINT, decimals = 2, source = "candles",
  closed = true): PortfolioPriceObservation =>
  ({ ...local, ...quote, mint, decimals, numerator, denominator: numerator === "unknown" ? "unknown" : 1n, observedAt,
    source, ...(closed ? { candleClosed: true } : {}) }) as PortfolioPriceObservation;
const close = (closedAt: number, mint = MINT, source = "candles"): PortfolioCandleClose =>
  ({ ...local, ...quote, mint, source, closedAt });

function refuse([code, message]: readonly [typeof CONFLICT[0] | typeof CAPACITY[0], string]): never {
  throw new WalletTrackingInputError(code, message);
}

/** What an observation says at its time, whoever said it. */
const saying = (fact: Stored | PortfolioPriceObservation) =>
  Object.entries(fact).filter(([name]) => !["source", "observedAt", "candleClosed", ...("kind" in fact ? ["decimals"] : [])].includes(name));

/** The store's logic before this change, kept as the reference.
 * It copies and sorts on every insert.
 * Every read folds the whole history and scans every price.
 * Refusals that contradict a stored fact are listed, and every read searches that list. */
class Original {
  readonly positions = new Map<string, Map<string, readonly Stored[]>>();
  readonly prices = new Map<string, readonly PortfolioPriceObservation[]>();
  readonly histories = new Map<string, readonly PortfolioSnapshot[]>();
  readonly maxEntries: number;
  readonly refused: { readonly what: "fact" | "decimals"; readonly address?: string; readonly mint: string; readonly at: number }[] = [];
  observations = 0;
  snapshots = 0;
  constructor(maxEntries: number) { this.maxEntries = maxEntries; }

  insert<T extends Stored | PortfolioPriceObservation>(old: readonly T[], observation: T): readonly T[] {
    const existing = old.find(entry => entry.observedAt === observation.observedAt);
    if (existing) {
      if (isDeepStrictEqual(existing, observation)) return old;
      this.doubt(existing, observation);
      refuse(CONFLICT);
    }
    if (this.observations >= this.maxEntries) refuse(CAPACITY);
    return [...old, observation].sort((a, b) => a.observedAt - b.observedAt);
  }

  /** Two claims for one time leave both open. */
  doubt(existing: Stored | PortfolioPriceObservation, observation: Stored | PortfolioPriceObservation): void {
    if (isDeepStrictEqual(saying(existing), saying(observation))) return;
    this.refused.push({ what: "fact", mint: observation.mint, at: observation.observedAt,
      ...("address" in observation ? { address: observation.address } : {}) });
  }

  position(observation: Stored): void {
    const positions = this.positions.get(observation.address) ?? new Map<string, readonly Stored[]>();
    const old = positions.get(observation.mint) ?? [];
    if (!positions.has(observation.mint) && positions.size >= MAX_MINTS) refuse(CAPACITY);
    if (observation.decimals !== "unknown" && old.some(entry =>
      entry.decimals !== "unknown" && entry.decimals !== observation.decimals)) {
      const existing = old.find(entry => entry.observedAt === observation.observedAt);
      if (existing) this.doubt(existing, observation);
      this.refused.push({ what: "decimals", mint: observation.mint, address: observation.address, at: observation.observedAt });
      refuse(PRECISION);
    }
    const next = this.insert(old, observation);
    if (next === old) return;
    positions.set(observation.mint, next);
    this.positions.set(observation.address, positions);
    this.observations++;
  }

  price(observation: PortfolioPriceObservation): void {
    const old = this.prices.get(observation.mint) ?? [];
    const next = this.insert(old, observation);
    if (next === old) return;
    this.prices.set(observation.mint, next);
    this.observations++;
  }

  snapshot(tracked: TrackedWallet, now: number, withheld: PortfolioConflict[] = []): PortfolioSnapshot {
    const labels = { synthetic: true, indicative: true } as const;
    const contested = (at: number, mint: string, address?: string) => this.refused.some(claim =>
      claim.what === "fact" && claim.at === at && claim.mint === mint && claim.address === address);
    const withhold = (mint: string, fact: PortfolioConflict["fact"]) => withheld.push({ synthetic: true, mint, fact });
    const holdings: PortfolioHolding[] = [];
    let total = 0n;
    let included = 0;
    for (const [mint, entries] of this.positions.get(tracked.address) ?? []) {
      let amount: bigint | "unknown" = "unknown";
      let latest: Stored | undefined;
      let open = false;
      for (const entry of entries) {
        if (entry.observedAt > now) break;
        // Only a balance that nothing contradicts settles an earlier contradiction.
        if (contested(entry.observedAt, mint, tracked.address)) open = true;
        else if (entry.kind === "balance") open = false;
        if (entry.kind === "balance") {
          amount = entry.amountBaseUnits;
        } else if (entry.complete && latest && entry.from === latest.observedAt && amount !== "unknown") {
          const extended: bigint = amount + entry.deltaBaseUnits;
          amount = extended >= 0n && extended <= MAX_AMOUNT ? extended : "unknown";
        } else {
          amount = "unknown";
        }
        latest = entry;
      }
      if (!latest) continue;
      if (open) {
        amount = "unknown";
        withhold(mint, "amount");
      }
      const { observedAt } = latest;
      const doubted = latest.decimals !== "unknown" && this.refused.some(claim => claim.what === "decimals" &&
        claim.mint === mint && claim.address === tracked.address && claim.at >= observedAt);
      const decimals = doubted ? "unknown" : latest.decimals;
      if (doubted) withhold(mint, "decimals");
      let shown: PortfolioHolding["price"] = "unknown";
      let valueBaseUnits = "unknown";
      let mark: PortfolioPriceObservation | undefined;
      for (const candidate of this.prices.get(mint) ?? []) {
        if (candidate.observedAt > now) break;
        mark = candidate;
      }
      const priced = mark !== undefined && !contested(mark.observedAt, mint);
      if (mark && !priced) withhold(mint, "price");
      if (mark && priced && decimals !== "unknown" && mark.decimals === decimals && mark.numerator !== "unknown") {
        const stale = now - mark.observedAt > STALE;
        shown = { ...labels, source: mark.source, observedAt: mark.observedAt, stale,
          numerator: mark.numerator.toString(), denominator: mark.denominator.toString() };
        // Changed since: an amount above the age limit has no value either.
        if (!stale && now - observedAt <= STALE && amount !== "unknown") {
          const value = amount * mark.numerator / (mark.denominator * 10n ** BigInt(decimals));
          valueBaseUnits = value.toString();
          total += value;
          included++;
        }
      }
      holdings.push({ ...labels, mint, decimals, amountBaseUnits: amount.toString(),
        observedAt: latest.observedAt, source: latest.source, price: shown, valueBaseUnits });
    }
    holdings.sort((a, b) => a.mint < b.mint ? -1 : a.mint > b.mint ? 1 : 0);
    return { ...labels, trackingId: tracked.id, address: tracked.address, chain: local.chain, asOf: now,
      coverage: holdings.length === 0 ? "unknown" : "partial", holdings, ...quote,
      totalValueBaseUnits: included === 0 ? "unknown" : total.toString(), excludedCount: holdings.length - included };
  }

  recordClose(tracked: TrackedWallet, bound: PortfolioCandleClose): PortfolioSnapshot {
    if (bound.closedAt <= tracked.createdAt || !this.prices.get(bound.mint)?.some(mark => mark.candleClosed === true &&
      mark.observedAt === bound.closedAt && mark.source === bound.source)) refuse(UNBOUND);
    const old = this.histories.get(tracked.id) ?? [];
    const existing = old.find(snapshot => snapshot.asOf === bound.closedAt);
    if (existing) return existing;
    if (old.length && bound.closedAt < old[old.length - 1]!.asOf) refuse(OUT_OF_ORDER);
    const full = old.length >= MAX_CLOSES;
    if (!full && this.snapshots >= this.maxEntries) refuse(CAPACITY);
    const next = this.snapshot(tracked, bound.closedAt);
    this.histories.set(tracked.id, [...(full ? old.slice(1) : old), next]);
    if (!full) this.snapshots++;
    return next;
  }
}

type Outcome = { readonly value: unknown } | { readonly code: string; readonly message: string };
function outcome(run: () => unknown): Outcome {
  try {
    return { value: run() };
  } catch (error) {
    assert.ok(error instanceof WalletTrackingInputError, String(error));
    return { code: error.code, message: error.message };
  }
}
const refusal = ([code, message]: readonly [string, string]): Outcome => ({ code, message });
const ACCEPTED: Outcome = { value: undefined };

/** The store and the reference, always given the same input and compared after it. */
function pair(maxEntries = 100_000, onWithheld: (fact: PortfolioConflict["fact"]) => void = () => {}) {
  const tracking = new WalletTrackingStore({ enabled: true });
  const store = new PortfolioStore({ tracking, ...quote, staleSeconds: STALE, maxEntries });
  const original = new Original(maxEntries);
  const alice = tracking.add("alice", { address: ADDRESS, label: "Watch" }, 1, "alice")!;
  const bob = tracking.add("bob", { address: OTHER, label: "Watch" }, 1, "bob")!;
  const users = [["alice", alice], ["bob", bob]] as const;

  /** What the store alone does with one observation. */
  const observe = (step: Step): void => {
    if (step.op === "price") return store.observePrice({ ...step.fact });
    const { kind, ...fact } = step.fact;
    if (kind === "balance") store.observeBalance(fact as PortfolioBalanceObservation);
    else store.observeTransfer(fact as PortfolioTransferObservation);
  };
  const apply = (step: Step): Outcome => {
    const actual = outcome(() => observe(step));
    assert.deepEqual(actual, outcome(() => step.op === "price" ? original.price(step.fact) : original.position(step.fact)));
    return actual;
  };
  const views = (times: Iterable<number>): PortfolioSnapshot[] => {
    const seen: PortfolioSnapshot[] = [];
    for (const now of times) {
      for (const [user, tracked] of users) {
        const { freshness, conflicts, ...actual } = store.view(user, tracked.id, now)!;
        const withheld: PortfolioConflict[] = [];
        assert.deepEqual(actual, original.snapshot(tracked, now, withheld));
        assert.deepEqual(conflicts, withheld.sort((a, b) => a.mint < b.mint ? -1 : a.mint > b.mint ? 1 : 0));
        assert.equal(freshness.reasons.includes("conflicting-observations"), withheld.length > 0);
        assert.ok(withheld.length === 0 || freshness.level === "partial");
        seen.push(actual);
        withheld.forEach(({ fact }) => onWithheld(fact));
      }
    }
    return seen;
  };
  const record = (bound: PortfolioCandleClose): Outcome[] => users.map(([user, tracked]) => {
    const actual = outcome(() => store.recordClose(user, tracked.id, bound));
    assert.deepEqual(actual, outcome(() => original.recordClose(tracked, bound)));
    assert.deepEqual(store.history(user, tracked.id), original.histories.get(tracked.id) ?? []);
    return actual;
  });
  const position = (fact: Stored) => apply({ op: "position", fact });
  const mark = (fact: PortfolioPriceObservation) => apply({ op: "price", fact });
  return { store, alice, observe, apply, views, record, position, mark };
}
/** Just before, on and just after each time, and on both sides of its price going stale. */
const around = (times: Iterable<number>) => [...new Set([0, ...[...times].flatMap(time =>
  [time - 1, time, time + 1, time + STALE, time + STALE + 1])])].sort((a, b) => a - b);

function randomSource(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = state + 0x6d2b79f5 >>> 0;
    let mixed = Math.imul(state ^ state >>> 15, state | 1);
    mixed ^= mixed + Math.imul(mixed ^ mixed >>> 7, mixed | 61);
    return ((mixed ^ mixed >>> 14) >>> 0) / 2 ** 32;
  };
  const below = (limit: number) => Math.floor(next() * limit);
  const chance = (percent: number) => below(100) < percent;
  return { below, chance, pick: <T>(items: readonly T[]): T => items[below(items.length)]! };
}
type Random = ReturnType<typeof randomSource>;

/** One wallet and mint over time. Most transfers chain on from a balance. */
function positionHistory(random: Random, address: string, mint: string): Step[] {
  const known = random.below(4);
  let before = 5 + random.below(20);
  return Array.from({ length: 4 + random.below(9) }, () => {
    const observedAt = before + 2 + random.below(12);
    const decimals = random.chance(12) ? "unknown" : known;
    const from = random.chance(12) ? before + random.pick([-1, 1]) : before;
    const delta = random.chance(6) ? random.pick([MAX_AMOUNT, -MAX_AMOUNT]) : BigInt(random.below(700) - 200);
    const fact = random.chance(30)
      ? balance(observedAt, random.chance(20) ? "unknown" : BigInt(random.below(1_000)), decimals, mint, address)
      : transfer(from, observedAt, delta, !random.chance(10), decimals, mint, address);
    before = observedAt;
    return { op: "position", fact };
  });
}
function priceHistory(random: Random, mint: string, times: readonly number[], decimals: number): Step[] {
  const chosen = new Set(Array.from({ length: 6 }, () => random.pick(times) + random.pick([0, 0, 1])));
  return [...chosen].map(observedAt => ({ op: "price", fact: price(observedAt,
    random.chance(20) ? "unknown" : BigInt(1 + random.below(100_000)), mint, random.chance(12) ? decimals + 1 : decimals,
    random.pick(["candles", "candles", "candles", "other"]), !random.chance(20)) }));
}
/** An accepted fact's time again, with something else changed. */
function contradiction(random: Random, { op, fact }: Step): Step {
  if (op === "price") return random.pick<Step>([{ op, fact: { ...fact, source: "contradiction" } },
    { op, fact: price(fact.observedAt, 123_457n, fact.mint, fact.decimals === "unknown" ? 2 : fact.decimals) }]);
  const { observedAt, decimals, mint, address } = fact;
  return { op, fact: random.pick<Stored>([
    { ...fact, source: "contradiction" },
    balance(observedAt, 12_345n, decimals, mint, address),
    transfer(observedAt - 1, observedAt, 12_345n, true, decimals, mint, address),
  ]) };
}

const byTime = (a: Step, b: Step) => a.fact.observedAt - b.fact.observedAt;
function shuffled(random: Random, steps: readonly Step[]): Step[] {
  const left = [...steps];
  return steps.map(() => left.splice(random.below(left.length), 1)[0]!);
}

/** Run seeded histories in one arrival order and prove every case really came up. */
function compareSequences(arrange: (random: Random, steps: Step[]) => Step[]): void {
  const seen = new Map<string, number>();
  const count = (label: string) => seen.set(label, (seen.get(label) ?? 0) + 1);
  const note = (what: string, result: Outcome) => count(`${what}: ${"message" in result ? result.message : "accepted"}`);
  for (let seed = 1; seed <= 40; seed++) {
    const random = randomSource(seed);
    const positions = [ADDRESS, OTHER].flatMap(address => [MINT, SECOND].flatMap(mint =>
      positionHistory(random, address, mint)));
    const prices = [MINT, SECOND].flatMap(mint => {
      const own = positions.map(({ fact }) => fact as Stored).filter(fact => fact.mint === mint);
      const known = own.find(fact => fact.decimals !== "unknown")?.decimals ?? 2;
      return priceHistory(random, mint, own.map(fact => fact.observedAt), known as number);
    });
    const steps = arrange(random, [...positions, ...prices].sort(byTime));
    // Every third store fills up part way through its sequence.
    const { apply, views, record } = pair(seed % 3 === 0 ? 5 + random.below(steps.length - 10) : undefined,
      fact => count(`withheld: ${fact}`));
    const accepted: Step[] = [];
    for (const step of steps) {
      const result = apply(step);
      note("new", result);
      if (!("message" in result)) accepted.push(step);
      const { observedAt } = step.fact;
      views([observedAt - 1, observedAt, observedAt + 1]);
      if (accepted.length === 0) continue;
      const earlier = random.pick(accepted);
      if (random.chance(15)) note("repeat", apply({ ...earlier, fact: { ...earlier.fact } } as Step));
      if (random.chance(15)) note("contradiction", apply(contradiction(random, earlier)));
      if (random.chance(15) && earlier.op === "position" && earlier.fact.decimals !== "unknown") {
        const { address, mint, observedAt: before } = earlier.fact;
        const claimed = random.pick<Stored>([earlier.fact, balance(before, 12_345n, 2, mint, address)]);
        note("precision", apply({ op: "position", fact: { ...claimed, decimals: earlier.fact.decimals + 1,
          observedAt: before + random.pick([0, 1_000]) } }));
      }
      if (random.chance(25)) {
        const { observedAt: closedAt, mint } = random.pick(prices).fact;
        for (const result of record(close(closedAt + random.pick([0, 0, 0, 1]), mint))) note("close", result);
      }
    }
    const times = around(steps.map(step => step.fact.observedAt));
    for (const { asOf, holdings } of views(times)) {
      count(holdings.length === 0 ? "view: nothing yet" : "view: holdings");
      for (const { amountBaseUnits, price: shown, valueBaseUnits, source, observedAt } of holdings) {
        count(`amount: ${amountBaseUnits === "unknown" ? "unknown" : `known from ${source}`}`);
        count(`price: ${shown === "unknown" ? "unknown" : shown.stale ? "stale" : "fresh"}`);
        count(`value: ${valueBaseUnits === "unknown" ? "unknown" : "known"}`);
        if (amountBaseUnits !== "unknown" && asOf - observedAt > STALE && shown !== "unknown" && !shown.stale) {
          assert.equal(valueBaseUnits, "unknown");
          count("value: withheld for an old amount");
        }
      }
    }
    for (const { fact } of [...prices].sort(byTime)) {
      for (const result of record(close(fact.observedAt, fact.mint))) note("close", result);
    }
  }
  for (const label of [
    "new: accepted", `new: ${CAPACITY[1]}`, "repeat: accepted",
    `contradiction: ${CONFLICT[1]}`, `precision: ${PRECISION[1]}`,
    "close: accepted", `close: ${UNBOUND[1]}`, `close: ${OUT_OF_ORDER[1]}`,
    "view: nothing yet", "view: holdings", "amount: unknown", "amount: known from balances",
    "amount: known from transfers", "price: unknown", "price: stale", "price: fresh", "value: unknown", "value: known",
    "value: withheld for an old amount",
    "withheld: amount", "withheld: decimals", "withheld: price",
  ]) assert.ok((seen.get(label) ?? 0) >= 10, `${label} came up ${seen.get(label) ?? 0} times`);
}

test("observations arriving in order match the original logic", () => {
  compareSequences((_random, steps) => steps);
});

test("observations arriving newest first match the original logic", () => {
  compareSequences((_random, steps) => steps.reverse());
});

test("observations arriving shuffled match the original logic", () => {
  compareSequences(shuffled);
});

test("a late observation breaks or mends a transfer chain", () => {
  const { position, mark, views } = pair();
  const amounts = (...times: number[]) => views(times).filter(view => view.address === ADDRESS)
    .map(view => view.holdings[0]?.amountBaseUnits);
  mark(price(10, 5n));
  position(transfer(20, 30, 7n));
  position(transfer(30, 40, -2n));
  assert.deepEqual(amounts(19, 20, 30, 40, 50), [undefined, undefined, "unknown", "unknown", "unknown"]);
  position(balance(20, 100n)); // The anchor arrives last and mends the chain.
  assert.deepEqual(amounts(19, 20, 29, 30, 40, 50), [undefined, "100", "100", "107", "105", "105"]);
  position(transfer(20, 25, 1n)); // The transfer from 20 to 30 now skips this one.
  assert.deepEqual(amounts(20, 25, 30, 40), ["100", "101", "unknown", "unknown"]);
  position(balance(35, 50n)); // It does not adjoin the transfer from 30 to 40.
  assert.deepEqual(amounts(25, 30, 35, 40), ["101", "unknown", "50", "unknown"]);
  position(balance(40 + 5, "unknown"));
  position(transfer(45, 50, 1n));
  assert.deepEqual(amounts(35, 45, 50), ["50", "unknown", "unknown"]);
});

test("an out-of-range amount stays unknown until a new balance", () => {
  const { position, views } = pair();
  const last = (now: number) => views([now])[0]!.holdings[0]!.amountBaseUnits;
  position(balance(10, MAX_AMOUNT - 1n));
  position(transfer(10, 20, 1n));
  position(transfer(20, 30, 1n));
  position(transfer(30, 40, -5n));
  assert.deepEqual([10, 20, 30, 40].map(last), [`${MAX_AMOUNT - 1n}`, `${MAX_AMOUNT}`, "unknown", "unknown"]);
  position(balance(50, 3n));
  position(transfer(50, 60, -3n));
  position(transfer(60, 70, -1n));
  position(transfer(70, 80, 9n));
  assert.deepEqual([50, 60, 70, 80].map(last), ["3", "0", "unknown", "unknown"]);
});

test("a known precision is found behind unknown ones", () => {
  const { position, views } = pair();
  for (const time of [10, 20, 30]) assert.deepEqual(position(balance(time, 1n, "unknown")), ACCEPTED);
  assert.deepEqual(position(balance(40, 1n, 6)), ACCEPTED);
  for (const time of [5, 20, 25, 40, 50]) assert.deepEqual(position(balance(time, 1n, 7)), refusal(PRECISION));
  // The agreed precision passes that check, so an existing time reads as a conflict.
  assert.deepEqual(position(balance(20, 1n, 6)), refusal(CONFLICT));
  assert.deepEqual(position(balance(5, 1n, 6)), ACCEPTED);
  // The latest refused precision is from 50, so only a later observation settles it.
  assert.deepEqual(views([5, 10, 40]).filter(view => view.address === ADDRESS)
    .map(view => view.holdings[0]!.decimals), ["unknown", "unknown", "unknown"]);
  assert.deepEqual(position(balance(51, 1n, 6)), ACCEPTED);
  assert.deepEqual(views([51]).filter(view => view.address === ADDRESS).map(view => view.holdings[0]!.decimals), [6]);
});

test("the first and last allowed times are ordinary places", () => {
  const { position, mark, views, record } = pair();
  assert.deepEqual(position(balance(MAX_TIME, 3n)), ACCEPTED);
  assert.deepEqual(position(balance(0, 1n)), ACCEPTED);
  assert.deepEqual(position(balance(-0, 1n)), refusal(CONFLICT)); // The same second, but not the same fact.
  assert.deepEqual(mark(price(MAX_TIME, 100n)), ACCEPTED);
  assert.deepEqual(mark(price(0, 200n)), ACCEPTED);
  const values = views([0, 1, MAX_TIME - 1, MAX_TIME]).filter(view => view.address === ADDRESS);
  assert.deepEqual(values.map(view => view.totalValueBaseUnits), ["2", "2", "unknown", "3"]);
  assert.deepEqual(record(close(MAX_TIME)).map(result => "value" in result), [true, true]);
});

test("only the closed mark at that time from that source binds a close", () => {
  const { mark, position, record } = pair();
  position(balance(30, 100n));
  mark(price(60, 1n));
  mark(price(120, 2n, MINT, 2, "candles", false));
  mark(price(180, 3n, MINT, 2, "other"));
  mark(price(240, 4n));
  mark(price(300, 5n, SECOND));
  const bound = [59, 60, 61, 119, 120, 121, 179, 180, 181, 239, 240, 241, 300]
    .filter(time => record(close(time)).every(result => "value" in result));
  assert.deepEqual(bound, [60, 240]);
  assert.deepEqual(record(close(60, OTHER)), [refusal(UNBOUND), refusal(UNBOUND)]); // No marks at all.
});

/** The private maps behind a store, caught from their first writes.
 * The store writes before the reference does, so its maps are found first. */
function privateMaps(t: TestContext, observe: () => void) {
  const set = Map.prototype.set;
  const writes: { readonly map: Map<string, unknown>; readonly key: unknown; readonly value: unknown }[] = [];
  const mocked = t.mock.method(Map.prototype, "set", function (this: Map<string, unknown>, key: string, value: unknown) {
    writes.push({ map: this, key, value });
    return set.call(this, key, value);
  });
  observe();
  mocked.mock.restore();
  const outer = writes.find(({ key, value }) => key === ADDRESS && value instanceof Map)!.map as Map<string, Map<string, object[]>>;
  const prices = writes.find(({ value }) => Array.isArray(value) && "quoteMint" in value[0])!.map as Map<string, object[]>;
  const lists = () => [...outer.values(), prices].flatMap(map => [...map.values()]);
  /** Every key, array and stored fact, in order. */
  const contents = () => ({
    keys: [[...outer.keys()], ...[...outer.values(), prices].map(map => [...map.keys()])],
    lists: lists(),
    facts: lists().map(list => [...list]),
  });
  return { outer, prices, contents };
}

test("a refused observation changes nothing that is stored", t => {
  const { store, alice, position, mark } = pair(5);
  const { outer, prices, contents } = privateMaps(t, () => {
    assert.deepEqual(position(balance(60, 100n)), ACCEPTED);
    assert.deepEqual(mark(price(60, 1n)), ACCEPTED);
  });
  const unchanged = (run: () => Outcome, expected: Outcome) => {
    const before = contents();
    assert.deepEqual(run(), expected);
    const after = contents();
    assert.deepEqual(after.keys, before.keys);
    assert.equal(after.lists.length, before.lists.length);
    after.lists.forEach((list, index) => {
      assert.equal(list, before.lists[index]);
      assert.equal(list.length, before.facts[index]!.length);
      list.forEach((fact, place) => assert.equal(fact, before.facts[index]![place]));
    });
  };
  const contradictions = () => {
    unchanged(() => position(balance(60, 101n)), refusal(CONFLICT));
    unchanged(() => position(transfer(50, 60, 1n)), refusal(CONFLICT));
    unchanged(() => position(balance(60, 101n, 3)), refusal(PRECISION));
    unchanged(() => position(balance(70, 100n, 3)), refusal(PRECISION));
    unchanged(() => mark(price(60, 2n)), refusal(CONFLICT));
    unchanged(() => position(balance(60, 100n)), ACCEPTED);
    unchanged(() => mark(price(60, 1n)), ACCEPTED);
  };
  contradictions();
  // None of those used a slot: three of five are left.
  assert.deepEqual(position(balance(20, 5n)), ACCEPTED);
  assert.deepEqual(position(balance(40, 6n)), ACCEPTED);
  assert.deepEqual(mark(price(20, 3n)), ACCEPTED);
  // At capacity the earlier checks still answer first.
  contradictions();
  for (const time of [10, 30, 50, 70]) {
    unchanged(() => position(balance(time, 1n)), refusal(CAPACITY));
    unchanged(() => mark(price(time, 1n)), refusal(CAPACITY));
  }
  unchanged(() => position(balance(60, 1n, 2, SECOND)), refusal(CAPACITY));
  unchanged(() => position(balance(60, 1n, 2, MINT, OTHER)), refusal(CAPACITY));
  unchanged(() => mark(price(60, 1n, SECOND)), refusal(CAPACITY));
  // A refused first observation leaves no empty map or array behind.
  assert.deepEqual([...outer.keys()], [ADDRESS]);
  assert.deepEqual([...outer.get(ADDRESS)!.keys()], [MINT]);
  assert.deepEqual([...prices.keys()], [MINT]);
  // The stored facts stay, but which claim is true is unknown. So the view withholds them.
  const contested = store.view("alice", alice.id, 60)!;
  assert.equal(contested.totalValueBaseUnits, "unknown");
  assert.deepEqual(contested.conflicts.map(conflict => conflict.fact), ["amount", "decimals", "price"]);
});

test("an accepted observation joins the stored array in time order", t => {
  const { position, mark } = pair();
  const { outer, prices } = privateMaps(t, () => {
    position(balance(50, 1n));
    mark(price(50, 1n));
  });
  const balances = outer.get(ADDRESS)!.get(MINT)!, marks = prices.get(MINT)!;
  for (const time of [70, 10, 30, 60, 20, 80]) {
    assert.deepEqual(position(balance(time, 1n)), ACCEPTED);
    assert.deepEqual(mark(price(time, 1n)), ACCEPTED);
  }
  assert.equal(outer.get(ADDRESS)!.get(MINT), balances);
  assert.equal(prices.get(MINT), marks);
  for (const list of [balances, marks] as { readonly observedAt: number }[][]) {
    assert.deepEqual(list.map(fact => fact.observedAt), [10, 20, 30, 50, 60, 70, 80]);
    assert.ok(list.every(fact => Object.isFrozen(fact)));
  }
});

test("a wallet holds 200 mints and refuses one more", t => {
  const { position, mark, views } = pair();
  const { outer } = privateMaps(t, () => {
    position(balance(60, 1n, 2, numbered(0)));
    mark(price(60, 1n));
  });
  for (let mint = MAX_MINTS - 1; mint > 0; mint--) {
    assert.deepEqual(position(balance(60, BigInt(mint), 2, numbered(mint))), ACCEPTED);
  }
  assert.deepEqual(position(balance(60, 1n, 2, numbered(MAX_MINTS))), refusal(CAPACITY));
  assert.equal(outer.get(ADDRESS)!.size, MAX_MINTS);
  // The mints it already holds and other wallets still take observations.
  assert.deepEqual(position(balance(50, 9n, 2, numbered(3))), ACCEPTED);
  assert.deepEqual(position(balance(60, 1n, 2, numbered(MAX_MINTS), OTHER)), ACCEPTED);
  assert.deepEqual(views([49, 50, 60]).map(view => view.holdings.length), [0, 0, 1, 0, MAX_MINTS, 1]);
});

/** Hand out every stored fact behind a proxy that counts each property read. */
function countReads(t: TestContext) {
  const freeze = Object.freeze;
  let reads = 0;
  t.mock.method(Object, "freeze", (value: object) => {
    const frozen = freeze(value);
    // Holdings and shown prices have a time too, but neither of these fields.
    if (!("observedAt" in value) || !("kind" in value || "quoteMint" in value)) return frozen;
    return new Proxy(frozen, { get(target, key) { reads++; return Reflect.get(target, key); } });
  });
  return (run: () => unknown) => { reads = 0; run(); return reads; };
}

test("a long history is searched, not scanned", t => {
  const facts = 1024;
  /** One search takes at most eleven probes here, and a close searches three times.
   * The remaining reads are of the few facts found. A scan reads over 1,000. */
  const bound = 64;
  const reads = countReads(t);
  const { store, alice, observe } = pair();
  const put = (fact: Stored) => () => observe({ op: "position", fact });
  const mark = (fact: PortfolioPriceObservation) => () => observe({ op: "price", fact });
  for (let n = 1; n <= facts; n++) {
    put(balance(n * 10, BigInt(n)))();
    mark(price(n * 10, BigInt(n)))();
  }
  const middle = facts * 5, last = facts * 10;
  const view = (now: number) => () => store.view("alice", alice.id, now);
  const cases: Record<string, () => unknown> = {
    "newest balance": put(balance(last + 10, 1n)),
    "middle balance": put(balance(middle + 5, 1n)),
    "oldest balance": put(balance(5, 1n)),
    "repeated balance": put(balance(middle, BigInt(facts / 2))),
    "contradicting balance": () => assert.throws(put(balance(middle, 1n)), WalletTrackingInputError),
    "contradicting precision": () => assert.throws(put(balance(middle, 1n, 3)), WalletTrackingInputError),
    "transfer after the newest balance": put(transfer(last + 10, last + 20, 5n)),
    "newest price": mark(price(last + 10, 7n)),
    "middle price": mark(price(middle + 5, 7n)),
    "repeated price": mark(price(middle, BigInt(facts / 2))),
    "newest view": view(last + 20),
    "middle view": view(middle),
    "oldest view": view(5),
    "close": () => store.recordClose("alice", alice.id, close(middle)),
  };
  for (const [name, run] of Object.entries(cases)) {
    const seen = reads(run);
    assert.ok(seen > 0 && seen <= bound, `${name} read stored facts ${seen} times`);
  }
  const newest = store.view("alice", alice.id, last + 20)!.holdings[0]!;
  assert.deepEqual([newest.amountBaseUnits, newest.observedAt, newest.source], ["6", last + 20, "transfers"]);
});

import assert from "node:assert/strict";
import test from "node:test";
import * as stub from "@bark/ledger";
import { FrontierPendingError } from "@bark/frontier";
import {
  runContractKit, type EffectObservationV2, type HolderHistoryV2, type HolderWeightsV2, type LedgerContractImplementation,
  type LedgerContractImplementationV2, type LedgerSessionV2, type ScopeV2, type StepV2, type StoredFractionV2, type WitnessV2,
} from "@bark/ledger/test-kit";
import { asset, observed, vectors } from "../test-kit/vectors.synthetic.js";

/** Raw canned projections for meta-testing the observable assertions, not an effect model. */
const fixtureControl: LedgerContractImplementation = {
  accrue: () => [],
  settle: request => ({
    synthetic: true, kind: "claimReceipt", id: "synthetic-raw-receipt",
    projectId: request.projectId, beneficiaryId: request.beneficiaryId,
    claimRequestId: request.id, asset: request.assetOwed,
    amount: vectors.reservation.expectedFinalDischarge, idempotencyKey: request.idempotencyKey,
    recordedAt: "1970-01-01T00:00:00.000Z", evidence: { status: "unknown" },
  }),
  splitCreatorShare: () => [],
  holderWeights: () => [],
};

test("F5 contract kit: the current stub reports all cases frontier-pending", () => {
  const results = runContractKit(stub);
  assert.equal(results.length, 16);
  assert.equal(new Set(results.map(row => row.id)).size, results.length);
  assert.ok(results.every(row => row.source.startsWith("claims-ledger.md §5")));
  assert.ok(results.every(row => row.status === "frontier-pending"), JSON.stringify(results));
});

test("F5 contract kit: bad synthetic projections fail named observable checks", () => {
  const wrong: LedgerContractImplementation = {
    ...fixtureControl,
    accrue: p => [{
      synthetic: true, kind: "entitlement", id: "synthetic-wrong",
      projectId: p.projectId, beneficiaryId: "synthetic-Alice", accrualPeriodId: p.id,
      asset: asset(), amount: vectors.earning.earned, carriedFraction: { millionthsOfBaseUnit: 0n },
      recordedAt: p.recordedAt, evidence: observed(),
    }],
    settle: (request, rights) => ({
      ...fixtureControl.settle(request, rights),
      asset: asset("A-prime"),
    }),
    splitCreatorShare: (_source, supplied) => [{
      direction: supplied[0], amount: { asset: asset(), units: vectors.feesAndSplits.creator },
    }],
  };
  const results = runContractKit(wrong);
  for (const id of ["unknown-source-not-observed", "native-receipt-binding",
    "zero-creator-no-credit", "invalid-split-no-credit"]) {
    assert.equal(results.find(row => row.id === id)?.status, "fail", JSON.stringify(results));
  }
});

test("F5 contract kit: raw scripted control cannot pass missing economic witnesses", () => {
  const results = runContractKit(fixtureControl);
  assert.equal(results.filter(row => row.status === "pass").length, 4);
  assert.equal(results.filter(row => row.status === "vector-needed").length, 12);
  assert.ok(results.filter(row => row.status === "vector-needed").every(row => !!row.reason));
});

test("F5 contract kit: ordinary or wrong-item exceptions never masquerade as pending", () => {
  for (const thrown of [new Error("frontier pending"), new FrontierPendingError("F3", "synthetic-wrong-item")]) {
    const thrower = () => { throw thrown; };
    const results = runContractKit({
      accrue: thrower, settle: thrower, splitCreatorShare: thrower, holderWeights: thrower,
    });
    for (const row of results) {
      // An exception in a necessary refusal case without a typed v1 denial
      // contract cannot count as acceptance, nor as a frontier-pending stub.
      assert.ok(row.status === "fail" || row.status === "vector-needed", JSON.stringify(results));
    }
    assert.equal(results.find(row => row.id === "zero-creator-no-credit")?.status, "fail");
    assert.equal(results.find(row => row.id === "fees-and-splits-exact")?.status, "fail");
  }
});

// An independent exact model of the optional v2 port. It follows claims-ledger.md §4.4, §4.5
// and §5a, never @bark/frontier-ledger. Each seeded defect breaks one documented rule.
type Exact = { readonly numerator: bigint; readonly denominator: bigint };
type Defect = "millionths" | "combine-authorities" | "lossy-reopen" | "lenient-stored" | "count-excluded" |
  "ingest-order" | "quiet-reclose" | "partial-close" | "late-redistribute" | "drop-empty-pool" | "collection-earns" |
  "count-duplicates" | "unfinal-earns" | "default-invocation" | "quiet-conflict" | "ignore-genesis" |
  "attribution-unchecked" | "unbacked-claim" | "default-time" | "default-units";
interface ModelLot { id: string; owner: string; authority: string; occurred: bigint; earned: Exact; remaining: Exact }
interface ModelPot { id: string; authority: string; occurred: bigint; remaining: Exact }
interface ModelBook {
  lots: ModelLot[];
  pots: ModelPot[];
  payments: { claim: string; owner: string; units: bigint }[];
  backing: bigint;
  effects: Map<string, { kind: "earning" | "collection"; print: string }>;
  closes: Map<bigint, string>;
  held: boolean;
}

const DAY = 86400n;

function gcd(a: bigint, b: bigint): bigint {
  while (b !== 0n) [a, b] = [b, a % b];
  return a;
}
function fraction(numerator: bigint, denominator = 1n): Exact {
  const divisor = gcd(numerator, denominator);
  return { numerator: numerator / divisor, denominator: denominator / divisor };
}
const nothing = fraction(0n);
function plus(a: Exact, b: Exact): Exact {
  return fraction(a.numerator * b.denominator + b.numerator * a.denominator, a.denominator * b.denominator);
}
function minus(a: Exact, b: Exact): Exact {
  return fraction(a.numerator * b.denominator - b.numerator * a.denominator, a.denominator * b.denominator);
}
function atLeast(a: Exact, b: Exact): boolean {
  return a.numerator * b.denominator >= b.numerator * a.denominator;
}
function millionths(x: Exact): Exact {
  return fraction(x.numerator * 1000000n / x.denominator, 1000000n);
}
function print(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) => typeof v === "bigint" ? "integer:" + v
    : v !== null && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a < b ? -1 : 1))
      : v);
}
function oldestFirst(a: { occurred: bigint; id: string }, b: { occurred: bigint; id: string }): number {
  return a.occurred !== b.occurred ? (a.occurred < b.occurred ? -1 : 1) : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** Owner balance-time over one complete period, applied in chain order: time, then ordinal. */
function modelWeights(period: HolderHistoryV2, defects: ReadonlySet<Defect>): HolderWeightsV2 | "refused" {
  const { start, end, accounts, transfers, excludedOwners } = period;
  if ((period.complete !== true && !defects.has("partial-close")) || typeof start !== "bigint" || start < 0n ||
    start % DAY !== 0n || end !== start + DAY || !Array.isArray(accounts) || !Array.isArray(transfers) ||
    !Array.isArray(excludedOwners)) return "refused";
  const balance = new Map<string, bigint>();
  const ownerOf = new Map<string, string>();
  const since = new Map<string, bigint>();
  let supply = 0n;
  for (const a of accounts) {
    if (typeof a.id !== "string" || a.id === "" || balance.has(a.id) || typeof a.owner !== "string" || a.owner === "" ||
      typeof a.opening !== "bigint" || typeof a.closing !== "bigint" || a.opening < 0n || a.closing < 0n) return "refused";
    balance.set(a.id, a.opening);
    ownerOf.set(a.id, a.owner);
    since.set(a.id, start);
    supply += a.opening;
  }
  if (supply !== period.supply) return "refused";
  const seen = new Map<string, string>();
  const unique: HolderHistoryV2["transfers"][number][] = [];
  for (const t of transfers) {
    if (typeof t.id !== "string" || t.id === "" || typeof t.time !== "bigint" || t.time < start || t.time >= end ||
      typeof t.ordinal !== "bigint" || t.ordinal < 0n || typeof t.units !== "bigint" || t.units <= 0n ||
      !balance.has(t.from) || !balance.has(t.to)) return "refused";
    const content = print([t.time, t.ordinal, t.from, t.to, t.units]);
    const prior = seen.get(t.id);
    if (prior !== undefined && prior !== content) return "refused";
    if (prior === undefined) {
      seen.set(t.id, content);
      unique.push(t);
    }
  }
  const ordered = defects.has("ingest-order") ? unique : [...unique].sort((a, b) =>
    oldestFirst({ occurred: a.time, id: "" }, { occurred: b.time, id: "" }) ||
    (a.ordinal < b.ordinal ? -1 : a.ordinal > b.ordinal ? 1 : 0));
  const weight = new Map<string, bigint>();
  const advance = (id: string, time: bigint) => {
    const owner = ownerOf.get(id) ?? "";
    weight.set(owner, (weight.get(owner) ?? 0n) + (time - (since.get(id) ?? start)) * (balance.get(id) ?? 0n));
    since.set(id, time);
  };
  for (const [i, t] of ordered.entries()) {
    const before = ordered[i - 1];
    if (before !== undefined && before.time === t.time && before.ordinal === t.ordinal) return "refused";
    advance(t.from, t.time);
    advance(t.to, t.time);
    const from = balance.get(t.from) ?? 0n;
    if (from < t.units) return "refused";
    balance.set(t.from, from - t.units);
    balance.set(t.to, (balance.get(t.to) ?? 0n) + t.units);
  }
  for (const a of accounts) {
    advance(a.id, end);
    if (balance.get(a.id) !== a.closing) return "refused";
  }
  const listed = [...weight].map(([owner, unitSeconds]) => ({ owner, unitSeconds }));
  const outside = (owner: string) => !defects.has("count-excluded") && excludedOwners.includes(owner);
  return { eligible: listed.filter(w => !outside(w.owner)), excluded: listed.filter(w => outside(w.owner)) };
}

/** §5a.4: canonical decimal text in lowest terms with a positive denominator, nothing else. */
function modelStored(stored: StoredFractionV2, defects: ReadonlySet<Defect>): Exact | "refused" {
  const { numerator, denominator } = stored;
  const digits = defects.has("lenient-stored") ? /^[0-9]+$/ : /^(0|[1-9][0-9]*)$/;
  if (typeof numerator !== "string" || typeof denominator !== "string" || !digits.test(numerator) ||
    !digits.test(denominator) || BigInt(denominator) === 0n) return "refused";
  const value = fraction(BigInt(numerator), BigInt(denominator));
  const canonical = String(value.numerator) === numerator && String(value.denominator) === denominator;
  return canonical || defects.has("lenient-stored") ? value : "refused";
}

function modelSession(scope: ScopeV2, defects: ReadonlySet<Defect>, restored?: ModelBook): LedgerSessionV2 {
  const book: ModelBook = restored ?? {
    lots: [], pots: [], payments: [], backing: 0n, effects: new Map(), closes: new Map(), held: false,
  };
  const authorityAt = (time: bigint) => scope.authorities.filter(a => a.from <= time).at(-1)?.label;
  const credit = (id: string, authority: string, occurred: bigint, units: bigint) => {
    if (scope.recipient === "holders") book.pots.push({ id, authority, occurred, remaining: fraction(units) });
    else book.lots.push({ id, owner: scope.recipient.owner, authority, occurred, earned: fraction(units), remaining: fraction(units) });
  };

  function observe(e: EffectObservationV2): "accepted" | "refused" {
    if (defects.has("default-time")) e = { ...e, time: e.time ?? 0n };
    if (defects.has("default-units")) e = { ...e, units: e.units ?? 0n };
    const invocation = defects.has("default-invocation") ? e.invocation ?? "0" : e.invocation;
    if (typeof e.signature !== "string" || e.signature === "" || typeof invocation !== "string" || invocation === "") return "refused";
    const final = e.status === "finalized" || (defects.has("unfinal-earns") && e.status === "confirmed");
    if (!final || e.succeeded !== true || (e.genesis !== "synthetic-localnet" && !defects.has("ignore-genesis"))) return "refused";
    const inScope = e.project === scope.project && print(e.asset) === print(scope.asset);
    if (e.reconciliation === "mismatched" && inScope) {
      book.held = true;
      return "refused";
    }
    if (e.reconciliation !== "matched") return "refused";
    // One physical effect is one signature and one invocation path, whatever polled it.
    const id = e.signature + " " + invocation;
    const content = print({ ...e, invocation });
    const prior = book.effects.get(id);
    if (prior !== undefined && prior.print !== content) {
      if (!defects.has("quiet-conflict")) book.held = true;
      return "refused";
    }
    if (!inScope || book.held) return "refused";
    if (prior !== undefined && !defects.has("count-duplicates")) return "accepted";
    if (typeof e.units !== "bigint" || e.units < 0n) return "refused";
    if (e.kind === "earning") {
      const authority = typeof e.time === "bigint" && e.time >= 0n && e.time <= scope.now ? authorityAt(e.time) : undefined;
      if (authority === undefined) return "refused";
      if (book.closes.has(e.time / DAY * DAY) && !defects.has("late-redistribute")) {
        book.held = true;
        return "refused";
      }
      credit(id, authority, e.time, e.units);
    } else if (e.kind === "collection") {
      // A conserved manifest attributes the whole gross receipt. Anything else is incomplete.
      const attributed = e.attributed;
      if (typeof attributed !== "bigint" || attributed < 0n || (attributed !== e.units && !defects.has("attribution-unchecked"))) {
        return "refused";
      }
      book.backing += attributed;
      if (defects.has("collection-earns")) credit(id + " earned", authorityAt(0n) ?? "", 0n, e.units);
    } else return "refused";
    book.effects.set(id + (prior === undefined ? "" : " again " + book.effects.size), { kind: e.kind, print: content });
    return "accepted";
  }

  function close(period: HolderHistoryV2, earningsComplete: boolean): "accepted" | "refused" {
    if (book.held || (earningsComplete !== true && !defects.has("partial-close")) || period.mint !== scope.holderMint ||
      typeof period.end !== "bigint" || period.end > scope.now || !Array.isArray(period.excludedOwners) ||
      print([...period.excludedOwners].sort()) !== print([...scope.excludedOwners].sort())) return "refused";
    const weights = modelWeights(period, defects);
    if (weights === "refused") return "refused";
    const manifest = print({
      ...period, accounts: [...period.accounts].sort((a, b) => a.id < b.id ? -1 : 1), excludedOwners: [...period.excludedOwners].sort(),
      transfers: [...new Set(period.transfers.map(t => print(t)))].sort(),
    });
    const prior = book.closes.get(period.start);
    if (prior !== undefined) {
      if (prior === manifest || defects.has("quiet-reclose")) return "accepted";
      book.held = true;
      return "refused";
    }
    const total = weights.eligible.reduce((sum, w) => sum + w.unitSeconds, 0n);
    for (const pot of book.pots.filter(p => p.occurred >= period.start && p.occurred < period.end && p.remaining.numerator > 0n)) {
      if (total === 0n) {
        if (defects.has("drop-empty-pool")) pot.remaining = nothing;
        continue;
      }
      for (const { owner, unitSeconds } of weights.eligible.filter(w => w.unitSeconds > 0n)) {
        const exact = fraction(pot.remaining.numerator * unitSeconds, pot.remaining.denominator * total);
        const share = defects.has("millionths") ? millionths(exact) : exact;
        const lot = { id: pot.id + " " + owner, authority: pot.authority, occurred: pot.occurred };
        // Unregistered owners keep an exact held share, not a claimable lot.
        if (scope.owners.includes(owner)) book.lots.push({ ...lot, owner, earned: share, remaining: share });
        else book.pots.push({ ...lot, id: lot.id + " held", remaining: share });
      }
      pot.remaining = nothing;
    }
    book.closes.set(period.start, manifest);
    return "accepted";
  }

  function claim(step: Extract<StepV2, { kind: "claim" }>): "accepted" | "refused" {
    const { id, owner, units, centsPerUnit } = step;
    if (book.held || !scope.owners.includes(owner) || typeof units !== "bigint" || units <= 0n ||
      book.payments.some(p => p.claim === id) ||
      !atLeast(fraction(centsPerUnit.numerator * units, centsPerUnit.denominator), fraction(scope.thresholdCents))) return "refused";
    // Custody first covers every other right and pool in full; only the rest backs this owner.
    const others = [...book.lots.filter(l => l.owner !== owner).map(l => l.remaining), ...book.pots.map(p => p.remaining)]
      .reduce(plus, nothing);
    if (!defects.has("unbacked-claim") && (book.backing < units || !atLeast(fraction(book.backing), plus(others, fraction(units))))) {
      return "refused";
    }
    const mine = book.lots.filter(l => l.owner === owner && l.remaining.numerator > 0n).sort(oldestFirst);
    const authorities = [...new Set(mine.map(l => l.authority))];
    const groups = defects.has("combine-authorities") ? [mine] : authorities.map(a => mine.filter(l => l.authority === a));
    const group = groups.find(g => atLeast(g.map(l => l.remaining).reduce(plus, nothing), fraction(units)));
    if (group === undefined) return "refused";
    let need = fraction(units);
    for (const l of group) {
      const take = atLeast(need, l.remaining) ? l.remaining : need;
      l.remaining = minus(l.remaining, take);
      need = minus(need, take);
    }
    book.payments.push({ claim: id, owner, units });
    book.backing -= units;
    return "accepted";
  }

  return {
    apply(step) {
      if (step.kind === "observe") return observe(step.effect);
      if (step.kind === "close") return close(step.period, step.earningsComplete);
      return claim(step);
    },
    witness: (): WitnessV2 => ({
      lots: book.lots.map(({ id, owner, authority, earned, remaining }) => ({ id, owner, authority, earned, remaining })),
      pots: book.pots.map(({ id, authority, remaining }) => ({ id, authority, remaining })),
      payments: book.payments.map(p => ({ ...p })),
      backing: book.backing,
      effects: [...book.effects].map(([id, { kind }]) => ({ id, kind })),
      held: book.held,
    }),
    // Persist amounts as canonical text and read them back through the stored-fraction codec.
    reopen() {
      const reread = (x: Exact): Exact => {
        const kept = defects.has("lossy-reopen") ? millionths(x) : x;
        const value = modelStored({ numerator: String(kept.numerator), denominator: String(kept.denominator) }, defects);
        assert.notEqual(value, "refused", "the model wrote a non-canonical fraction");
        return value as Exact;
      };
      return modelSession(scope, defects, {
        lots: book.lots.map(l => ({ ...l, earned: reread(l.earned), remaining: reread(l.remaining) })),
        pots: book.pots.map(p => ({ ...p, remaining: reread(p.remaining) })),
        payments: book.payments.map(p => ({ ...p })), backing: book.backing,
        effects: new Map(book.effects), closes: new Map(book.closes), held: book.held,
      });
    },
  };
}

function model(defect?: Defect): LedgerContractImplementationV2 {
  const defects = new Set<Defect>(defect === undefined ? [] : [defect]);
  return {
    session: scope => modelSession(scope, defects),
    holderWeights: period => modelWeights(period, defects),
    storedFraction: stored => modelStored(stored, defects),
  };
}

const v1Passes = ["unknown-source-not-observed", "zero-creator-no-credit", "invalid-split-no-credit", "native-receipt-binding"];
const v2Cases = ["fractions-carry-and-lots", "holder-history-and-coverage", "earning-collection-and-effect-identity"];

test("F5 contract kit v2: an independent exact model passes all three v2 cases", () => {
  const results = runContractKit({ ...fixtureControl, v2: model() });
  assert.deepEqual(results.filter(row => row.status === "fail" || row.status === "frontier-pending"), []);
  assert.deepEqual(results.filter(row => row.status === "pass").map(row => row.id), [...v1Passes, ...v2Cases]);
  assert.equal(results.filter(row => row.status === "vector-needed").length, 9);
  // Without the port, all three cases keep their original deferral reasons.
  const v1 = runContractKit(fixtureControl).filter(row => v2Cases.includes(row.id));
  assert.deepEqual(v1.map(row => row.status), ["vector-needed", "vector-needed", "vector-needed"]);
  assert.ok(v1.every(row => typeof row.reason === "string" && row.reason !== "" && !row.reason.startsWith("the v2 port")));
});

test("F5 contract kit v2: each seeded model defect fails its case", () => {
  const seeded: readonly (readonly [Defect, string, string?])[] = [
    ["millionths", "fractions-carry-and-lots"], ["combine-authorities", "fractions-carry-and-lots"],
    ["lossy-reopen", "fractions-carry-and-lots"], ["lenient-stored", "fractions-carry-and-lots"],
    ["count-excluded", "holder-history-and-coverage"], ["ingest-order", "holder-history-and-coverage"],
    ["quiet-reclose", "holder-history-and-coverage"], ["partial-close", "holder-history-and-coverage"],
    ["late-redistribute", "holder-history-and-coverage"], ["drop-empty-pool", "holder-history-and-coverage"],
    ["collection-earns", "earning-collection-and-effect-identity"], ["count-duplicates", "earning-collection-and-effect-identity"],
    ["unfinal-earns", "earning-collection-and-effect-identity"], ["default-invocation", "earning-collection-and-effect-identity"],
    ["quiet-conflict", "earning-collection-and-effect-identity"], ["ignore-genesis", "earning-collection-and-effect-identity"],
    ["attribution-unchecked", "earning-collection-and-effect-identity"], ["unbacked-claim", "earning-collection-and-effect-identity"],
    // A missing time or amount filled with zero fails on its own row.
    ["default-time", "earning-collection-and-effect-identity", "missing occurrence time: changed an economic witness"],
    ["default-units", "earning-collection-and-effect-identity", "missing units: changed an economic witness"],
  ];
  for (const [defect, id, expected] of seeded) {
    const row = runContractKit({ ...fixtureControl, v2: model(defect) }).find(result => result.id === id);
    assert.equal(row?.status, "fail", defect + " was not caught: " + JSON.stringify(row));
    assert.ok(row?.reason, defect + ": a failure needs its assertion message");
    if (expected !== undefined) assert.ok(row.reason.startsWith(expected), defect + " failed on another check: " + row.reason);
  }
});

test("F5 contract kit v2: a partial port stays vector-needed", () => {
  const { session, holderWeights, storedFraction } = model();
  const partial: readonly (readonly [object, string, string])[] = [
    [{ session, holderWeights }, "fractions-carry-and-lots", "storedFraction"],
    [{ session, storedFraction }, "holder-history-and-coverage", "holderWeights"],
    [{ holderWeights, storedFraction }, "earning-collection-and-effect-identity", "session"],
  ];
  for (const [port, id, member] of partial) {
    const row = runContractKit({ ...fixtureControl, v2: port as LedgerContractImplementationV2 }).find(result => result.id === id);
    assert.deepEqual([row?.status, row?.reason], ["vector-needed", "the v2 port lacks " + member]);
  }
});

test("F5 contract kit v2: exceptions count as pending only for F5", () => {
  const throwing = (thrown: Error): LedgerContractImplementationV2 => ({
    session: () => { throw thrown; }, holderWeights: () => { throw thrown; }, storedFraction: () => { throw thrown; },
  });
  const pending = runContractKit({ ...fixtureControl, v2: throwing(new FrontierPendingError("F5", "synthetic-v2")) });
  assert.deepEqual(pending.filter(row => v2Cases.includes(row.id)).map(row => row.status),
    ["frontier-pending", "frontier-pending", "frontier-pending"]);
  for (const thrown of [new Error("frontier pending"), new FrontierPendingError("F3", "synthetic-wrong-item")]) {
    const results = runContractKit({ ...fixtureControl, v2: throwing(thrown) });
    assert.deepEqual(results.filter(row => v2Cases.includes(row.id)).map(row => row.status), ["fail", "fail", "fail"]);
  }
});

test("F5 contract kit v2: malformed witnesses fail closed", () => {
  const reshaped = (change: (w: WitnessV2) => object): LedgerContractImplementationV2 => {
    const inner = model();
    const wrap = (s: LedgerSessionV2): LedgerSessionV2 => ({
      apply: step => s.apply(step), witness: () => change(s.witness()) as WitnessV2, reopen: () => wrap(s.reopen()),
    });
    return { ...inner, session: scope => wrap(inner.session(scope)) };
  };
  const doubled = (x: Exact) => ({ numerator: x.numerator * 2n, denominator: x.denominator * 2n });
  const changes: readonly ((w: WitnessV2) => object)[] = [
    w => ({ ...w, held: undefined }),
    w => ({ ...w, lots: w.lots.map(l => ({ ...l, remaining: doubled(l.remaining) })) }),
    w => ({ ...w, lots: w.lots.map(l => ({ ...l, earned: { numerator: Number(l.earned.numerator), denominator: 1 } })) }),
    w => ({ ...w, lots: w.lots.map(l => ({ ...l, authority: "" })) }),
    w => ({ ...w, effects: [...w.effects, ...w.effects] }),
    w => ({ ...w, backing: -1n }),
  ];
  for (const [i, change] of changes.entries()) {
    const results = runContractKit({ ...fixtureControl, v2: reshaped(change) });
    assert.deepEqual(results.filter(row => v2Cases.includes(row.id)).map(row => row.status), ["fail", "fail", "fail"],
      "malformed witness " + i);
  }
});

// CLAUDE-money-ledger-011: no todo test exists for the nine cases still deferred. They report
// vector-needed for any implementation that returns. The meta-tests above pin this.
// The kit runs against the F5 synthetic sessions in
// packages/frontier-ledger/test/contract.synthetic.test.ts: 7 pass, 9 vector-needed and 0 fail.
// Its v2 port drives the three cases above. The §5a.3.N tests in
// packages/frontier-ledger/test/accounting.test.ts and contract.synthetic.test.ts drive all twelve
// §5a.3 vectors directly. The remaining gap is finding R3-G5-001 in docs/audit/R3-FINDINGS.json.

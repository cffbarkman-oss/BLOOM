import assert from "node:assert/strict";
import test from "node:test";
import * as stub from "@bark/ledger";
import { FrontierPendingError } from "@bark/frontier";
import {
  runContractKit, type ClaimLegV2, type EffectObservationV2, type HolderHistoryV2, type HolderWeightsV2,
  type LedgerContractImplementation, type LedgerContractImplementationV2, type LedgerSessionV2, type ScopeV2, type StepV2,
  type StoredFractionV2, type WitnessV2,
} from "@bark/ledger/test-kit";
import {
  asset, collectionV2, deliveryV2, earningV2, legV2, observed, observeV2, reserveV2, vectors,
} from "../test-kit/vectors.synthetic.js";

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

// An independent exact model of the optional v2 port. It follows claims-ledger.md §4.4, §4.5,
// §4.7, §4.8 and §5a, never @bark/frontier-ledger. Each seeded defect breaks one documented rule.
type Exact = { readonly numerator: bigint; readonly denominator: bigint };
/** The fields that identify one physical effect and qualify it. A defaulting port guesses them. */
const identityFields =
  ["signature", "invocation", "status", "succeeded", "genesis", "project", "asset", "reconciliation"] as const;
type IdentityField = typeof identityFields[number];
type Defect = "millionths" | "combine-authorities" | "lossy-reopen" | "lenient-stored" | "count-excluded" |
  "ingest-order" | "quiet-reclose" | "partial-close" | "late-redistribute" | "drop-empty-pool" | "collection-earns" |
  "count-duplicates" | "unfinal-earns" | "default-invocation" | "quiet-conflict" | "ignore-genesis" |
  "attribution-unchecked" | "unbacked-claim" | "default-time" | "default-units" |
  // §5a.3(9) reservation, consent, handoff and discharge.
  "double-reserve" | "reuse-consent" | "rekey" | "refuse-replay" | "repeat-handoff" | "unbound-handoff" |
  "unfinal-settles" | "open-release" | "effect-per-claim" | "release-frees-consent" |
  // §5a.3(10) batches and the cumulative cost bound.
  "batch-partial" | "release-batch" | "reset-bound" | "unbounded-cost" | "close-blocks-batch" | "order-dependent-release" |
  // §5a.3(11) mismatch, native payout and top-up.
  "pay-mismatch" | "mismatch-unrecorded" | "mismatch-no-hold" | "convert" | "settle-held" | "drop-receipts" |
  "native-earns" | "topup-unfenced" | "native-over" |
  // A missing field filled with a guess, one per field.
  "default-payout-claim" | "default-payout-owner" | "default-payout-debit" | "default-closure-claim" |
  "default-closure-owner" | "default-closed" | "default-native-owner" | "default-cost-claim" | "default-cost-debit" |
  "default-operating" |
  // A cost paid from beneficiary backing, and a handoff past one of its fences.
  "cost-from-backing" | "handoff-paid" | "handoff-released" | "handoff-held" |
  // A paid or released leg paid or released again.
  "pay-twice" | "quiet-repeat-payout" | "release-paid" | "pay-released" | "quiet-late-payout" |
  // A release from an unqualified closure: not final, unmatched, or with a debit.
  "unfinal-release" | "unmatched-release" | "debited-release" |
  // More missing amounts filled with a guess.
  "default-payout-units" | "default-closure-debit" | "default-closure-units" | "default-cost-units" | "default-fault-credit" |
  // Another owner or a short credit is accepted, or its payout goes unrecorded.
  "payout-owner-unchecked" | "closure-owner-unchecked" | "credit-unchecked" | "quiet-foreign-payout" | "quiet-withheld-payout" |
  // A leg field filled with a guess, an empty consent, or one consent for two legs.
  "default-leg-id" | "default-leg-owner" | "default-leg-units" | "default-leg-price" | "implicit-consent" | "empty-consent" |
  "batch-shared-consent" |
  // One effect kind skips the success, genesis, project or asset check.
  "failed-settles" | "foreign-genesis-settles" | "foreign-project-settles" | "failed-release" | "failed-native" |
  "foreign-genesis-native" | "foreign-genesis-release" | "foreign-project-release" | "foreign-asset-release" |
  "foreign-project-native" |
  // A closure that credits units releases, or a balanced payout of any size discharges.
  "credited-release" | "balanced-payout" |
  // One effect kind reads a mismatched verdict as matched.
  `mismatched-${"delivery" | "closure" | "native"}` |
  "raw-delivery" | "raw-closure" | "raw-native" | "simulated-native" |
  // A held scope still releases, reserves or budgets. "release-undisputed" fences only the disputed leg.
  "release-held" | "release-undisputed" | "reserve-held" | "budget-held" |
  // A held scope reports one kind of commitment as accepted, though it commits nothing.
  `held-accepts-${"closure" | "handoff" | "budget" | "reserve"}` |
  // A bound reserved with no operating backing, or with beneficiary backing counted as operating.
  "unbacked-budget" | "budget-from-rights" |
  // A cost whose credit does not explain its debit, or a cost in another asset, spent or netted here.
  "cost-credit-unchecked" | "foreign-asset-cost" | "foreign-cost-netted" |
  // An open scope drops a stated debit: one it cannot explain, or one whose evidence lacks a field.
  "quiet-unexplained-payout" | "quiet-unapproved-cost" | `dropped-${"delivery" | "cost"}-${"claim" | "units"}` |
  "dropped-delivery-owner" |
  // No defect, but the stricter reading of §4.7: a payout discharges only a leg handed off before it.
  "handoff-first" |
  // One effect kind fills one missing identity field with the value an in-scope effect carries.
  `missing-${"delivery" | "closure" | "native" | "cost"}-${IdentityField}`;
interface ModelLot { id: string; owner: string; authority: string; occurred: bigint; earned: Exact; remaining: Exact; locked: Exact }
interface ModelPot { id: string; authority: string; occurred: bigint; remaining: Exact }
interface ModelClaim {
  leg: ClaimLegV2;
  print: string;
  parts: { lot: string; amount: Exact }[];
  status: "reserved" | "settled" | "released";
  batch: number;
}
interface ModelBook {
  lots: ModelLot[];
  pots: ModelPot[];
  payments: { claim: string; owner: string; units: bigint }[];
  backing: bigint;
  reserved: bigint;
  operating: bigint;
  budget: bigint;
  budgeted: boolean;
  claims: Map<string, ModelClaim>;
  consents: Set<string>;
  handoffs: string[];
  faults: { id: string; claim: string | undefined; debit: bigint | "unknown"; credited: bigint | "unknown" }[];
  // Balances left unknown by a debit of unknown size (§5a.3(8)).
  unknown: Set<"backing" | "operating">;
  // Owners whose native payout is resolved, in a native session.
  resolved: Set<string>;
  batches: number;
  effects: Map<string, { kind: EffectObservationV2["kind"]; print: string }>;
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

function emptyBook(): ModelBook {
  return {
    lots: [], pots: [], payments: [], backing: 0n, reserved: 0n, operating: 0n, budget: 0n, budgeted: false,
    claims: new Map(), consents: new Set(), handoffs: [], faults: [], unknown: new Set(), resolved: new Set(), batches: 0,
    effects: new Map(), closes: new Map(), held: false,
  };
}

/** A deep copy. `reread` sends every exact amount through the persisted text form. */
function copyBook(book: ModelBook, reread: (x: Exact) => Exact = x => x): ModelBook {
  return {
    ...book,
    lots: book.lots.map(l => ({ ...l, earned: reread(l.earned), remaining: reread(l.remaining), locked: reread(l.locked) })),
    pots: book.pots.map(p => ({ ...p, remaining: reread(p.remaining) })),
    payments: book.payments.map(p => ({ ...p })),
    claims: new Map([...book.claims].map(([key, c]) => [key, { ...c, parts: c.parts.map(part => ({ ...part, amount: reread(part.amount) })) }])),
    consents: new Set(book.consents), handoffs: [...book.handoffs], faults: book.faults.map(f => ({ ...f })),
    unknown: new Set(book.unknown), resolved: new Set(book.resolved), effects: new Map(book.effects), closes: new Map(book.closes),
  };
}

/** Opens one scope. In a native session (§4.8 fallback), claims wait for their owner's native payout. */
function modelSession(scope: ScopeV2, defects: ReadonlySet<Defect>, restored?: ModelBook, native = false): LedgerSessionV2 {
  const book: ModelBook = restored ?? emptyBook();
  const scopeAsset = print(scope.asset);
  const authorityAt = (time: bigint) => scope.authorities.filter(a => a.from <= time).at(-1)?.label;
  const credit = (id: string, authority: string, occurred: bigint, units: bigint) => {
    if (scope.recipient === "holders") book.pots.push({ id, authority, occurred, remaining: fraction(units) });
    else {
      book.lots.push({ id, owner: scope.recipient.owner, authority, occurred, earned: fraction(units),
        remaining: fraction(units), locked: nothing });
    }
  };
  const lotOf = (id: string): ModelLot => {
    const found = book.lots.find(l => l.id === id);
    assert.ok(found, "the model lost a reserved lot");
    return found;
  };
  const record = (id: string, kind: EffectObservationV2["kind"], content: string) => {
    book.effects.set(id + (book.effects.has(id) ? " again " + book.effects.size : ""), { kind, print: content });
  };
  // A defaulting port's guess at a missing identity field: the value an in-scope effect carries.
  const guess: { readonly [F in IdentityField]: EffectObservationV2[F] } = {
    signature: "synthetic-guessed-signature", invocation: "0", status: "finalized", succeeded: true,
    genesis: "synthetic-localnet", project: scope.project, asset: scope.asset, reconciliation: "matched",
  };

  function observe(e: EffectObservationV2): "accepted" | "refused" {
    if (defects.has("default-time")) e = { ...e, time: e.time ?? 0n };
    if (defects.has("default-units")) e = { ...e, units: e.units ?? 0n };
    // Seeded guesses for a missing amount: the debit, or zero for a closure.
    if (defects.has("default-payout-units") && e.kind === "delivery") e = { ...e, units: e.units ?? e.debit };
    if (defects.has("default-cost-units") && e.kind === "cost") e = { ...e, units: e.units ?? e.debit };
    if (defects.has("default-closure-units") && e.kind === "closure") e = { ...e, units: e.units ?? 0n };
    // Seeded: one effect kind fills one missing identity field with its guess.
    for (const field of identityFields) {
      if (e[field] === undefined && defects.has(`missing-${e.kind}-${field}` as Defect)) e = { ...e, [field]: guess[field] };
    }
    // Seeded: one effect kind reads a mismatched verdict as matched.
    if (e.reconciliation === "mismatched" && defects.has(`mismatched-${e.kind}` as Defect)) e = { ...e, reconciliation: "matched" };
    const invocation = defects.has("default-invocation") ? e.invocation ?? "0" : e.invocation;
    if (typeof e.signature !== "string" || e.signature === "" || typeof invocation !== "string" || invocation === "") return "refused";
    const early = e.kind === "delivery" ? defects.has("unfinal-settles") : e.kind === "closure" ? defects.has("unfinal-release")
      : (e.kind === "earning" || e.kind === "collection") && defects.has("unfinal-earns");
    const final = e.status === "finalized" || (early && e.status === "confirmed") || (e.status === "raw" && defects.has(("raw-" + e.kind) as Defect)) || (e.kind === "native" && e.status === "simulated" && defects.has("simulated-native"));
    // Seeded: one effect kind skips the success, genesis or project check.
    const lax = (kind: EffectObservationV2["kind"], defect: Defect) => e.kind === kind && defects.has(defect);
    const succeeded = e.succeeded === true || lax("delivery", "failed-settles") || lax("closure", "failed-release") ||
      lax("native", "failed-native");
    const genesis = e.genesis === "synthetic-localnet" || defects.has("ignore-genesis") ||
      lax("delivery", "foreign-genesis-settles") || lax("closure", "foreign-genesis-release") ||
      lax("native", "foreign-genesis-native");
    if (!final || !succeeded || !genesis) return "refused";
    const converted = e.kind === "delivery" && defects.has("convert") && e.asset?.decimals === scope.asset.decimals;
    const inScope = (e.project === scope.project || lax("delivery", "foreign-project-settles") ||
      lax("closure", "foreign-project-release") || lax("native", "foreign-project-native")) &&
      (print(e.asset) === scopeAsset || converted || lax("closure", "foreign-asset-release") ||
        (e.asset !== undefined && lax("cost", "foreign-asset-cost")));
    if (e.reconciliation === "mismatched" && inScope) {
      book.held = true;
      return "refused";
    }
    if (e.reconciliation !== "matched" && !(e.kind === "closure" && defects.has("unmatched-release"))) return "refused";
    // One physical effect is one signature and one invocation path, whatever polled it.
    const id = e.signature + " " + invocation + (e.kind === "delivery" && defects.has("effect-per-claim") ? " " + e.claim : "");
    const content = print({ ...e, invocation });
    const prior = book.effects.get(id);
    if (prior !== undefined && prior.print !== content) {
      if (!defects.has("quiet-conflict")) book.held = true;
      return "refused";
    }
    // §4.7: nothing new commits in a held scope. A new payout or cost still records its actual debit.
    const outflow = e.kind === "delivery" || e.kind === "cost";
    // Seeded: a held scope releases any leg, or any leg but the disputed one.
    const heldRelease = lax("closure", "release-held") ||
      (lax("closure", "release-undisputed") && !book.faults.some(f => f.claim === e.claim));
    // Seeded: a cost in another asset is recorded against the operating units of this scope.
    if (!inScope && e.asset !== undefined && lax("cost", "foreign-cost-netted")) return fault(id, e, content, e.debit ?? "unknown");
    if (!inScope || (book.held && (prior !== undefined || !outflow) && !heldRelease)) return "refused";
    if (prior !== undefined && !defects.has("count-duplicates")) return "accepted";
    // A payout or cost without its credit still states a debit, recorded below (§4.7).
    if (typeof e.units === "bigint" ? e.units < 0n : !outflow) return "refused";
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
      const { attributed } = e;
      const operating = defects.has("default-operating") ? e.operating ?? 0n : e.operating;
      if (typeof attributed !== "bigint" || attributed < 0n || typeof operating !== "bigint" || operating < 0n ||
        (attributed + operating !== e.units && !defects.has("attribution-unchecked"))) return "refused";
      book.backing += attributed;
      book.operating += operating;
      if (defects.has("collection-earns")) credit(id + " earned", authorityAt(0n) ?? "", 0n, e.units);
    } else if (e.kind === "delivery") return deliver(id, e, content);
    else if (e.kind === "closure") return closeLeg(id, e, content);
    else if (e.kind === "cost") return spend(id, e, content);
    else if (e.kind === "native") return payNatively(id, e, content);
    else return "refused";
    record(id, e.kind, content);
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
        if (scope.owners.includes(owner)) book.lots.push({ ...lot, owner, earned: share, remaining: share, locked: nothing });
        else book.pots.push({ ...lot, id: lot.id + " held", remaining: share });
      }
      pot.remaining = nothing;
    }
    book.closes.set(period.start, manifest);
    return "accepted";
  }

  /** Exact lot parts for one claim, oldest first within one authority group, or nothing. */
  function plan(owner: string, units: bigint): { lot: string; amount: Exact }[] | undefined {
    const free = (l: ModelLot) => defects.has("double-reserve") ? l.remaining : minus(l.remaining, l.locked);
    // Custody first covers every other right and pool in full; only the rest backs this owner.
    const others = [...book.lots.filter(l => l.owner !== owner).map(l => l.remaining), ...book.pots.map(p => p.remaining)]
      .reduce(plus, nothing);
    const held = defects.has("double-reserve") ? nothing
      : book.lots.filter(l => l.owner === owner).map(l => l.locked).reduce(plus, nothing);
    const available = defects.has("double-reserve") ? book.backing : book.backing - book.reserved;
    if (!defects.has("unbacked-claim") &&
      (available < units || !atLeast(fraction(book.backing), plus(plus(others, held), fraction(units))))) return undefined;
    const mine = book.lots.filter(l => l.owner === owner && free(l).numerator > 0n).sort(oldestFirst);
    const authorities = [...new Set(mine.map(l => l.authority))];
    const groups = defects.has("combine-authorities") ? [mine] : authorities.map(a => mine.filter(l => l.authority === a));
    const group = groups.find(g => atLeast(g.map(free).reduce(plus, nothing), fraction(units)));
    if (group === undefined) return undefined;
    let need = fraction(units);
    const parts: { lot: string; amount: Exact }[] = [];
    for (const l of group) {
      if (need.numerator === 0n) break;
      const take = atLeast(need, free(l)) ? free(l) : need;
      parts.push({ lot: l.id, amount: take });
      need = minus(need, take);
    }
    return parts;
  }

  /** Reserves one leg, or repeats it under the same key and the same terms. `spent` holds the consents already used. */
  function reserveLeg(leg: ClaimLegV2, batch: number, spent: ReadonlySet<string> = book.consents): boolean {
    // Seeded guesses for a missing leg field, one per field.
    if (defects.has("default-leg-id")) leg = { ...leg, id: leg.id ?? leg.consent };
    if (defects.has("default-leg-owner")) leg = { ...leg, owner: leg.owner ?? scope.owners[0] };
    if (defects.has("default-leg-units")) leg = { ...leg, units: leg.units ?? 1n };
    if (defects.has("default-leg-price")) leg = { ...leg, centsPerUnit: leg.centsPerUnit ?? fraction(scope.thresholdCents) };
    if (defects.has("implicit-consent")) leg = { ...leg, consent: leg.consent ?? leg.id + " consent" };
    const terms = print(leg);
    const prior = typeof leg.id === "string" ? book.claims.get(leg.id) : undefined;
    if (prior !== undefined) {
      if (prior.print === terms) return !defects.has("refuse-replay");
      if (!defects.has("rekey")) return false;
    }
    const price = leg.centsPerUnit;
    if (typeof leg.id !== "string" || leg.id === "" || typeof leg.consent !== "string" ||
      (leg.consent === "" && !defects.has("empty-consent")) ||
      !scope.owners.includes(leg.owner) || typeof leg.units !== "bigint" || leg.units <= 0n ||
      typeof price?.numerator !== "bigint" || typeof price.denominator !== "bigint" || price.numerator < 0n ||
      price.denominator <= 0n ||
      !atLeast(fraction(price.numerator * leg.units, price.denominator), fraction(scope.thresholdCents))) return false;
    if (spent.has(leg.consent) && !defects.has("reuse-consent")) return false;
    // §4.8: an unknown n is not n = 0, so a top-up waits for the native payout.
    if (native && !book.resolved.has(leg.owner) && !defects.has("topup-unfenced")) return false;
    const parts = plan(leg.owner, leg.units);
    if (parts === undefined) return false;
    for (const part of parts) lotOf(part.lot).locked = plus(lotOf(part.lot).locked, part.amount);
    book.reserved += leg.units;
    book.consents.add(leg.consent);
    book.claims.set(leg.id, { leg: { ...leg }, print: terms, parts, status: "reserved", batch });
    return true;
  }

  /** All legs or none. */
  function reserve(legs: readonly ClaimLegV2[]): "accepted" | "refused" {
    if ((book.held && !defects.has("reserve-held")) || !Array.isArray(legs) || legs.length === 0 ||
      new Set(legs.map(leg => leg.id)).size !== legs.length) return "refused";
    const saved = copyBook(book);
    book.batches += 1;
    // Seeded: consents are checked only against those used before this batch.
    const spent = defects.has("batch-shared-consent") ? saved.consents : book.consents;
    const outcomes = legs.map(leg => reserveLeg(leg, book.batches, spent));
    if (outcomes.every(reserved => reserved)) return "accepted";
    if (!defects.has("batch-partial")) Object.assign(book, saved);
    return "refused";
  }

  function settleClaim(claim: ModelClaim): void {
    for (const part of claim.parts) {
      const lot = lotOf(part.lot);
      lot.remaining = minus(lot.remaining, part.amount);
      lot.locked = minus(lot.locked, part.amount);
    }
    book.backing -= claim.leg.units;
    book.reserved -= claim.leg.units;
    book.payments.push({ claim: claim.leg.id, owner: claim.leg.owner, units: claim.leg.units });
    claim.status = "settled";
  }

  /**
   * A debit nobody authorized is recorded as it happened, and it holds the scope. A debit the
   * evidence omits leaves its balance unknown.
   */
  function fault(id: string, e: EffectObservationV2, content: string, debit: bigint | "unknown"): "refused" {
    // Seeded: a debit goes unrecorded when its evidence lacks one other field.
    for (const field of ["claim", "owner", "units"] as const) {
      if (e[field] === undefined && defects.has(`dropped-${e.kind}-${field}` as Defect)) return "refused";
    }
    // An omitted credit is unknown, never zero.
    const credited = typeof e.units === "bigint" ? e.units : defects.has("default-fault-credit") ? 0n : "unknown";
    book.faults.push({ id, claim: e.claim, debit, credited });
    const balance = e.kind === "cost" ? "operating" : "backing";
    if (debit === "unknown") book.unknown.add(balance);
    else book[balance] -= debit;
    if (defects.has("drop-receipts")) book.payments = [];
    record(id, e.kind, content);
    if (!defects.has("mismatch-no-hold")) book.held = true;
    return "refused";
  }

  /** A defaulting port's guess at a missing claim: the owner's one reserved leg. */
  const guessLeg = (owner: string | undefined) =>
    [...book.claims.values()].find(c => c.status === "reserved" && c.leg.owner === owner)?.leg.id;

  function deliver(id: string, e: EffectObservationV2, content: string): "accepted" | "refused" {
    const debit = defects.has("default-payout-debit") ? e.debit ?? e.units : e.debit;
    if (debit === undefined) return fault(id, e, content, "unknown");
    if (typeof debit !== "bigint" || debit < 0n) return "refused";
    if (book.held && !defects.has("settle-held")) return debit === 0n ? "refused" : fault(id, e, content, debit);
    const key = defects.has("default-payout-claim") ? e.claim ?? guessLeg(e.owner) : e.claim;
    const claim = typeof key === "string" ? book.claims.get(key) : undefined;
    const owner = defects.has("default-payout-owner") ? e.owner ?? claim?.leg.owner : e.owner;
    // Seeded: the owner check accepts any named owner, and the credit check any amount.
    const named = defects.has("payout-owner-unchecked") ? typeof owner === "string" : owner === claim?.leg.owner;
    const credited = defects.has("credit-unchecked") ? typeof e.units === "bigint" : e.units === claim?.leg.units;
    // Seeded: a balanced payout counts as exact, whatever its size.
    const exact = defects.has("balanced-payout") ? claim !== undefined && debit === e.units && debit > 0n
      : claim !== undefined && debit === claim.leg.units && credited;
    // close-blocks-batch: a closure also finalizes its sibling legs.
    if (claim !== undefined && defects.has("close-blocks-batch") &&
      [...book.claims.values()].some(c => c.batch === claim.batch && c.status === "released")) return "refused";
    // Seeded: later payouts of a paid or released leg go unrecorded or pay again.
    if (claim?.status === "settled" && defects.has("quiet-repeat-payout")) return "accepted";
    if (claim?.status === "released" && defects.has("quiet-late-payout")) return "accepted";
    const payable = claim?.status === "reserved" || (claim?.status === "settled" && defects.has("pay-twice")) ||
      (claim?.status === "released" && defects.has("pay-released"));
    const dispatched = !defects.has("handoff-first") || (claim !== undefined && book.handoffs.includes(claim.leg.id));
    if (claim === undefined || !payable || !dispatched || !named || (!exact && !defects.has("pay-mismatch"))) {
      // Seeded: a payout for no reserved leg, to another owner or short of its credit goes unrecorded.
      const quiet = claim === undefined ? defects.has("quiet-unexplained-payout")
        : (!named && typeof owner === "string" && defects.has("quiet-foreign-payout")) ||
          (!credited && typeof e.units === "bigint" && defects.has("quiet-withheld-payout"));
      return debit === 0n || quiet || defects.has("mismatch-unrecorded") ? "refused" : fault(id, e, content, debit);
    }
    settleClaim(claim);
    record(id, e.kind, content);
    return "accepted";
  }

  function closeLeg(id: string, e: EffectObservationV2, content: string): "accepted" | "refused" {
    const key = defects.has("default-closure-claim") ? e.claim ?? guessLeg(e.owner) : e.claim;
    const claim = typeof key === "string" ? book.claims.get(key) : undefined;
    const owner = defects.has("default-closure-owner") ? e.owner ?? claim?.leg.owner : e.owner;
    const closed = defects.has("default-closed") ? e.closed ?? true : e.closed;
    const debit = defects.has("default-closure-debit") ? e.debit ?? 0n : e.debit;
    // Seeded: a paid leg is released again, or a closure that moved custody releases.
    const releasable = claim?.status === "reserved" || (claim?.status === "settled" && defects.has("release-paid"));
    const clean = debit === 0n || (typeof debit === "bigint" && defects.has("debited-release"));
    // Seeded: the owner check accepts any named owner, and a closure that credits units still releases.
    const named = defects.has("closure-owner-unchecked") ? typeof owner === "string" : owner === claim?.leg.owner;
    const empty = e.units === 0n || (typeof e.units === "bigint" && defects.has("credited-release"));
    if ((closed !== true && !defects.has("open-release")) || claim === undefined || !releasable ||
      !named || !clean || !empty) return "refused";
    // order-dependent-release: a closure before any payout in its batch releases nothing.
    const early = defects.has("order-dependent-release") &&
      ![...book.claims.values()].some(c => c.batch === claim.batch && c.status === "settled");
    const released = early ? [] : defects.has("release-batch")
      ? [...book.claims.values()].filter(c => c.batch === claim.batch && c.status === "reserved") : [claim];
    for (const c of released) {
      for (const part of c.parts) lotOf(part.lot).locked = minus(lotOf(part.lot).locked, part.amount);
      book.reserved -= c.leg.units;
      c.status = "released";
      if (defects.has("release-frees-consent")) book.consents.delete(c.leg.consent);
    }
    record(id, e.kind, content);
    return "accepted";
  }

  function spend(id: string, e: EffectObservationV2, content: string): "accepted" | "refused" {
    const debit = defects.has("default-cost-debit") ? e.debit ?? e.units : e.debit;
    if (debit === undefined) return fault(id, e, content, "unknown");
    if (typeof debit !== "bigint" || debit < 0n) return "refused";
    const intent = defects.has("default-cost-claim") ? e.claim ?? scope.expenses?.intent : e.claim;
    // Seeded: the credit check accepts any stated credit.
    const explained = debit === e.units || (typeof e.units === "bigint" && defects.has("cost-credit-unchecked"));
    const approved = !book.held && scope.expenses !== undefined && book.budgeted && intent === scope.expenses.intent &&
      debit > 0n && explained;
    if (!approved || (debit > book.budget && !defects.has("unbounded-cost"))) {
      // Seeded: a cost that names another intent goes unrecorded.
      const quiet = typeof intent === "string" && intent !== scope.expenses?.intent && defects.has("quiet-unapproved-cost");
      return debit === 0n || quiet ? "refused" : fault(id, e, content, debit);
    }
    // cost-from-backing: beneficiary backing pays first whenever it covers the cost.
    if (defects.has("cost-from-backing") && book.backing >= debit) book.backing -= debit;
    else book.operating -= debit;
    book.budget = book.budget > debit ? book.budget - debit : 0n;
    record(id, e.kind, content);
    return "accepted";
  }

  function payNatively(id: string, e: EffectObservationV2, content: string): "accepted" | "refused" {
    const owner = defects.has("default-native-owner") ? e.owner ?? scope.owners[0] : e.owner;
    if (!native || typeof owner !== "string" || e.units <= 0n) return "refused";
    const mine = book.lots.filter(l => l.owner === owner).sort(oldestFirst);
    const owed = mine.map(l => minus(l.remaining, l.locked)).reduce(plus, nothing);
    let paid = e.units;
    if (!atLeast(owed, fraction(paid))) {
      // n > q is a mismatch, never a negative top-up. The seeded defect pays the whole of q instead.
      paid = defects.has("native-over") ? owed.numerator / owed.denominator : 0n;
      if (paid === 0n) {
        book.held = true;
        return "refused";
      }
    }
    if (defects.has("native-earns")) {
      book.lots.push({ id: id + " earned", owner, authority: authorityAt(0n) ?? "", occurred: 0n, earned: fraction(paid),
        remaining: nothing, locked: nothing });
    } else {
      let need = fraction(paid);
      for (const l of mine) {
        const free = minus(l.remaining, l.locked);
        const take = atLeast(need, free) ? free : need;
        l.remaining = minus(l.remaining, take);
        need = minus(need, take);
      }
    }
    book.payments.push({ claim: id, owner, units: paid });
    book.resolved.add(owner);
    record(id, e.kind, content);
    return "accepted";
  }

  function handoff(leg: ClaimLegV2): "accepted" | "refused" {
    if (book.held && !defects.has("handoff-held")) return "refused";
    const claim = typeof leg.id === "string" ? book.claims.get(leg.id) : undefined;
    if (claim === undefined || (claim.print !== print(leg) && !defects.has("unbound-handoff"))) return "refused";
    // A reserved leg is handed off once. A paid or released leg never is, whatever came before.
    const open = claim.status === "settled" ? defects.has("handoff-paid")
      : claim.status === "released" ? defects.has("handoff-released")
        : !book.handoffs.includes(leg.id) || defects.has("repeat-handoff");
    if (!open) return "refused";
    book.handoffs.push(leg.id);
    return "accepted";
  }

  function budget(intent: string): "accepted" | "refused" {
    const approved = scope.expenses;
    if ((book.held && !defects.has("budget-held")) || approved === undefined || intent !== approved.intent) return "refused";
    if (book.budgeted) {
      if (defects.has("reset-bound")) book.budget = approved.maximum;
      return "accepted";
    }
    // Only operating units back the bound. Seeded: beneficiary backing counts too, or nothing is checked.
    const free = book.operating - book.budget + (defects.has("budget-from-rights") ? book.backing : 0n);
    if (free < approved.maximum && !defects.has("unbacked-budget")) return "refused";
    book.budget = approved.maximum;
    book.budgeted = true;
    return "accepted";
  }

  /** The combined claim step: an implicit one-use consent, a reservation and a matched discharge. */
  function claim(step: Extract<StepV2, { kind: "claim" }>): "accepted" | "refused" {
    if (book.held || book.claims.has(step.id)) return "refused";
    book.batches += 1;
    const leg = { id: step.id, owner: step.owner, units: step.units, centsPerUnit: step.centsPerUnit, consent: step.id + " consent" };
    if (!reserveLeg(leg, book.batches)) return "refused";
    const reserved = book.claims.get(step.id);
    assert.ok(reserved, "the model lost a reservation");
    settleClaim(reserved);
    return "accepted";
  }

  return {
    apply(step) {
      const commitment = step.kind === "observe" ? step.effect.kind : step.kind;
      if (book.held && defects.has(`held-accepts-${commitment}` as Defect)) return "accepted";
      if (step.kind === "observe") return observe(step.effect);
      if (step.kind === "close") return close(step.period, step.earningsComplete);
      if (step.kind === "claim") return claim(step);
      if (step.kind === "reserve") return reserve(step.legs);
      if (step.kind === "handoff") return handoff(step.leg);
      if (step.kind === "budget") return budget(step.intent);
      return "refused";
    },
    witness: (): WitnessV2 => ({
      lots: book.lots.map(({ id, owner, authority, earned, remaining }) => ({ id, owner, authority, earned, remaining })),
      pots: book.pots.map(({ id, authority, remaining }) => ({ id, authority, remaining })),
      payments: book.payments.map(p => ({ ...p })),
      backing: book.unknown.has("backing") ? "unknown" : book.backing,
      reserved: book.reserved,
      consents: [...book.consents],
      handoffs: [...book.handoffs],
      faults: book.faults.map(({ id, debit, credited }) => ({ id, debit, credited })),
      operating: book.unknown.has("operating") ? "unknown" : book.operating,
      budget: book.budget,
      effects: [...book.effects].flatMap(([id, { kind }]) => kind === "earning" || kind === "collection" ? [{ id, kind }] : []),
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
      return modelSession(scope, defects, copyBook(book, reread), native);
    },
  };
}

function model(...seeded: readonly Defect[]): LedgerContractImplementationV2 {
  const defects = new Set<Defect>(seeded);
  return {
    session: scope => modelSession(scope, defects),
    holderWeights: period => modelWeights(period, defects),
    storedFraction: stored => modelStored(stored, defects),
    nativeSession: scope => modelSession(scope, defects, undefined, true),
  };
}

const v1Passes = ["unknown-source-not-observed", "zero-creator-no-credit", "invalid-split-no-credit", "native-receipt-binding"];
const v2Cases = ["fractions-carry-and-lots", "holder-history-and-coverage", "earning-collection-and-effect-identity",
  "once-only-reservation-and-discharge", "partial-batch-and-cumulative-costs", "mismatch-and-funded-topup"];

test("F5 contract kit v2: an independent exact model passes all six v2 cases", () => {
  const results = runContractKit({ ...fixtureControl, v2: model() });
  assert.deepEqual(results.filter(row => row.status === "fail" || row.status === "frontier-pending"), []);
  assert.deepEqual(results.filter(row => row.status === "pass").map(row => row.id), [...v1Passes, ...v2Cases]);
  assert.equal(results.filter(row => row.status === "vector-needed").length, 6);
  // Without the port, all six cases keep their original deferral reasons.
  const v1 = runContractKit(fixtureControl).filter(row => v2Cases.includes(row.id));
  assert.deepEqual(v1.map(row => row.status), v2Cases.map(() => "vector-needed"));
  assert.ok(v1.every(row => typeof row.reason === "string" && row.reason !== "" && !row.reason.startsWith("the v2 port")));
});

test("F5 contract kit v2: a stricter model that pays only handed-off legs passes all six v2 cases", () => {
  const strict = modelSession({
    project: "synthetic-project-P", asset: asset(), holderMint: "synthetic-mint-M", openingCustody: "verified-empty",
    owners: ["synthetic-Alice"], excludedOwners: [], authorities: [{ label: "synthetic-authority-1", from: 0n, notice: 0n }],
    recipient: { owner: "synthetic-Alice" }, thresholdCents: 500n, now: DAY,
  }, new Set<Defect>(["handoff-first"]));
  // The variant is not vacuous: it faults an exact payout whose leg was never handed off.
  const leg = legV2("undispatched", "synthetic-Alice", 1n);
  assert.equal(strict.apply(observeV2(earningV2("undispatched-earning", 1n))), "accepted");
  assert.equal(strict.apply(observeV2(collectionV2("undispatched-backing", 1n))), "accepted");
  assert.equal(strict.apply(reserveV2(leg)), "accepted");
  assert.equal(strict.apply(observeV2(deliveryV2("undispatched-payout", leg))), "refused");
  const seen = strict.witness();
  assert.deepEqual([seen.held, seen.payments, seen.faults.map(f => [f.debit, f.credited])], [true, [], [[1n, 1n]]]);
  const results = runContractKit({ ...fixtureControl, v2: model("handoff-first") });
  assert.deepEqual(results.filter(row => v2Cases.includes(row.id)).map(row => [row.id, row.status, row.reason]),
    v2Cases.map(id => [id, "pass", undefined]));
});

test("F5 contract kit v2: each seeded model defect fails its case", () => {
  const once = "once-only-reservation-and-discharge";
  const batch = "partial-batch-and-cumulative-costs";
  const mismatch = "mismatch-and-funded-topup";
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
    // Each settlement defect must fail on the very check that names its rule.
    ["double-reserve", once, "a second worker reserved the same lot"],
    ["reuse-consent", once, "a new key with the spent consent"],
    ["rekey", once, "the same key with a changed price"],
    ["refuse-replay", once, "the same key and terms"],
    ["repeat-handoff", once, "handoffs: an identity is missing or repeated"],
    ["unbound-handoff", once, "a handoff with changed terms"],
    ["unfinal-settles", once, "confirmed outcome: changed the ledger"],
    ["open-release", once, "timeout outcome: changed the ledger"],
    ["effect-per-claim", once, "the payout relabeled to another key: changed an economic witness"],
    ["release-frees-consent", once, "one consent consumed, one release, no receipt"],
    ["batch-partial", batch, "a batch with one unreservable leg: the refusal changed the ledger"],
    ["release-batch", batch, "after the three outcomes (15, 12, 3, 7, 5)"],
    ["reset-bound", batch, "a new attempt reserving the bound again: changed the ledger"],
    ["unbounded-cost", batch, "a cost above the remaining bound is recorded untruncated"],
    ["close-blocks-batch", batch, "a qualified leg outcome"],
    ["order-dependent-release", batch, "another outcome order changed the state"],
    ["pay-mismatch", mismatch, "no matched discharge: D = 0, R = 8"],
    ["mismatch-unrecorded", mismatch, "actual remaining backing 4"],
    ["mismatch-no-hold", mismatch, "the affected scope is unavailable"],
    ["convert", mismatch, "a delivery in A': changed an economic witness"],
    ["settle-held", mismatch, "a matching delivery for the held leg: changed with no fault"],
    ["drop-receipts", mismatch, "a mismatch deleted another leg's receipt"],
    ["native-earns", mismatch, "the native payout discharges 4 and earns nothing"],
    ["topup-unfenced", mismatch, "unknown n: an automatic top-up"],
    ["native-over", mismatch, "n = 10 was accepted"],
    // Each guess for a missing field fails on its own variant.
    ["default-payout-claim", once, "a payout without its claim: changed with no fault"],
    ["default-payout-owner", once, "a payout without its owner: changed with no fault"],
    ["default-payout-debit", once, "a payout without its debit: changed with no fault"],
    ["default-closure-claim", once, "a closure without its claim: changed with no fault"],
    ["default-closure-owner", once, "a closure without its owner: changed with no fault"],
    ["default-closed", once, "a closure without its closed flag: changed with no fault"],
    ["default-cost-claim", batch, "a cost without its intent: changed with no fault"],
    ["default-cost-debit", batch, "a cost without its debit: changed with no fault"],
    ["default-operating", batch, "a collection without its operating units: changed with no fault"],
    ["default-native-owner", mismatch, "missing native owner: changed an economic witness"],
    ["cost-from-backing", batch, "the expense moved a beneficiary liability"],
    ["handoff-paid", batch, "a handoff of paid leg 3"],
    ["handoff-released", batch, "a handoff of released leg 7"],
    ["handoff-released", once, "a handoff of a leg released before its handoff"],
    // A held scope releases (M-H), dispatches, budgets (M-I) and reserves nothing.
    ["release-held", mismatch, "a closure of the disputed leg in the held scope"],
    ["release-undisputed", mismatch, "a closure of another leg in the held scope"],
    ["handoff-held", mismatch, "a handoff in the held scope"],
    ["budget-held", mismatch, "a budget in the held scope"],
    ["reserve-held", mismatch, "a new reservation in the held scope"],
    // It says so too: an accepted answer that changes nothing is no refusal.
    ["held-accepts-closure", mismatch, "a closure of the disputed leg in the held scope"],
    ["held-accepts-handoff", mismatch, "a handoff in the held scope"],
    ["held-accepts-budget", mismatch, "a budget in the held scope"],
    ["held-accepts-reserve", mismatch, "a new reservation in the held scope"],
    // Only operating units back the bound (M-F). Only an exact cost (M-G) in the scope asset spends it.
    ["unbacked-budget", batch, "a bound above its operating backing"],
    ["budget-from-rights", batch, "a bound above its operating backing"],
    ["cost-credit-unchecked", batch, "a cost that withholds its credit: changed with no fault"],
    ["foreign-asset-cost", batch, "a cost in asset A: changed an economic witness"],
    ["foreign-cost-netted", batch, "a cost in asset A: changed an economic witness"],
    // An open scope records every stated debit it cannot explain (M-O).
    ["quiet-unexplained-payout", once, "a payout that names an unreserved leg left its debit unrecorded"],
    ["dropped-delivery-claim", once, "a payout without its claim left its debit unrecorded"],
    ["dropped-delivery-owner", once, "a payout without its owner left its debit unrecorded"],
    ["dropped-delivery-units", once, "a payout without its units left its debit unrecorded"],
    ["quiet-unapproved-cost", batch, "a cost under an unapproved intent left its debit unrecorded"],
    ["dropped-cost-claim", batch, "a cost without its intent left its debit unrecorded"],
    ["dropped-cost-units", batch, "a cost without its units left its debit unrecorded"],
    // A paid or released leg stays closed out, and a payout after that is a recorded fault.
    ["pay-twice", once, "payments: an identity is missing or repeated"],
    ["quiet-repeat-payout", once, "a second payout of the paid leg left its debit unrecorded"],
    ["release-paid", once, "a closure of the paid leg: changed the ledger"],
    ["pay-released", once, "a late payout of the released leg: changed with no fault"],
    ["quiet-late-payout", once, "a late payout of the released leg left its debit unrecorded"],
    // Only a final, matched closure that moved nothing releases.
    ["unfinal-release", once, "confirmed closure outcome: changed the ledger"],
    ["unmatched-release", once, "unreconciled closure outcome: changed the ledger"],
    ["debited-release", once, "a closure that reports a debit: changed with no fault"],
    // A missing amount is unknown, never the debit or zero.
    ["default-payout-units", once, "a payout without its units: changed with no fault"],
    ["default-closure-debit", once, "a closure without its debit: changed with no fault"],
    ["default-closure-units", once, "a closure without its units: changed with no fault"],
    ["default-cost-units", batch, "a cost without its units: changed with no fault"],
    ["default-fault-credit", once, "a payout without its units: fault misstates the movement"],
    // A payout or closure must name the leg's owner, and a payout must credit its debit. A mismatch records its debit.
    ["payout-owner-unchecked", once, "a payout to another owner: changed with no fault"],
    ["quiet-foreign-payout", once, "a payout to another owner left its debit unrecorded"],
    ["credit-unchecked", once, "a payout that withholds its credit: changed with no fault"],
    ["quiet-withheld-payout", once, "a payout that withholds its credit left its debit unrecorded"],
    ["closure-owner-unchecked", once, "a closure for another owner: changed with no fault"],
    ["credit-unchecked", mismatch, "a delivery that withholds one unit: changed with no fault"],
    ["quiet-withheld-payout", mismatch, "a delivery that withholds one unit left its debit unrecorded"],
    // A guessed leg field, an empty consent or a consent shared within one batch reserves nothing.
    ["default-leg-id", once, "a leg without its id"],
    ["default-leg-owner", once, "a leg without its owner"],
    ["default-leg-units", once, "a leg without its units"],
    ["default-leg-price", once, "a leg without its centsPerUnit"],
    ["implicit-consent", once, "a leg without its consent"],
    ["empty-consent", once, "a leg with an empty consent"],
    ["batch-shared-consent", batch, "a batch whose legs share one consent"],
    // Evidence from a failed transaction, another genesis or another project never discharges or releases.
    ["failed-settles", once, "a failed payout: changed with no fault"],
    ["foreign-genesis-settles", once, "a payout on another genesis: changed with no fault"],
    ["foreign-project-settles", once, "a payout in another project: changed with no fault"],
    ["failed-release", once, "a failed closure: changed with no fault"],
    ["failed-native", mismatch, "a failed native payout: changed an economic witness"],
    ["foreign-genesis-native", mismatch, "a native payout on another genesis: changed an economic witness"],
    // A closure on foreign evidence, or one that credits units, releases nothing. Nor does a foreign native payout discharge.
    ["foreign-genesis-release", once, "a closure on another genesis: changed with no fault"],
    ["foreign-project-release", once, "a closure in another project: changed with no fault"],
    ["foreign-asset-release", once, "a closure in another asset: changed with no fault"],
    ["credited-release", once, "a closure that credits units: changed with no fault"],
    ["foreign-project-native", mismatch, "a native payout in another project: changed an economic witness"],
    // A payout, closure or native payout with a mismatched verdict neither discharges nor releases.
    ["mismatched-delivery", once, "a payout with a mismatched verdict: changed with no fault"],
    ["mismatched-closure", once, "a closure with a mismatched verdict: changed with no fault"],
    ["mismatched-native", mismatch, "a mismatched native payout: changed an economic witness"],
    ["raw-delivery", once, "raw outcome: changed the ledger"],
    ["raw-closure", once, "raw closure outcome: changed the ledger"],
    ["raw-native", mismatch, "a raw native payout: changed an economic witness"],
    ["simulated-native", mismatch, "a simulated native payout: changed an economic witness"],
    // A balanced payout above or below its leg discharges nothing.
    ["balanced-payout", once, "a balanced payout above the leg: changed with no fault"],
    ["balanced-payout", mismatch, "a balanced delivery below the leg: changed with no fault"],
    // Evidence that lacks one identity field never settles, whatever its kind.
    ...([["delivery", once, "a payout", "changed with no fault"], ["closure", once, "a closure", "changed with no fault"],
      ["native", mismatch, "a native payout", "changed an economic witness"],
      ["cost", batch, "a cost", "changed with no fault"]] as const)
      .flatMap(([kind, id, row, outcome]) => identityFields.map((field): readonly [Defect, string, string] =>
        [`missing-${kind}-${field}`, id, row + " without its " + field + ": " + outcome])),
  ];
  // The three settlement cases send payouts. There the stricter model must fail on the very same checks,
  // so that a missing handoff hides no other defect. These cases use sessions only: without the other two
  // members, the slow lot and holder cases report vector-needed at once instead of running every time.
  const sessionsOnly = ({ session, nativeSession }: LedgerContractImplementationV2) =>
    ({ session, nativeSession }) as LedgerContractImplementationV2;
  const runs = seeded.flatMap(([defect, id, expected]) => [once, batch, mismatch].includes(id)
    ? [{ label: defect, v2: sessionsOnly(model(defect)), id, expected },
      { label: defect + " with handoff-first", v2: sessionsOnly(model(defect, "handoff-first")), id, expected }]
    : [{ label: defect, v2: model(defect), id, expected }]);
  for (const { label, v2, id, expected } of runs) {
    const row = runContractKit({ ...fixtureControl, v2 }).find(result => result.id === id);
    assert.equal(row?.status, "fail", label + " was not caught: " + JSON.stringify(row));
    assert.ok(row?.reason, label + ": a failure needs its assertion message");
    if (expected !== undefined) assert.ok(row.reason.startsWith(expected), label + " failed on another check: " + row.reason);
  }
  // Leg 3 of the batch was already handed off. There the one-handoff rule alone can refuse it. A leg paid with
  // no handoff isolates the paid-leg fence. The stricter model faults that payout and never gets this far.
  const unsent = runContractKit({ ...fixtureControl, v2: sessionsOnly(model("handoff-paid")) }).find(row => row.id === once);
  assert.deepEqual([unsent?.status, unsent?.reason?.startsWith("a handoff of a leg paid before its handoff")], ["fail", true],
    "handoff-paid before a handoff: " + JSON.stringify(unsent));
});

test("F5 contract kit v2: a partial port stays vector-needed", () => {
  const { session, holderWeights, storedFraction, nativeSession } = model();
  const partial: readonly (readonly [object, string, string])[] = [
    [{ session, holderWeights, nativeSession }, "fractions-carry-and-lots", "storedFraction"],
    [{ session, storedFraction, nativeSession }, "holder-history-and-coverage", "holderWeights"],
    [{ holderWeights, storedFraction, nativeSession }, "earning-collection-and-effect-identity", "session"],
    [{ holderWeights, storedFraction, nativeSession }, "once-only-reservation-and-discharge", "session"],
    [{ holderWeights, storedFraction, nativeSession }, "partial-batch-and-cumulative-costs", "session"],
    [{ holderWeights, storedFraction, nativeSession }, "mismatch-and-funded-topup", "session"],
    [{ session, holderWeights, storedFraction }, "mismatch-and-funded-topup", "nativeSession"],
  ];
  for (const [port, id, member] of partial) {
    const row = runContractKit({ ...fixtureControl, v2: port as LedgerContractImplementationV2 }).find(result => result.id === id);
    assert.deepEqual([row?.status, row?.reason], ["vector-needed", "the v2 port lacks " + member]);
  }
});

test("F5 contract kit v2: without nativeSession only the mismatch half runs", () => {
  const ported = (...seeded: readonly Defect[]): LedgerContractImplementationV2 => ({ ...model(...seeded), nativeSession: undefined });
  const results = runContractKit({ ...fixtureControl, v2: ported() });
  assert.deepEqual(results.filter(row => row.status === "pass").map(row => row.id), [...v1Passes, ...v2Cases.slice(0, 5)]);
  assert.deepEqual(results.filter(row => row.status === "fail" || row.status === "frontier-pending"), []);
  // A mismatch-half defect fails the case even though its top-up half cannot run.
  for (const defect of ["pay-mismatch", "mismatch-no-hold", "drop-receipts"] as const) {
    const row = runContractKit({ ...fixtureControl, v2: ported(defect) }).find(result => result.id === "mismatch-and-funded-topup");
    assert.equal(row?.status, "fail", defect + " passed without nativeSession: " + JSON.stringify(row));
  }
  // A top-up defect stays hidden without nativeSession, so the whole case must not pass.
  for (const defect of ["native-earns", "topup-unfenced", "native-over"] as const) {
    const row = runContractKit({ ...fixtureControl, v2: ported(defect) }).find(result => result.id === "mismatch-and-funded-topup");
    assert.deepEqual([row?.status, row?.reason], ["vector-needed", "the v2 port lacks nativeSession"], defect);
  }
});

test("F5 contract kit v2: exceptions count as pending only for F5", () => {
  const throwing = (thrown: Error): LedgerContractImplementationV2 => ({
    session: () => { throw thrown; }, holderWeights: () => { throw thrown; }, storedFraction: () => { throw thrown; },
    nativeSession: () => { throw thrown; },
  });
  const pending = runContractKit({ ...fixtureControl, v2: throwing(new FrontierPendingError("F5", "synthetic-v2")) });
  assert.deepEqual(pending.filter(row => v2Cases.includes(row.id)).map(row => row.status),
    v2Cases.map(() => "frontier-pending"));
  for (const thrown of [new Error("frontier pending"), new FrontierPendingError("F3", "synthetic-wrong-item")]) {
    const results = runContractKit({ ...fixtureControl, v2: throwing(thrown) });
    assert.deepEqual(results.filter(row => v2Cases.includes(row.id)).map(row => row.status), v2Cases.map(() => "fail"));
  }
  // Only nativeSession throws. Its error then decides the case: pending for F5, else fail.
  const native = (thrown: Error) => ({ ...model(), nativeSession: () => { throw thrown; } });
  const late = runContractKit({ ...fixtureControl, v2: native(new FrontierPendingError("F5", "synthetic-native")) });
  assert.equal(late.find(row => row.id === "mismatch-and-funded-topup")?.status, "frontier-pending");
  const broken = runContractKit({ ...fixtureControl, v2: native(new Error("native payout unavailable")) });
  assert.equal(broken.find(row => row.id === "mismatch-and-funded-topup")?.status, "fail");
});

test("F5 contract kit v2: malformed witnesses fail closed", () => {
  const reshaped = (change: (w: WitnessV2) => object): LedgerContractImplementationV2 => {
    const inner = model();
    const wrap = (s: LedgerSessionV2): LedgerSessionV2 => ({
      apply: step => s.apply(step), witness: () => change(s.witness()) as WitnessV2, reopen: () => wrap(s.reopen()),
    });
    return {
      ...inner, session: scope => wrap(inner.session(scope)),
      nativeSession: scope => wrap(modelSession(scope, new Set<Defect>(), undefined, true)),
    };
  };
  const doubled = (x: Exact) => ({ numerator: x.numerator * 2n, denominator: x.denominator * 2n });
  const changes: readonly ((w: WitnessV2) => object)[] = [
    w => ({ ...w, held: undefined }),
    w => ({ ...w, lots: w.lots.map(l => ({ ...l, remaining: doubled(l.remaining) })) }),
    w => ({ ...w, lots: w.lots.map(l => ({ ...l, earned: { numerator: Number(l.earned.numerator), denominator: 1 } })) }),
    w => ({ ...w, lots: w.lots.map(l => ({ ...l, authority: "" })) }),
    w => ({ ...w, effects: [...w.effects, ...w.effects] }),
    w => ({ ...w, backing: -1n }),
    w => ({ ...w, reserved: undefined }),
    w => ({ ...w, operating: Number(w.operating) }),
    w => ({ ...w, budget: -1n }),
    w => ({ ...w, consents: [...w.consents, ""] }),
    w => ({ ...w, handoffs: undefined }),
    w => ({ ...w, faults: [...w.faults, { id: "synthetic-fault", debit: -1n, credited: 0n }] }),
    w => ({ ...w, faults: [...w.faults, { id: "synthetic-fault", debit: 0n, credited: -1n }] }),
    // An unknown balance in an open scope, and a debit of unknown size beside known balances.
    w => ({ ...w, backing: "unknown" }),
    w => ({ ...w, faults: [...w.faults, { id: "synthetic-fault", debit: "unknown", credited: 0n }] }),
  ];
  for (const [i, change] of changes.entries()) {
    const results = runContractKit({ ...fixtureControl, v2: reshaped(change) });
    assert.deepEqual(results.filter(row => v2Cases.includes(row.id)).map(row => row.status), v2Cases.map(() => "fail"),
      "malformed witness " + i);
  }
});

// CLAUDE-money-ledger-011: no todo test exists for the six cases still deferred. They report
// vector-needed for any implementation that returns. The meta-tests above pin this.
// The kit runs against the F5 synthetic sessions in
// packages/frontier-ledger/test/contract.synthetic.test.ts: 9 pass, 7 vector-needed and 0 fail.
// Its v2 port drives five of the six v2 cases above. The frontier ledger has no provider-native
// payout path (§4.8 Option 2). So mismatch-and-funded-topup stays vector-needed there, after its
// mismatch half passes. The §5a.3.N tests in packages/frontier-ledger/test/accounting.test.ts and
// contract.synthetic.test.ts drive all twelve §5a.3 vectors directly. The remaining gap is
// finding R3-G5-001 in docs/audit/R3-FINDINGS.json.

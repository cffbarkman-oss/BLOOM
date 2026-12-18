// The scaffold has no backing, grant or delivery fields. This offline composition
// supplies the documented one-unit witnesses independently of the requested amount.
// The optional v2 port runs each scope as one frontier history. Its witnesses come only
// from that history's snapshot. The expected values live in the kit.
import assert from "node:assert/strict";
import { runContractKit } from "@bark/ledger/test-kit";
import { decodeFraction } from "../packages/frontier-ledger/dist/src/exact.js";
import { holderWeights as integrate } from "../packages/frontier-ledger/dist/src/holders.js";
import { openHistory, restoreHistory } from "../packages/frontier-ledger/dist/src/replay.js";
import { openSimulation } from "../packages/frontier-ledger/dist/test/fixtures.synthetic.js";
import * as fx from "../packages/frontier-ledger/dist/test/fixtures.synthetic.js";

const project = "synthetic-project-P";
const beneficiary = "synthetic-Alice";
const instruction = "synthetic-instruction";
const destination = "synthetic-destination";
const beneficiaryPolicy = {
  ...fx.policy([fx.direction(instruction, 1000000n)]), project,
  instructions: [{ id: instruction, beneficiary, destination }]
};
const impl = {
  accrue(period, entries) {
    const session = openSimulation(beneficiaryPolicy, () => 1n);
    assert.equal(period.projectId, project);
    const rows = [];
    for (const entry of entries) {
      assert.equal(entry.synthetic, true);
      assert.equal(entry.projectId, project);
      assert.deepEqual(entry.asset, fx.asset);
      const event = { ...fx.earning(entry.amount), ...fx.occurrence(entry.id), project };
      if (entry.evidence.status !== "observed") {
        assert.throws(() => session.accrue({ ...event, verdict: "unknown" }), /unmatched effect/);
        continue;
      }
      assert.equal(entry.evidence.reference.source, "synthetic-fixture");
      session.accrue(event);
    }
    for (const lot of session.snapshot().lots) {
      assert.equal(lot.remaining.denominator, 1n);
      rows.push({ synthetic: true, kind: "entitlement", id: lot.source, projectId: project,
        beneficiaryId: beneficiary, accrualPeriodId: period.id, recordedAt: period.recordedAt,
        asset: fx.asset, amount: lot.remaining.numerator, carriedFraction: { millionthsOfBaseUnit: 0n },
        evidence: { status: "unknown" } });
    }
    return rows;
  },
  splitCreatorShare(creator, directions) {
    const parts = directions.map(d => ({ ...d, purpose: "creator" }));
    const session = openSimulation({ ...fx.policy(parts), asset: creator.asset,
      instructions: parts.map(d => ({ id: d.beneficiaryInstructionId, beneficiary, destination }))
    }, () => 1n);
    session.accrue({ ...fx.earning(creator.units), asset: creator.asset });
    // The integer seam sees whole units only. All exact residues stay on the lots.
    return session.snapshot().lots.filter(l => l.purpose === "creator").map(l => ({
      direction: directions.find(d => d.beneficiaryInstructionId === l.instruction),
      amount: { asset: creator.asset, units: l.remaining.numerator / l.remaining.denominator }
    }));
  },
  settle(request, entitlements) {
    const s = openSimulation(beneficiaryPolicy, () => 1n);
    assert.deepEqual(entitlements.map(e => [e.projectId, e.beneficiaryId, e.amount]), [[project, beneficiary, 1n]]);
    s.accrue({ ...fx.earning(1n), project });
    s.collect({ ...fx.collection(1n), project });
    s.reserve(request, fx.price, { ...fx.grant(request), destination });
    s.settle({ ...fx.delivery(1n), project, destination, claimKey: request.idempotencyKey });
    const [receipt] = s.snapshot().receipts;
    return { synthetic: true, kind: "claimReceipt", id: receipt.effectId, projectId: receipt.project,
      recordedAt: entitlements[0].recordedAt, claimRequestId: request.id, beneficiaryId: beneficiary,
      asset: receipt.asset, amount: receipt.spendableCredit, idempotencyKey: receipt.claimKey,
      evidence: { status: "unknown" } };
  }
};

// The destination of every approved operating expense in the v2 port.
const feePayer = "synthetic-fee-payer";

// v2 port. One registered instruction per owner, named after the owner, so a lot's
// instruction is its owner. Holder earnings go to a holder pool and other earnings to one owner.
function policyOf(scope) {
  const recipients = scope.recipient === "holders" ? [fx.direction("holder-pool", 1000000n, "holder-pool")]
    : [fx.direction(scope.recipient.owner, 1000000n)];
  return {
    ...fx.policy(recipients), project: scope.project, asset: scope.asset, holderMint: scope.holderMint,
    openingCustody: scope.openingCustody, exclusions: scope.excludedOwners, thresholdCents: scope.thresholdCents,
    instructions: scope.owners.map(owner => ({ id: owner, beneficiary: owner, destination: "dest-" + owner })),
    versions: scope.authorities.map(a => ({ id: a.label, effective: a.from, notice: a.notice, directions: recipients })),
    ...(scope.expenses && { operatingBudget: { ...scope.expenses, destination: feePayer } }),
  };
}
// The observation's own identity, finality and reconciliation fields. Nothing is defaulted:
// a missing signature or invocation path reaches the session as missing.
function effectOf(o) {
  const { effectId, manifest } = fx.occurrence(o.signature, o.invocation);
  return {
    effectId, manifest: { ...manifest, genesis: o.genesis, signature: o.signature, invocation: o.invocation, succeeded: o.succeeded },
    finalized: o.status === "finalized", verdict: o.reconciliation, project: o.project, asset: o.asset,
  };
}
function commandOf(o) {
  if (o.kind === "earning") {
    // The creator amount and its trade witness both derive from the observed units. A missing
    // amount reaches the session with neither, so the session itself refuses it.
    const amount = typeof o.units === "bigint" ? fx.earning(o.units) : { ...fx.earning(0n), creator: undefined, trade: undefined };
    return { kind: "accrue", args: [{ ...amount, ...effectOf(o), occurrence: o.time }] };
  }
  // Units attributed to this scope's beneficiaries are the creator part of the gross receipt.
  if (o.kind === "collection") {
    return { kind: "collect", args: [{ ...fx.collection(o.units), ...effectOf(o), creator: o.attributed, operating: o.operating }] };
  }
  // A payout, a closure or an expense is one debit of the vault and one credit at its destination.
  const outflow = { ...effectOf(o), synthetic: true, claimKey: o.claim, source: "vault", sourceDebit: o.debit,
    spendableCredit: o.units, otherDeltas: [] };
  if (o.kind === "delivery") return { kind: "settle", args: [{ ...outflow, destination: "dest-" + o.owner }] };
  if (o.kind === "closure") {
    const closed = o.closed === true;
    return { kind: "release", args: [{ ...outflow, destination: "dest-" + o.owner,
      exposure: closed ? "permanently-closed" : "open", outcome: closed ? "verified-no-effect" : "unresolved" }] };
  }
  if (o.kind === "cost") return { kind: "recordExpense", args: [{ ...outflow, destination: feePayer }] };
  throw new Error("unknown effect kind");
}
// One claim leg as a request, a price and a grant (its one-use consent).
function legOf(scope, leg) {
  const request = { ...fx.claim(leg.units, leg.owner), id: leg.id, idempotencyKey: leg.id,
    projectId: scope.project, assetOwed: scope.asset };
  return { request, price: { ...fx.price, asset: scope.asset, centsPerUnit: leg.centsPerUnit },
    grant: { ...fx.grant(request), id: leg.consent } };
}
// A claim reserves against exact rights and settles by one matched delivery of exactly its units.
function claimOf(h, scope, step) {
  const request = { ...fx.claim(step.units, step.owner), id: step.id, idempotencyKey: step.id,
    projectId: scope.project, assetOwed: scope.asset };
  const price = { ...fx.price, asset: scope.asset, centsPerUnit: step.centsPerUnit };
  if (h.append({ kind: "reserve", args: [request, price, fx.grant(request)] }) === "refused") return "refused";
  const delivery = { ...fx.delivery(step.units, step.owner), ...fx.occurrence("pay-" + step.id), claimKey: step.id,
    project: scope.project, asset: scope.asset };
  assert.equal(h.append({ kind: "settle", args: [delivery] }), "accepted", "a reserved claim did not settle");
  return "accepted";
}
// Units of one fund class in the given buckets, from the journal alone.
function unitsIn(view, fundClass, buckets) {
  let units = 0n;
  for (const m of view.journal) {
    if (m.fundClass !== fundClass) continue;
    if (buckets.includes(m.to)) units += m.units;
    if (buckets.includes(m.from)) units -= m.units;
  }
  return units;
}
// A recorded fault is a vault debit that the ledger did not authorize. The journal does not post it,
// so custody after every recorded movement is the journal balance less these debits. A fault whose
// evidence states no debit leaves that custody unknown.
function custody(view, fundClass, reason) {
  const debits = view.faults.filter(f => f.reason === reason && f.effect.source === "vault").map(f => f.effect.sourceDebit);
  if (debits.some(units => typeof units !== "bigint")) return "unknown";
  return debits.reduce((units, debit) => units - debit, unitsIn(view, fundClass, ["available", "reserved"]));
}
function witnessOf(h, scope) {
  const view = h.snapshot();
  const lots = [];
  const pots = [];
  for (const l of view.lots) {
    const id = l.source + "/" + l.instruction + "/" + l.purpose;
    if (l.purpose === "creator" || l.purpose === "holder") {
      lots.push({ id, owner: l.instruction, authority: l.version, earned: l.earned, remaining: l.remaining });
    } else pots.push({ id, authority: l.version, remaining: l.remaining });
  }
  const earned = view.lots.map(l => l.source);
  const collected = view.journal.filter(m => m.from === "external").map(m => m.id);
  return {
    lots, pots, held: view.held,
    backing: custody(view, "beneficiary-liabilities", "unexplained delivery"),
    reserved: unitsIn(view, "beneficiary-liabilities", ["reserved"]),
    operating: custody(view, "bark-operating-money", "unexplained expense"),
    budget: unitsIn(view, "bark-operating-money", ["reserved"]),
    consents: view.consumedGrants, handoffs: view.handedOff,
    // A debit or credit that the evidence omits stays unknown.
    faults: view.faults.map(f => ({ id: f.effect.effectId,
      debit: typeof f.effect.sourceDebit === "bigint" ? f.effect.sourceDebit : "unknown",
      credited: typeof f.effect.spendableCredit === "bigint" ? f.effect.spendableCredit : "unknown" })),
    payments: view.receipts.map(r => ({ claim: r.claimKey, owner: scope.owners.find(owner => "dest-" + owner === r.destination),
      units: r.sourceDebit })),
    effects: [...earned.filter((id, i) => earned.indexOf(id) === i).map(id => ({ id, kind: "earning" })),
      ...collected.filter((id, i) => collected.indexOf(id) === i).map(id => ({ id, kind: "collection" }))],
  };
}
function sessionOf(scope, h) {
  return {
    apply(step) {
      if (step.kind === "observe") return h.append(commandOf(step.effect));
      if (step.kind === "close") return h.append({ kind: "close", args: [{ ...step.period, synthetic: true,
        project: scope.project, earningsComplete: step.earningsComplete }] });
      if (step.kind === "claim") return claimOf(h, scope, step);
      if (step.kind === "reserve") return h.append({ kind: "reserveBatch", args: [step.legs.map(leg => legOf(scope, leg))] });
      if (step.kind === "handoff") {
        const { request, price, grant } = legOf(scope, step.leg);
        return h.append({ kind: "handoff", args: [request, price, grant] });
      }
      if (step.kind === "budget") return h.append({ kind: "reserveExpenses", args: [step.intent] });
      throw new Error("unknown v2 step");
    },
    witness: () => witnessOf(h, scope),
    // Reopen from the persisted frames alone, so the replay re-derives every exact lot.
    reopen() {
      const { bytes, head } = h.checkpoint();
      return sessionOf(scope, restoreHistory(policyOf(scope), bytes, head, () => scope.now, fx.matrix));
    },
  };
}
const refusedOnRange = run => {
  try { return run(); } catch (error) {
    if (error instanceof RangeError) return "refused";
    throw error;
  }
};
impl.v2 = {
  session: scope => sessionOf(scope, openHistory(policyOf(scope), () => scope.now, fx.matrix)),
  // The balance-time of excluded owners comes from the same integral with no exclusions.
  holderWeights: period => refusedOnRange(() => {
    const eligible = integrate({ ...period, synthetic: true });
    const everyone = integrate({ ...period, synthetic: true, excludedOwners: [] });
    return {
      eligible: [...eligible].map(([owner, unitSeconds]) => ({ owner, unitSeconds })),
      excluded: [...everyone].filter(([owner]) => period.excludedOwners.includes(owner))
        .map(([owner, unitSeconds]) => ({ owner, unitSeconds })),
    };
  }),
  storedFraction: stored => refusedOnRange(() => decodeFraction(stored)),
};

const v1Only = runContractKit({ ...impl, v2: undefined });
assert.deepEqual(v1Only.filter(r => r.status === "pass").map(r => r.id),
  ["unknown-source-not-observed", "zero-creator-no-credit", "invalid-split-no-credit", "native-receipt-binding"]);
assert.equal(v1Only.filter(r => r.status === "vector-needed").length, 12);
const results = runContractKit(impl);
assert.deepEqual(results.filter(r => r.status === "fail" || r.status === "frontier-pending"), []);
assert.deepEqual(results.filter(r => r.status === "pass").map(r => r.id),
  ["unknown-source-not-observed", "zero-creator-no-credit", "invalid-split-no-credit", "native-receipt-binding",
    "fractions-carry-and-lots", "holder-history-and-coverage", "earning-collection-and-effect-identity",
    "once-only-reservation-and-discharge", "partial-batch-and-cumulative-costs"]);
assert.equal(results.filter(r => r.status === "vector-needed").length, 7);
// The frontier ledger has no provider-native payout path at all (§4.8). This case's mismatch half
// passes; its funded top-up half stays open until a native session exists.
assert.deepEqual(results.filter(r => r.id === "mismatch-and-funded-topup").map(r => [r.status, r.reason]),
  [["vector-needed", "the v2 port lacks nativeSession"]]);

import { createHash } from "node:crypto";
import { createSessionState, RecoveryClock } from "./recovery-state.synthetic.js";
import { TrustedClock } from "./clock.js";
import { requireHook, type MatrixSource } from "@bark/frontier-compliance/hooks";
import { profile } from "@bark/frontier-gates/profile";
import { fixtureDeliveryEvidence } from "./delivery.synthetic.js";
import { requireAssumption, requireDecision } from "@bark/frontier-gates/decisions";
import type { AssetIdentity, ClaimRequest, FundClass, SplitDirection } from "@bark/ledger";
import { check, compare, exact, minus, plus, scale, type Exact } from "./exact.js";
import { DAY, holderWeights, order, type History } from "./holders.js";
import { checkCreatorLeg, checkFeeSheets, type NonTradeEarning, type ReviewedFeeSheet, type TradeEarning } from "./trade-earning.js";

export type Direction = SplitDirection & {
  readonly purpose: "creator" | "holder-pool" | "charity-held";
};
export interface Version {
  readonly id: string;
  readonly effective: bigint;
  readonly notice: bigint;
  readonly directions: readonly Direction[];
}
/** Resolved by the trusted fixture host, never taken from an operation or page request. */
export interface LedgerActor {
  readonly role: "holder" | "creator" | "operator" | "observer" | "period-verifier" |
    "reservation" | "dispatcher" | "reconciler" | "expense-controller";
  readonly subject: string;
  readonly project: string;
  readonly version: string;
  readonly issued: bigint;
  readonly expires: bigint;
}

export interface Policy {
  readonly synthetic: true;
  readonly project: string;
  readonly asset: Extract<AssetIdentity, { kind: "chainAsset" }>;
  readonly vault: string;
  readonly holderMint: string;
  readonly openingCustody: "verified-empty";
  readonly exclusions: readonly string[];
  readonly instructions: readonly { id: string; beneficiary: string; destination: string }[];
  readonly versions: readonly Version[];
  readonly thresholdCents: bigint;
  readonly noticeSeconds: bigint;
  /** Reviewed fee sheets by trade time. A trade earning's creator leg is checked against the sheet in force then. */
  readonly feeSheets: readonly ReviewedFeeSheet[];
  readonly periodSeconds?: bigint;
  readonly replacementNoticeSeconds?: bigint;
  /** A separately approved aggregate fee-payer budget in this session's asset and vault. */
  readonly operatingBudget?: { readonly intent: string; readonly destination: string; readonly maximum: bigint };
}
export interface Effect {
  readonly synthetic: true;
  /** Canonical physical occurrence within the synthetic genesis (signature and invocation path). */
  readonly effectId: string;
  readonly manifest: {
    readonly genesis: "synthetic-localnet"; readonly signature: string;
    readonly invocation: string; readonly checkpoint: string; readonly verifier: "synthetic-fixture";
    readonly succeeded: true; readonly complete: true
  };
  readonly finalized: boolean;
  readonly verdict: "matched" | "unknown" | "mismatched";
  readonly project: string;
  readonly asset: AssetIdentity;
}
export interface Earning extends Effect {
  readonly occurrence: bigint;
  readonly creator: Exact;
}
export interface Collection extends Effect {
  readonly vault: string;
  readonly grossDebit: bigint;
  readonly creator: bigint;
  readonly operating: bigint;
  readonly restricted: bigint;
  readonly referral: bigint;
}
export interface Delivery extends Effect {
  readonly claimKey: string;
  readonly source: string;
  readonly destination: string;
  readonly sourceDebit: bigint;
  readonly spendableCredit: bigint;
  readonly otherDeltas: readonly bigint[];
}
export interface Closure extends Delivery {
  readonly exposure: "permanently-closed";
  readonly outcome: "verified-no-effect";
}
export interface Grant {
  readonly synthetic: true;
  readonly id: string;
  readonly approved: true;
  readonly request: ClaimRequest;
  readonly destination: string;
  readonly issued: bigint;
  readonly expires: bigint;
}
export interface Price {
  readonly synthetic: true;
  readonly asset: AssetIdentity;
  readonly centsPerUnit: Exact;
  readonly issued: bigint;
  readonly expires: bigint;
}
export interface Lot {
  source: string; version: string; occurred: bigint; instruction: string; purpose: Direction["purpose"] | "holder" | "pending";
  /** Which entry point booked the source earning: `accrue` (a witnessed trade leg) or `accrueNonTradeEarning`. */
  kind: "trade" | "non-trade";
  earned: Exact; remaining: Exact; locked: Exact;
}
type Bucket = "available" | "reserved" | "referral" | "external";
export interface Movement { id: string; fundClass: FundClass; asset: AssetIdentity; from: Bucket; to: Bucket; units: bigint }

function fingerprint(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) => {
    if (typeof v === "bigint") return { integer: v.toString() };
    if (v !== null && typeof v === "object" && !Array.isArray(v))
      return Object.fromEntries(Object.entries(v).sort(([a], [b]) => order(a, b)));
    return v;
  });
}
function sameAsset(a: AssetIdentity, b: AssetIdentity) {
  return fingerprint(a) === fingerprint(b);
}
export function splitCreatorShare(amount: Exact, directions: readonly Direction[]) {
  const validated = exact(amount.numerator, amount.denominator);
  const seen = new Set<string>();
  let total = 0n;
  for (const d of directions) {
    check(d.source === "creator-share" && d.evidence.status === "observed" && d.evidence.reference.id &&
      ["creator", "holder-pool", "charity-held"].includes(d.purpose) &&
      d.beneficiaryInstructionId && !seen.has(d.beneficiaryInstructionId) &&
      typeof d.shareMillionths === "bigint" && d.shareMillionths >= 0n && d.shareMillionths <= 1000000n, "invalid split");
    seen.add(d.beneficiaryInstructionId);
    total += d.shareMillionths;
  }
  check(total === 1000000n, "split sum");
  return directions.map(direction => ({ direction, amount: scale(validated, direction.shareMillionths, 1000000n) }));
}

export const ledgerContract = Object.freeze({
  synthetic: true, lane: "synthetic", profile: "test", contractVersion: 1
} as const);

/** One isolated synthetic project, asset and vault. No RPC, dispatch or production storage. */
export function openSimulation(input: Policy, source: (() => bigint) | TrustedClock, matrix?: MatrixSource) {
  if (profile !== "test") requireDecision(requireAssumption("DECISION-Q03-EARNED-CLAIMS").question);
  requireAssumption("ASSUME-Q03-SYNTHETIC-FEE-SHEET");
  requireAssumption("ASSUME-SETTLEMENT-OPTION-3");
  const clock = typeof source === "function" ? new TrustedClock(source) : source;
  const p = structuredClone(input);
  check(p.synthetic === true && p.openingCustody === "verified-empty" && p.project && p.vault && p.holderMint && p.asset.kind === "chainAsset" &&
    p.asset.chain === "synthetic-localnet" && p.asset.assetId && p.asset.assetId !== p.holderMint &&
    Number.isInteger(p.asset.decimals) && p.asset.decimals >= 0 && p.asset.decimals <= 255 &&
    typeof p.thresholdCents === "bigint" && p.thresholdCents >= 0n && typeof p.noticeSeconds === "bigint" && p.noticeSeconds > 0n && p.versions[0]?.effective === 0n, "invalid simulation policy");
  checkFeeSheets(p.feeSheets);
  const duration = p.periodSeconds === undefined ? DAY : p.periodSeconds;
  check(typeof duration === "bigint" && duration > 0n, "invalid period length");
  const budget = p.operatingBudget;
  if (budget !== undefined) check(budget.intent && budget.destination && typeof budget.maximum === "bigint" &&
    budget.maximum > 0n, "invalid operating budget");
  const instructions = new Map(p.instructions.map(i => [i.id, i]));
  check(instructions.size === p.instructions.length && p.instructions.every(i => i.id && i.beneficiary && i.destination),
    "invalid instructions");
  const versions = p.versions;
  check(new Set(versions.map(v => v.id)).size === versions.length, "duplicate version");
  const charityIds = (v: Version) => fingerprint(v.directions.filter(d => d.purpose === "charity-held")
    .map(d => d.beneficiaryInstructionId).sort());
  versions.forEach((v, i) => {
    check(v.id && typeof v.effective === "bigint" && v.effective % duration === 0n, "invalid notice boundary");
    if (i === 0) return;
    const previous = versions[i - 1];
    let delay = p.noticeSeconds;
    if (charityIds(previous) !== charityIds(v)) {
      check(typeof p.replacementNoticeSeconds === "bigint" && p.replacementNoticeSeconds > 0n,
        "missing replacement notice policy");
      if (p.replacementNoticeSeconds > delay) delay = p.replacementNoticeSeconds;
    }
    check(typeof v.notice === "bigint" && v.notice >= previous.effective && v.effective >= v.notice + delay &&
      v.effective > previous.effective, "invalid notice");
  });
  const state = clock instanceof RecoveryClock ? clock.state : createSessionState();
  const { effects, faults, lots, journal, receipts, released, closes, usedGrants, handedOff, claims } = state;
  function quarantine(reason: string): never { state.held = true; throw new Error(reason); }
  /** True when qualified evidence says units left this session's vault (any malformed debit counts). */
  function debitsVault(e: Delivery) {
    return e.source === p.vault && e.sourceDebit !== 0n;
  }
  function inspect(kind: string, e: Effect) {
    check(e.synthetic === true && e.effectId && e.finalized === true, "unqualified effect");
    const m = e.manifest;
    check(m && m.genesis === p.asset.chain && m.signature && m.invocation && m.checkpoint &&
      m.verifier === "synthetic-fixture" && m.succeeded === true && m.complete === true &&
      e.effectId === JSON.stringify([m.signature, m.invocation]), "incomplete effect identity");
    if (e.verdict === "mismatched" && e.project === p.project && sameAsset(e.asset, p.asset)) {
      quarantine("qualified contradictory evidence");
    }
    check(e.verdict === "matched", "unmatched effect");
    const payload = fingerprint([kind, e]);
    const old = effects.get(e.effectId);
    if (old !== undefined && old !== payload) quarantine("conflicting physical effect");
    check(e.project === p.project && sameAsset(e.asset, p.asset), "effect scope mismatch");
    return { duplicate: old !== undefined, commit: () => effects.set(e.effectId, payload) };
  }
  function lot(source: string, version: string, occurred: bigint, instruction: string, purpose: Lot["purpose"], amount: Exact,
    kind: Lot["kind"]) {
    if (amount.numerator) lots.push({ source, version, occurred, instruction, purpose, kind, earned: amount, remaining: amount, locked: exact(0n) });
  }
  function move(id: string, fundClass: FundClass, from: Bucket, to: Bucket, units: bigint) {
    if (units > 0n) journal.push({ id, fundClass, asset: p.asset, from, to, units });
  }
  function balance(fundClass: FundClass, bucket: Exclude<Bucket, "external">) {
    check(!state.held, "custody unavailable");
    return journal.filter(m => m.fundClass === fundClass).reduce((n, m) =>
      n + (m.to === bucket ? m.units : 0n) - (m.from === bucket ? m.units : 0n), 0n);
  }
  /** A trade leg is refused unless its creator-leg witness matches the reviewed sheet in force (rev12-w-010). */
  function accrue(e: TradeEarning) {
    book("earning", structuredClone(e), "trade");
  }
  /** An exact non-trade amount, booked and reported under its own kind. A trade earning carries its witness
   * and books only through accrue, so any witness is refused here before the effect is inspected. */
  function accrueNonTradeEarning(e: NonTradeEarning) {
    const copy = structuredClone(e);
    check(!("trade" in copy), "trade earning on the non-trade path");
    book("non-trade-earning", copy, "non-trade");
  }
  // book gets a private copy, read once by structuredClone: the stored payload, the check and the lots see one value.
  function book(effect: "earning" | "non-trade-earning", e: Earning, kind: Lot["kind"]) {
    // The effect kind is part of the stored payload: one physical effect never books under both kinds.
    const event = inspect(effect, e);
    if (event.duplicate) return;
    check(!state.held && typeof e.occurrence === "bigint" && e.occurrence >= 0n && e.occurrence <= clock.highWaterMark, "earning held");
    // Before anything is recorded and outside the split fallback below, which would book a refusal as pending.
    if (kind === "trade") checkCreatorLeg(e as TradeEarning, p.feeSheets);
    const value = exact(e.creator.numerator, e.creator.denominator);
    const version = versions.filter(v => v.effective <= e.occurrence).at(-1)!;
    const period = e.occurrence / duration * duration;
    if (closes.has(period)) quarantine("late earning after close");
    let allocations;
    try {
      allocations = splitCreatorShare(value, version.directions);
      check(allocations.every(a => a.direction.purpose !== "creator" || instructions.has(a.direction.beneficiaryInstructionId)),
        "unapproved creator");
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      lot(e.effectId, version.id, e.occurrence, version.id, "pending", value, kind);
      event.commit();
      return;
    }
    for (const a of allocations) lot(e.effectId, version.id, e.occurrence, a.direction.beneficiaryInstructionId, a.direction.purpose, a.amount, kind);
    event.commit();
  }
  // collect reads the caller's object once, as accrue does. structuredClone takes a plain copy, and only
  // that copy reaches bookCollection. The stored payload, the custody manifest check and every move
  // then see one value of each field, and a getter or proxy cannot book an amount nobody checked.
  function collect(e: Collection) {
    bookCollection(structuredClone(e));
  }
  function bookCollection(e: Collection) {
    const event = inspect("collection", e);
    if (event.duplicate) return;
    check(!state.held && e.vault === p.vault && [e.creator, e.operating, e.restricted, e.referral].every(x => typeof x === "bigint" && x >= 0n) &&
      e.creator + e.operating + e.restricted + e.referral === e.grossDebit, "incomplete custody manifest");
    move(e.effectId, "beneficiary-liabilities", "external", "available", e.creator);
    move(e.effectId, "beneficiary-liabilities", "external", "referral", e.referral);
    move(e.effectId, "bark-operating-money", "external", "available", e.operating);
    move(e.effectId, "restricted-programme-funds", "external", "available", e.restricted);
    event.commit();
  }
  function close(history: History & { project: string; mint: string; earningsComplete: boolean }) {
    check(!state.held && history.project === p.project && history.mint === p.holderMint &&
      history.earningsComplete === true && clock.highWaterMark >= history.end &&
      fingerprint([...history.excludedOwners].sort()) === fingerprint([...p.exclusions].sort()), "period unavailable");
    const weights = holderWeights(history, duration);
    const digest = fingerprint({
      ...history, accounts: [...history.accounts].sort((a, b) => order(a.id, b.id)),
      excludedOwners: [...history.excludedOwners].sort(),
      transfers: [...new Set(history.transfers.map(t => fingerprint(t)))].sort()
    });
    const old = closes.get(history.start);
    if (old !== undefined) {
      if (old !== digest) quarantine("conflicting closure");
      return;
    }
    const sum = [...weights.values()].reduce((a, b) => a + b, 0n);
    // money-ledger-010, owner decision Q10 (a) of 7 Dec 2026 23:15: a holder with no registered
    // instruction keeps its exact share as a held lot bound to that owner (purpose "pending",
    // instruction = owner), which no claim can draw and which still needs backing; every other
    // holder is distributed as before. Two instructions for one owner are ambiguous and refuse.
    const holders = [...weights].filter(([, w]) => w > 0n).map(([owner, w]) => {
      const bound = p.instructions.filter(i => i.beneficiary === owner);
      check(bound.length <= 1, "unknown holder instruction");
      return bound.length === 1 ? { instruction: bound[0].id, purpose: "holder" as const, w } :
        { instruction: owner, purpose: "pending" as const, w };
    });
    const pools = lots.filter(l => l.purpose === "holder-pool" && l.occurred >= history.start && l.occurred < history.end);
    if (sum) for (const pool of pools) {
      for (const h of holders) lot(pool.source, pool.version, pool.occurred, h.instruction, h.purpose, scale(pool.remaining, h.w, sum), pool.kind);
      pool.remaining = exact(0n);
    }
    closes.set(history.start, digest);
  }
  function plan(r: ClaimRequest, price: Price, grant: Grant) {
    const t = clock.highWaterMark;
    check(!state.held && r.synthetic === true && r.id && r.idempotencyKey && typeof r.amount === "bigint" && r.amount > 0n &&
      r.projectId === p.project && sameAsset(r.assetOwed, p.asset) &&
      instructions.get(r.beneficiaryInstructionId)?.beneficiary === r.beneficiaryId &&
      r.conversionConsent.status === "unknown", "invalid claim");
    check(grant.synthetic === true && grant.approved === true && grant.id && !usedGrants.has(grant.id) &&
      typeof grant.issued === "bigint" && typeof grant.expires === "bigint" && grant.issued <= t && t < grant.expires && fingerprint(r) === fingerprint(grant.request) &&
      grant.destination === instructions.get(r.beneficiaryInstructionId)!.destination, "unqualified grant");
    check(price.synthetic === true && sameAsset(price.asset, p.asset) && typeof price.issued === "bigint" && typeof price.expires === "bigint" && price.issued <= t && t < price.expires &&
      compare(scale(exact(price.centsPerUnit.numerator, price.centsPerUnit.denominator), r.amount, 1n), exact(p.thresholdCents)) >= 0n,
      "threshold unavailable");
    check(balance("beneficiary-liabilities", "available") >= r.amount, "insufficient backing");
    // The custody view and the rights view must agree before a right is reserved. Whole units
    // still in custody (available plus reserved) first cover, in full, every exact right and
    // undistributed pool that is not this claimant's. Only what is left can back this claimant,
    // less what the claimant already has reserved. A shortfall therefore falls on the claimant's
    // own unfunded rights and never on other beneficiaries, whoever claims first.
    let others = exact(0n);
    let reservedHere = exact(0n);
    for (const l of lots) {
      if (l.instruction === r.beneficiaryInstructionId && (l.purpose === "creator" || l.purpose === "holder")) {
        reservedHere = plus(reservedHere, l.locked);
      } else others = plus(others, l.remaining);
    }
    const custody = exact(balance("beneficiary-liabilities", "available") + balance("beneficiary-liabilities", "reserved"));
    check(compare(custody, plus(plus(others, reservedHere), exact(r.amount))) >= 0n,
      "backing does not cover other outstanding rights");
    check(![...claims.values()].some(c => c.request.id === r.id), "request already consumed");
    let need = exact(r.amount);
    const eligible = lots.filter(l => (l.purpose === "creator" || l.purpose === "holder") &&
      l.instruction === r.beneficiaryInstructionId)
      .sort((a, b) => order(a.occurred, b.occurred) || order(a.source, b.source));
    const totals = new Map<string, Exact>();
    for (const l of eligible) {
      totals.set(l.version, plus(totals.get(l.version) ?? exact(0n), minus(l.remaining, l.locked)));
    }
    const group = [...totals].find(([, total]) => compare(total, need) >= 0);
    check(group, "insufficient eligible rights");
    const parts = [];
    for (const l of eligible) {
      if (!need.numerator) break;
      if (l.version !== group[0]) continue;
      const free = minus(l.remaining, l.locked);
      const amount = compare(need, free) < 0n ? need : free;
      if (amount.numerator) parts.push({ lot: l, amount });
      need = minus(need, amount);
    }
    check(need.numerator === 0n, "insufficient eligible rights");
    return parts;
  }
  function canClaim(r: ClaimRequest, price: Price, grant: Grant) {
    try {
      requireHook("claim-reserve", { request: r, price, grant }, matrix);
      if (claims.has(r.idempotencyKey)) return false;
      plan(r, price, grant);
      return true;
    } catch { return false; }
  }
  // reserve reads the caller's request, price and grant once, as collect and accrue already read theirs.
  // One structuredClone copies all three together, so a request that the grant also holds is read once
  // as well. Only that copy reaches bookReservation. The hook scope, the key replay check, plan(), the
  // locked parts, the moved liability, the consumed grant and the stored claim then see one value of
  // each field. A getter or proxy therefore cannot lock one amount and move or store another.
  function reserve(r: ClaimRequest, price: Price, grant: Grant) {
    const copy = structuredClone({ request: r, price, grant });
    bookReservation(copy.request, copy.price, copy.grant);
  }
  function bookReservation(r: ClaimRequest, price: Price, grant: Grant) {
    requireHook("claim-reserve", { request: r, price, grant }, matrix);
    const old = claims.get(r.idempotencyKey);
    if (old) {
      check(fingerprint(old.request) === fingerprint(r) && fingerprint(old.grant) === fingerprint(grant) &&
        fingerprint(old.price) === fingerprint(price), "claim key conflict");
      return;
    }
    const parts = plan(r, price, grant);
    const storedGrant = structuredClone(grant);
    const request = structuredClone(r);
    const storedPrice = structuredClone(price);
    for (const part of parts) part.lot.locked = plus(part.lot.locked, part.amount);
    move(r.idempotencyKey, "beneficiary-liabilities", "available", "reserved", r.amount);
    usedGrants.add(grant.id);
    claims.set(r.idempotencyKey, { request, parts, grant: storedGrant, price: storedPrice });
  }
  /** Prepare independent legs together. A failed reservation unwinds only this call's new locks. */
  function reserveBatch(legs: readonly { request: ClaimRequest; price: Price; grant: Grant }[]) {
    check(!state.held && legs.length > 0, "empty or unavailable batch");
    const keys = legs.map(l => l.request.idempotencyKey);
    check(new Set(keys).size === keys.length, "duplicate batch leg");
    const start = journal.length;
    const added: string[] = [];
    try {
      for (const leg of legs) {
        const key = leg.request.idempotencyKey;
        const existing = claims.has(key);
        reserve(leg.request, leg.price, leg.grant);
        if (!existing) added.push(key);
      }
    } catch (error) {
      for (const key of added) {
        const c = claims.get(key)!;
        for (const part of c.parts) part.lot.locked = minus(part.lot.locked, part.amount);
        usedGrants.delete(c.grant.id);
        claims.delete(key);
      }
      journal.length = start;
      throw error;
    }
  }
  /** Synthetic one-use handoff witness. No transaction or external dispatch. */
  function handoff(request: ClaimRequest, price: Price, grant: Grant) {
    requireHook("claim-handoff", { request, price, grant }, matrix);
    const key = request.idempotencyKey;
    const c = claims.get(key);
    const t = clock.highWaterMark;
    check(!state.held && c && !handedOff.has(key) && !released.has(key) && !receipts.has(key) &&
      fingerprint(c.request) === fingerprint(request) && fingerprint(c.grant) === fingerprint(grant) &&
      fingerprint(c.price) === fingerprint(price) && grant.issued <= t && t < grant.expires &&
      price.issued <= t && t < price.expires, "handoff unavailable");
    handedOff.add(key);
  }
  function settle(observation: Delivery) {
    const e = fixtureDeliveryEvidence.read(observation);
    const event = inspect("delivery", e);
    if (event.duplicate) return;
    check(!state.held, "custody unavailable");
    const claim = claims.get(e.claimKey);
    // A finalized debit of this vault that names no reservation is not authorized by this
    // ledger. Record it and hold the scope instead of refusing it unrecorded.
    if (!claim && debitsVault(e)) {
      faults.push({ effect: structuredClone(e), reason: "unexplained delivery" });
      event.commit();
      quarantine("unexplained delivery");
    }
    check(claim, "no reserved claim");
    const r = claim.request;
    check(!faults.some(f => f.effect.claimKey === e.claimKey), "claim under reconciliation");
    if (released.has(e.claimKey) || receipts.has(e.claimKey) || e.source !== p.vault || e.destination !== instructions.get(r.beneficiaryInstructionId)!.destination ||
      e.sourceDebit !== r.amount || e.spendableCredit !== r.amount || e.otherDeltas.length !== 0) {
      faults.push({ effect: structuredClone(e), reason: "unexplained delivery" });
      event.commit();
      quarantine("unexplained delivery");
    }
    const receipt = structuredClone(e);
    for (const part of claim.parts) {
      part.lot.remaining = minus(part.lot.remaining, part.amount);
      part.lot.locked = minus(part.lot.locked, part.amount);
    }
    move(e.effectId, "beneficiary-liabilities", "reserved", "external", r.amount);
    receipts.set(e.claimKey, receipt);
    event.commit();
  }
  function release(e: Closure) {
    const event = inspect("final-no-effect", e);
    if (event.duplicate) return;
    const claim = claims.get(e.claimKey);
    check(e.exposure === "permanently-closed" && e.outcome === "verified-no-effect" && claim && !state.held && !receipts.has(e.claimKey) && !released.has(e.claimKey) &&
      e.source === p.vault && e.destination === instructions.get(claim.request.beneficiaryInstructionId)!.destination &&
      e.sourceDebit === 0n && e.spendableCredit === 0n && e.otherDeltas.length === 0, "unresolved exposure");
    for (const part of claim.parts) part.lot.locked = minus(part.lot.locked, part.amount);
    move(e.effectId, "beneficiary-liabilities", "reserved", "available", claim.request.amount);
    released.add(e.claimKey);
    event.commit();
  }
  function reserveExpenses(intent: string) {
    requireHook("expense-reserve", { intent, budget }, matrix);
    check(!state.held && budget && intent === budget.intent, "unapproved expense intent");
    if (state.expenseApproved) return;
    check(balance("bark-operating-money", "available") >= budget.maximum, "insufficient operating backing");
    move(intent, "bark-operating-money", "available", "reserved", budget.maximum);
    state.expenseApproved = true;
  }
  function recordExpense(observation: Delivery) {
    const e = fixtureDeliveryEvidence.read(observation);
    const event = inspect("operating-expense", e);
    if (event.duplicate) return;
    check(!state.held, "custody unavailable");
    const reserved = budget !== undefined && state.expenseApproved && e.claimKey === budget.intent;
    // Same rule as settle: a vault debit outside the reserved budget is recorded and held.
    if (!reserved && debitsVault(e)) {
      faults.push({ effect: structuredClone(e), reason: "unexplained expense" });
      event.commit();
      quarantine("unexplained expense");
    }
    check(budget && reserved, "unreserved expense");
    if (e.source !== p.vault || e.destination !== budget.destination || typeof e.sourceDebit !== "bigint" ||
      e.sourceDebit <= 0n || e.sourceDebit !== e.spendableCredit || e.otherDeltas.length !== 0 ||
      e.sourceDebit > balance("bark-operating-money", "reserved")) {
      faults.push({ effect: structuredClone(e), reason: "unexplained expense" });
      event.commit();
      quarantine("unexplained expense");
    }
    move(e.effectId, "bark-operating-money", "reserved", "external", e.sourceDebit);
    event.commit();
  }
  function snapshot() {
    // money-ledger-006: the standalone head commits to the whole accounting state, not only the
    // custody movements: rights lots, reservations, receipts, releases, faults, closes, consumed
    // grants, handoffs, accepted effects and the hold. Lots, maps and sets are sorted so that
    // equivalent histories agree. A history handle replaces this head with its frame-chain head.
    const byKey = <K extends string | bigint>([a]: readonly [K, unknown], [b]: readonly [K, unknown]) => order(a, b);
    const head = fingerprint([p, journal, [...lots].sort((a, b) => order(a.source, b.source) ||
      order(a.instruction, b.instruction) || order(a.purpose, b.purpose)), [...claims].sort(byKey),
      [...receipts].sort(byKey), faults, [...effects].sort(byKey), [...closes].sort(byKey), [...released].sort(),
      [...usedGrants].sort(), [...handedOff].sort(), state.held, state.expenseApproved]);
    return structuredClone({
      ...ledgerContract, sourceJournalHead: createHash("sha256").update(head).digest("hex"),
      highWaterMark: clock.highWaterMark, clockIncidents: clock.incidents,
      held: state.held, faults, handedOff: [...handedOff].sort(), consumedGrants: [...usedGrants].sort(), lots: [...lots].sort((a, b) => order(a.source, b.source) || order(a.instruction, b.instruction)),
      journal, receipts: [...receipts.values()]
    });
  }
  // Admit one sample per public operation, including retries, queries and entire batches.
  function timed<A extends unknown[], R>(operation: (...args: A) => R) {
    return (...args: A): R => {
      clock.read();
      return operation(...args);
    };
  }
  // The host retains the raw replay/diagnostic interface. Only the bound handle crosses
  // the actor boundary. Re-resolve on each operation, including continuation pages.
  function forActor(resolve: () => LedgerActor | undefined) {
    function authorize(...roles: LedgerActor["role"][]) {
      const t = clock.read();
      const actor = resolve();
      check(actor && roles.includes(actor.role) && typeof actor.subject === "string" && actor.subject &&
        actor.project === p.project && actor.version === versions.filter(v => v.effective <= t).at(-1)?.id &&
        typeof actor.issued === "bigint" && typeof actor.expires === "bigint" &&
        actor.issued >= 0n && actor.issued <= t && t < actor.expires, "ledger authority unavailable");
      return actor;
    }
    function allowed<A extends unknown[]>(role: LedgerActor["role"], operation: (...args: A) => void) {
      return (...args: A) => { authorize(role); operation(...args); };
    }
    function observed<E extends Effect>(role: LedgerActor["role"], operation: (event: E) => void) {
      return allowed(role, (event: E) => {
        check(event.project === p.project && sameAsset(event.asset,p.asset), "observation outside project");
        operation(event);
      });
    }
    const label = { synthetic: true, profile: "test", project: p.project } as const;
    function rows(actor: LedgerActor) {
      return [...claims.values()].filter(({request}) =>
        actor.role === "creator" || request.beneficiaryId === actor.subject).map(({request}) => {
        const key = request.idempotencyKey;
        const status = state.held ? "unavailable" : receipts.has(key) ? "delivery-observed" :
          released.has(key) ? "released" : handedOff.has(key) ? "handed-off" : "reserved";
        return { id: request.id, amount: request.amount, status };
      });
    }
    return Object.freeze({
      accrue: observed("observer", accrue), accrueNonTradeEarning: observed("observer", accrueNonTradeEarning),
      collect: observed("observer", collect),
      close: allowed("period-verifier", close), reserve: allowed("reservation", reserve),
      reserveBatch: allowed("reservation", reserveBatch), handoff: allowed("dispatcher", handoff),
      settle: observed("reconciler", settle), release: observed("reconciler", release),
      reserveExpenses: allowed("expense-controller", reserveExpenses),
      recordExpense: observed("reconciler", recordExpense),
      claimStatus(id: string) {
        const actor = authorize("holder", "creator");
        const row = rows(actor).find(claim => claim.id === id);
        return { ...label, status: state.held ? "unavailable" : row?.status ?? "unknown" };
      },
      page(offset: number, limit: number) {
        const actor = authorize("holder", "creator");
        check(Number.isSafeInteger(offset) && offset >= 0 && Number.isSafeInteger(limit) &&
          limit > 0 && limit <= 100, "invalid page");
        const visible = rows(actor);
        return { ...label, claims: visible.slice(offset, offset + limit),
          next: offset + limit < visible.length ? offset + limit : null };
      },
      snapshot() {
        const actor = authorize("holder", "creator", "operator");
        if (actor.role === "operator") return { ...label, kind: "aggregate" as const,
          claimCount: claims.size, reserved: state.held ? null : balance("beneficiary-liabilities", "reserved") };
        return { ...label, kind: "claims" as const, claims: rows(actor) };
      }
    });
  }
  return {
    forActor,
    accrue: timed(accrue), accrueNonTradeEarning: timed(accrueNonTradeEarning),
    collect: timed(collect), close: timed(close), canClaim: timed(canClaim),
    reserve: timed(reserve), reserveBatch: timed(reserveBatch), handoff: timed(handoff),
    settle: timed(settle), release: timed(release), reserveExpenses: timed(reserveExpenses),
    recordExpense: timed(recordExpense), balance: timed(balance), snapshot: timed(snapshot)
  };
}

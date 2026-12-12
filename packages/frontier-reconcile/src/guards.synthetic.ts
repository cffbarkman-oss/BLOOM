import { TRANSITION_TABLE, type GuardName, type LifecycleState } from "@bark/lifecycle";
import { compareRatio, label, labelled, type Label, type Outcome } from "./model.synthetic.js";

export type Path = "direct-pool" | "dbc-damm-v2" | "launchlab-cpmm";
export type GuardView = Label & {
  project: string; binding: string; path: Path; predecessor: string; state: LifecycleState;
  attempts: readonly { step: string; reservation: string; reserved: boolean; outcome: Outcome }[];
};
// Constructed only by the independent synthetic worksheet adapter. Unknown leaves are
// absent. Each packet is bound to the exact pre-transition journal revision.
export type Proof = Label & {
  schemaVersion?: 1;
  project: string; binding: string; path: Path; predecessor: string;
  guard: GuardName | "restore";
  recovery?: { anchor: LifecycleState; obligationsClosed: boolean; coverage: "complete" | "partial"; reviewed: boolean; authorityCurrent: boolean };
  policy?: { config: string; version: string; timing: bigint; mint: string; maxSupply: bigint; allocations: bigint[] };
  mint?: { mint: string; supply: bigint; mintAuthority: string | null; freezeAuthority: string | null };
  funding?: { action: "funding"; consent: string; currentVersion: string; creatorBuy: bigint };
  curve?: { config: string; mint: string; admitted: boolean; publicationFinalized: boolean };
  priceBound?: { observed: [bigint,bigint]; minimum: [bigint,bigint] };
  receipts?: { source: bigint | null; spendable: bigint | null; reviewedDebit: bigint; reviewedCredit: bigint };
  fill?: { finalized: boolean; sold: bigint; target: bigint; requiredReserve: bigint; netReserve: bigint };
  snapshot?: { stage: LifecycleState; ownership: "known" | "unknown"; spent: bigint | null; residual: bigint | null };
  interruption?: "lost-connection" | "missing-evidence";
  departure?: { authority: string; verifiedAuthority: string; explicit: boolean };
  failure?: { scope: "transaction" | "launch"; finalized: boolean; protectedRightsIntact: boolean };
  uncertainty?: "missing-tail" | "disputed-evidence";
};
function fixed(p: Proof) {
  const m = p.mint, policy = p.policy;
  return !!m && !!policy && !!policy.version && policy.config === p.binding && policy.timing > 0n &&
    !!m.mint && m.mint === policy.mint && m.supply === policy.maxSupply && m.supply > 0n &&
    Array.isArray(policy.allocations) && policy.allocations.every(n => typeof n === "bigint" && n >= 0n) &&
    policy.allocations.reduce((a,b) => a+b,0n) === m.supply && m.mintAuthority === null && m.freezeAuthority === null;
}
function predicates(view: GuardView, guard: keyof typeof supported, p: Proof) {
  const snapshot = p.snapshot;
  const captured = snapshot?.stage === view.state && ["known","unknown"].includes(snapshot.ownership) &&
    [snapshot.spent,snapshot.residual].every(n => n === null || typeof n === "bigint" && n >= 0n);
  const c = p.curve;
  const curve = fixed(p) && c?.config === p.binding && c.mint === p.mint?.mint && c.admitted === true && c.publicationFinalized === true;
  switch (guard) {
    case "validateDraft": return fixed(p);
    case "beginFunding": return fixed(p) && p.funding?.action === "funding" && !!p.funding.consent &&
      view.attempts.some(a => a.reservation === p.funding!.consent && a.step === "initial-funding") &&
      p.funding.currentVersion === p.policy?.version && p.funding.creatorBuy === 0n;
    case "observePublication": return curve && !!p.receipts && p.receipts.reviewedDebit > 0n &&
      p.receipts.reviewedCredit > 0n && p.receipts.source === p.receipts.reviewedDebit && p.receipts.spendable === p.receipts.reviewedCredit;
    case "observeCurveTrading": return curve;
    case "observeGraduationPending": return curve && p.fill?.finalized === true && p.fill.target > 0n &&
      p.fill.sold === p.fill.target && p.fill.requiredReserve > 0n && p.fill.netReserve >= p.fill.requiredReserve && (!p.priceBound || compareRatio(...p.priceBound.observed,...p.priceBound.minimum) >= 0);
    case "requireReconciliation": return true;
    case "recordIncomplete": return captured && (p.interruption === "lost-connection" || p.interruption === "missing-evidence");
    case "recordCreatorDeparture": return captured && p.departure?.explicit === true && !!p.departure.authority &&
      p.departure.authority === p.departure.verifiedAuthority;
    case "recordFailure": return captured && snapshot?.ownership === "known" && snapshot.spent !== null && snapshot.residual !== null &&
      p.failure?.scope === "launch" && p.failure.finalized === true && p.failure.protectedRightsIntact === true;
  }
}
const supported = { validateDraft:1, beginFunding:1, observePublication:1, observeCurveTrading:1,
  observeGraduationPending:1, requireReconciliation:1, recordIncomplete:1, recordCreatorDeparture:1, recordFailure:1 } as const;
export type Decision = { allowed: false; reason: string } | { allowed: true; next: LifecycleState };
function unsupportedSchema(packet: Proof | undefined) {
  return !!packet && typeof packet === "object" && "schemaVersion" in packet && packet.schemaVersion !== 1;
}

// Older synthetic packets omit lane. Explicit provenance must agree with the sealed test context.
function boundPacket(view: GuardView, packet: Proof) {
  return packet.synthetic === true && packet.profile === "test" && packet.genesis === label.genesis &&
    (!("lane" in packet) || packet.lane === "synthetic") && !("recorded" in packet && packet.recorded !== false) &&
    packet.project === view.project && packet.binding === view.binding && packet.path === view.path &&
    packet.predecessor === view.predecessor;
}
export function evaluate(view: GuardView, guard: GuardName, proof?: Proof): Decision {
  labelled(view);
  const deny = (reason: string): Decision => ({ allowed: false, reason });
  if (guard === "observeGraduation" || guard === "observeDirectPool" || guard === "beginMigration")
    return deny("native-evidence-required (F6/F7)");
  if (unsupportedSchema(proof)) return deny("native-evidence-required (F6/F7)");
  const row = TRANSITION_TABLE.find(r => r.from === view.state && r.guard === guard);
  if (!row) return deny("invalid-predecessor");
  if (!proof || proof.guard !== guard || !boundPacket(view, proof)) return deny("missing-bound-proof");
  if (!["direct-pool","dbc-damm-v2","launchlab-cpmm"].includes(view.path) ||
      !predicates(view,guard,proof)) return deny("missing-predicate");
  const open = view.attempts.filter(a => !["matched","proven-no-dispatch","finalized-no-success"].includes(a.outcome));
  const fulfilled = (step: string) => view.attempts.some(a => a.step === step && a.outcome === "matched");
  switch (guard) {
    case "beginFunding":
      if (open.length !== 1 || open[0].step !== "initial-funding" || !open[0].reserved ||
          open[0].reservation !== proof.funding?.consent || open[0].outcome !== "unresolved") return deny("funding-reservation-required");
      break;
    case "observePublication":
    case "observeCurveTrading":
    case "observeGraduationPending":
      if (view.path === "direct-pool" || open.length || !fulfilled("initial-funding") || !fulfilled("publish-curve") ||
        (guard === "observeGraduationPending" && !fulfilled("final-fill"))) return deny("unreconciled-prerequisite");
      break;
    case "recordFailure":
    case "validateDraft":
      if (open.length) return deny("pending-obligation");
      break;
    case "requireReconciliation":
      if (!open.length && proof.uncertainty !== "missing-tail" && proof.uncertainty !== "disputed-evidence") return deny("no-obligation");
      break;
  }
  return { allowed: true, next: row.to };
}

export function admissible(state: LifecycleState, path: Path, step: string): boolean {
  if (!["direct-pool","dbc-damm-v2","launchlab-cpmm"].includes(path)) return false;
  switch (step) {
    case "initial-funding": return state === "validated";
    case "funding-continuation": return state === "funding";
    case "publish-curve": return state === "funding" && path !== "direct-pool";
    case "create-direct-pool-and-deposit": return state === "funding" && path === "direct-pool";
    case "ordinary-buy":
    case "ordinary-sell":
    case "final-fill": return state === "curve-trading" && path !== "direct-pool";
    default: return false;
  }
}

// The journal derives the anchor and related attempts from its own transition history.
export function evaluateRestore(view: GuardView, anchor: LifecycleState | undefined, target: LifecycleState,
  packet: Proof | undefined, currentAuthority: boolean): Decision {
  labelled(view);
  if (unsupportedSchema(packet) || target === "migrating")
    return { allowed: false, reason: "native-evidence-required (F6/F7)" };
  const sharedStages: LifecycleState[] = ["draft", "validated", "funding"];
  const curveStages: LifecycleState[] = ["published", "curve-trading", "graduation-pending"];
  const validTarget = sharedStages.includes(target) ||
    (view.path === "dbc-damm-v2" || view.path === "launchlab-cpmm") && curveStages.includes(target);
  if (!["incomplete", "awaiting-reconciliation"].includes(view.state) || !validTarget || target !== anchor ||
      !["direct-pool", "dbc-damm-v2", "launchlab-cpmm"].includes(view.path))
    return { allowed: false, reason: "invalid-predecessor" };
  if (!packet || currentAuthority !== true || packet.guard !== "restore" || !boundPacket(view, packet) ||
      packet.policy?.config !== view.binding || !packet.policy.version || typeof packet.policy.timing !== "bigint" ||
      packet.policy.timing <= 0n || packet.recovery?.anchor !== anchor || packet.recovery.coverage !== "complete" ||
      packet.recovery.reviewed !== true || packet.recovery.obligationsClosed !== true || packet.recovery.authorityCurrent !== true)
    return { allowed: false, reason: "missing-bound-proof" };
  if (view.attempts.some(a => !["matched","proven-no-dispatch","finalized-no-success"].includes(a.outcome)))
    return { allowed: false, reason: "pending-obligation" };
  return { allowed: true, next: target };
}

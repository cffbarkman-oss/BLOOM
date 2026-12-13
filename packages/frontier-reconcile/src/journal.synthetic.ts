import type { ConsentReservationStore } from "@bark/frontier-fees";
import { check, classify, digest, label, labelled, result, validateIntent, validateWitness, denomination } from "./model.synthetic.js";
import { evaluate, evaluateRestore, admissible, type Proof } from "./guards.synthetic.js";
import type { GuardName, LifecycleState } from "@bark/lifecycle";
import type { Intent, Label, Result, Witness } from "./model.synthetic.js";

type Phase = "prevented" | "no-dispatch" | "settling" | "intent" | "reserved" | "sign" | "simulation" | "send";
type Entry = Label & { id: string } & (
  { phase: Exclude<Phase,"settling"> } | { phase: "settling"; witness: Witness } | { phase: "transition"; next: LifecycleState; proof: Proof } | { phase: "observation" | "quarantine"; witness: Witness; decision: Result }
);
type Catalog = { proofs?: readonly { ref: string; packet: Proof }[]; plans: readonly Intent[]; observations: readonly Witness[] };
function affected(rows: readonly Intent["full"][number][]) {
  return rows.flatMap(r => [r.from,r.to].map(account => JSON.stringify([account,r.asset])));
}
function shared(a: Intent, b: Intent) {
  const accounts = (p: Intent) => affected([...p.full,...(p.partial ?? []),...(p.failureFee ?? [])]);
  const left = accounts(a);
  return a.project === b.project || accounts(b).some(key => left.includes(key)) || a.request.resources.some(r => b.request.resources.some(s => s.resource === r.resource));
}
function contradiction(a: Witness, b: Witness) {
  if (a.commitment !== "finalized" || b.commitment !== "finalized") return false;
  if (a.execution !== "unknown" && b.execution !== "unknown" && a.execution !== b.execution) return true;
  if (a.tx !== b.tx || a.block !== b.block || a.branch !== b.branch) return true;
  return [a,b].some((left,i) => {
    const right = i === 0 ? b : a;
    return left.movements.some(x => {
      const other = right.movements.find(y => y.index === x.index);
      return other ? digest(x) !== digest(other) : right.complete;
    }) || left.balances.some(x => {
      const other = right.balances.find(y => x.asset === y.asset && x.account === y.account);
      return other && digest(x) !== digest(other);
    });
  });
}
/** A single retained transaction boundary for simulated workers. Restart opens a session
 * over the same journal. The separately retained latest anchor detects stale snapshots. */
interface SettlementPort extends ConsentReservationStore {
  verifyExposure(request: Intent["request"], digest: string): void;
  verifyEffect(request: Intent["request"], digest: string): void;
  quarantine(operation: string, key: string, evidenceDigest: string, resources: readonly string[]): void;
  reconcile(event: { synthetic: true; profile: "test"; type: "terminal"; operation: string; key: string;
    outcome: "success" | "partial" | "failed" | "no-effect" | "incident"; actual: { resource: string; units: bigint }[] }): void;
}
const owners = new WeakMap<ConsentReservationStore, { token:symbol; anchor:string }>();

export class Journal {
  readonly #token = Symbol();
  readonly #catalog: Catalog;
  readonly #catalogDigest: string;
  readonly #sessionExposures = new Set<string>();
  #entries: readonly Entry[] = [];
  private constructor(catalog: Catalog, private readonly store: SettlementPort, readonly currentAuthority: (id: string) => boolean, private readonly loadProof: (ref: string) => Proof | undefined) {
    this.#catalog = structuredClone(catalog);
    this.#catalogDigest = digest(this.#catalog);
    for (const p of this.#catalog.plans) validateIntent(p);
    for (const field of ["id","message"] as const) {
      check(new Set(catalog.plans.map(p => p[field])).size === catalog.plans.length, "duplicate plan identity");
    }
    check(new Set(catalog.plans.map(p => p.request.idempotencyKey)).size === catalog.plans.length, "duplicate reservation identity");
    for (const p of catalog.plans) check(catalog.plans.every(other => other.project !== p.project ||
      (p.path === other.path && p.binding === other.binding)), "project binding changed");
    check(new Set(catalog.proofs?.map(p => p.ref)).size === (catalog.proofs?.length ?? 0), "ambiguous proof reference");
    for (const w of this.#catalog.observations) validateWitness(w);
  }
  checkpoint() {
    return { entries: structuredClone(this.#entries), anchor: digest([this.#catalogDigest,this.#entries]) };
  }
  static create(catalog: Catalog, store: SettlementPort, currentAuthority: (id: string) => boolean, loadProof: (ref: string) => Proof | undefined = () => undefined) {
    check(!owners.has(store), "store already has a writer");
    const journal = new Journal(catalog,store,currentAuthority,loadProof);
    owners.set(store,{ token:journal.#token,anchor:journal.checkpoint().anchor });
    return journal;
  }
  restart(entries: readonly Entry[]) {
    this.#writer();
    return Journal.recover(this.#catalog,this.store,entries,this.currentAuthority,this.loadProof);
  }
  static recover(catalog: Catalog, store: SettlementPort, entries: readonly Entry[], currentAuthority: (id: string) => boolean,
    loadProof: (ref: string) => Proof | undefined = () => undefined) {
    const journal = new Journal(catalog,store,currentAuthority,loadProof);
    const anchor = digest([journal.#catalogDigest,entries]);
    check(owners.get(store)?.anchor === anchor, "journal continuity failure");
    owners.set(store,{ token:journal.#token,anchor });
    journal.#entries = structuredClone(entries);
    return journal;
  }
  #plan(id: string) {
    const p = this.#catalog.plans.find(p => p.id === id);
    check(p, "unknown reviewed intent");
    return p;
  }
  #writer() { check(owners.get(this.store)?.token === this.#token, "stale journal writer"); }
  #append(e: Entry) {
    this.#writer();
    const entries = [...this.#entries,structuredClone(e)];
    owners.set(this.store,{ token:this.#token,anchor:digest([this.#catalogDigest,entries]) });
    this.#entries = entries;
  }
  status(id: string): Result {
    this.#writer();
    this.#plan(id);
    const observations = this.#entries.filter(e => e.id === id && (e.phase === "observation" || e.phase === "quarantine"));
    for (const outcome of ["incident","mismatch","partial","matched","finalized-no-success","finalized-unreconciled","confirmed"] as const) {
      for (const e of observations) if ((e.phase === "observation" || e.phase === "quarantine") && e.decision.outcome === outcome) return structuredClone(e.decision);
    }
    return result(this.#phase(id) === "no-dispatch" ? "proven-no-dispatch" : "unresolved");
  }
  receipt(id: string) {
    this.#writer();
    const p = this.#plan(id);
    if (this.status(id).outcome !== "matched" || this.#catalog.plans.some(q => this.#related(p,q) &&
      ["incident","mismatch"].includes(this.status(q.id).outcome))) return null;
    const matched = this.#entries.find(e => e.id === id && e.phase === "observation" && e.decision.outcome === "matched");
    if (matched?.phase !== "observation") return null;
    return { ...label, project:this.#plan(id).project, effect:id, tx:matched.witness.tx,
      movements:matched.witness.movements.map(m => ({ ...m, occurrence:digest([label.genesis,matched.witness.tx,m.index]) })) };
  }
  #phase(id: string) {
    return this.#entries.filter(e => e.id === id && e.phase !== "observation" && e.phase !== "quarantine" && e.phase !== "transition").at(-1)?.phase;
  }
  #related(p: Intent, other: Intent) {
    if (shared(p,other)) return true;
    const accounts = affected([...p.full,...(p.partial ?? []),...(p.failureFee ?? [])]);
    return this.#entries.some(e => e.id === other.id && (e.phase === "observation" || e.phase === "quarantine") &&
      ["incident","mismatch"].includes(e.decision.outcome) && affected(e.witness.movements).some(key => accounts.includes(key)));
  }
  #available(p: Intent) {
    // money-ledger-008: the attempts this plan retries, nearest first, following retryOf links
    // (bounded, so a malformed cycle ends). An earlier same-step attempt admits this plan only
    // when it lies on this chain, is negatively resolved and has the same operation.
    const chain: string[] = [];
    for (let prior = p.retryOf; prior && !chain.includes(prior) && chain.length < this.#catalog.plans.length;
      prior = this.#catalog.plans.find(q => q.id === prior)?.retryOf) chain.push(prior);
    return this.#catalog.plans.every(other => {
      if (other.id === p.id || !this.#phase(other.id)) return true;
      if (other.project === p.project && other.binding !== p.binding) return false;
      const outcome = this.status(other.id).outcome;
      const negative = outcome === "proven-no-dispatch" || outcome === "finalized-no-success";
      if (other.project === p.project && other.step === p.step) {
        const distinctTrade = (p.step === "ordinary-buy" || p.step === "ordinary-sell") &&
          !!p.tradeIntent && !!other.tradeIntent && p.tradeIntent !== other.tradeIntent && p.request.operation !== other.request.operation;
        if (!distinctTrade && (!negative || !chain.includes(other.id) || p.request.operation !== other.request.operation)) return false;
      }
      return !this.#related(p,other) || negative || outcome === "matched";
    });
  }
  state(project: string): LifecycleState {
    const row = this.#entries.filter(e => e.id === project && e.phase === "transition").at(-1);
    return row?.phase === "transition" ? row.next : "draft";
  }
  restoreStage(id: string, target: LifecycleState, ref: string) {
    this.#writer();
    const p = this.#plan(id);
    const hold = (s: LifecycleState) => s === "incomplete" || s === "awaiting-reconciliation";
    if (!hold(this.state(p.project))) return false;
    let anchor: LifecycleState = "draft";
    for (const e of this.#entries) if (e.phase === "transition" && e.id === p.project && !hold(e.next)) anchor = e.next;
    const packet = this.#catalog.proofs?.find(row => row.ref === ref)?.packet ?? structuredClone(this.loadProof(ref));
    if (!packet || !evaluateRestore(this.#guardView(p), anchor, target, packet, this.currentAuthority(id)).allowed) return false;
    this.#append({ ...label,id:p.project,phase:"transition",next:anchor,proof:packet });
    return true;
  }
  #guardView(p: Intent) {
    const plans = this.#catalog.plans.filter(other => this.#phase(other.id) && this.#related(p,other));
    return { ...label, project: p.project, binding: p.binding, state: this.state(p.project),
      path: p.path, predecessor: this.revision(), attempts: plans.map(other => ({
        reservation: other.request.idempotencyKey, step: other.project === p.project ? other.step : "shared-resource", reserved: this.#phase(other.id) === "reserved",
        outcome: this.status(other.id).outcome,
      })) };
  }
  transition(id: string, guard: GuardName, ref: string) {
    const p = this.#plan(id);
    this.#writer();
    const proof = this.#catalog.proofs?.find(row => row.ref === ref)?.packet ?? structuredClone(this.loadProof(ref));
    const decision = evaluate(this.#guardView(p),guard,proof);
    if (decision.allowed && proof) this.#append({ ...label, id: p.project, phase: "transition", next: decision.next, proof });
    return decision;
  }
  revision() { return digest(this.#entries); }
  // Acquire the F4 hold synchronously before entering the async F3 transaction.
  // Recovery repeats only the identical F3 request. An ambiguous response retains the hold.
  async reserve(id: string) {
    this.#writer();
    const p = this.#plan(id);
    check(this.#available(p), "shared effect fence");
    check(this.currentAuthority(id) === true && this.#stage(p), "authority unavailable");
    if (p.step !== "initial-funding") check(this.#catalog.plans.some(q => q.project === p.project &&
      q.step === "initial-funding" && this.status(q.id).outcome === "matched"), "funding prerequisite");
    this.store.verifyEffect(p.request,digest(p));
    if (!this.#phase(id)) this.#append({ ...label, id, phase: "intent" });
    if (this.#phase(id) !== "intent") return false;
    const { status } = await this.store.commitReservation(structuredClone(p.request));
    check(status.synthetic === true && status.profile === "test" && status.ordinal > 0n &&
      status.operation === p.request.operation && status.idempotencyKey === p.request.idempotencyKey, "reservation binding");
    if (this.#phase(id) !== "intent") return false;
    check(this.#available(p), "shared effect fence");
    check(this.currentAuthority(id) === true && this.#stage(p), "authority changed");
    this.#append({ ...label, id, phase: "reserved" });
    return true;
  }
  #stage(p: Intent) {
    const complete = (step: string) => this.#catalog.plans.some(q => q.project === p.project && q.step === step && this.status(q.id).outcome === "matched");
    if (["ordinary-buy","ordinary-sell","final-fill"].includes(p.step) && complete("final-fill")) return false;
    if (p.step === "funding-continuation" && (complete("publish-curve") || complete("create-direct-pool-and-deposit") ||
      !this.#catalog.plans.some(q => q.project === p.project && q.step === "initial-funding" && q.continuation?.id === p.id &&
        q.continuation.manifestDigest === digest(p.full) && this.status(q.id).outcome === "matched"))) return false;
    if ((p.step === "ordinary-buy" || p.step === "ordinary-sell") && !p.tradeIntent) return false;
    if (!p.retryOf) return admissible(this.state(p.project),p.path,p.step);
    const prior = this.#plan(p.retryOf);
    return prior.step === p.step && prior.project === p.project && prior.request.operation === p.request.operation &&
      ["proven-no-dispatch","finalized-no-success"].includes(this.status(prior.id).outcome) &&
      (admissible(this.state(p.project),p.path,p.step) || p.step === "initial-funding" && this.state(p.project) === "funding");
  }
  preventDispatch(id: string) {
    this.#writer();
    const p = this.#plan(id);
    const phase = this.#phase(id);
    if (phase === "no-dispatch") return this.status(id);
    // money-ledger-009: an F3 reservation whose F4 "reserved" append was refused (for example
    // authority changed during commitReservation) stays at "intent" with no exposure entry, so
    // nothing was signed. It is released with the same zero-effect terminal. The terminal goes
    // first here: an F3 store with no such reservation refuses it and the attempt stays at
    // "intent", where reserve can still replay the identical request.
    const unexposed = phase === "intent" && !this.#entries.some(e => e.id === id &&
      (e.phase === "sign" || e.phase === "simulation" || e.phase === "send"));
    check(phase === "reserved" || phase === "prevented" || unexposed, "exposure cannot be excluded");
    if (phase === "reserved") this.#append({ ...label,id,phase:"prevented" });
    this.store.reconcile({ synthetic:true,profile:"test",type:"terminal",operation:p.request.operation,key:p.request.idempotencyKey,
      outcome:"no-effect",actual:p.request.resources.map(r => ({ resource:r.resource,units:0n })) });
    if (unexposed) this.#append({ ...label,id,phase:"prevented" });
    this.#append({ ...label,id,phase:"no-dispatch" });
    return this.status(id);
  }
  #held(project: string) {
    return ["incomplete","awaiting-reconciliation","abandoned","failed","graduated","direct-pool-created"].includes(this.state(project));
  }
  expose(id: string, phase: "sign" | "simulation" | "send") {
    const p = this.#plan(id);
    this.#writer();
    check(this.currentAuthority(id) === true && !this.#held(p.project), "authority unavailable");
    check(p.step === "initial-funding" ? this.state(p.project) === "funding" : admissible(this.state(p.project),p.path,p.step), "stage fenced");
    const required = { sign: "reserved", simulation: "sign", send: "simulation" } as const;
    check(this.#phase(id) === required[phase] && this.#available(p) && this.status(id).outcome === "unresolved", "exposure fenced");
    check(phase === "sign" || this.#sessionExposures.has(id), "exposure requires original live session");
    this.store.verifyExposure(p.request,digest(p));
    this.#append({ ...label, id, phase });
    this.#sessionExposures.add(id);
  }
  // A caller can request a lookup by fixture reference. The journal accepts records
  // only from the independent synthetic catalog, never from a transport callback.
  observe(id: string, ref: string): Result {
    this.#writer();
    const p = this.#plan(id);
    const phase = this.#phase(id);
    if (!phase || phase === "intent" || phase === "reserved") return this.status(id);
    for (const w of this.#catalog.observations.filter(w => w.ref === ref && w.message === p.message && w.binding === p.binding)) {
      let decision = classify(p,w);
      if (decision.outcome === "unresolved") continue;
      if (phase === "prevented" || phase === "no-dispatch") decision = result("incident");
      const prior = this.#entries.filter(e => e.phase === "observation" || e.phase === "settling");
      if (prior.some(e => e.phase === "observation" && e.id === id && digest(e.witness) === digest(w))) continue;
      const resources = w.movements.flatMap(m => [m.from,m.to].map(account => JSON.stringify([account,...denomination(m.asset)])));
      const implicated = new Set([id]);
      for (const e of prior) {
        if (e.phase !== "observation" && e.phase !== "settling") continue;
        const disputed = (e.witness.ref === ref && digest(w) !== digest(e.witness))
          || (e.id === id && contradiction(e.witness,w))
          || (e.id !== id && e.witness.tx === w.tx);
        if (!disputed) continue;
        decision = result("incident");
        implicated.add(e.id);
      }
      if (decision.outcome === "mismatch" || decision.outcome === "incident") {
        // Invalidate all receipts and expose the unexpected resource footprint in
        // the journal before the F3 port can lose a quarantine acknowledgement.
        for (const affected of implicated) {
          if (!this.#entries.some(e => e.phase === "quarantine" && e.id === affected && digest(e.witness) === digest(w)))
            this.#append({ ...label,id:affected,phase:"quarantine",witness:w,decision });
        }
        for (const affected of implicated) {
          const request = this.#plan(affected).request;
          this.store.quarantine(request.operation,request.idempotencyKey,digest(w),resources);
        }
      }
      const previousTerminal = prior.some(e => e.id === id && e.phase === "settling" && digest(e.witness) !== digest(w));
      const knownBreach = decision.outcome === "mismatch" && decision.gross !== null && !previousTerminal;
      if (knownBreach || (decision.outcome === "matched" || decision.outcome === "partial" || decision.outcome === "finalized-no-success") &&
          !["mismatch","incident"].includes(this.status(id).outcome)) {
        const actual = decision.gross;
        check(actual, "missing verified payer debit vector");
        // The F3 terminal is idempotent. Loss of its response keeps the F4 barrier
        // until this exact observation is replayed and the local append succeeds.
        if (!prior.some(e => e.phase === "settling" && e.id === id && digest(e.witness) === digest(w)))
          this.#append({ ...label, id, phase: "settling", witness: w });
        this.store.reconcile({ synthetic: true, profile: "test", type: "terminal", operation: p.request.operation,
          key: p.request.idempotencyKey, outcome: knownBreach ? "incident" : decision.outcome === "matched" ? "success" : decision.outcome === "partial" ? "partial" : "failed", actual:[...actual] });
      }
      this.#append({ ...label, id, phase: "observation", witness: w, decision });
    }
    return this.status(id);
  }
}
// Protected digest re-recorded after merge 84a71809 combined prot-09 (#160) and reconcile-alert-outcome (#168); comment only, no behaviour change.

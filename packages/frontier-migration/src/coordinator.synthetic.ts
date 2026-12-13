import { isDeepStrictEqual } from "node:util";
import { requireAssumption, requireDecision } from "@bark/frontier-gates/decisions";
import { flagEnabled } from "@bark/frontier-gates/flags";
import { profile } from "@bark/frontier-gates/profile";
import type { Projection } from "@bark/projection";
import { DenyByDefaultFeeDestination, type FeeDestinationPort, type RightsContract } from "./destination.js";

if (profile !== "test" || flagEnabled("F08")) requireDecision(requireAssumption("DECISION-Q01-CURVE-R").question);
requireAssumption("ASSUME-Q01-CANDIDATE-PATHS");
requireAssumption("DECISION-Q01-CURVE-R");
requireAssumption("DECISION-Q01-FUNDED-LAUNCH");

export const label = Object.freeze({synthetic: true, profile: "test", genesis: "synthetic-f8"} as const);
type Label = typeof label;
export interface Binding extends Label {
  route: "dbc-damm-v2" | "launchlab-cpmm";
  mint: string;
  rights: RightsContract;
}
export interface Fill extends Label {
  finalizedMatched: boolean; ready: boolean | null; sold: bigint; target: bigint;
  reserve: bigint; threshold: bigint; debit: bigint; cap: bigint; output: bigint; expectedOutput: bigint;
}
export interface Leg { ordinal: string; asset: string; recipient: string; units: bigint }
export interface Reserve {
  asset: string; gross: bigint; residual: bigint; net: bigint; deductions: readonly Leg[];
}
export interface Plan extends Label {
  reserves: readonly [Reserve, Reserve]; // base, quote
  fixedSupply: bigint; otherAllocation: bigint; terminalPrice: readonly [bigint,bigint];
  nodes: readonly string[]; payer: string; costAsset: string; maxCost: bigint; cap: bigint;
}
export interface Receipt extends Label {
  binding: Binding; node: string; reservation: number | null; actor: "local" | "external";
  outcome: "matched" | "proven-no-dispatch" | "unknown" | "finalized-no-success"; occurrence: string; payer: string; costAsset: string; cost: bigint;
}
interface PostEffect extends Label {
  receipt: Receipt;
  rightsAfter: RightsContract;
}
export interface Completion extends Label {
  projection: Projection; initial: readonly [bigint,bigint]; nativeSpot: readonly [bigint,bigint];
  deductions: readonly Leg[]; initialOccurrence: string; finalizedMatched: boolean;
}
export interface Ports {
  // Resolved, scoped F4 facts. A pending observation suppresses local action.
  fill(binding: Binding): Fill | undefined;
  observe(binding: Binding, node: string): Receipt | undefined;
  completion(binding: Binding): Completion | undefined;
  plan(binding: Binding): Plan | "unqualified";
  protected(binding: Binding, node: string): "restricted" | "unqualified";
  postEffect?(receipt: Receipt): PostEffect | undefined;
  availability(binding: Binding, node: string): "enabled" | "paused" | "unknown";
  destination?: FeeDestinationPort;
}
export const nativePorts = Object.freeze({
  plan: () => "unqualified", protected: () => "unqualified", destination: new DenyByDefaultFeeDestination(),
} as const satisfies Pick<Ports,"plan" | "protected" | "destination">);

function labelled(input: Label) {
  return input.synthetic === true && input.profile === profile && input.genesis === label.genesis;
}
function amount(value: unknown): value is bigint {
  return typeof value === "bigint" && value >= 0n && value < (1n << 64n);
}
function eligible(f: Fill | undefined): f is Fill {
  return !!f && labelled(f) && [f.target,f.sold,f.reserve,f.threshold,f.cap,f.debit,f.output,f.expectedOutput].every(amount) &&
    f.finalizedMatched === true && f.ready === true && f.target > 0n && f.sold === f.target &&
    f.threshold > 0n && f.reserve >= f.threshold && f.debit > 0n && f.cap >= f.debit &&
    f.output > 0n && f.output === f.expectedOutput;
}
export function exactPlan(p: Plan, f: Fill): boolean {
  const [base,quote] = p.reserves;
  const [n,d] = p.terminalPrice;
  const legs = p.reserves.flatMap(r => r.deductions);
  return p.reserves.length === 2 && labelled(p) && p.nodes.length > 0 && p.nodes.every(Boolean) && new Set(p.nodes).size === p.nodes.length &&
    !!p.payer && !!p.costAsset && [p.cap,p.maxCost,p.fixedSupply,p.otherAllocation].every(amount) && p.cap >= p.maxCost && base.asset !== quote.asset && !!base.asset && !!quote.asset &&
    f.sold + base.gross + p.otherAllocation === p.fixedSupply && p.otherAllocation >= 0n &&
    quote.gross === f.reserve && n > 0n && d > 0n && quote.net*d === base.net*n &&
    new Set(legs.map(l => l.ordinal)).size === legs.length && p.reserves.every(r =>
      [r.gross,r.net,r.residual].every(amount) && r.net > 0n && r.deductions.every(l => l.asset === r.asset && l.recipient &&
        /^(0|[1-9]\d*)(\.(0|[1-9]\d*))*$/.test(l.ordinal) && amount(l.units)) &&
      r.gross === r.net + r.residual + r.deductions.reduce((sum,l) => sum+l.units,0n));
}
function completed(b: Binding, p: Plan, proof: Completion | undefined) {
  if (!proof || !labelled(proof) || proof.finalizedMatched !== true || proof.projection.synthetic !== true ||
      proof.initialOccurrence !== b.rights.migrationOccurrence) return false;
  const track = proof.projection.projects.get(b.rights.project)?.finalized;
  const linked = track?.migrationObservations.some(({value}) => value.kind === "migration" &&
    value.baseMint === b.mint && value.curveId === b.rights.predecessor && value.poolId === b.rights.successor &&
    value.programId === b.rights.providerRevision && value.signature === proof.initialOccurrence);
  const [n,d] = proof.nativeSpot;
  return linked && p.reserves.every((r,i) => proof.initial[i] === r.net) &&
    n > 0n && d > 0n && n*p.terminalPrice[1] === d*p.terminalPrice[0] &&
    isDeepStrictEqual(proof.deductions,p.reserves.flatMap(r => r.deductions));
}

type Phase = "reserve" | "sign" | "simulation" | "send" | "observe-external" | "close" | "failure" | "graduate" | "no-dispatch" | "uncertain";
type Entry = Label & {phase: Phase; node: string; receipt?: Receipt; postEffect?: PostEffect | null};
// One authoritative synthetic launch journal shared by every worker for this launch.
// Workers cannot import a backup as a new authority or mutate a returned checkpoint.
export class MigrationJournal {
  readonly #binding: Binding;
  #plan?: Plan;
  #fill?: Fill;
  readonly #entries: Entry[] = [];
  // Each test ledger has one authority. Requests sharing project, mint, or pool
  // identities must open the original journal, even if they propose a new graph.
  static ledger() {
    const launches: MigrationJournal[] = [];
    return (binding: Binding) => {
      for (const journal of launches) {
        const previous = journal.#binding;
        if (isDeepStrictEqual(previous,binding)) return journal;
        const pools = [previous.rights.predecessor,previous.rights.successor];
        if (previous.rights.project === binding.rights.project || previous.mint === binding.mint ||
            pools.includes(binding.rights.predecessor) || pools.includes(binding.rights.successor))
          throw Error("shared migration binding conflict");
      }
      const journal = new MigrationJournal(binding);
      launches.push(journal);
      return journal;
    };
  }
  private constructor(binding: Binding) {
    if (binding.synthetic !== true || binding.profile !== profile || binding.genesis !== label.genesis ||
        binding.rights.genesis !== label.genesis || binding.rights.synthetic !== true || binding.rights.profile !== profile || !["dbc-damm-v2","launchlab-cpmm"].includes(binding.route) ||
        !binding.mint || !binding.rights.project || !binding.rights.predecessor || !binding.rights.successor ||
        binding.rights.predecessor === binding.rights.successor) throw Error("scope");
    this.#binding = structuredClone(binding);
  }
  checkpoint() { return structuredClone(this.#entries); }
  // The graduate append is the outbox. The sink owns atomic insertion by marker ID.
  deliver(putOnce: (marker: Label & {project: string; mint: string; curve: string; pool: string; occurrence: string}) => void) {
    if (this.#entries.at(-1)?.phase !== "graduate") return false;
    const {mint,rights} = this.#binding;
    putOnce({...label,project:rights.project,mint,curve:rights.predecessor,pool:rights.successor,occurrence:rights.migrationOccurrence});
    return true;
  }
  worker(ports: Ports, checkpoint = this.checkpoint()) {
    if (!isDeepStrictEqual(checkpoint,this.#entries)) throw Error("journal tail");
    let ownRevision = -1;
    return (binding: Binding, cut: (phase: Phase | "prepare" | "receipt" | "completion") => void = () => {}) => {
      if (!isDeepStrictEqual(binding,this.#binding)) return "binding-conflict";
      const revision = this.#entries.length;
      const append = (phase: Phase, node: string, receipt?: Receipt) => {
        let protection: { postEffect?: PostEffect | null } = {};
        if (receipt && (phase === "close" || phase === "failure" || phase === "observe-external")) {
          const proof = ports.postEffect?.(structuredClone(receipt));
          protection = { postEffect: proof && labelled(proof) && isDeepStrictEqual(proof.receipt,receipt) &&
            isDeepStrictEqual(proof.rightsAfter,this.#binding.rights) ? proof : null };
        }
        if (revision !== this.#entries.length) throw Error("journal conflict");
        this.#entries.push(structuredClone({...label,phase,node,...(receipt ? {receipt} : {}),...protection}));
        cut(phase);
        return phase;
      };
      if (this.#entries.at(-1)?.phase === "graduate") return "graduated";
      const fill = ports.fill(binding);
      const proposed = ports.plan(binding);
      const p = this.#plan ?? proposed;
      if (p === "unqualified") return "F6-unqualified";
      const node = p.nodes.find(id => !this.#entries.some(e => e.node === id && e.phase === "close"));
      const target = node ?? p.nodes[p.nodes.length-1];
      // money-ledger-007: an external observation fixes its node until that node closes or fails, so a
      // plan that drops or reorders it before the pin cannot move a worker on to another node.
      if (this.#entries.some(e => e.phase === "observe-external" && e.node !== node &&
          !this.#entries.some(c => c.node === e.node && (c.phase === "close" || c.phase === "failure")))) return "plan-conflict";
      const denial = () => {
        if (!eligible(fill)) return "ineligible";
        if (proposed === "unqualified") return "F6-unqualified";
        if (!exactPlan(proposed,fill) || proposed.reserves[0].asset !== binding.mint ||
            (this.#plan && (!isDeepStrictEqual(proposed,this.#plan) || !isDeepStrictEqual(fill,this.#fill))))
          return "plan-conflict";
        if (this.#entries.some(entry => entry.postEffect === null) || ports.protected(binding,target) !== "restricted") return "F7-unqualified";
        if ((ports.destination ?? nativePorts.destination).assess(binding.rights) !== "synthetic-bound") return "F10-denied";
      };
      if (!node) {
        const reason = denial();
        if (reason) return reason;
        if (this.#entries.at(-1)?.receipt?.occurrence !== binding.rights.migrationOccurrence || !completed(binding,p,ports.completion(binding))) return "completion-held";
        cut("completion");
        return append("graduate",target);
      }
      const history = this.#entries.filter(e => e.node === node);
      const local = history.reduce((held,e) => e.phase === "reserve" || (held && e.phase !== "no-dispatch"),false);
      const external = history.find(e => e.phase === "observe-external");
      const last = history.at(-1)?.phase;
      if (last === "failure") return "failed";
      const hold = () => {
        if (last !== "uncertain") append("uncertain",node);
        return "exposure-held";
      };
      const receipt = ports.observe(binding,node);
      if (receipt) {
        if (!isDeepStrictEqual(receipt.binding,binding) || receipt.node !== node || receipt.synthetic !== true ||
            receipt.profile !== profile || receipt.genesis !== label.genesis || !receipt.occurrence ||
            !["external","local"].includes(receipt.actor)) return hold();
        const reservation = this.#entries.map(e => e.phase === "reserve" && e.node === node).lastIndexOf(true);
        if (receipt.actor === "local" && (!local || receipt.reservation !== reservation) ||
            receipt.actor === "external" && receipt.reservation !== null) return hold();
        // An external result cannot close possible local exposure.
        if (receipt.actor === "external" && !external) {
          if (revision !== this.#entries.length) throw Error("journal conflict");
          // money-ledger-007: pin only a plan and fill that pass eligible and exactPlan. While the
          // F4 fill is pending or absent the observation is recorded unpinned; the close or failure
          // of this node below pins the plan and fill once denial() has validated them.
          if (!this.#plan && eligible(fill) && exactPlan(p,fill) && p.reserves[0].asset === binding.mint) {
            this.#plan = structuredClone(p);
            this.#fill = structuredClone(fill);
          }
          return append("observe-external",node,receipt);
        }
        if (receipt.actor === "local" && local && receipt.outcome === "proven-no-dispatch" && receipt.cost === 0n &&
            receipt.payer === p.payer && receipt.costAsset === p.costAsset)
          return append("no-dispatch",node,receipt);
        if (external && (receipt.actor === "local" || receipt.occurrence !== external.receipt?.occurrence))
          return hold();
        if (receipt.actor === "external" && local ||
            receipt.outcome !== "matched" && receipt.outcome !== "finalized-no-success" ||
            !amount(receipt.cost) || receipt.costAsset !== p.costAsset ||
            (receipt.actor === "local" && (receipt.cost > p.maxCost || receipt.payer !== p.payer)) ||
            this.#entries.some(e => (e.phase === "close" || e.phase === "failure") && e.receipt?.occurrence === receipt.occurrence)) return hold();
        if (receipt.actor === "external") {
          const reason = denial();
          if (reason) return reason;
        }
        cut("receipt");
        if (!this.#plan) {
          // An external observation recorded unpinned: denial() has now validated this plan and fill.
          if (revision !== this.#entries.length) throw Error("journal conflict");
          this.#plan = structuredClone(p);
          this.#fill = structuredClone(fill);
        }
        return append(receipt.outcome === "matched" ? "close" : "failure",node,receipt);
      }
      if (external || last === "uncertain") return "exposure-held";
      if (p.nodes.slice(p.nodes.indexOf(node)+1).some(later => ports.observe(binding,later))) return hold();
      const reason = denial();
      if (reason) return reason;
      if (ports.availability(binding,node) !== "enabled") return "action-unavailable";
      if (local) {
        if (ownRevision !== revision || last === "send") return "exposure-held";
        const phase = last === "reserve" ? "sign" : last === "sign" ? "simulation" : "send";
        ownRevision = -1;
        const result = append(phase,node);
        ownRevision = revision+1;
        return result;
      }
      const spent = this.#entries.reduce((sum,e) => sum + (e.receipt?.actor === "local" ? e.receipt.cost : 0n),0n);
      if (spent+p.maxCost > p.cap) return "cap-exhausted";
      cut("prepare");
      if (revision !== this.#entries.length) throw Error("journal conflict");
      this.#plan = structuredClone(p);
      this.#fill = structuredClone(fill);
      const result = append("reserve",node);
      ownRevision = revision+1;
      return result;
    };
  }
}

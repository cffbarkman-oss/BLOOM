import { label, type Intent, type Request, type Witness } from "../src/model.synthetic.js";
import type { GuardView, Proof } from "../src/guards.synthetic.js";
import { Journal } from "../src/journal.synthetic.js";

export const asset = JSON.stringify(["simulation","Q",0]);
export const resource = JSON.stringify(["payer","simulation","Q",0]);
export const plan: Intent = { ...label, id: "synthetic-attempt", project: "synthetic-launch", step: "initial-funding",
  path: "dbc-damm-v2", binding: "synthetic-policy", message: "synthetic-message",
  request: { grant: "g", operation: "op", account: "payer", role: "owner", digest: "synthetic-review", idempotencyKey: "cmd",
    operationVersion: 0n, resources: [{ resource, version: 0n }] },
  full: [{ index: "0", from: "payer", to: "vault", asset, amount: 95n },{ index: "1", from: "payer", to: "fees", asset, amount: 5n }],
  fullMinimumLiquidity: 100n, partial: [{ index: "0", from: "payer", to: "vault", asset, amount: 60n }],
};
export const evidence: Witness = { ...label, ref: "synthetic-final", binding: "synthetic-policy", message: "synthetic-message",
  source:"synthetic-independent-ledger",observedAt:100n,slot:50n,decoder:"synthetic-transfer-v1",requested:"finalized",
  tx: "synthetic-tx", block: "synthetic-block", commitment: "finalized", complete: true, branch: "full",
  preLiquidity:120n,execution: "success", exposure: "closed", footprint: "transfers-only",
  movements: [{ index: "0", from: "payer", to: "vault", asset, amount: 95n },{ index: "1", from: "payer", to: "fees", asset, amount: 5n }],
  balances: [{ account: "payer", asset, opening: 120n, closing: 20n },{ account: "vault", asset, opening: 8n, closing: 103n },
    { account: "fees", asset, opening: 0n, closing: 5n }],
};
export const proof: Proof = { ...label, project: plan.project, binding: plan.binding, path: plan.path, predecessor: "head", guard: "validateDraft",
  policy: { config: plan.binding, version: "v1", timing: 20n, mint: "synthetic-mint", maxSupply: 100n, allocations: [60n,40n] },
  mint: { mint: "synthetic-mint", supply: 100n, mintAuthority: null, freezeAuthority: null },
  funding: { action: "funding", consent: "cmd", currentVersion: "v1", creatorBuy: 0n },
  curve: { mint: "synthetic-mint", config: plan.binding, admitted: true, publicationFinalized: true },
  receipts: { source: 100n, spendable: 95n, reviewedDebit: 100n, reviewedCredit: 95n },
  fill: { sold: 60n, target: 60n, requiredReserve: 95n, netReserve: 95n, finalized: true },
  snapshot: { stage: "funding", ownership: "known", spent: 100n, residual: 20n }, interruption: "missing-evidence",
  departure: { explicit: true, authority: "owner", verifiedAuthority: "owner" },
  failure: { scope: "launch", finalized: true, protectedRightsIntact: true },
};
export const view: GuardView = { ...label, project: plan.project, binding: plan.binding, path: plan.path, predecessor: "head", state: "draft", attempts: [] };
export class Store {
  keys: Map<string,Request> = new Map<string,Request>();
  posts = new Map<string,bigint[]>();
  async commitReservation(r: Request) {
    const prior = this.keys.has(r.idempotencyKey);
    this.keys.set(r.idempotencyKey,r);
    await Promise.resolve();
    return { kind: prior ? "replayed" as const : "committed" as const, status: { ...label,
      ordinal: 1n, operation: r.operation, idempotencyKey: r.idempotencyKey } };
  }
  async replay(key: string) {
    const r = this.keys.get(key);
    return r && { ...label, ordinal: 1n, operation: r.operation, idempotencyKey: key };
  }
  verifyExposure(request: Request,_digest: string) { if (!this.keys.has(request.idempotencyKey)) throw Error("missing reservation"); }
  verifyEffect(_request: Request,_digest: string) {}
  quarantines = new Set<string>();
  quarantine(_operation: string,key: string) { this.quarantines.add(key); }
  reconcile(t: { key: string; actual: { units: bigint }[] }) { this.posts.set(t.key,t.actual.map(a => a.units)); }
}
export function fixture(plans = [plan], observations = [evidence], store = new Store()) {
  const proofs = new Map<string,Proof>();
  const authority = { current: true };
  const ctx = { journal: Journal.create({ plans, observations },store,() => authority.current,ref => proofs.get(ref)), store, authority, proofs,
    transition(p: Intent, guard: Exclude<Proof["guard"],"restore">) {
      const row = { ...proof, project: p.project, binding: p.binding, path: p.path, guard, predecessor: ctx.journal.revision(),
        funding: { ...proof.funding!, consent: p.request.idempotencyKey } };
      proofs.set("verified",row);
      return ctx.journal.transition(p.id,guard,"verified");
    } };
  return ctx;
}
export async function funded(ctx: ReturnType<typeof fixture>, p = plan) {
  if (!ctx.transition(p,"validateDraft").allowed || !await ctx.journal.reserve(p.id) || !ctx.transition(p,"beginFunding").allowed)
    throw Error("synthetic setup did not reach funding");
  ctx.journal.expose(p.id,"sign");
}
export const seeds = [104729,104759,104761,104773,104779,104789,104801,104803,104827,104831];

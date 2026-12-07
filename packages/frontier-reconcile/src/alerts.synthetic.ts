import { requireAssumption } from "@bark/frontier-gates/decisions";
import { Journal } from "./journal.synthetic.js";
import { digest, label } from "./model.synthetic.js";

/** Bind recipient lookup and reconciliation to the same reviewed catalog, including on restart. */
export function openAlertJournal(...[catalog, store, authority, loadProof]: Parameters<typeof Journal.create>) {
  requireAssumption("DECISION-Q14-INFORMATIONAL-ALERTS");
  const reviewed = structuredClone(catalog);
  const owners = new Map(reviewed.plans.filter(p => p.request.role === "owner")
    .map(p => [p.id, p.request.account]));
  let journal = Journal.create(reviewed, store, authority, loadProof);
  function transactionFinalizedAlert(id: string) {
    const recipient = owners.get(id);
    if (!recipient) return null;
    const outcome = journal.status(id).outcome;
    if (outcome !== "matched" && outcome !== "partial" && outcome !== "finalized-no-success") return null;
    const entry = journal.checkpoint().entries.find(e => e.id === id && e.phase === "observation" &&
      e.decision.outcome === outcome && e.witness.commitment === "finalized");
    if (entry?.phase !== "observation") return null;
    return Object.freeze({ synthetic: true, profile: "test", type: "transaction-finalized", recipient,
      eventId: digest(["transaction-finalized", label.genesis, recipient, entry.witness.tx]) } as const);
  }
  return {
    get journal() { return journal; },
    transactionFinalizedAlert,
    restart(entries: Parameters<Journal["restart"]>[0]) { journal = journal.restart(entries); },
  };
}

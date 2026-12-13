import { requireAssumption } from "@bark/frontier-gates/decisions";
import { Journal } from "./journal.synthetic.js";
import { digest, label, type Outcome } from "./model.synthetic.js";

/** The outcome a finalized-transaction alert names (rev12-w-011). A finalized but unreconciled
 * transaction reads as unknown, never as success. Confirmation and disputes name none. */
function finalizedOutcome(outcome: Outcome) {
  switch (outcome) {
    case "matched": return "succeeded";
    case "partial": return "partial";
    case "finalized-no-success": return "failed";
    case "finalized-unreconciled": return "unknown";
    default: return null;
  }
}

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
    const reconciled = journal.status(id).outcome;
    const outcome = finalizedOutcome(reconciled);
    if (!outcome) return null;
    const entry = journal.checkpoint().entries.find(e => e.id === id && e.phase === "observation" &&
      e.decision.outcome === reconciled && e.witness.commitment === "finalized");
    if (entry?.phase !== "observation") return null;
    // The outcome is part of the event ID, so a later outcome for the same transaction is a new event.
    return Object.freeze({ synthetic: true, profile: "test", type: "transaction-finalized", outcome, recipient,
      eventId: digest(["transaction-finalized", label.genesis, recipient, entry.witness.tx, outcome]) } as const);
  }
  return {
    get journal() { return journal; },
    transactionFinalizedAlert,
    restart(entries: Parameters<Journal["restart"]>[0]) { journal = journal.restart(entries); },
  };
}

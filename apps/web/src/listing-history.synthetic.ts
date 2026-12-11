// Fixed requester and project in an isolated test archive. No browser-selected scope.
import { requireAssumption, requireDecision } from "@bark/frontier-gates/decisions";
import { ListingWorkflow, type ListingRequest } from "@bark/market";
import { InMemoryRepository } from "@bark/project";

export function listingHistory() {
  const { profile } = requireAssumption("ASSUME-Q07-BARK-LAUNCHED-ONLY");
  if (profile !== "test" || process.env.NODE_ENV === "production") requireDecision(requireAssumption("ASSUME-Q07-BARK-LAUNCHED-ONLY").question);

  const projectId = "fixture-oriole";
  const asset = { chain: "solana-localnet", address: "fixture-ORI" };
  const id = "fixture-listing-request";
  const requester = "fixture-applicant";
  const reviewer = "fixture-reviewer";
  const time = (minute: number) => new Date(Date.UTC(2026, 11, 3, 14, minute)).toISOString();
  const workflow = new ListingWorkflow(new InMemoryRepository<ListingRequest>(() => time(4)), {
    synthetic: true,
    assetOf: project => project === projectId ? { asset, origin: { status: "observed", value: "external",
      evidence: { id: "fixture-origin", source: "Synthetic listing archive", observedAt: time(0) } } } : null,
    independentReviewer: (request, actor) => request === id && actor === "fixture-independent",
    legacyListing: () => null,
  });
  workflow.submit({ id, projectId, asset, evidenceRefs: [] }, requester, time(0));
  workflow.startReview(id, reviewer, time(1));
  workflow.decide(id, reviewer, time(2));
  workflow.appeal(id, { evidenceRefs: [] }, requester, time(3));
  workflow.decideAppeal(id, "reconsideration-requested", "fixture-independent", time(4));

  const record = workflow.get(id);
  if (record?.requesterId !== requester || !record.decision || !record.appeal?.review) {
    throw Error("Listing archive unavailable");
  }
  return {
    synthetic: true as const, profile, project: record.projectId, asset: record.asset,
    decision: record.decision.admission.state, decidedAt: record.decision.at,
    appealedAt: record.appeal.at, outcome: record.appeal.review.outcome, reviewedAt: record.appeal.review.at,
    state: record.state,
  };
}

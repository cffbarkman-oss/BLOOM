/** Shared in-process listing workflow fixture; no live identity or external data. */
import { InMemoryRepository } from "@bark/project";
import { ListingWorkflow, type ListingRequest } from "@bark/market";
import { InMemoryIdempotencyStore, type ListingWorkflowOptions } from "@bark/server";

export const syntheticListingRequest = "synthetic-listing-request";
export const syntheticListingProject = "synthetic-listing-project";
export const listingAsset = { chain: "solana-localnet", address: "synthetic-listing-mint" } as const;
export const listingRequester = "synthetic-listing-requester";
export const listingBinding = { principalId: "synthetic-listing-reviewer", role: "listing-reviewer", canWrite: true } as const;
export const listingRequesterBinding = { principalId: listingRequester, role: "requester", canWrite: true } as const;
export const listingAppealBinding = { principalId: "synthetic-listing-independent", role: "independent-reviewer", canWrite: true } as const;
export type ListingBinding = NonNullable<ReturnType<ListingWorkflowOptions["bind"]>>;

export function listingFixture(clock: () => number, additional?: { projectId: string; asset: typeof listingAsset | { chain: string; address: string } }) {
  const at = new Date(clock() * 1000).toISOString();
  const workflow = new ListingWorkflow(new InMemoryRepository<ListingRequest>(() => new Date(clock() * 1000).toISOString()), {
    synthetic: true,
    assetOf: id => id === syntheticListingProject || id === additional?.projectId ? { asset: id === syntheticListingProject ? listingAsset : additional!.asset,
      origin: { status: "observed", value: "bark-launched", evidence: { id: "synthetic-listing-origin", source: "synthetic-fixture", observedAt: at } } } : null,
    independentReviewer: (_requestId, principalId) => principalId === listingAppealBinding.principalId,
    legacyListing: () => null,
  });
  workflow.submit({ id: syntheticListingRequest, projectId: syntheticListingProject, asset: listingAsset,
    evidenceRefs: ["synthetic-listing-evidence"] }, listingRequester, at);
  workflow.startReview(syntheticListingRequest, listingBinding.principalId, at);
  workflow.decide(syntheticListingRequest, listingBinding.principalId, at);
  workflow.remove(syntheticListingRequest, "listing-policy", listingBinding.principalId, at);
  return { synthetic: true as const, workflow,
    options(credentialId: string, binding: ListingBinding | null = listingBinding): ListingWorkflowOptions {
      return { synthetic: true, workflow, bind: id => id === credentialId ? binding : null,
        idempotency: new InMemoryIdempotencyStore(), canPublishNotice: id => id === syntheticListingProject };
    },
  };
}

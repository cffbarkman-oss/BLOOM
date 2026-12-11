import { array, choices, literal, nullable, obj, pagination, ref, str, nonnegative, type WireRoute } from "./wire-schema.js";

export type ListingRequestState = "submitted" | "in-review" | "admitted" | "rejected" | "removed" | "appealed";
export type ListingRemovalReason = "owner-request" | "listing-policy" | "source-unavailable" | "administrative";
export type ListingAppealOutcome = "upheld" | "reconsideration-requested";
export interface ListingAssetDto { readonly chain: string; readonly address: string }
export interface ListingSubmitInput {
  readonly projectId: string;
  readonly asset: ListingAssetDto;
  readonly evidenceRefs: readonly string[];
}
export interface ListingRemoveInput { readonly reason: ListingRemovalReason }
export interface ListingAppealInput { readonly evidenceRefs: readonly string[] }
export interface ListingAppealDecisionInput { readonly outcome: ListingAppealOutcome }
export interface ListingMutationReceipt { readonly synthetic: true; readonly id: string }
interface ListingActorRecord { readonly actorId: string; readonly at: string }
export interface ListingRequestDto extends ListingMutationReceipt, ListingSubmitInput {
  readonly requesterId: string;
  readonly submittedAt: string;
  readonly state: ListingRequestState;
  readonly review: ListingActorRecord | null;
  readonly decision: (ListingActorRecord & {
    readonly admission: {
      readonly state: "admitted" | "pending" | "refused";
      readonly reason: "bark-origin-observed" | "external-origin-observed" | "origin-not-established" | "configured-policy";
      readonly evidenceCount: number;
    };
    readonly originState: "observed" | "unknown" | "unavailable";
    readonly reason: "policy-pending (Q07)" | "origin-not-established" | "bark-origin-observed";
  }) | null;
  readonly removal: (ListingActorRecord & ListingRemoveInput) | null;
  readonly appeal: (ListingActorRecord & ListingAppealInput & {
    readonly review: (ListingActorRecord & ListingAppealDecisionInput) | null;
  }) | null;
}
export interface ListingRequestPage { readonly synthetic: true; readonly items: readonly ListingRequestDto[]; readonly nextCursor?: string }
export interface ListingRemovalNoticeDto extends ListingRemoveInput {
  readonly synthetic: true;
  readonly projectId: string;
  readonly asset: ListingAssetDto;
  readonly at: string;
}

const id = { ...str, minLength: 1, maxLength: 128, pattern: "^[A-Za-z0-9][A-Za-z0-9:._-]{0,127}$" };
const at = { ...str, pattern: "^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z$" };
const synthetic = literal(true);
const asset = ref("ListingAssetDto");
const evidenceRefs = { ...array(id), description: "At most 32 unique opaque references; no evidence content." };
const fields = { projectId: id, asset, evidenceRefs };
const actor = { actorId: id, at };
const reason = choices("owner-request", "listing-policy", "source-unavailable", "administrative");
const outcome = choices("upheld", "reconsideration-requested");
const receipt = { synthetic, id };

export const listingSchemas = {
  ListingAssetDto: obj({ chain: id, address: id }),
  ListingSubmitInput: obj(fields),
  ListingRemoveInput: obj({ reason }),
  ListingAppealInput: obj({ evidenceRefs }),
  ListingAppealDecisionInput: obj({ outcome }),
  ListingMutationReceipt: obj(receipt),
  ListingRequestDto: obj({ ...receipt, ...fields, requesterId: id, submittedAt: at,
    state: choices("submitted", "in-review", "admitted", "rejected", "removed", "appealed"),
    review: nullable(obj(actor)),
    decision: nullable(obj({ ...actor, admission: obj({ state: choices("admitted", "pending", "refused"),
      reason: choices("bark-origin-observed", "external-origin-observed", "origin-not-established", "configured-policy"),
      evidenceCount: nonnegative }), originState: choices("observed", "unknown", "unavailable"),
    reason: choices("policy-pending (Q07)", "origin-not-established", "bark-origin-observed") })),
    removal: nullable(obj({ ...actor, reason })),
    appeal: nullable(obj({ ...actor, evidenceRefs, review: nullable(obj({ ...actor, outcome })) })),
  }),
  ListingRequestPage: obj({ synthetic, items: array(ref("ListingRequestDto")), nextCursor: str }, ["nextCursor"]),
  ListingRemovalNoticeDto: obj({ synthetic, projectId: id, asset, at, reason }),
};

const mutationResponse = ref("ListingMutationReceipt");
export const listingWire: Record<string, WireRoute> = {
  "/v1/listing/queue": { query: pagination, response: ref("ListingRequestPage") },
  "/v1/listing/requests/:requestId": { response: ref("ListingRequestDto") },
  "/v1/listing/requests": { body: ref("ListingSubmitInput"), response: mutationResponse },
  "/v1/listing/requests/:requestId/review": { body: obj({}), response: mutationResponse },
  "/v1/listing/requests/:requestId/decide": { body: obj({}), response: mutationResponse },
  "/v1/listing/requests/:requestId/remove": { body: ref("ListingRemoveInput"), response: mutationResponse },
  "/v1/listing/requests/:requestId/appeal": { body: ref("ListingAppealInput"), response: mutationResponse },
  "/v1/listing/requests/:requestId/appeal-decision": { body: ref("ListingAppealDecisionInput"), response: mutationResponse },
  "/v1/listing/projects/:projectId/removal-notice": { response: ref("ListingRemovalNoticeDto") },
};

import { hasRole } from "./moderation.js";
import { validXPost } from "./types.js";
import type { Attribution, CommunityIdentity, XPost } from "./types.js";

/** Untrusted source reference, not an identity attestation or external API response. */
export type AttributionInput =
  | { readonly origin: "bark" }
  | { readonly origin: "x"; readonly post: XPost };

/** TODO(Q04): a trusted evidence provider and impersonation policy. No provider implemented. */
export interface AttributionEvidence {
  readonly postId: string;
  readonly evidenceReference: string;
  readonly observedAt: number;
}

/** Always derives labels from trusted role and explicit origin. No supplied verification
 * or endorsement fields are taken as authoritative. No external call. */
export function attribute(identity: CommunityIdentity, projectId: string, source: AttributionInput): Attribution {
  const common = {
    verification: { state: "unknown" as const },
    statement: hasRole(identity, "creator", projectId) ? "creator-statement" as const : "user-statement" as const,
    endorsement: "not-implied" as const,
  };
  if (source.origin === "bark") return { origin: "bark", ...common };
  if (source.origin !== "x" || !validXPost(source.post)) {
    throw new Error("Invalid external post reference");
  }
  return { origin: "x", ...common, post: { postId: source.post.postId, claimedHandle: source.post.claimedHandle } };
}

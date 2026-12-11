import { type SocialBackend, type RoleGrant } from "@bark/community";
import type { ModerationOptions, ModerationPrincipalBinding } from "@bark/server";

export const moderationPrincipal = "synthetic-workspace-contract-principal";
export const staffBinding: ModerationPrincipalBinding = {
  principalId: moderationPrincipal, canWrite: true, roles: [{ role: "bark-moderator" }],
};
export const reviewBinding: ModerationPrincipalBinding = {
  principalId: moderationPrincipal, canWrite: true, roles: [{ role: "independent-reviewer" }],
};
export const ordinaryBinding: ModerationPrincipalBinding = {
  principalId: moderationPrincipal, canWrite: true, roles: [] satisfies readonly RoleGrant[],
};

/** Uses the exact same synthetic social composition, never a second workspace. */
export function moderationOptions(backend: SocialBackend, credentialId: string,
  binding: ModerationPrincipalBinding | null = staffBinding): ModerationOptions {
  return { synthetic: true, backend, bind: id => id === credentialId ? binding : null };
}

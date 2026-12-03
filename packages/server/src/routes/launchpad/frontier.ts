import { LaunchpadInputError } from "./ports.js";

/** These actions deliberately have no service port. Authentication and idempotency are not
 * consent validation, eligibility, or authority to send funds. */
export function frontierPending(): { status: 501; code: "frontier-pending"; message: string } {
  return { status: 501, code: "frontier-pending", message: "TODO(frontier): financial effects are not implemented" };
}

/** Optional opaque references for local stub requests. No authority, modes, accounts,
 * provider payloads or effect parameters are accepted. TODO(frontier): actual consent schema. */
export function validateFrontierBody(path: string, body: unknown): void {
  const allowed = path === "/launchpad/projects/:projectId/consent" ? ["quoteId"]
    : path === "/launchpad/projects/:projectId/claims" ? ["beneficiaryInstructionId"] : null;
  if (!allowed || body === null || typeof body !== "object" || Array.isArray(body) ||
      Object.entries(body).some(([key, value]) => !allowed.includes(key) || typeof value !== "string" || value.trim() === ""))
    throw new LaunchpadInputError("bad_request", "invalid frontier request fields");
}

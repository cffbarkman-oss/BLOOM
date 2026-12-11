import { currentLocale, translate, type Locale } from "@bark/i18n";
import { LaunchpadInputError } from "./ports.js";
import { frontierDeny } from "@bark/frontier";

/** These actions deliberately have no service port. Authentication and idempotency are not
 * consent validation, eligibility, or authority to send funds. */
export function frontierPending(path: string, locale: Locale = currentLocale()): { status: 501; code: "frontier-pending"; message: string } {
  // TODO(frontier: F9): independent wallet authority and signing remain pending for effects.
  const wallet = frontierDeny("F9", translate("error.frontier-wallet-pending", {}, locale)).reason;
  // TODO(frontier: F3): quote-specific consent policy.
  // TODO(frontier: F5): authoritative claim eligibility.
  const reason = path === "/launchpad/projects/:projectId/consent"
    ? frontierDeny("F3", translate("error.frontier-financial-effects-pending", {}, locale)).reason
    : path === "/launchpad/projects/:projectId/claims"
      ? frontierDeny("F5", translate("error.frontier-financial-effects-pending", {}, locale)).reason
      : undefined;
  return { status: 501, code: "frontier-pending", message: reason === undefined ? wallet : reason + "; " + wallet };
}

/** Optional opaque references for local stub requests. No authority, modes, accounts,
 * provider payloads or effect parameters are accepted. TODO(frontier: F3): actual consent schema. */
export function validateFrontierBody(path: string, body: unknown): void {
  const allowed = path === "/launchpad/projects/:projectId/consent" ? ["quoteId"]
    : path === "/launchpad/projects/:projectId/claims" ? ["beneficiaryInstructionId"] : null;
  if (!allowed || body === null || typeof body !== "object" || Array.isArray(body) ||
      Object.entries(body).some(([key, value]) => !allowed.includes(key) || typeof value !== "string" || value.trim() === ""))
    throw new LaunchpadInputError("bad_request", "invalid frontier request fields");
}

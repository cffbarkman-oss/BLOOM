import { translate, withLocale } from "@bark/i18n";
import { CompliancePendingError, requireReconCompliance } from "@bark/compliance";
import { createHash } from "node:crypto";
import type { IncomingMessage } from "node:http";
import {
  apiError, decodeCursor, isExhausted, mapRequestError, paginate, rateLimitHeaders,
  type ErrorCode, type ListingAppealOutcome, type ListingMutationReceipt, type ListingRemovalNoticeDto,
  type ListingRequestDto, type ListingRequestPage, type RouteMatch,
} from "@bark/api";
import { parseAuthorization, type KeyStore } from "@bark/auth";
import { DELIST_REASONS, ListingWorkflow, ListingWorkflowError, type ListingRequest } from "@bark/market";
import { principalSubject, keySubject, type ConsumeRouteWindow } from "../../rate-limit.js";
import { readBody } from "../launchpad/body.js";
import type { LaunchpadResponse } from "../launchpad/http.js";
import { fingerprint, type IdempotencyStore } from "../launchpad/idempotency.js";
import { LaunchpadInputError } from "../launchpad/ports.js";
import { checkKeys } from "../launchpad/read.js";

/** Exactly one trusted role, unrelated to credential rotation. Ordinary admin
 * scope cannot by itself establish any of these role grants. */
const ROLES = ["requester", "listing-reviewer", "independent-reviewer"] as const;
export interface ListingPrincipalBinding {
  readonly principalId: string;
  readonly role: typeof ROLES[number];
  readonly canWrite: boolean;
}
export interface ListingWorkflowOptions {
  readonly synthetic: true;
  readonly workflow: ListingWorkflow;
  readonly bind: (credentialId: string) => ListingPrincipalBinding | null;
  readonly idempotency: IdempotencyStore;
  /** Explicit host grant checked on every redacted synthetic notice read.
   * TODO(Q07/Q05): approved audience, language and historical publication. */
  readonly canPublishNotice?: (projectId: string) => boolean;
}
const noStore = { "cache-control": "no-store", "referrer-policy": "no-referrer" };
function badInput(): never {
  throw new LaunchpadInputError("bad_request", "invalid listing request");
}
function identifier(value: unknown): string {
  if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9:._-]{0,127}$/.test(value)) return badInput();
  return value;
}
function shape(value: unknown, fields: readonly string[]): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Object.getPrototypeOf(value) !== Object.prototype ||
      Object.keys(value).length !== fields.length || !fields.every(key => Object.hasOwn(value, key))) return badInput();
  return value as Record<string, unknown>;
}
function choice<T extends string>(value: unknown, choices: readonly T[]): T {
  return typeof value === "string" && choices.includes(value as T) ? value as T : badInput();
}
function evidenceRefs(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > 32) return badInput();
  const refs = value.map(identifier);
  if (new Set(refs).size !== refs.length) return badInput();
  return refs;
}
function bound(value: ListingPrincipalBinding | null): ListingPrincipalBinding | null {
  if (value === null || typeof value !== "object" || Object.getPrototypeOf(value) !== Object.prototype ||
      Object.keys(value).length !== 3 || !Object.hasOwn(value, "principalId") || !Object.hasOwn(value, "role") ||
      !Object.hasOwn(value, "canWrite") || typeof value.principalId !== "string" ||
      !/^[A-Za-z0-9][A-Za-z0-9:._-]{0,127}$/.test(value.principalId) ||
      !ROLES.includes(value.role) || typeof value.canWrite !== "boolean") return null;
  return { principalId: value.principalId, role: value.role, canWrite: value.canWrite };
}
function wireRequest(row: ListingRequest): ListingRequestDto {
  const { decision, review, removal, appeal } = row;
  return {
    synthetic: true, id: row.id, projectId: row.projectId, asset: { chain: row.asset.chain, address: row.asset.address },
    requesterId: row.requesterId, evidenceRefs: [...row.evidenceRefs], submittedAt: row.submittedAt, state: row.state,
    review: review === null ? null : { actorId: review.actorId, at: review.at },
    decision: decision === null ? null : { actorId: decision.actorId, at: decision.at, originState: decision.originState,
      reason: decision.reason, admission: { state: decision.admission.state, reason: decision.admission.reason,
        evidenceCount: decision.admission.evidenceReferences.length } },
    removal: removal === null ? null : { actorId: removal.actorId, at: removal.at, reason: removal.reason },
    appeal: appeal === null ? null : { actorId: appeal.actorId, at: appeal.at, evidenceRefs: [...appeal.evidenceRefs],
      review: appeal.review === null ? null : { actorId: appeal.review.actorId, at: appeal.review.at, outcome: appeal.review.outcome } },
  };
}

/** No historical private record in idempotency responses. A replay acknowledges
 * a recorded operation; an authorized GET returns the current request state. */
function receipt(id: string): ListingMutationReceipt { return { synthetic: true, id }; }
type MutationInput = { kind: "submit"; projectId: string; asset: { chain: string; address: string }; evidenceRefs: string[] } |
  { kind: "review" | "decide" } | { kind: "remove"; reason: typeof DELIST_REASONS[number] } |
  { kind: "appeal"; evidenceRefs: string[] } | { kind: "appeal-decision"; outcome: ListingAppealOutcome };

function mutationInput(path: string, body: unknown): MutationInput {
  switch (path) {
    case "/v1/listing/requests": {
      const input = shape(body, ["projectId", "asset", "evidenceRefs"]);
      const asset = shape(input.asset, ["chain", "address"]);
      return { kind: "submit", projectId: identifier(input.projectId),
        asset: { chain: identifier(asset.chain), address: identifier(asset.address) }, evidenceRefs: evidenceRefs(input.evidenceRefs) };
    }
    case "/v1/listing/requests/:requestId/review":
      shape(body, []); return { kind: "review" };
    case "/v1/listing/requests/:requestId/decide":
      shape(body, []); return { kind: "decide" };
    case "/v1/listing/requests/:requestId/remove":
      return { kind: "remove", reason: choice(shape(body, ["reason"]).reason, DELIST_REASONS) };
    case "/v1/listing/requests/:requestId/appeal":
      return { kind: "appeal", evidenceRefs: evidenceRefs(shape(body, ["evidenceRefs"]).evidenceRefs) };
    case "/v1/listing/requests/:requestId/appeal-decision":
      return { kind: "appeal-decision", outcome: choice(shape(body, ["outcome"]).outcome, ["upheld", "reconsideration-requested"] as const) };
    default: return badInput();
  }
}

export function createListingHandler(keys: KeyStore | undefined, options: ListingWorkflowOptions | undefined,
  consumeWindow: ConsumeRouteWindow, clock: () => number) {
  // TODO(Q08): durable reservation and single-writer recovery are required
  // before production release. No retries after uncertain local outcomes.
  const uncertainKeys = new Set<string>();
  const configured = options?.synthetic === true && options.workflow instanceof ListingWorkflow &&
    typeof options.bind === "function" && typeof options.idempotency?.begin === "function" &&
    typeof options.idempotency?.complete === "function" ? options : null;
  return async (req: IncomingMessage, url: URL, match: RouteMatch, now: number, requestId: string): Promise<LaunchpadResponse> => {
    const publicNotice = match.route.listingScope === "public-notice";
    const authorization = req.headersDistinct?.authorization;
    const parsed = !publicNotice && authorization?.length === 1 ? parseAuthorization(authorization[0]) : null;
    const verify = (at: number) => parsed?.ok ? keys?.verify(parsed.key, { now: at, requiredScope: "admin" }) : undefined;
    const verified = verify(now);
    let binding: ListingPrincipalBinding | null = null;
    let bindingFailed = false;
    if (configured && verified?.ok) {
      try { binding = bound(configured.bind(verified.key.id)); }
      catch { bindingFailed = true; }
    }
    const principal = binding !== null ? principalSubject(binding.principalId) :
      verified?.ok ? keySubject(verified.key.id) : null;
    const quota = consumeWindow(match, principal, now, req);
    const headers = { ...rateLimitHeaders(quota), ...noStore };
    const reply = (status: number, body: unknown): LaunchpadResponse => ({
      status, body, headers: status === 401 ? { ...headers, "WWW-Authenticate": "Bearer" } : headers,
    });
    const error = (status: number, code: ErrorCode, message: string) => reply(status, apiError(code, message, requestId));
    const unauthorized = () => error(401, "unauthorized", translate("error.listing-admin-credential-missing-or-invalid"));
    const denied = () => error(403, "unauthorized", translate("error.listing-grant-or-request-access-required"));
    const missing = () => error(404, "not_found", translate("error.listing-record-not-found"));
    const unavailable = () => error(501, "not_implemented", translate("error.synthetic-listing-service-or-notice-unavailable"));
    const conflict = () => error(409, "bad_request", translate("error.listing-state-conflicts-with-requested-change"));
    const uncertain = () => error(409, "reconciliation-required", translate("error.an-earlier-listing-outcome-may-be-unknown-do-not-retry"));
    if (isExhausted(quota)) return error(429, "rate_limited", translate("error.listing-rate-limit-exceeded"));
    if (!publicNotice && !verified?.ok) return verified?.reason === "insufficient-scope" ? denied() : unauthorized();
    // TODO(frontier: F14) real listing eligibility and publication, identity,
    // role separation, purpose and retention are not approved. Synthetic only.
    if (!configured || (publicNotice && typeof configured.canPublishNotice !== "function")) return unavailable();
    if (bindingFailed) return reply(500, mapRequestError("internal", requestId).body);
    const write = match.route.method === "POST";
    const allowed = (value: ListingPrincipalBinding | null): value is ListingPrincipalBinding => {
      if (value === null || (write && value.canWrite !== true)) return false;
      switch (match.route.listingScope) {
        case "admin+listing-principal": return true;
        case "admin+listing-requester": return value.role === "requester";
        case "admin+listing-reviewer": return value.role === "listing-reviewer";
        case "admin+listing-independent-reviewer": return value.role === "independent-reviewer";
        default: return false;
      }
    };
    if (!publicNotice && !allowed(binding)) return denied();

    const workspace = configured.workflow;
    try {
      if (match.invalidParams) return badInput();
      const path = match.route.path;
      const queue = path === "/v1/listing/queue";
      const target = match.params.requestId === undefined ? undefined : identifier(match.params.requestId);
      const projectId = match.params.projectId === undefined ? undefined : identifier(match.params.projectId);
      const retryValues = req.headersDistinct?.["idempotency-key"];
      const retryKey = retryValues?.[0];
      if (write) {
        if (retryValues?.length !== 1 || retryKey === undefined || !/^[!-~]{1,128}$/.test(retryKey) || retryKey.includes(","))
          return badInput();
      } else if (retryValues !== undefined) return badInput();
      try { decodeURIComponent(url.search); } catch { return badInput(); }
      if (queue && url.searchParams.getAll("cursor").length > 1)
        throw new LaunchpadInputError("invalid_cursor", "invalid cursor");
      checkKeys(url, queue ? ["limit", "cursor"] : []);
      const limitText = url.searchParams.get("limit");
      if (limitText !== null && (!/^[1-9][0-9]{0,2}$/.test(limitText) || Number(limitText) > 200)) return badInput();
      const cursor = url.searchParams.get("cursor") ?? undefined;
      const { body, hasBody } = await readBody(req, true);
      if (hasBody !== write) return badInput();

      if (publicNotice) {
        if (!projectId) return badInput();
        if (configured.canPublishNotice!(projectId) !== true) return missing();
        requireReconCompliance("publication");
        const row = workspace.publicNotice(projectId);
        if (row === null || row.projectId !== projectId) return missing();
        const dto: ListingRemovalNoticeDto = { synthetic: true, projectId,
          asset: { chain: row.asset.chain, address: row.asset.address }, reason: row.reason, at: row.at };
        return reply(200, dto);
      }

      const currentNow = clock();
      const currentKey = verify(currentNow);
      if (!currentKey?.ok) return currentKey?.reason === "insufficient-scope" ? denied() : unauthorized();
      if (!verified?.ok || currentKey.key.id !== verified.key.id) return unauthorized();
      const current = bound(configured.bind(currentKey.key.id));
      if (!allowed(current) || current.principalId !== binding!.principalId || current.role !== binding!.role) return denied();
      const actor = current.principalId;
      if (queue) {
        const scope = createHash("sha256").update(JSON.stringify(["listing-queue", actor])).digest("hex");
        if (cursor !== undefined && decodeCursor(cursor, scope) === null)
          throw new LaunchpadInputError("invalid_cursor", "invalid cursor");
        const rows = workspace.list().map(wireRequest).sort((a, b) =>
          b.submittedAt.localeCompare(a.submittedAt, "en") || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
        const page = paginate(rows, limitText === null ? 50 : Number(limitText), cursor, scope);
        const result: ListingRequestPage = { synthetic: true, ...page };
        return reply(200, result);
      }
      // Before either a mutation or a receipt replay, authorize current target
      // visibility. An unrelated principal learns neither presence nor history.
      if (target !== undefined) {
        const row = workspace.get(target);
        if (current.role === "requester" && row?.requesterId !== actor) return missing();
        if (current.role === "independent-reviewer" &&
            (row === null || !workspace.isIndependentReviewer(target, actor))) return missing();
        if (row === null) return missing();
        if (!write) return reply(200, wireRequest(row));
      } else if (!write) return badInput();

      if (retryKey === undefined) return badInput();
      // The current policy applies to every listing transition, even receipt replay.
      const input = mutationInput(path, body);
      requireReconCompliance("listing");
      const namespace = fingerprint("listing:idempotency", actor, retryKey);
      const hash = fingerprint(path, target, input);
      // Principal and idempotency key determine a stable creation ID; the
      // caller cannot select another request ID in the submission body.
      const id = target ?? namespace;
      if (uncertainKeys.has(namespace)) return uncertain();
      try {
        const reservation = configured.idempotency.begin(namespace, hash);
        if (reservation.state === "pending") return uncertain();
        if (reservation.state === "conflict") return error(409, "idempotency-conflict", translate("error.key-already-used-for-a-different-request"));
        if (reservation.state === "completed") {
          requireReconCompliance("listing");
          const stored = reservation.response;
          // Known domain errors are replayed with fresh redacted error
          // messages, not stored request IDs or private response data.
          switch (stored.status) {
            case 400: return error(400, "bad_request", translate("error.invalid-listing-request"));
            case 403: return denied();
            case 404: return missing();
            case 409: return conflict();
            case 200: {
              const currentRecord = workspace.get(id);
              if (stored.body === null || typeof stored.body !== "object" || !("id" in stored.body) ||
                  stored.body.id !== id || !("synthetic" in stored.body) || stored.body.synthetic !== true ||
                  currentRecord === null || (current.role === "requester" && currentRecord.requesterId !== actor))
                throw new Error("invalid stored listing receipt");
              return reply(200, receipt(id));
            }
            default: throw new Error("invalid stored listing outcome");
          }
        }
        requireReconCompliance("listing");
        const at = new Date(currentNow * 1000).toISOString();
        let response: LaunchpadResponse;
        try {
          const result = (() => {
            switch (input.kind) {
              case "submit": return workspace.submit({ id, projectId: input.projectId, asset: input.asset, evidenceRefs: input.evidenceRefs }, actor, at);
              case "review": return workspace.startReview(id, actor, at);
              case "decide": return workspace.decide(id, actor, at);
              case "remove": return workspace.remove(id, input.reason, actor, at);
              case "appeal": return workspace.appeal(id, { evidenceRefs: input.evidenceRefs }, actor, at);
              case "appeal-decision": return workspace.decideAppeal(id, input.outcome, actor, at);
            }
          })();
          if (result.id !== id) throw new Error("listing result mismatch");
          response = reply(200, receipt(id));
        } catch (cause) {
          if (!(cause instanceof ListingWorkflowError)) throw cause;
          response = withLocale("en", () => {
            switch (cause.code) {
              case "denied": return denied();
              case "invalid": return error(400, "bad_request", translate("error.invalid-listing-request"));
              case "conflict": return conflict();
              case "not-found": return missing();
              // Storage or policy-port failure may have an uncertain outcome.
              default: throw cause;
            }
          });
        }
        configured.idempotency.complete(namespace, hash, { status: response.status, body: response.body });
        switch (response.status) {
          case 400: return error(400, "bad_request", translate("error.invalid-listing-request"));
          case 403: return denied();
          case 404: return missing();
          case 409: return conflict();
          default: return response;
        }
      } catch (cause) {
        uncertainKeys.add(namespace);
        if (cause instanceof CompliancePendingError) throw cause;
        return uncertain();
      }
    } catch (cause) {
      if (cause instanceof CompliancePendingError) return error(501, cause.code, translate("error.compliance-approval-pending"));
      const mapped = mapRequestError(cause instanceof LaunchpadInputError ? cause.code : "internal", requestId);
      return reply(mapped.status, mapped.body);
    }
  };
}

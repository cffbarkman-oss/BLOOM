/** Private, opt-in synthetic paper record transport. The caller can never supply a quote, price or fill.
 * A market order is filled or rejected only when the trusted host configures `quoteFor`. */
import { translate } from "@bark/i18n";
import type { IncomingMessage } from "node:http";
import { isDeepStrictEqual } from "node:util";
import {
  apiError, isExhausted, mapRequestError, rateLimitHeaders, selectPaperSnapshot, selectPerformance,
  type ErrorCode, type PaperRecordAccountDto, type PaperRecordContextDto, type PaperRecordExportDto,
  type PaperRecordHistoryDto, type PaperRecordIntentDto, type PaperRecordMutationDto,
  type PaperOrderRecordDto, type PaperRecordReasonDto, type PaperRecordPerformanceDto, type PaperRecordRulesDto,
  type PaperViewDisclosure, type PaperViewPerformanceSource, type RouteMatch,
} from "@bark/api";
import { parseAuthorization, type KeyStore } from "@bark/auth";
import {
  fillPaperMarketOrder, type PaperAccountId, type PaperLedgerSnapshot, type PaperMarketQuoteSource, type PaperOrderId,
  type PaperOrderIntent, type PaperOrderRecord, type PaperRecords,
} from "@bark/paper";
import { principalSubject, keySubject, type ConsumeRouteWindow } from "../../rate-limit.js";
import { readBody } from "../launchpad/body.js";
import type { LaunchpadResponse } from "../launchpad/http.js";
import { fingerprint, type IdempotencyStore } from "../launchpad/idempotency.js";
import { LaunchpadInputError } from "../launchpad/ports.js";
import { checkKeys } from "../launchpad/read.js";

export interface PaperPrincipalBinding {
  readonly creatorId: string;
  readonly canWrite: boolean;
}
export interface PaperRecordsOptions {
  readonly synthetic: true;
  readonly records: Pick<PaperRecords, "createAccount" | "snapshot" | "createOrder" | "cancel" | "getOrder" | "history" |
    "reset" | "archive" | "simulate" | "allRecords">;
  readonly bind: (credentialId: string) => PaperPrincipalBinding | null;
  readonly idempotency: IdempotencyStore;
  /** The trusted host's own quote for one market order. With it, every new market order is filled or rejected
   * before the reply. Without it, a market order is only recorded. The host then ends it with `records.simulate`. */
  readonly quoteFor?: PaperMarketQuoteSource;
  /** Trusted local, account-scoped export; never supplied by the HTTP caller. */
  readonly exportRecords?: (accountId: PaperAccountId, format: "json" | "csv") => PaperRecordExportDto;
  /** Existing reporting-only @bark/paper results; never compute from request values. */
  readonly report?: (accountId: PaperAccountId) => PaperViewPerformanceSource | null;
}

function badInput(): never {
  throw new LaunchpadInputError("bad_request", "invalid paper record request");
}
class PaperModeMismatch extends Error {
  override readonly name = "PaperModeMismatch";
}
function paperMode(value: unknown): void {
  if (value === "live" || value === "demo" || value === "event") throw new PaperModeMismatch();
  if (value !== "paper") badInput();
}
function identifier(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9:._-]{0,127}$/.test(value);
}
function observedId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 128 && !/[\s/\\\u0000-\u001f\u007f]/.test(value);
}
function reason(value: string | null): PaperRecordReasonDto | null {
  switch (value) {
    case null: case "unknown-quote": case "unavailable-quote": case "quote-mismatch": case "invalid-quote":
    case "insufficient-paper-balance": case "user-cancelled": case "account-reset": return value;
    default: throw new Error("invalid paper transition reason");
  }
}
function accountId(value: unknown): PaperAccountId {
  if (!identifier(value) || !/^paper:account:[A-Za-z0-9:._-]+$/.test(value)) return badInput();
  return value as PaperAccountId;
}
function orderId(value: unknown): PaperOrderId {
  if (!identifier(value) || !/^paper:order:[A-Za-z0-9:._-]+$/.test(value)) return badInput();
  return value as PaperOrderId;
}
function binding(value: PaperPrincipalBinding | null): PaperPrincipalBinding | null {
  return value !== null && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype &&
    Object.keys(value).length === 2 && Object.hasOwn(value, "creatorId") && Object.hasOwn(value, "canWrite") &&
    identifier(value.creatorId) && typeof value.canWrite === "boolean" ?
    { creatorId: value.creatorId, canWrite: value.canWrite } : null;
}
function shape(value: unknown, fields: readonly string[]): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Object.getPrototypeOf(value) !== Object.prototype ||
      Object.keys(value).length !== fields.length || !fields.every(key => Object.hasOwn(value, key))) return badInput();
  return value as Record<string, unknown>;
}
function positive(value: unknown): value is string {
  return typeof value === "string" && /^[1-9][0-9]{0,127}$/.test(value);
}
function intent(body: unknown): PaperRecordIntentDto {
  const input = shape(body, ["mode", "kind", "side", "baseAssetId", "baseUnits", "quoteRequestId", "limitQuoteUnits"]);
  paperMode(input.mode);
  if ((input.kind !== "market" && input.kind !== "limit") || (input.side !== "buy" && input.side !== "sell") ||
      !identifier(input.baseAssetId) || input.baseAssetId === "paper-usd-cent" || !identifier(input.quoteRequestId) ||
      !positive(input.baseUnits) || (input.kind === "market" ? input.limitQuoteUnits !== null : !positive(input.limitQuoteUnits)))
    return badInput();
  return { mode: "paper", kind: input.kind, side: input.side, baseAssetId: input.baseAssetId,
    baseUnits: input.baseUnits, quoteRequestId: input.quoteRequestId, limitQuoteUnits: input.limitQuoteUnits as string | null };
}
function context(disclosure: PaperViewDisclosure): PaperRecordContextDto {
  return { mode: "paper", simulator: "reference-naive", disclosure };
}
function matching(value: { readonly mode: string; readonly disclosure: PaperViewDisclosure; readonly simulator?: string }, expected: PaperRecordContextDto) {
  if (value.mode !== "paper" || value.simulator !== "reference-naive" || !isDeepStrictEqual(value.disclosure, expected.disclosure))
    throw new Error("unexpected paper record context");
}
function accountDto(source: PaperLedgerSnapshot, id: PaperAccountId, creatorId: string): PaperRecordAccountDto {
  const selected = selectPaperSnapshot(source, { accountId: id, creatorId });
  const { account, balance } = selected;
  if (selected.disclosure.latencyModel.delayMs !== 100 + selected.disclosure.seed % 101)
    throw new Error("unexpected reference disclosure");
  return { ...context(selected.disclosure), accountId: account.id, openedAtMs: account.openedAtMs,
    resetFrom: account.resetFrom, status: selected.status, quoteAsset: balance.quoteAsset, recordedThroughMs: selected.recordedThroughMs,
    quoteUnits: balance.quoteUnits, baseBalances: balance.baseBalances.map(({ baseAssetId, baseUnits }) => ({ baseAssetId, baseUnits })) };
}
function units(value: bigint): string {
  if (typeof value !== "bigint" || value <= 0n) throw new Error("invalid paper amount");
  return value.toString();
}
function time(value: number): number {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error("invalid paper event time");
  return value;
}
function recordDto(row: PaperOrderRecord, account: PaperRecordAccountDto): PaperOrderRecordDto {
  const ctx = context(account.disclosure);
  matching(row, ctx);
  if (row.accountId !== account.accountId || !identifier(row.id) || !row.id.startsWith("paper:order:") ||
      !observedId(row.baseAssetId) || !observedId(row.quoteRequestId) || row.baseAssetId === "paper-usd-cent" ||
      (row.side !== "buy" && row.side !== "sell") || (row.kind !== "market" && row.kind !== "limit") ||
      (row.status !== "open" && row.status !== "filled" && row.status !== "rejected" && row.status !== "cancelled") ||
      (row.kind === "market" ? row.limitQuoteUnits !== null : typeof row.limitQuoteUnits !== "bigint" || row.limitQuoteUnits <= 0n) ||
      (row.status === "filled") !== (row.fill !== null) ||
      (row.kind === "limit" && row.status === "filled") ||
      ((row.status === "filled" || row.status === "open") !== (row.reason === null)) ||
      (row.status === "cancelled" && row.reason !== "user-cancelled" && row.reason !== "account-reset") ||
      (row.status === "rejected" && (row.reason === "user-cancelled" || row.reason === "account-reset")) ||
      (row.reason !== null && typeof row.reason !== "string")) throw new Error("invalid paper order record");
  const shared = { ...ctx, accountId: row.accountId, baseAssetId: row.baseAssetId, side: row.side,
    baseUnits: units(row.baseUnits), quoteRequestId: row.quoteRequestId };
  let fill: PaperOrderRecordDto["fill"] = null;
  if (row.fill !== null) {
    const f = row.fill;
    matching(f, ctx);
    if (f.accountId !== row.accountId || f.orderId !== row.id || f.baseAssetId !== row.baseAssetId ||
        f.side !== row.side || f.baseUnits !== row.baseUnits || f.quoteRequestId !== row.quoteRequestId ||
        !identifier(f.id) || !f.id.startsWith("paper:fill:") || f.filledAtMs !== row.updatedAtMs)
      throw new Error("paper fill binding mismatch");
    fill = { ...shared, id: f.id, orderId: row.id, quoteUnits: units(f.quoteUnits), filledAtMs: time(f.filledAtMs) };
  }
  const transitions = row.transitions.map(transition => {
    matching(transition, ctx);
    if ((transition.status !== "open" && transition.status !== "filled" && transition.status !== "rejected" && transition.status !== "cancelled") ||
        (transition.reason !== null && typeof transition.reason !== "string")) throw new Error("invalid paper record transition");
    return { ...ctx, status: transition.status, atMs: time(transition.atMs), reason: reason(transition.reason) };
  });
  if (transitions[0]?.status !== "open" || transitions[0].atMs !== row.createdAtMs || transitions[0].reason !== null ||
      transitions.at(-1)?.status !== row.status || transitions.at(-1)?.atMs !== row.updatedAtMs ||
      transitions.at(-1)?.reason !== row.reason || transitions.length !== (row.status === "open" ? 1 : 2) ||
      row.createdAtMs < account.openedAtMs || row.updatedAtMs < row.createdAtMs)
    throw new Error("invalid paper record chronology");
  return { ...shared, id: row.id, kind: row.kind, status: row.status,
    createdAtMs: time(row.createdAtMs), updatedAtMs: time(row.updatedAtMs),
    limitQuoteUnits: row.limitQuoteUnits === null ? null : units(row.limitQuoteUnits),
    fill, reason: reason(row.reason), transitions };
}

/** Recognize only the local domain's typed failures, not arbitrary exception text. */
function domainCode(cause: unknown): string | undefined {
  return cause instanceof Error && (cause.name === "PaperLedgerError" || cause.name === "PaperRecordsError") &&
    "code" in cause && typeof cause.code === "string" ? cause.code : undefined;
}
const noStore = { "cache-control": "no-store", "referrer-policy": "no-referrer" };
export function createPaperHandler(keys: KeyStore | undefined, options: PaperRecordsOptions | undefined,
  consumeWindow: ConsumeRouteWindow, clock: () => number) {
  const configured = options?.synthetic === true && typeof options.bind === "function" &&
    typeof options.idempotency?.begin === "function" && typeof options.idempotency?.complete === "function" &&
    (options.quoteFor === undefined || typeof options.quoteFor === "function") &&
    options.records !== undefined ? options : null;
  const quoteFor = configured?.quoteFor?.bind(configured);
  // TODO(Q08): durable idempotency, single-writer recovery and privacy policy are not approved.
  const uncertainKeys = new Set<string>();
  return async (req: IncomingMessage, url: URL, match: RouteMatch, now: number, requestId: string): Promise<LaunchpadResponse> => {
    const header = req.headersDistinct?.authorization;
    const parsed = header?.length === 1 ? parseAuthorization(header[0]) : null;
    const verify = (at: number) => parsed?.ok ? keys?.verify(parsed.key, { now: at, requiredScope: "read" }) : undefined;
    const verified = verify(now);
    let bound: PaperPrincipalBinding | null = null;
    let bindingFailed = false;
    if (configured && verified?.ok) {
      try { bound = binding(configured.bind(verified.key.id)); }
      catch { bindingFailed = true; }
    }
    const principal = bound !== null ? principalSubject(bound.creatorId) :
      verified?.ok ? keySubject(verified.key.id) : null;
    const window = consumeWindow(match, principal, now, req);
    const headers = { ...rateLimitHeaders(window), ...noStore };
    const reply = (status: number, body: unknown): LaunchpadResponse => ({ status, body,
      headers: status === 401 ? { ...headers, "WWW-Authenticate": "Bearer" } : headers });
    const error = (status: number, code: ErrorCode, message: string) => reply(status, apiError(code, message, requestId));
    const unauthorized = () => error(401, "unauthorized", translate("error.paper-read-credential-missing-or-invalid"));
    const denied = () => error(403, "unauthorized", translate("error.paper-principal-or-write-grant-missing"));
    const missing = () => error(404, "not_found", translate("error.paper-record-not-found"));
    const unavailable = () => error(501, "not_implemented", translate("error.synthetic-paper-service-unavailable"));
    const bad = () => error(400, "bad_request", translate("error.invalid-paper-record-request"));
    const conflict = () => error(409, "bad_request", translate("error.paper-record-state-conflicts-with-request"));
    const uncertain = () => error(409, "reconciliation-required", translate("error.earlier-paper-outcome-may-be-unknown-do-not-retry"));
    const mappedDomain = (cause: unknown): LaunchpadResponse | undefined => {
      switch (domainCode(cause)) {
        case "unknown-account": case "unknown-order": return missing();
        case "invalid-cursor": return error(400, "invalid_cursor", translate("error.invalid-paper-history-cursor"));
        case "invalid-input": return bad();
        case "retired-account": case "existing-account": case "terminal-order": return conflict();
        default: return undefined;
      }
    };
    if (isExhausted(window)) return error(429, "rate_limited", translate("error.paper-rate-limit-exceeded"));
    if (!verified?.ok) return verified?.reason === "insufficient-scope" ? denied() : unauthorized();
    // TODO(frontier: F14): purpose, identity, retention, eligibility and public release not approved.
    if (!configured) return unavailable();
    if (bindingFailed) return reply(500, mapRequestError("internal", requestId).body);
    const write = match.route.method === "POST";
    const allowed = (value: PaperPrincipalBinding | null): value is PaperPrincipalBinding =>
      value !== null && (!write || value.canWrite === true);
    if (!allowed(bound)) return denied();
    const workspace = configured.records;
    try {
      if (match.invalidParams) return badInput();
      const path = match.route.path;
      const target = match.params.accountId === undefined ? undefined : accountId(match.params.accountId);
      const order = match.params.orderId === undefined ? undefined : orderId(match.params.orderId);
      const history = path === "/v1/paper/accounts/:accountId/orders";
      const exporting = path === "/v1/paper/accounts/:accountId/export";
      const retryValues = req.headersDistinct?.["idempotency-key"];
      const retryKey = retryValues?.[0];
      if (write) {
        if (retryValues?.length !== 1 || retryKey === undefined || !/^[!-~]{1,128}$/.test(retryKey) || retryKey.includes(","))
          return badInput();
      } else if (retryValues !== undefined) return badInput();
      try { decodeURIComponent(url.search); } catch { return badInput(); }
      const queryKeys = write ? [] : history ? ["mode", "cursor", "limit"] : exporting ? ["mode", "format"] : ["mode"];
      if (history && url.searchParams.getAll("cursor").length > 1)
        throw new LaunchpadInputError("invalid_cursor", "invalid cursor");
      checkKeys(url, queryKeys);
      if (!write) paperMode(url.searchParams.get("mode"));
      const limitText = url.searchParams.get("limit");
      if (limitText !== null && (!/^[1-9][0-9]{0,2}$/.test(limitText) || Number(limitText) > 200)) return badInput();
      const cursor = url.searchParams.get("cursor");
      if (cursor !== null && (cursor.length > 1024 || !/^[A-Za-z0-9_-]+$/.test(cursor)))
        throw new LaunchpadInputError("invalid_cursor", "invalid cursor");
      const format = url.searchParams.get("format");
      if (exporting && format !== "json" && format !== "csv") return badInput();
      const { body, hasBody } = await readBody(req, true);
      if (hasBody !== write) return badInput();
      // Recheck after async body acquisition, including key expiry and binding/grant revocation.
      const currentNow = clock();
      const currentKey = verify(currentNow);
      if (!currentKey?.ok) return currentKey?.reason === "insufficient-scope" ? denied() : unauthorized();
      if (currentKey.key.id !== verified.key.id) return unauthorized();
      const current = binding(configured.bind(currentKey.key.id));
      if (!allowed(current) || current.creatorId !== bound.creatorId) return denied();
      const atMs = currentNow * 1000;
      if (!Number.isSafeInteger(atMs) || atMs < 0) throw new Error("invalid paper clock");

      // Both unknown and foreign records use the same response; creator identity
      // is always derived from the trusted principal binding.
      const owned = (id: PaperAccountId): PaperLedgerSnapshot | undefined => {
        try {
          const source = workspace.snapshot(id);
          return source.account.id === id && source.account.creatorId === current.creatorId ? source : undefined;
        } catch (cause) {
          if (domainCode(cause) === "unknown-account") return undefined;
          throw cause;
        }
      };
      const source = target === undefined ? undefined : owned(target);
      if (target !== undefined && !source) return missing();
      const account = target !== undefined && source !== undefined ? accountDto(source, target, current.creatorId) : undefined;
      if (!write) {
        if (!target || !source || !account) return badInput();
        const ctx = context(account.disclosure);
        switch (path) {
          case "/v1/paper/accounts/:accountId": return reply(200, account);
          case "/v1/paper/accounts/:accountId/orders": {
            const page = workspace.history(target, {
              ...(limitText === null ? {} : { limit: Number(limitText) }), ...(cursor === null ? {} : { cursor }) });
            matching(page, ctx);
            const result: PaperRecordHistoryDto = { ...ctx, records: page.records.map(row => recordDto(row, account)), nextCursor: page.nextCursor };
            return reply(200, result);
          }
          case "/v1/paper/accounts/:accountId/archive": {
            const archive = workspace.archive(target);
            if (!archive) return missing();
            matching(archive, ctx);
            if (archive.snapshot.status !== "retired") return missing();
            return reply(200, accountDto(archive.snapshot, target, current.creatorId));
          }
          case "/v1/paper/accounts/:accountId/export": {
            if (format !== "json" && format !== "csv") return badInput();
            if (!configured.exportRecords) return unavailable();
            const exported = configured.exportRecords(target, format);
            matching(exported, ctx);
            if (exported.accountId !== target || exported.format !== format || typeof exported.content !== "string")
              throw new Error("unexpected export binding");
            // File content is generated by the trusted account-scoped paper export helper.
            const result: PaperRecordExportDto = { ...ctx, accountId: target, format, content: exported.content };
            return reply(200, result);
          }
          case "/v1/paper/accounts/:accountId/performance": {
            let performance: PaperRecordPerformanceDto["performance"] = { status: "unavailable", reason: "source-unavailable" };
            try {
              const report = configured.report?.(target);
              const end = account.status === "retired" ? Math.min(account.recordedThroughMs, atMs) : atMs;
              if (report && report.period.endsAtMs <= end)
                performance = { status: "observed", value: selectPerformance(report, selectPaperSnapshot(source, {
                  accountId: target, creatorId: current.creatorId })) };
            } catch { /* no private data or exception in unavailable reporting */ }
            const result: PaperRecordPerformanceDto = { ...ctx, accountId: target, purpose: "reporting-only", performance };
            return reply(200, result);
          }
          case "/v1/paper/accounts/:accountId/rules": {
            // TODO(frontier: F14) F14-18: public competition/leaderboard rules are unassigned.
            const result: PaperRecordRulesDto = { ...ctx, accountId: target, status: "unavailable", reason: "owner-decision" };
            return reply(200, result);
          }
          default: return badInput();
        }
      }

      let input: PaperRecordIntentDto | { mode: "paper"; confirm?: true };
      switch (path) {
        case "/v1/paper/accounts": case "/v1/paper/accounts/:accountId/orders/:orderId/cancel":
          paperMode(shape(body, ["mode"]).mode); input = { mode: "paper" }; break;
        case "/v1/paper/accounts/:accountId/reset": {
          const object = shape(body, ["mode", "confirm"]);
          paperMode(object.mode);
          if (object.confirm !== true) return badInput();
          input = { mode: "paper", confirm: true }; break;
        }
        case "/v1/paper/accounts/:accountId/orders/create": input = intent(body); break;
        default: return badInput();
      }
      if (retryKey === undefined) return badInput();
      if (order !== undefined) workspace.getOrder(target!, order);
      const namespace = fingerprint("paper:idempotency", current.creatorId, retryKey);
      const hash = fingerprint(path, target, { order, input });
      if (uncertainKeys.has(namespace)) return uncertain();
      try {
        const reservation = configured.idempotency.begin(namespace, hash);
        if (reservation.state === "pending") return uncertain();
        if (reservation.state === "conflict") return error(409, "idempotency-conflict", translate("error.key-already-used-for-another-paper-request"));
        if (reservation.state === "completed") {
          switch (reservation.response.status) {
            case 400: return bad();
            case 404: return missing();
            case 409: return conflict();
            case 200: {
              // Stored ack only; revalidate current ownership and the recorded action
              // before acknowledging even a reset of an already retired account.
              const ack = reservation.response.body as PaperRecordMutationDto;
              const replayTarget = accountId(ack.accountId);
              const replayed = owned(replayTarget);
              if (!replayed) return missing();
              const ctx = context(accountDto(replayed, replayTarget, current.creatorId).disclosure);
              matching(ack, ctx);
              if (path === "/v1/paper/accounts") {
                if (ack.action !== "created-account" || ack.orderId !== null || ack.archiveAccountId !== null || replayed.account.resetFrom !== null)
                  throw new Error("invalid stored paper receipt");
              } else if (path === "/v1/paper/accounts/:accountId/reset") {
                if (ack.action !== "reset-account" || ack.archiveAccountId !== target || ack.orderId !== null || replayed.account.resetFrom !== target)
                  throw new Error("invalid stored reset receipt");
              } else {
                if (ack.accountId !== target || ack.archiveAccountId !== null ||
                    ack.action !== (order === undefined ? "created-order" : "cancelled-order") ||
                    ack.orderId === null || (order !== undefined && ack.orderId !== order))
                  throw new Error("invalid stored order receipt");
                workspace.getOrder(replayTarget, orderId(ack.orderId));
              }
              const result: PaperRecordMutationDto = { ...ctx, action: ack.action, accountId: ack.accountId,
                orderId: ack.orderId, archiveAccountId: ack.archiveAccountId };
              return reply(200, result);
            }
            default: throw new Error("invalid stored paper outcome");
          }
        }
        let response: LaunchpadResponse;
        try {
          let result: PaperRecordMutationDto;
          // A simulated fill is dated 100 to 200 ms later than its order. This clock counts whole seconds. So
          // the account's last event can lie ahead of it. The next event then takes that time and is not refused.
          const eventAtMs = target === undefined || !account ? atMs :
            workspace.allRecords(target).reduce((latest, row) => Math.max(latest, row.updatedAtMs), Math.max(atMs, account.recordedThroughMs));
          if (path === "/v1/paper/accounts") {
            const created = workspace.createAccount(current.creatorId, atMs);
            const fresh = owned(created.id);
            if (!fresh) throw new Error("created account binding mismatch");
            result = { ...context(accountDto(fresh, created.id, current.creatorId).disclosure), action: "created-account",
              accountId: created.id, orderId: null, archiveAccountId: null };
          } else if (!target || !account) throw new Error("missing account binding");
          else if (path === "/v1/paper/accounts/:accountId/reset") {
            const reset = workspace.reset(target, eventAtMs);
            matching(reset, context(account.disclosure));
            const fresh = owned(reset.account.id);
            if (!fresh || fresh.account.resetFrom !== target || reset.archive.snapshot.account.id !== target ||
                reset.archive.snapshot.status !== "retired") throw new Error("reset binding mismatch");
            result = { ...context(accountDto(fresh, reset.account.id, current.creatorId).disclosure), action: "reset-account",
              accountId: reset.account.id, orderId: null, archiveAccountId: target };
          } else {
            const row = order !== undefined ? workspace.cancel(target, order, eventAtMs) :
              (() => {
                if (!("kind" in input)) throw new Error("order intent missing");
                const wanted: PaperOrderIntent = { ...input, simulator: "reference-naive", accountId: target, createdAtMs: eventAtMs,
                  baseUnits: BigInt(input.baseUnits), limitQuoteUnits: input.limitQuoteUnits === null ? null : BigInt(input.limitQuoteUnits) };
                return quoteFor !== undefined && wanted.kind === "market" ?
                  fillPaperMarketOrder(workspace, wanted, quoteFor) : workspace.createOrder(wanted);
              })();
            const wire = recordDto(row, account);
            result = { ...context(account.disclosure), action: order === undefined ? "created-order" : "cancelled-order",
              accountId: target, orderId: wire.id, archiveAccountId: null };
          }
          response = reply(200, result);
        } catch (cause) {
          const mapped = mappedDomain(cause);
          if (!mapped) throw cause;
          response = mapped;
        }
        // Store acknowledgements or status only, no raw requests and no private record payloads.
        configured.idempotency.complete(namespace, hash, { status: response.status,
          body: response.status === 200 ? response.body : null });
        return response;
      } catch {
        uncertainKeys.add(namespace);
        return uncertain();
      }
    } catch (cause) {
      if (cause instanceof PaperModeMismatch) return error(400, "mode-mismatch", translate("error.paper-mode-required"));
      const mapped = mappedDomain(cause);
      if (mapped) return mapped;
      const failure = mapRequestError(cause instanceof LaunchpadInputError ? cause.code : "internal", requestId);
      return reply(failure.status, failure.body);
    }
  };
}

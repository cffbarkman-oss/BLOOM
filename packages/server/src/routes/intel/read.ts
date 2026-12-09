import { translate } from "@bark/i18n";
import { apiError, decodeCursor, encodeCursor, mapRequestError, MAX_LIMIT, type RouteMatch } from "@bark/api";
import type { IntelReader } from "@bark/evidence";

/** Host supplies a detached synthetic reader; no default provider or network acquisition. */
export interface IntelOptions {
  readonly reader: IntelReader;
}
type Response = {status: number; body: unknown};
const forbidden = /safe|clean|trusted|scam/i;
const neutral = (value: string): boolean => !forbidden.test(value.normalize("NFKC"));
// The same identifier rule as @bark/evidence. A base58 address or signature, or a
// value in an identifier field, is checked by format; the listed terms are matched
// only in wording. An address is chosen by an outside party and can spell a term.
const chainReference = /^(?:[1-9A-HJ-NP-Za-km-z]{32,44}|[1-9A-HJ-NP-Za-km-z]{64,88})$/;
const identifierField = /^(?:address|owner|mint|wallet|wallets|funders|creatorAddress|candidateMint|projectId|poolId|programId|snapshotReference)$/;
const identifier = (value: string): boolean =>
  /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(value) && !/^(?:safe|clean|trusted|scam)$/i.test(value);
const passes = (value: string, named: boolean): boolean =>
  chainReference.test(value) || (named && identifier(value)) || neutral(value);
const validId = (value: string | undefined): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= 128 &&
  !/[\s/\\\u0000-\u001f\u007f]/.test(value) && passes(value, true);

function screen(value: unknown, named: boolean): void {
  if (typeof value === "string") { if (!passes(value, named)) throw new TypeError("Invalid research output"); return; }
  if (typeof value === "number" && !Number.isFinite(value)) throw new TypeError("Invalid research output");
  if (typeof value !== "object" || value === null) return;
  if (Array.isArray(value)) { for (const item of value) screen(item, named && typeof item === "string"); return; }
  for (const [key, item] of Object.entries(value)) {
    if (!passes(key, false)) throw new TypeError("Invalid research output");
    // The page cursor is this server's own base64url token, not wording.
    if (key === "nextCursor" && typeof item === "string" && /^[A-Za-z0-9_-]+$/.test(item)) continue;
    screen(item, identifierField.test(key) && (typeof item === "string" || Array.isArray(item)));
  }
}

function checked(body: unknown): Response {
  // Backstop on the entire DTO, including keys, pagination and subject metadata.
  screen(body, false);
  const serialized = JSON.stringify(body, (_key, value: unknown) => typeof value === "bigint" ? value.toString() : value);
  return {status: 200, body: JSON.parse(serialized)};
}

function selectPage<T>(items: readonly T[], key: (item: T) => string, limit: number,
  cursor: string | null, scope: string) {
  let start = 0;
  if (cursor !== null) {
    const position = items.findIndex(item => key(item) === cursor);
    if (position < 0) return null;
    start = position + 1;
  }
  const rows = items.slice(start, start + limit);
  return {rows, page: {displayed: rows.length, nextCursor: start + rows.length < items.length && rows.length
    ? encodeCursor(key(rows[rows.length - 1]!), scope) : null}};
}

/** Authorization and quota accounting occur in the server before this read adapter. */
export function readIntel(options: IntelOptions | undefined, url: URL, match: RouteMatch,
  asOf: number, requestId: string): Response {
  const bad = () => mapRequestError("bad_request", requestId);
  const invalidCursor = () => mapRequestError("invalid_cursor", requestId);
  const path = match.route.path;
  const creator = path === "/intel/creators/:address/history";
  const subject = creator ? match.params.address : match.params.mint;
  if (!validId(subject)) return bad();
  try { decodeURIComponent(url.search); } catch { return bad(); }
  for (const key of new Set(url.searchParams.keys())) {
    if (!["limit", "cursor"].includes(key) || url.searchParams.getAll(key).length !== 1) return bad();
  }
  const text = url.searchParams.get("limit");
  if (text !== null && (!/^[1-9][0-9]{0,2}$/.test(text) || Number(text) > MAX_LIMIT)) return bad();
  if (!options) return {status: 501, body: apiError("not_implemented", translate("error.intelligence-reader-not-configured"), requestId)};
  const {reader} = options;
  const limit = text === null ? creator ? Math.min(3, reader.historyMaximum) : 50 : Number(text);
  if (creator && limit > reader.historyMaximum) return bad();
  const scope = JSON.stringify([path, reader.chain, reader.commitment, subject]);
  const wire = url.searchParams.get("cursor");
  const position = wire === null ? null : decodeCursor(wire, scope);
  if (wire !== null && position === null) return invalidCursor();
  const metadata = {chain: reader.chain, commitment: reader.commitment, asOf, synthetic: true};
  if (creator) {
    const history = reader.history(subject, asOf);
    const selected = selectPage(history.state === "observed" ? history.value : [], item => item.mint, limit, position, scope);
    if (!selected) return invalidCursor();
    return checked({...metadata, subject: {kind: "developer", wallet: subject},
      history: history.state === "observed" ? {...history, value: selected.rows} : history, page: selected.page});
  }
  if (path === "/intel/tokens/:mint/holders") {
    const holders = reader.holders(subject, asOf);
    const selected = selectPage(holders.state === "observed" ? holders.value.accounts : [], item => item.address, limit, position, scope);
    if (!selected) return invalidCursor();
    return checked({...metadata, subject: {kind: "token", mint: subject},
      holders: holders.state === "observed" ? {...holders, value: {...holders.value, accounts: selected.rows}} : holders,
      page: selected.page});
  }
  const bundle = reader.token(subject, asOf);
  const selected = selectPage(bundle.entries, item => item.method, limit, position, scope);
  if (!selected) return invalidCursor();
  return checked({...metadata, bundle: reader.token(subject, asOf, selected.rows.map(row => row.method)), page: selected.page});
}

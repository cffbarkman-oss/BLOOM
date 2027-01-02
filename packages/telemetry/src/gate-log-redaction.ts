/**
 * The one redaction boundary for runtime logs and product telemetry.
 *
 * It is an allowlist, not a scrubber. Free text (an exception message, a stack, a header,
 * a provider body) cannot be proved free of credentials, so none of it is copied, scrubbed or
 * hashed here. What survives is structure that helps a diagnosis: the class and code of an error
 * and of each cause, the host an RPC call went to, a status, a count, the size of a transaction.
 *
 * Every string this module returns is a literal from a vocabulary below, a registered route, a
 * network origin rebuilt from a parsed URL, or the return value of the caller's wallet function.
 * All of these are ASCII. The logger relies on that after a short write.
 *
 * Input is never executed: no getter, proxy trap, toJSON, iterator or stack formatter runs.
 */
import { detectSecret } from "@bark/support";
import {
  isAnyArrayBuffer, isArrayBufferView, isBoxedPrimitive, isNativeError, isProxy, isUint8Array,
} from "node:util/types";
import { PIPELINE_STAGES, STORES, UNMATCHED, VENUES, routeLabel } from "./observability.js";

export const REDACTED = "[REDACTED]";

/** A JSON-safe value that holds nothing but facts from the closed lists in this module. */
export type RedactedLogValue =
  | null | true | number | string
  | readonly RedactedLogValue[]
  | { readonly [field: string]: RedactedLogValue };

// Bounds of one call. The object limit covers the whole tree, so wide and deep input together stay small.
const MAX_DEPTH = 8;
const MAX_OBJECTS = 64;
// More than the field names below, so a second pass over a result reads all of it.
const MAX_KEYS = 64;
const MAX_ITEMS = 16;
const MAX_KEY_LENGTH = 128;
const MAX_WORD_LENGTH = 256;
const MAX_URL_LENGTH = 4_096;
const MAX_PROTOTYPES = 8;

const ERROR_CODES = [
  "bad_request", "unauthorized", "not_found", "rate_limited", "invalid_cursor", "upstream_unavailable", "not_implemented",
  "mode-mismatch", "identity-mismatch", "secret-fields-forbidden", "frontier-pending", "idempotency-conflict", "reconciliation-required",
  "internal", "aborted", "disabled", "unknown",
] as const;
/** String codes that Node, libuv, OpenSSL and the built-in fetch put on an error. */
const SYSTEM_CODES = [
  "EACCES", "EADDRINUSE", "EADDRNOTAVAIL", "EAGAIN", "EBADF", "EBUSY", "ECANCELED", "ECONNABORTED", "ECONNREFUSED",
  "ECONNRESET", "EDQUOT", "EEXIST", "EFBIG", "EHOSTUNREACH", "EINVAL", "EIO", "EISDIR", "ELOOP", "EMFILE", "ENAMETOOLONG",
  "ENETDOWN", "ENETUNREACH", "ENFILE", "ENOENT", "ENOMEM", "ENOSPC", "ENOTCONN", "ENOTDIR", "ENOTEMPTY", "EPERM", "EPIPE",
  "EPROTO", "EROFS", "ESTALE", "ETIMEDOUT", "EXDEV", "EAI_AGAIN", "EAI_FAIL", "ENODATA", "ENOTFOUND", "ESERVFAIL", "ETIMEOUT",
  "ABORT_ERR", "ERR_HTTP_HEADERS_SENT", "ERR_INVALID_ARG_TYPE", "ERR_INVALID_ARG_VALUE", "ERR_INVALID_STATE", "ERR_INVALID_URL",
  "ERR_OUT_OF_RANGE", "ERR_SOCKET_CLOSED", "ERR_SOCKET_CONNECTION_TIMEOUT", "ERR_STREAM_DESTROYED", "ERR_STREAM_PREMATURE_CLOSE",
  "ERR_STREAM_WRITE_AFTER_END", "ERR_TLS_CERT_ALTNAME_INVALID", "CERT_HAS_EXPIRED", "CERT_NOT_YET_VALID",
  "DEPTH_ZERO_SELF_SIGNED_CERT", "SELF_SIGNED_CERT_IN_CHAIN", "UNABLE_TO_GET_ISSUER_CERT_LOCALLY", "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "UND_ERR_ABORTED", "UND_ERR_BODY_TIMEOUT", "UND_ERR_CLOSED", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_DESTROYED",
  "UND_ERR_HEADERS_OVERFLOW", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_RES_CONTENT_LENGTH_MISMATCH", "UND_ERR_RES_EXCEEDED_MAX_SIZE",
  "UND_ERR_SOCKET",
] as const;
/** Error class names: the language, the platform, the built-in fetch, then the repo's own read transports. */
const ERROR_TYPES = [
  "Error", "AggregateError", "EvalError", "RangeError", "ReferenceError", "SyntaxError", "TypeError", "URIError",
  "AbortError", "DataCloneError", "InvalidStateError", "NetworkError", "NotSupportedError", "OperationError", "TimeoutError",
  "BodyTimeoutError", "ConnectTimeoutError", "HeadersTimeoutError", "SocketError",
  "HttpError", "ReadTransportError", "RpcError", "RpcTransportError",
] as const;
const METHODS = [
  "GET", "POST", "<other>", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS",
  "getAccountInfo", "getBalance", "getBlockHeight", "getGenesisHash", "getHealth", "getLatestBlockhash", "getMultipleAccounts",
  "getProgramAccounts", "getSignatureStatuses", "getSignaturesForAddress", "getSlot", "getTokenAccountsByOwner",
  "getTokenLargestAccounts", "getTokenSupply", "getTransaction", "sendTransaction", "simulateTransaction",
] as const;
const OPERATIONS = ["append", "recover", "history_gaps", "decode_failures", "pending_batch", "clear_pending", "history_status", "load", "save"] as const;
/** The product event kinds, then the RPC failover failure kinds. */
const KINDS = [
  "page_view", "screen_view", "launch", "trade_intent", "claim_view", "support",
  "timeout", "transport failure", "HTTP failure", "non-JSON response", "invalid response", "RPC error", "stale slot",
] as const;
/** Why product analytics refused an event. The words live here, with every other word a record may hold. */
export const PRODUCT_EVENT_REFUSALS = [
  "malformed", "not-synthetic", "unknown-event", "unexpected-field", "invalid-wallet",
] as const;

const sensitiveKey = /key|secret|seed|mnemonic|passw|passcode|passphrase|credential|auth|token|jwt|bearer|cookie|session|header|url|uri|path|webhook|body|message|payload|signature|signed|signer|serialized|transaction|userid|accountid|email|address|sensitive/;
const normalizedKey = (key: string) => key.normalize("NFKC").toLowerCase().replace(/[^a-z0-9]/g, "");

/** What `detectSecret` said about each constant word so far. It holds words of the closed lists and the field names
 * of this module, never text from a caller, so no input can make it grow. Any other text reads as undefined.
 * It is not a Map, because a Map key is the caller's own string. If that was cut from a longer text, all of it stays in memory. */
const secretShaped: Record<string, boolean> = Object.create(null);
/** Checks a word once. Call it only with a word from a list in the code, because the answer stays. */
const looksSecret = (listed: string): boolean => secretShaped[listed] ??= detectSecret(listed);

/** Returns the value only when it is in the vocabulary, a constant list in the code. */
export function allowedWord(value: unknown, vocabulary: readonly string[]): string {
  return typeof value === "string" && value.length <= MAX_WORD_LENGTH && vocabulary.includes(value) && !looksSecret(value) ? value : REDACTED;
}

/** Reads an own data property. A getter reads as undefined and does not run. The caller has refused proxies. */
function ownValue(object: object, key: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(object, key);
  return descriptor !== undefined && Object.hasOwn(descriptor, "value") ? descriptor.value : undefined;
}

// Built-in getters, taken once. They read internal slots, so an own property with that name cannot stand in.
const readHref = Object.getOwnPropertyDescriptor(URL.prototype, "href")!.get!;
const readDomName = Object.getOwnPropertyDescriptor(DOMException.prototype, "name")!.get!;
const readByteLength = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Uint8Array.prototype) as object, "byteLength")!.get!;

/** A label that carries an access token instead of a name, as some hosted RPC endpoints do. */
function tokenLabel(label: string): boolean {
  return detectSecret(label) || /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/.test(label) ||
    label.split("-").some(run => run.length >= 20 || run.length >= 12 && /[0-9]/.test(run) && /[a-z]/.test(run));
}

/** The host and port of a parsed URL. Null when no part of the host can be shown. */
function shownHost(url: URL): string | null {
  const port = url.port === "" ? "" : ":" + url.port;
  if (/^\[[0-9a-f:.]+\]$/.test(url.hostname)) return url.hostname + port;
  // One word can be a password that was put in the wrong field. A host has a domain or is an IPv4 address.
  if (!/^(?:localhost|[a-z0-9._-]{1,240}\.(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})|\d{1,3}(?:\.\d{1,3}){3})$/.test(url.hostname)) return null;
  // Twelve or more words are the shape of a seed phrase, whatever separates them.
  if (url.hostname.split(/[._-]/).length >= 12) return null;
  return url.hostname.split(".").map(label => tokenLabel(label) ? "redacted" : label).join(".") + port;
}

/**
 * Reduces an endpoint to its origin, for example `https://rpc.example/[REDACTED]`. The user name,
 * password, path, query and fragment can each be the access token, so all of them go. The marker
 * shows that something was there. A host label shaped like a token becomes `redacted`.
 * Text that is not an http(s) or ws(s) URL gives only the marker, except a registered route.
 */
export function redactLogUrl(value: unknown): string {
  let text = value;
  if (typeof value === "object" && value !== null && !isProxy(value)) {
    try { text = Reflect.apply(readHref, value, []); } catch { return REDACTED; }
  }
  if (typeof text !== "string" || text.length > MAX_URL_LENGTH) return REDACTED;
  if (routeLabel(text) !== UNMATCHED) return text;
  let url: URL;
  try { url = new URL(text); } catch { return REDACTED; }
  if (!["http:", "https:", "ws:", "wss:"].includes(url.protocol)) return REDACTED;
  const host = shownHost(url);
  if (host === null) return REDACTED;
  const bare = url.pathname === "/" && [url.username, url.password, url.search, url.hash].every(part => part === "");
  return url.protocol + "//" + host + "/" + (bare ? "" : REDACTED);
}

/** The objects from the root to the current one. */
interface Link { readonly value: object; readonly parent: Link | null }
interface Walk {
  /** How many more objects and arrays this call may open. */
  left: number;
  readonly wallet: (value: unknown) => string;
}
interface Step { readonly walk: Walk; readonly depth: number; readonly path: Link | null }
/** Undefined means that the field is left out and counted. */
type Clean = (value: unknown, step: Step) => RedactedLogValue | undefined;

const word = (...vocabularies: readonly (readonly string[])[]): Clean => {
  const vocabulary = vocabularies.flat();
  return value => allowedWord(value, vocabulary);
};
const orNull = (clean: Clean): Clean => (value, step) => value === null ? null : clean(value, step);

const cleanRoute: Clean = value => {
  // A literal registered route, never an arbitrary path, query or credential URL.
  const route = routeLabel(value);
  return route === value && !looksSecret(route) ? route : UNMATCHED;
};
const cleanStatus: Clean = value => typeof value === "number" && Number.isInteger(value) && value >= 100 && value <= 599 ? value : REDACTED;
const cleanMillis: Clean = value => typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : REDACTED;
const cleanCount: Clean = value => {
  const count = typeof value === "bigint" && value <= Number.MAX_SAFE_INTEGER ? Number(value) : value;
  return typeof count === "number" && Number.isSafeInteger(count) && count >= 0 ? count : REDACTED;
};
/** A known string code, or a number from the HTTP, WebSocket close or JSON-RPC error range. A one-time
 * login code is also called `code`, so other numbers are hidden. */
const cleanCode: Clean = value => {
  if (typeof value !== "number") return allowedWord(value, [...ERROR_CODES, ...SYSTEM_CODES]);
  return Number.isInteger(value) &&
    (value >= 0 && value <= 599 || value >= 1_000 && value <= 1_015 || value >= -32_768 && value <= -32_000) ? value : REDACTED;
};
const cleanType: Clean = value => typeof value === "string" && (ERROR_TYPES as readonly string[]).includes(value) ? value : undefined;
/** An endpoint may also be named by its position in the configured list. */
const cleanEndpoint: Clean = (value, step) => typeof value === "number" ? cleanCount(value, step) : redactLogUrl(value);
const cleanHost: Clean = value => {
  if (typeof value !== "string" || !/^[A-Za-z0-9._:[\]-]{1,260}$/.test(value)) return REDACTED;
  try { return shownHost(new URL("https://" + value)) ?? REDACTED; } catch { return REDACTED; }
};
const cleanError: Clean = (value, step) => typeof value === "string" ? cleanCode(value, step) : visit(value, step);
const cleanReason: Clean = (value, step) =>
  typeof value === "string" ? allowedWord(value, [...PRODUCT_EVENT_REFUSALS, ...ERROR_CODES, ...SYSTEM_CODES]) : visit(value, step);
const cleanAttempts: Clean = (value, step) => typeof value === "number" ? cleanCount(value, step) : visit(value, step);

/** How many: a list or byte array by its length, or a number that is already a count. */
function tally(value: unknown): number | undefined {
  if (typeof value === "number") return Number.isSafeInteger(value) && value >= 0 ? value : undefined;
  if (typeof value !== "object" || value === null || isProxy(value)) return undefined;
  if (isUint8Array(value)) return Reflect.apply(readByteLength, value, []) as number;
  return Array.isArray(value) ? value.length : undefined;
}
/** Sizes only, for wire bytes, encoded text, a decoded transaction or a transaction object of a client library.
 * Never a signature, key, blockhash, instruction or byte of it. */
const cleanTransaction: Clean = value => {
  if (typeof value === "string" && value !== REDACTED) return { length: value.length };
  if (typeof value !== "object" || value === null || isProxy(value)) return REDACTED;
  if (isUint8Array(value)) return { bytes: tally(value)! };
  if (Array.isArray(value)) return { length: value.length };
  const message = ownValue(value, "message");
  const nested = typeof message === "object" && message !== null && !isProxy(message);
  const inner = nested && !isUint8Array(message) ? message : value;
  const facts = {
    bytes: tally(ownValue(value, "bytes")) ?? tally(ownValue(value, "messageBytes")) ?? (isUint8Array(message) ? tally(message) : undefined),
    length: tally(ownValue(value, "length")),
    signatures: tally(ownValue(value, "signatures")),
    instructions: tally(ownValue(inner, "instructions")) ?? tally(ownValue(inner, "compiledInstructions")),
    accounts: tally(ownValue(inner, "accountKeys")) ?? tally(ownValue(inner, "staticAccountKeys")) ?? tally(ownValue(inner, "accounts")),
  };
  const shown = Object.entries(facts).filter((fact): fact is [string, number] => fact[1] !== undefined);
  return shown.length === 0 ? REDACTED : Object.fromEntries(shown);
};

const endpoint = orNull(cleanEndpoint), error = orNull(cleanError), transaction = orNull(cleanTransaction);
const count = (name: string) => [name, cleanCount] as const;
const millis = (name: string) => [name, cleanMillis] as const;
const fields = (name: string) => [name, (value: unknown, step: Step) => visit(value, step)] as const;
/**
 * The fields a record may hold. The left side is the input name, in lower case and without separators,
 * so `rpcUrl`, `RPC_URL` and `rpc-url` are one field. The right side is the name that is written.
 * Input names are never written, because a dynamic name can itself be a credential.
 */
const RULES: Readonly<Record<string, readonly [name: string, clean: Clean]>> = {
  route: ["route", cleanRoute], method: ["method", word(METHODS)], errorcode: ["errorCode", orNull(word(ERROR_CODES))],
  outcome: ["outcome", word(["finished", "aborted"])], stage: ["stage", word(PIPELINE_STAGES)],
  venue: ["venue", word(VENUES, ["all", "unknown"])], store: ["store", word(STORES)], operation: ["operation", word(OPERATIONS)],
  synthetic: ["synthetic", value => value === true ? true : REDACTED],
  kind: ["kind", word(KINDS)], commitment: ["commitment", word(["processed", "confirmed", "finalized"])],
  status: ["status", orNull(cleanStatus)], statuscode: ["status", orNull(cleanStatus)],
  count: count("count"), checkpointcount: count("checkpointCount"), malformedrows: count("malformedRows"),
  conflicts: count("conflicts"), rejectedrows: count("rejectedRows"), attempt: count("attempt"), retries: count("retries"),
  slot: ["slot", orNull(cleanCount)], bytes: count("bytes"),
  durationms: millis("durationMs"), timeoutms: millis("timeoutMs"), retryafterms: millis("retryAfterMs"),
  details: fields("details"), metadata: fields("metadata"), context: fields("context"), counts: fields("counts"), fields: fields("fields"),
  request: fields("request"), response: fields("response"), attempts: ["attempts", cleanAttempts],
  error: ["error", error], err: ["error", error], exception: ["error", error], lasterror: ["lastError", error],
  cause: ["cause", error], errors: ["errors", error], reason: ["reason", orNull(cleanReason)],
  type: ["type", cleanType], name: ["type", cleanType], code: ["code", orNull(cleanCode)],
  url: ["url", endpoint], uri: ["url", endpoint], href: ["url", endpoint], endpoint: ["endpoint", endpoint],
  rpcurl: ["rpcUrl", endpoint], rpcendpoint: ["rpcUrl", endpoint], wsurl: ["wsUrl", endpoint], baseurl: ["baseUrl", endpoint],
  host: ["host", orNull(cleanHost)], hostname: ["host", orNull(cleanHost)],
  transaction: ["transaction", transaction], tx: ["transaction", transaction], signedtransaction: ["transaction", transaction],
  rawtransaction: ["transaction", transaction], serializedtransaction: ["transaction", transaction], transactions: ["transactions", transaction],
  wallet: ["walletAssociation", (value, step) => step.walk.wallet(value)],
  walletaddress: ["walletAssociation", (value, step) => step.walk.wallet(value)],
  walletassociation: ["walletAssociation", (value, step) => step.walk.wallet(value)],
};
// Each usual spelling is checked here, once. Any other spelling comes from a caller, so each use checks it again.
for (const [input, [written]] of Object.entries(RULES)) { looksSecret(input); looksSecret(written); }
// Input names whose usual spelling is not in the table, and the two names that `visitObject` adds.
for (const name of [
  "statusCode", "rpcEndpoint", "signedTransaction", "rawTransaction", "serializedTransaction", "walletAddress", "omitted", "sensitive",
]) looksSecret(name);

/** The nearest class name that is in the vocabulary. A subclass or instance can use any text as a name. */
function errorType(value: object): string {
  let at: object | null = value;
  for (let hops = 0; at !== null && hops < MAX_PROTOTYPES && !isProxy(at); hops++) {
    let name = ownValue(at, "name");
    if (at === DOMException.prototype) {
      try { name = Reflect.apply(readDomName, value, []); } catch { /* Only inherits from it. */ }
    }
    if (typeof name === "string" && (ERROR_TYPES as readonly string[]).includes(name)) return name;
    at = Object.getPrototypeOf(at) as object | null;
  }
  return "Error";
}

function visitList(value: readonly unknown[], step: Step): RedactedLogValue {
  // In a long list, the last place holds the count of the items left out.
  const end = value.length > MAX_ITEMS ? MAX_ITEMS - 1 : value.length;
  const shown: RedactedLogValue[] = [];
  for (let at = 0; at < end; at++) {
    const item = ownValue(value, String(at));
    shown.push(item === null || item === undefined ? null : visit(item, step));
  }
  // Even the length of a list with nothing to show can say something, such as the size of a key.
  if (shown.includes(REDACTED) && !shown.some(item => typeof item === "object" && item !== null)) return REDACTED;
  if (value.length > end) shown.push(visit({ omitted: value.length - end }, step));
  return shown;
}

function visitObject(value: object, step: Step): RedactedLogValue {
  const native = isNativeError(value);
  const output: Record<string, RedactedLogValue> = Object.create(null);
  if (native) output.type = errorType(value);
  const keys = Reflect.ownKeys(value);
  let omitted = Math.max(0, keys.length - MAX_KEYS);
  for (const key of keys.slice(0, MAX_KEYS)) {
    // The text of an exception is never logged, so it is not counted for each error.
    if (native && (key === "message" || key === "stack")) continue;
    // In older V8 versions, looking up this property formats the trace, and that runs Error.prepareStackTrace.
    if (typeof key !== "string" || key === "stack" || key.length > MAX_KEY_LENGTH || (secretShaped[key] ?? detectSecret(key))) { omitted++; continue; }
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    // On a native error, `cause` and `errors` are not enumerable.
    if (descriptor === undefined || !Object.hasOwn(descriptor, "value") || !descriptor.enumerable && !native) { omitted++; continue; }
    const item: unknown = descriptor.value;
    // As in JSON, undefined is an absent field. A marker would claim that something was hidden.
    if (item === undefined) continue;
    const normalized = normalizedKey(key);
    if (normalized === "omitted" && typeof item === "number" && Number.isSafeInteger(item) && item >= 0) { omitted += item; continue; }
    if (!Object.hasOwn(RULES, normalized)) {
      if (sensitiveKey.test(normalized)) output.sensitive = REDACTED;
      else omitted++;
      continue;
    }
    const [name, clean] = RULES[normalized]!;
    const cleaned = clean(item, step);
    if (cleaned === undefined) omitted++;
    else if (!Object.hasOwn(output, name)) output[name] = cleaned;
    // Two input names can mean one field. The first stays, and a different second value is counted.
    else if (output[name] !== cleaned) omitted++;
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  const plain = prototype === Object.prototype || prototype === null;
  // A class instance can keep its data out of sight. An empty object would look like no data.
  if (!plain && Object.keys(output).length === 0) return REDACTED;
  if (omitted > 0) output.omitted = Math.min(omitted, Number.MAX_SAFE_INTEGER);
  return output;
}

function visit(value: unknown, { walk, depth, path }: Step): RedactedLogValue {
  if (typeof value !== "object" || value === null || isProxy(value) || depth >= MAX_DEPTH || walk.left <= 0) return REDACTED;
  // Their keys are their content, one for each byte or character.
  if (isArrayBufferView(value) || isAnyArrayBuffer(value) || isBoxedPrimitive(value)) return REDACTED;
  for (let link = path; link !== null; link = link.parent) if (link.value === value) return REDACTED;
  walk.left--;
  const step: Step = { walk, depth: depth + 1, path: { value, parent: path } };
  return Array.isArray(value) ? visitList(value, step) : visitObject(value, step);
}

/**
 * Copies the fields of a diagnostic record that are safe to write, and never throws.
 *
 * - Known fields keep their value if it is in the closed list for that field. Otherwise the value is `[REDACTED]`.
 * - Errors, causes and lists of errors become `{ type, code, status, host, cause, errors }`, without any text.
 * - Endpoint URLs become their origin. Transactions become sizes.
 * - Any field whose name looks sensitive sets `sensitive: "[REDACTED]"`. Other unknown fields add to `omitted`.
 * - A cycle, a proxy or input past the depth and size bounds is `[REDACTED]`.
 *
 * `wallet` turns the value of a wallet field into a pseudonym. Its result is written as it is.
 * Without it, wallet fields are redacted. The result can be passed through this function again.
 */
export function redactLogFields(value: unknown, wallet: (value: unknown) => string = () => REDACTED): RedactedLogValue {
  if (value === undefined) return {};
  try {
    const root = visit(value, { walk: { left: MAX_OBJECTS, wallet }, depth: 0, path: null });
    return Array.isArray(root) ? REDACTED : root;
  } catch {
    return REDACTED;
  }
}

/**
 * One question to one bridge provider, inside a fixed time budget.
 *
 * askOnce() sends a single GET through a transport the caller injects. It never retries: a provider
 * that answers 429 wants fewer requests. Every status, also 406 and 429, comes back with its body,
 * because providers explain a refusal there. JsonHttpClient in http.ts does neither.
 *
 * There is no default transport and no host name here. The transport owns the host. Its `body` is
 * the reply's text, not parsed: JSON.parse alone rounds amounts to JavaScript numbers.
 *
 * The readers below serve every bridge provider's reply. They read own properties only, so an
 * inherited value never stands in for a field the provider left out.
 */

/** Query fields in the order they are sent. */
export type BridgeQuery = Readonly<Record<string, string>>;

export interface BridgeReply {
  readonly status: number;
  /** The text as it came. parseReply() reads it. */
  readonly body: string;
}

export interface BridgeTransport {
  /** Sends one GET. It should stop on `signal`. askOnce holds its budget either way. */
  get(path: string, query: BridgeQuery, signal: AbortSignal): Promise<BridgeReply>;
}

export interface BridgeAskSettings {
  readonly transport: BridgeTransport;
  /** An integer from 1 to 30,000. It covers the whole request, the body included. */
  readonly budgetMs: number;
  /** Lets the caller give up early. */
  readonly signal?: AbortSignal | undefined;
}

/**
 * Why there is no reply.
 * - `timeout`: the budget ran out.
 * - `cancelled`: the caller's signal fired.
 * - `transport-failed`: the transport threw, or its reply had no HTTP status or no text.
 */
export type BridgeAskFault = "timeout" | "cancelled" | "transport-failed";

export type BridgeAnswer =
  | { readonly ok: true; readonly reply: BridgeReply }
  | { readonly ok: false; readonly reason: BridgeAskFault };

const MAX_BUDGET_MS = 30_000;

/**
 * A copy of the settings, to be used from here on. Throws a TypeError for a setting no request
 * should start with. Each setting is read once. A getter could otherwise pass the check with one
 * value and send the request with another.
 */
export function checkAskSettings(settings: BridgeAskSettings): BridgeAskSettings {
  const { transport, budgetMs, signal } = settings;
  const get = transport?.get;
  if (typeof get !== "function") throw new TypeError("transport must have a get function");
  if (!Number.isInteger(budgetMs) || budgetMs < 1 || budgetMs > MAX_BUDGET_MS) {
    throw new TypeError("budgetMs must be an integer from 1 to " + MAX_BUDGET_MS);
  }
  if (signal !== undefined && !(signal instanceof AbortSignal)) throw new TypeError("signal must be an AbortSignal");
  return { transport: { get: (path, query, abort) => get.call(transport, path, query, abort) }, budgetMs, signal };
}

export async function askOnce(path: string, query: BridgeQuery, settings: BridgeAskSettings): Promise<BridgeAnswer> {
  const { transport, budgetMs, signal } = checkAskSettings(settings);
  if (signal?.aborted) return fault("cancelled");

  const deadline = performance.now() + budgetMs;
  const request = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  let onCancel: (() => void) | undefined;
  const stopped = new Promise<BridgeAnswer>((resolve) => {
    // Resolve first, so a transport that fails on the abort cannot change the reason.
    const stop = (reason: BridgeAskFault): void => {
      resolve(fault(reason));
      request.abort();
    };
    timer = setTimeout(() => stop("timeout"), budgetMs);
    onCancel = () => stop("cancelled");
    signal?.addEventListener("abort", onCancel);
  });
  // When the process is busy, a late reply can arrive before the timer had its turn.
  const sent = send(transport, path, query, request.signal).then((answer) => {
    if (performance.now() < deadline) return answer;
    request.abort();
    return fault("timeout");
  });
  try {
    return await Promise.race([stopped, sent]);
  } finally {
    clearTimeout(timer);
    if (onCancel !== undefined) signal?.removeEventListener("abort", onCancel);
  }
}

/** Never rejects, so a failure after the budget cannot become an unhandled rejection. */
async function send(
  transport: BridgeTransport, path: string, query: BridgeQuery, signal: AbortSignal,
): Promise<BridgeAnswer> {
  try {
    const reply: unknown = await transport.get(path, query, signal);
    const status = ownValue(reply, "status");
    if (typeof status !== "number" || !Number.isInteger(status) || status < 100 || status > 599) {
      return fault("transport-failed");
    }
    const body = ownValue(reply, "body");
    if (typeof body !== "string") return fault("transport-failed");
    return { ok: true, reply: Object.freeze({ status, body }) };
  } catch {
    // The error can name the host or quote the provider, so it stops here.
    return fault("transport-failed");
  }
}

function fault(reason: BridgeAskFault): BridgeAnswer {
  return { ok: false, reason };
}

/** Marks a number from parseReply(). No JSON text can write a symbol, so no provider can fake one. */
const NUMBER_TEXT = Symbol("JSON number");

/**
 * The reply's JSON, or undefined when the text is not JSON.
 * Each number keeps the text the provider wrote, for readNumberText(). JavaScript numbers round:
 * 0.99999999999999999 would become 1, and 1e-400 would become 0.
 */
export function parseReply(text: unknown): unknown {
  if (typeof text !== "string") return undefined;
  const keepText = (_name: string, value: unknown, context?: { readonly source?: string }): unknown =>
    typeof value === "number" ? { [NUMBER_TEXT]: context?.source } : value;
  try {
    return JSON.parse(text, keepText);
  } catch {
    return undefined;
  }
}

/** The text of an own JSON number. Null for anything else, also for a string of digits. */
export function readNumberText(source: unknown, name: string): string | null {
  const text = ownValue(ownValue(source, name), NUMBER_TEXT);
  return typeof text === "string" ? text : null;
}

const NUMBER_PARTS = /^-?([0-9]+)(?:\.([0-9]+))?(?:[eE]([+-]?[0-9]+))?$/;

/**
 * The integer an own JSON number stands for. Its spelling does not matter: 300, 300.0 and 3e2 are
 * the same number.
 * Null for anything else, also when only rounding makes it whole, and beyond 2^53 - 1.
 */
export function readInteger(source: unknown, name: string): number | null {
  const text = readNumberText(source, name);
  const parts = text === null ? null : NUMBER_PARTS.exec(text);
  if (parts === null) return null;
  const value = Number(text);
  if (!Number.isSafeInteger(value)) return null;
  // Number() may have rounded. The text is whole when only zeros follow its decimal point.
  const [, whole = "", fraction = "", exponent = "0"] = parts;
  const point = Math.max(0, whole.length + Number(exponent));
  if (/[1-9]/.test((whole + fraction).slice(point))) return null;
  return value === 0 ? 0 : value; // Never -0.
}

/** Inspect once. An own undefined value stays distinct from a missing optional field. */
function readOwn(source: unknown, name: PropertyKey, missing: null | undefined): unknown {
  if (typeof source !== "object" || source === null) return missing;
  const descriptor = Object.getOwnPropertyDescriptor(source, name);
  if (descriptor === undefined) return missing;
  if (Object.hasOwn(descriptor, "value")) return descriptor.value;
  const get = descriptor.get;
  return get === undefined ? undefined : Reflect.apply(get, source, []);
}

/** An own property's value. Undefined when it is missing, or when the source is not an object. */
export function ownValue(source: unknown, name: PropertyKey): unknown {
  return readOwn(source, name, undefined);
}

/** True when the provider did not report the field: it is missing or null. */
export function isAbsent(source: unknown, name: string): boolean {
  return readOwn(source, name, null) === null;
}

/** Decimal digits without sign, spaces or leading zeros. 78 digits hold every u256. */
const BASE_UNITS = /^(?:0|[1-9][0-9]{0,77})$/;

/** A base-unit string as a bigint. Null means not reported, which is never the same as 0. */
export function readBaseUnits(source: unknown, name: string): bigint | null | "malformed" {
  const value = readOwn(source, name, null);
  if (value === null) return null;
  return typeof value === "string" && BASE_UNITS.test(value) ? BigInt(value) : "malformed";
}

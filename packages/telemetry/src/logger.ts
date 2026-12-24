import { AsyncLocalStorage } from "node:async_hooks";
import { createHmac, randomBytes } from "node:crypto";
import { isProxy } from "node:util/types";
import { writeSync } from "node:fs";
import { detectSecret } from "@bark/support";
import { PIPELINE_STAGES, VENUES, STORES, routeLabel, UNMATCHED } from "./observability.js";

export type LogLevel = "debug" | "info" | "warn" | "error";
export interface Logger {
  log(level: LogLevel, event: string, fields?: Record<string, unknown>): void;
}
export interface LoggerOptions {
  /** Receives one already-redacted JSON record, without a trailing newline. */
  sink?: (line: string) => unknown;
  /** Host-supplied deployment salt; defaults to BARK_LOG_WALLET_SALT. */
  salt?: string;
  /** Unix milliseconds. */
  now?: () => number;
}

const requestContext = new AsyncLocalStorage<string>();
const isRequestId = (value: unknown): value is string =>
  typeof value === "string" && /^req-[0-9a-f]{24}$/.test(value);
export function newRequestId(): string {
  return "req-" + randomBytes(12).toString("hex");
}
export function currentRequestId(): string | null {
  return requestContext.getStore() ?? null;
}
/** For internally generated IDs only; adapters must not adopt untrusted inbound headers.
 * Async resources created within fn inherit the same id. */
export function withRequestId<T>(requestId: string, fn: () => T): T {
  return requestContext.run(isRequestId(requestId) ? requestId : newRequestId(), fn);
}

const REDACTED = "[REDACTED]";
const COMPONENTS = ["server", "projection", "pipeline-store", "event-store", "label-store", "indexer", "runner", "scheduler", "telemetry"] as const;
const EVENTS = [
  "request.start", "request.end",
  "pipeline.start", "pipeline.stage", "pipeline.quarantine", "pipeline.checkpoint", "pipeline.end", "pipeline.failure",
  "store.write_failed", "store.poisoned", "store.recovered", "store.read_failed",
] as const;
const LEVELS = ["debug", "info", "warn", "error"] as const;
const ERROR_CODES = [
  "bad_request", "unauthorized", "not_found", "rate_limited", "invalid_cursor", "upstream_unavailable", "not_implemented",
  "mode-mismatch", "identity-mismatch", "secret-fields-forbidden", "frontier-pending", "idempotency-conflict", "reconciliation-required",
  "internal", "aborted", "disabled", "unknown",
] as const;
const OPERATIONS = ["append", "recover", "history_gaps", "decode_failures", "pending_batch", "clear_pending", "history_status", "load", "save"] as const;
const methods = ["GET", "POST", "<other>"] as const;
const outcomes = ["finished", "aborted"] as const;
const numericFields = new Set([
  "status", "durationMs", "count", "checkpointCount", "malformedRows", "conflicts", "rejectedRows",
]);
const nestedFields = new Set(["details", "metadata", "context", "counts", "fields"]);
const sensitiveKey = /key|secret|seed|mnemonic|passw|passcode|passphrase|credential|auth|token|cookie|header|url|uri|path|webhook|body|message|payload|signature|transaction|userid|accountid|email|address/i;
const walletFields = new Set(["wallet", "walletaddress", "walletassociation"]);
const addressShape = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const normalizedKey = (key: string) => key.normalize("NFKC").toLowerCase().replace(/[^a-z0-9]/g, "");

function allowedString(value: unknown, vocabulary: readonly string[]): string {
  return typeof value === "string" && value.length <= 256 && !detectSecret(value) && vocabulary.includes(value) ? value : REDACTED;
}
function hashWallet(value: unknown, salt: string | undefined): string {
  // Hash only address-shaped values in an explicitly designated wallet field.
  // Other values might be credentials. No stable association without deployment salt.
  if (typeof value !== "string" || !addressShape.test(value) || !salt || salt.trim().length < 32) return REDACTED;
  return "wallet:" + createHmac("sha256", salt).update("bark-log-wallet-v1\0").update(value).digest("hex");
}
function cleanField(key: string, value: unknown, salt: string | undefined, depth: number, ancestors: Set<object>): [string, unknown] | null {
  if (key.length > 128) return null;
  const normalized = normalizedKey(key);
  if (walletFields.has(normalized)) return ["walletAssociation", hashWallet(value, salt)];
  if (key === "route") {
    // A literal registered route, never an arbitrary path, query or credential URL.
    const route = routeLabel(value);
    return [key, typeof value === "string" && route === value && !detectSecret(value) ? route : UNMATCHED];
  }
  if (key === "method") return [key, allowedString(value, methods)];
  if (key === "errorCode") return [key, value === null ? null : allowedString(value, ERROR_CODES)];
  if (key === "outcome") return [key, allowedString(value, outcomes)];
  if (key === "stage") return [key, allowedString(value, PIPELINE_STAGES)];
  if (key === "venue") return [key, allowedString(value, [...VENUES, "all", "unknown"])];
  if (key === "store") return [key, allowedString(value, STORES)];
  if (key === "operation") return [key, allowedString(value, OPERATIONS)];
  if (key === "status") return [key, value === null ? null : typeof value === "number" && Number.isInteger(value) && value >= 100 && value <= 599 ? value : REDACTED];
  if (numericFields.has(key)) return [key, typeof value === "number" && value >= 0 && (key === "durationMs" ? Number.isFinite(value) : Number.isSafeInteger(value)) ? value : REDACTED];
  if (key === "synthetic") return [key, value === true ? true : REDACTED];
  // Do not echo arbitrary property names: a malicious or accidental dynamic key can be
  // a credential as easily as a value. Unknown values are omitted regardless of detector.
  if (sensitiveKey.test(normalized)) return ["sensitive", REDACTED];
  if (nestedFields.has(key)) return [key, cleanFields(value, salt, depth + 1, ancestors)];
  return null;
}

/** Copy a small plain-data projection; never evaluate accessors, proxies, toJSON,
 * exception objects, or user-controlled prototype/iterator methods. Unknown data
 * is omitted, not presumed safe by a negative secret detection result. */
function cleanFields(value: unknown, salt: string | undefined, depth = 0, ancestors = new Set<object>()): unknown {
  if (value === undefined) return {};
  if (depth >= 4 || value === null || typeof value !== "object" || isProxy(value) || ancestors.has(value)) return REDACTED;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return REDACTED;
  const output: Record<string, unknown> = Object.create(null);
  ancestors.add(value);
  try {
    let omitted = 0;
    const keys = Reflect.ownKeys(value);
    for (const key of keys.slice(0, 48)) {
      if (typeof key !== "string" || key.length > 128 || detectSecret(key)) { omitted++; continue; }
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor?.enumerable || !("value" in descriptor)) { omitted++; continue; }
      const cleaned = cleanField(key, descriptor.value, salt, depth, ancestors);
      if (cleaned === null) { omitted++; continue; }
      output[cleaned[0]] = cleaned[1];
    }
    omitted += Math.max(0, keys.length - 48);
    if (omitted > 0) output.omitted = omitted;
    return output;
  } finally {
    ancestors.delete(value);
  }
}

function defaultSink(line: string): number {
  // A closed or unavailable fd throws synchronously into the logger guard.
  return writeSync(2, line + "\n");
}

/** Redaction is mandatory before any sink. Dropping an unrepresentable record or
 * a failed sink is preferable to leaking its hostile input or affecting the caller. */
export function createLogger(component: string, options: LoggerOptions = {}): Logger {
  const name = allowedString(component, COMPONENTS);
  let sink: (line: string) => unknown = writeRecord;
  let salt: string | undefined;
  let now = Date.now;
  try {
    if (typeof options.sink === "function") sink = options.sink;
    const configuredSalt = options.salt ?? process.env.BARK_LOG_WALLET_SALT;
    if (typeof configuredSalt === "string") salt = configuredSalt;
    if (typeof options.now === "function") now = options.now;
  } catch { /* A malformed diagnostic configuration is not authoritative. */ }
  return {
    log(level, event, fields) {
      try {
        let time: string | null = null;
        try {
          const at = now();
          if (Number.isFinite(at) && Math.abs(at) <= 8.64e15) time = new Date(at).toISOString();
        } catch { /* Unknown time is not epoch zero. */ }
        const record = {
          level: allowedString(level, LEVELS),
          time,
          component: name,
          requestId: currentRequestId(),
          event: allowedString(event, EVENTS),
          fields: cleanFields(fields, salt),
        };
        // Sink failures (including a thenable rejection) never affect the business operation.
        void Promise.resolve(sink(JSON.stringify(record))).catch(() => undefined);
      } catch { /* Never fall back to raw logging. */ }
    },
  };
}

/** True while fd 2 ends in part of a record. All loggers share it, as they share the fd. */
let torn = false;
/** Writes one record to fd 2, continuing after a short write.
 * A write that throws or accepts nothing ends the record, without a wait or a retry.
 * The rest of that record is lost, and the next record first writes the missing newline.
 * Slicing by the byte count is exact because a record is ASCII, one byte per character.
 * Every key is a literal in this file. Every value is a number, true, null, an ISO time,
 * a request id, a hex digest, a registered route, a marker or a closed-vocabulary word. */
function writeRecord(line: string): void {
  if (torn) {
    if (!(defaultSink("") >= 1)) return;
    torn = false;
  }
  let rest = line + "\n";
  while (rest !== "") {
    // defaultSink puts back the newline that is cut here.
    const written = defaultSink(rest.slice(0, -1));
    // Negated so that a count of NaN or undefined ends the loop too.
    if (!(written >= 1)) return;
    rest = rest.slice(written);
    torn = rest !== "";
  }
}

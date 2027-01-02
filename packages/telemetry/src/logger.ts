import { AsyncLocalStorage } from "node:async_hooks";
import { createHmac, randomBytes } from "node:crypto";
import { writeSync } from "node:fs";
import { REDACTED, allowedWord, redactLogFields } from "./gate-log-redaction.js";

export type LogLevel = "debug" | "info" | "warn" | "error";
export interface Logger {
  /** `fields` may hold raw errors, request metadata, endpoint URLs and transactions. Only the facts that
   * `redactLogFields` keeps are written. */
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

const COMPONENTS = ["server", "projection", "pipeline-store", "event-store", "label-store", "indexer", "runner", "scheduler", "telemetry"] as const;
const EVENTS = [
  "request.start", "request.end",
  "pipeline.start", "pipeline.stage", "pipeline.quarantine", "pipeline.checkpoint", "pipeline.end", "pipeline.failure",
  "store.write_failed", "store.poisoned", "store.recovered", "store.read_failed",
] as const;
const LEVELS = ["debug", "info", "warn", "error"] as const;
const addressShape = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

function hashWallet(value: unknown, salt: string | undefined): string {
  // Hash only address-shaped values in an explicitly designated wallet field.
  // Other values might be credentials. No stable association without deployment salt.
  if (typeof value !== "string" || !addressShape.test(value) || !salt || salt.trim().length < 32) return REDACTED;
  return "wallet:" + createHmac("sha256", salt).update("bark-log-wallet-v1\0").update(value).digest("hex");
}

function defaultSink(line: string): number {
  // A closed or unavailable fd throws synchronously into the logger guard.
  return writeSync(2, line + "\n");
}

/** Redaction is mandatory before any sink. Dropping an unrepresentable record or
 * a failed sink is preferable to leaking its hostile input or affecting the caller. */
export function createLogger(component: string, options: LoggerOptions = {}): Logger {
  const name = allowedWord(component, COMPONENTS);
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
          level: allowedWord(level, LEVELS),
          time,
          component: name,
          requestId: currentRequestId(),
          event: allowedWord(event, EVENTS),
          fields: redactLogFields(fields, value => hashWallet(value, salt)),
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
 * Every key is a literal in this file or in gate-log-redaction.ts. Every value is a number, true, null,
 * an ISO time, a request id, a hex digest, a registered route, a marker, a closed-vocabulary word or the
 * origin of a parsed URL, whose host the parser has converted to ASCII. */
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

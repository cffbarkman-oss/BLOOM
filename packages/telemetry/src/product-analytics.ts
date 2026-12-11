import { createHmac } from "node:crypto";
import { validateProductAnalyticsInput, validateProductAnalyticsRecord } from "./product-events.js";
import type { ProductAnalyticsSink } from "./product-sinks.js";

const subjectPattern = /^synthetic-user:[0-9a-f]{32}$/u;
function isSubject(value: unknown): value is string {
  return typeof value === "string" && value.length === 47 && subjectPattern.test(value);
}

/** Trusted host port. Subject references are resolved outside the event payload;
 * only an explicit, current true permits collection. */
export interface ProductAnalyticsConsentSource {
  isAllowed(subject: string): boolean | undefined;
}

/** Local reference flags, not an identity service or a legal consent ledger.
 * Missing, revoked and invalid subjects are off. Restart starts with no grants. */
export class InMemoryProductAnalyticsConsent implements ProductAnalyticsConsentSource {
  readonly #grants = new Set<string>();

  setConsent(subject: string, allowed: boolean): void {
    if (!isSubject(subject) || typeof allowed !== "boolean") throw new Error("invalid analytics consent");
    if (allowed) this.#grants.add(subject);
    else this.#grants.delete(subject);
  }

  isAllowed(subject: string): boolean {
    return isSubject(subject) && this.#grants.has(subject);
  }
}

export interface ProductAnalyticsOptions {
  /** Set only by the trusted offline host, never by a request body. */
  readonly synthetic: true;
  readonly consent: ProductAnalyticsConsentSource;
  readonly sink: ProductAnalyticsSink;
  /** Trusted clock in Unix milliseconds; defaults to Date.now. */
  readonly now?: () => number;
}

export type ProductAnalyticsIngestionResult =
  | "accepted"
  | "disabled"
  | "no-consent"
  | "invalid-event"
  | "unavailable";

function hashWallet(address: string): string | null {
  // Read the current host environment for each event. Never cache the salt,
  // fall back to an old one, or reuse the operational log hash domain.
  const salt = process.env.BARK_PRODUCT_ANALYTICS_WALLET_SALT;
  if (!salt || salt.trim() !== salt || salt.length < 32 || salt.length > 1024) return null;
  return "wallet:v1:" + createHmac("sha256", salt)
    .update("bark-product-analytics-wallet-v1\0").update(address).digest("hex");
}

function hourAt(now: number): string | null {
  if (!Number.isSafeInteger(now) || Math.abs(now) > 8.64e15) return null;
  return new Date(Math.floor(now / 3_600_000) * 3_600_000).toISOString();
}

/**
 * Synchronous, local synthetic ingestion. No public route, SDK, automatic
 * instrumentation or authority to resolve identity. The caller must bind
 * the subject/current consent independently of the untrusted event.
 *
 * TODO(frontier: F14) Q05: approve the analytics purpose, notice, identity
 * binding, revocation, retention/erasure, access and salt lifecycle before
 * real collection. There is deliberately no real-data enablement switch.
 */
export class ProductAnalyticsPipeline {
  readonly #synthetic: boolean;
  readonly #consent: ProductAnalyticsConsentSource;
  readonly #sink: ProductAnalyticsSink;
  readonly #now: () => number;

  constructor(options: ProductAnalyticsOptions) {
    this.#synthetic = options.synthetic === true;
    this.#consent = options.consent;
    this.#sink = options.sink;
    this.#now = options.now ?? Date.now;
  }

  ingest(subject: string, input: unknown): ProductAnalyticsIngestionResult {
    if (!this.#synthetic || process.env.BARK_ENV === "production") return "disabled";
    // Treat missing/unknown/unavailable consent as no grant, never as opt-in.
    if (!isSubject(subject)) return "no-consent";
    try {
      if (this.#consent.isAllowed(subject) !== true) return "no-consent";
    } catch {
      return "no-consent";
    }

    const event = validateProductAnalyticsInput(input);
    if (!event) return "invalid-event";
    try {
      const { walletAddress, ...details } = event;
      const hour = hourAt(this.#now());
      if (hour === null) return "unavailable";
      const walletHash = walletAddress === undefined ? undefined : hashWallet(walletAddress);
      if (walletHash === null) return "unavailable";
      const record = validateProductAnalyticsRecord({
        schemaVersion: 1, hour, ...details,
        ...(walletHash === undefined ? {} : { walletHash }),
      });
      if (!record) return "unavailable";
      // Check current consent again immediately before the synchronous sink.
      if (this.#consent.isAllowed(subject) !== true) return "no-consent";
      const result: unknown = this.#sink.append(record);
      if (result !== true) {
        // A misconfigured asynchronous sink cannot be acknowledged. Contain
        // a rejection, and never retry/fall back to raw event logging.
        void Promise.resolve(result).catch(() => undefined);
        return "unavailable";
      }
      return "accepted";
    } catch {
      return "unavailable";
    }
  }
}

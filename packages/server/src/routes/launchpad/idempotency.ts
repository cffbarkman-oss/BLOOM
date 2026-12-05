import { createHash } from "node:crypto";
import type { AccountReference } from "@bark/project";

export interface StoredResponse {
  readonly status: number;
  readonly body: unknown;
  /** Optional local retry time for a recorded social budget denial. */
  readonly retryAt?: number;
}

export type Reservation =
  | { readonly state: "started" }
  | { readonly state: "conflict" }
  | { readonly state: "pending" }
  | { readonly state: "completed"; readonly response: StoredResponse };

/** TODO(Q08): production atomic reservation + durable result storage, no retry on uncertain outcome.
 * begin must reserve atomically, including across concurrent callers. A pending key is never
 * removed or re-executed by the HTTP layer. Store only the allowlisted HTTP result,
 * not raw request bodies, credentials or underlying domain/provider records. */
export interface IdempotencyStore {
  begin(key: string, fingerprint: string): Reservation;
  complete(key: string, fingerprint: string, response: StoredResponse): void;
}

interface Entry {
  fingerprint: string;
  response?: StoredResponse;
}

/** For local/simulation use only. No restart, multi-process or money-effect guarantee.
 * There is purposely no expiry, reset, or retry operation. */
export class InMemoryIdempotencyStore implements IdempotencyStore {
  private readonly entries = new Map<string, Entry>();

  begin(key: string, fingerprint: string): Reservation {
    const previous = this.entries.get(key);
    if (previous === undefined) {
      this.entries.set(key, { fingerprint });
      return { state: "started" };
    }
    if (previous.response === undefined) return { state: "pending" };
    if (previous.fingerprint !== fingerprint) return { state: "conflict" };
    return { state: "completed", response: structuredClone(previous.response) };
  }

  complete(key: string, fingerprint: string, response: StoredResponse): void {
    const entry = this.entries.get(key);
    if (!entry || entry.fingerprint !== fingerprint || entry.response !== undefined)
      throw new Error("idempotency completion without matching reservation");
    entry.response = structuredClone(response);
  }
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (typeof value === "object" && value !== null)
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
      .map(([key, child]) => [key, canonical(child)]));
  return value;
}

export function fingerprint(path: string, projectId: string | undefined, body: unknown): string {
  return createHash("sha256").update(JSON.stringify([path, projectId ?? null, canonical(body)])).digest("hex");
}

/** The key is shared by all mutation routes in one account/mode/event; crossing endpoints conflicts. */
export function namespace(account: AccountReference, key: string): string {
  return createHash("sha256").update(JSON.stringify([account.mode, account.id, account.mode === "event" ? account.eventId : null, key])).digest("hex");
}

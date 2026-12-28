import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { requireReconCompliance } from "@bark/compliance";
import type { MarketAlertFire } from "@bark/alerts";
import { NotificationEngine } from "@bark/notify";
import { WEBHOOK_SCOPES, type DeliveryLog, type SubscriptionInput, type WebhookEvent, type WebhookScope, type WebhookSubscription } from "./types.js";
import { signWebhook, validWebhookTime } from "./signatures.js";
import { createWebhookTransport, validateWebhookUrl, type WebhookTransport } from "./transport.js";

export class WebhookInputError extends Error {
  constructor() { super("Invalid webhook input or capacity unavailable"); this.name = "WebhookInputError"; }
}

const validId = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9:._-]{0,199}$/.test(value);
const validScope = (value: unknown): value is WebhookScope => WEBHOOK_SCOPES.includes(value as WebhookScope);
const hash = (value: string): Buffer => createHash("sha256").update(value, "utf8").digest();
function need(value: unknown): asserts value { if (!value) throw new WebhookInputError(); }
function bounded(value: number, min: number, max: number): number {
  need(Number.isSafeInteger(value) && value >= min && value <= max);
  return value;
}
function clone(subscription: WebhookSubscription): WebhookSubscription {
  return { ...subscription, scopes: [...subscription.scopes] };
}

export interface WebhookServiceOptions {
  readonly synthetic: true;
  /** Explicit host-only loopback simulation permission, never an HTTP input. */
  readonly syntheticLocal?: boolean;
  /** Trusted synthetic current view permission, called on enqueue and attempt.
   * Missing, false, or throwing means denied. Not an HTTP input or consent policy. */
  readonly allows?: (ownerId: string, event: WebhookEvent) => boolean;
  /** Explicit S118 binding. The notification engine must have admitted the
   * same private firing to an immediate, opted-in webhook occurrence. */
  readonly marketAlerts?: NotificationEngine;
  /** Explicit host-only simulation transport. With neither this nor syntheticLocal,
   * no network transport is installed. */
  readonly transport?: WebhookTransport;
  readonly maxAttempts?: number;
  readonly baseDelaySeconds?: number;
  readonly maxDelaySeconds?: number;
  /** Shared by all owners, default 100. Each owner is also limited to MAX_SUBSCRIPTIONS_PER_OWNER. */
  readonly maxSubscriptions?: number;
  readonly maxDeliveries?: number;
  readonly maxBatch?: number;
  /** Deterministic test clock jitter input in [0,1); default uses Math.random. */
  readonly random?: () => number;
}
interface SubscriptionRow {
  readonly ownerId: string;
  readonly subscription: WebhookSubscription;
  readonly secretHash: Buffer;
  readonly version: number;
}
interface DeliveryRow {
  readonly id: string;
  readonly subscriptionId: string;
  readonly version: number;
  readonly event: WebhookEvent;
  readonly body: string;
  readonly logs: DeliveryLog[];
  attempts: number;
  due: number | null;
}

/** Bounded, in-memory synthetic reference. No production sender, persistent
 * secret store, scheduler, durable lease, or multi-process claim. In particular,
 * restart loses all records (including dedupe state).
 * TODO(frontier: F14) Q05/Q08: approved audience, delivery, retention, replay
 * and durable storage policy and independent qualification before any release. */
export class WebhookService {
  readonly #subscriptions = new Map<string, SubscriptionRow>();
  readonly #deliveries = new Map<string, DeliveryRow>();
  // An ephemeral per-instance derivation key is held only in private process
  // memory. Subscription rows store ONLY a non-reversible digest of their
  // shown-once signing secret. Digest alone cannot produce a signature.
  readonly #derivationKey: Buffer;
  readonly #syntheticLocal: boolean;
  readonly #allows: WebhookServiceOptions["allows"];
  readonly #marketAlerts: NotificationEngine | undefined;
  readonly #transport: WebhookTransport | undefined;
  readonly #random: () => number;
  readonly #maxAttempts: number;
  readonly #baseDelay: number;
  readonly #maxDelay: number;
  readonly #maxSubscriptions: number;
  readonly #maxDeliveries: number;
  readonly #maxBatch: number;
  #lastTime = 0;
  #running = false;
  #checkingPermission = false;
  #activeSubscription: string | undefined;

  constructor(options: WebhookServiceOptions) {
    requireReconCompliance("publication");
    need(options?.synthetic === true && (options.syntheticLocal === undefined || typeof options.syntheticLocal === "boolean"));
    need(options.transport === undefined || typeof options.transport === "function");
    need(options.allows === undefined || typeof options.allows === "function");
    need(options.random === undefined || typeof options.random === "function");
    need(options.marketAlerts === undefined || options.marketAlerts instanceof NotificationEngine);
    this.#maxAttempts = bounded(options.maxAttempts ?? 5, 1, 10);
    this.#baseDelay = bounded(options.baseDelaySeconds ?? 10, 2, 3600);
    this.#maxDelay = bounded(options.maxDelaySeconds ?? 300, this.#baseDelay, 86400);
    this.#maxSubscriptions = bounded(options.maxSubscriptions ?? 100, 1, 1000);
    this.#maxDeliveries = bounded(options.maxDeliveries ?? 1000, 1, 10000);
    this.#maxBatch = bounded(options.maxBatch ?? 100, 1, 1000);
    this.#syntheticLocal = options.syntheticLocal === true;
    this.#allows = options.allows;
    this.#marketAlerts = options.marketAlerts;
    this.#transport = options.transport ?? (this.#syntheticLocal ? createWebhookTransport({ syntheticLocal: true }) : undefined);
    this.#random = options.random ?? Math.random;
    this.#derivationKey = randomBytes(32);
  }

  #secret(id: string): string {
    return createHmac("sha256", this.#derivationKey).update("bark-webhook-v1:").update(id).digest("base64url");
  }
  #owner(ownerId: string): void { requireReconCompliance("publication"); need(validId(ownerId)); }
  #find(ownerId: string, id: string): SubscriptionRow | undefined {
    this.#owner(ownerId); need(validId(id));
    const row = this.#subscriptions.get(id);
    return row?.ownerId === ownerId ? row : undefined;
  }
  #input(input: SubscriptionInput): SubscriptionInput {
    need(input && typeof input.url === "string" && input.url.length <= 2048 && Array.isArray(input.scopes));
    const scopes = Array.from(input.scopes);
    need(scopes.length > 0 && scopes.length <= WEBHOOK_SCOPES.length && scopes.every(validScope) && new Set(scopes).size === scopes.length);
    try {
      const url = validateWebhookUrl(input.url, this.#syntheticLocal);
      return { url: url.href, scopes };
    } catch { throw new WebhookInputError(); }
  }
  create(ownerId: string, input: SubscriptionInput): { subscription: WebhookSubscription; secret: string } {
    this.#owner(ownerId);
    need(!this.#checkingPermission);
    const normalized = this.#input(input);
    need(this.#subscriptions.size < this.#maxSubscriptions);
    // The shared limit alone would let one owner take every place.
    let owned = 0;
    for (const row of this.#subscriptions.values()) if (row.ownerId === ownerId) owned++;
    need(owned < Math.min(this.#maxSubscriptions, MAX_SUBSCRIPTIONS_PER_OWNER));
    const id = randomUUID();
    need(!this.#subscriptions.has(id));
    const secret = this.#secret(id);
    const subscription: WebhookSubscription = { synthetic: true, id, ...normalized };
    this.#subscriptions.set(id, { ownerId, subscription, secretHash: hash(secret), version: 0 });
    return { subscription: clone(subscription), secret };
  }
  list(ownerId: string): WebhookSubscription[] {
    this.#owner(ownerId);
    return [...this.#subscriptions.values()].filter(row => row.ownerId === ownerId).map(row => clone(row.subscription));
  }
  get(ownerId: string, id: string): WebhookSubscription | null {
    const row = this.#find(ownerId, id);
    return row === undefined ? null : clone(row.subscription);
  }
  update(ownerId: string, id: string, input: SubscriptionInput): WebhookSubscription | null {
    const row = this.#find(ownerId, id);
    if (row === undefined) return null;
    need(!this.#checkingPermission && this.#activeSubscription !== id && row.version < Number.MAX_SAFE_INTEGER);
    const subscription: WebhookSubscription = { synthetic: true, id, ...this.#input(input) };
    // Old queues cannot silently deliver to a new URL or after revocation.
    this.#subscriptions.set(id, { ...row, subscription, version: row.version + 1 });
    return clone(subscription);
  }
  delete(ownerId: string, id: string): boolean {
    const row = this.#find(ownerId, id);
    if (row === undefined) return false;
    need(!this.#checkingPermission && this.#activeSubscription !== id);
    for (const [key, delivery] of this.#deliveries) if (delivery.subscriptionId === id) this.#deliveries.delete(key);
    return this.#subscriptions.delete(id);
  }
  logs(ownerId: string, id: string): DeliveryLog[] | null {
    if (this.#find(ownerId, id) === undefined) return null;
    if (!this.#checkingPermission) this.#pruneMarketDeliveries();
    return [...this.#deliveries.values()].filter(delivery => delivery.subscriptionId === id &&
      (delivery.event.marketAlert !== true || this.#marketCurrent(ownerId, delivery.event) !== null))
      .flatMap(delivery => delivery.logs.map(log => ({ ...log }))).sort((a, b) => a.at - b.at);
  }
  #time(now: number): void {
    need(validWebhookTime(now) && now >= this.#lastTime && now <= Number.MAX_SAFE_INTEGER - this.#maxDelay);
    this.#lastTime = now;
  }
  #marketCurrent(ownerId: string, event: WebhookEvent): MarketAlertFire | null {
    return this.#marketAlerts?.marketAlertOccurrence(ownerId, event.subjectId, event.observedAt, event.id) ?? null;
  }
  // Removed/replaced/tombstoned rules and evicted occurrences cannot ever
  // reappear under their original IDs. Discard their queued copy and history.
  // An already in-flight effect cannot be undone.
  #pruneMarketDeliveries(): void {
    for (const [id, delivery] of this.#deliveries) {
      if (delivery.event.marketAlert === true && this.#activeSubscription !== delivery.subscriptionId &&
          !this.#marketCurrent(delivery.event.recipientIds[0]!, delivery.event)) this.#deliveries.delete(id);
    }
  }
  #marketEligible(ownerId: string, event: WebhookEvent, now: number): MarketAlertFire | null {
    return this.#marketAlerts?.marketWebhookOccurrence(ownerId, event.subjectId, event.observedAt, event.id, now) ?? null;
  }
  #permitted(ownerId: string, event: WebhookEvent, now: number): boolean {
    if (this.#checkingPermission) return false;
    this.#checkingPermission = true;
    try {
      return event.recipientIds.includes(ownerId) && this.#allows?.(ownerId, event) === true &&
        (event.marketAlert !== true || this.#marketEligible(ownerId, event, now) !== null);
    } catch { return false; }
    finally { this.#checkingPermission = false; }
  }
  /** Host adapter for the actual S118 firing. No externally provided audience,
   * source URL, copy or financial data is used to build the envelope. */
  enqueueMarketAlert(fire: MarketAlertFire, now: number): number {
    requireReconCompliance("publication");
    if (fire?.synthetic !== true) return 0;
    const current = this.#marketAlerts?.marketAlertOccurrence(fire.ownerId, fire.ruleId, fire.observedAt, fire.eventId);
    if (!current || current.watchlistId !== fire.watchlistId || current.sourceHref !== fire.sourceHref ||
      current.message !== fire.message) return 0;
    return this.enqueue({ synthetic: true, id: current.eventId, kind: "alert.fired", subjectId: current.ruleId,
      observedAt: current.observedAt, recipientIds: [current.ownerId], marketAlert: true }, now);
  }
  /** Trusted host only. Copy a minimal closed payload; never carry an arbitrary
   * source object or a recipient list in the wire body.
   *
   * Fan-out is atomic per owner, not across owners. Every owner with a subscription has an equal share of
   * `maxDeliveries` (rounded down, at least one). An owner's new rows are queued only if they all fit its share
   * together with its pending ones, so one failing endpoint cannot use up the queue of the other owners.
   * - An owner without room gets this occurrence as finished rows: `logs()` shows a dead-letter with attempt 0.
   *   While retained, such a row deduplicates a repeated `enqueue` like any finished one, so it is not queued again.
   * - The whole call throws and queues or records nothing if no owner has room, if the admitted rows exceed
   *   `maxDeliveries`, or if an occurrence identity conflicts with a retained one.
   * - Rows queued before other owners subscribed stay queued until they finish, even above the new share.
   * - An owner with more matching subscriptions than its share never has room, even with nothing pending.
   *
   * Returns the number of rows queued for sending. Dead-lettered rows are not in it. */
  enqueue(event: WebhookEvent, now: number): number {
    requireReconCompliance("publication");
    need(!this.#checkingPermission);
    need(event?.synthetic === true && validId(event.id) && validScope(event.kind) && validId(event.subjectId) &&
      validWebhookTime(event.observedAt) && event.observedAt <= now && Array.isArray(event.recipientIds) &&
      event.recipientIds.length > 0 && event.recipientIds.length <= 1000 && Array.from(event.recipientIds).every(validId));
    // Keep the S118 occurrence namespace disjoint from legacy source events.
    const marked = event.marketAlert === true;
    need((event.marketAlert === undefined || marked) && marked === event.id.startsWith("market-alert:"));
    if (marked) need(event.kind === "alert.fired" && /^market-alert:[0-9a-f]{64}$/.test(event.id) && event.recipientIds.length === 1);
    this.#time(now);
    this.#pruneMarketDeliveries(); this.#evictFinished(now);
    const pending: DeliveryRow[] = [];
    for (const row of this.#subscriptions.values()) {
      const { subscription, ownerId, version } = row;
      if (!subscription.scopes.includes(event.kind) || !event.recipientIds.includes(ownerId)) continue;
      const scoped: WebhookEvent = Object.freeze({ synthetic: true, id: event.id, kind: event.kind, subjectId: event.subjectId,
        observedAt: event.observedAt, recipientIds: Object.freeze([ownerId]), ...(marked ? { marketAlert: true as const } : {}) });
      const id = hash(JSON.stringify([subscription.id, scoped.id])).toString("hex");
      const market = marked ? this.#marketCurrent(ownerId, scoped) : null;
      if (marked && !market) continue;
      const body = JSON.stringify({ synthetic: true, deliveryId: id, eventId: scoped.id, kind: scoped.kind,
        subjectId: scoped.subjectId, observedAt: scoped.observedAt,
        ...(market ? { message: market.message, sourceHref: market.sourceHref } : {}) });
      const previous = this.#deliveries.get(id);
      if (previous !== undefined) { need(previous.body === body); continue; }
      const allowed = this.#permitted(ownerId, scoped, now);
      requireReconCompliance("publication");
      if (!allowed) continue;
      pending.push({ id, subscriptionId: subscription.id, version, event: scoped, body, logs: [], attempts: 0, due: now });
    }
    // Per owner: rows already pending plus the new ones. No prototype, because "constructor" is a valid owner ID.
    const load: Record<string, number> = Object.create(null);
    const ownerOf = (delivery: DeliveryRow): string => delivery.event.recipientIds[0]!;
    let owners = 0;
    for (const { ownerId } of this.#subscriptions.values()) if (load[ownerId] === undefined) { load[ownerId] = 0; owners++; }
    for (const delivery of this.#deliveries.values()) if (delivery.due !== null) load[ownerOf(delivery)]++;
    for (const delivery of pending) load[ownerOf(delivery)]++;
    const share = Math.max(1, Math.floor(this.#maxDeliveries / owners));
    const hasRoom = (delivery: DeliveryRow): boolean => load[ownerOf(delivery)] <= share;
    const admitted = pending.filter(hasRoom).length;
    // Both refusals come before the first change below.
    need(pending.length === 0 || admitted > 0);
    need(admitted + this.#pendingCount() <= this.#maxDeliveries);
    for (const delivery of pending) {
      this.#deliveries.set(delivery.id, delivery);
      // Through #finish, so that these rows keep the FINISHED_PER_SUBSCRIPTION limit too.
      if (!hasRoom(delivery)) this.#finish(delivery, now, "dead-letter");
    }
    return admitted;
  }
  #delay(attempt: number): number {
    const cap = Math.min(this.#maxDelay, this.#baseDelay * 2 ** (attempt - 1));
    const floor = Math.ceil(cap / 2);
    // Equal jitter across [ceil(cap/2), cap], never a zero interval. Invalid
    // injected randomness falls back to the full cap, not an immediate retry.
    let draw: number;
    try { draw = this.#random(); } catch { return cap; }
    return Number.isFinite(draw) && draw >= 0 && draw < 1 ? floor + Math.floor(draw * (cap - floor + 1)) : cap;
  }
  #log(delivery: DeliveryRow, at: number, outcome: DeliveryLog["outcome"], status?: number): void {
    delivery.logs.push({ synthetic: true, deliveryId: delivery.id, eventId: delivery.event.id, kind: delivery.event.kind,
      at, attempt: delivery.attempts, outcome, ...(status === undefined ? {} : { status }) });
  }
  /** One bounded worker tick at host time `now`. Returns attempted sends, not successes. In-flight effects cannot be
   * undone: host must synchronize audience changes at its boundary. No auto timers or live worker installed. Optional
   * `tick.clock` and `tick.maxPerOwner`: see #attemptTime and OWNER_ATTEMPTS_PER_TICK below. */
  async runDue(now: number, tick: { readonly clock?: () => number; readonly maxPerOwner?: number } = {}): Promise<number> {
    requireReconCompliance("publication");
    if (this.#running || this.#checkingPermission) return 0;
    this.#time(now);
    const perOwner = this.#tickBudget(tick);
    this.#pruneMarketDeliveries(); this.#evictFinished(now);
    if (!this.#transport) return 0;
    this.#running = true;
    let attempted = 0, processed = 0;
    // Attempts per owner in this tick. No prototype, because "constructor" is a valid owner ID.
    const attempts: Record<string, number> = Object.create(null);
    try {
      for (const delivery of [...this.#deliveries.values()]) { // Snapshot: queue writes during a tick wait for the next.
        if (processed >= this.#maxBatch) break;
        if (!this.#deliveries.has(delivery.id) || delivery.due === null || delivery.due > now) continue;
        requireReconCompliance("publication");
        const row = this.#subscriptions.get(delivery.subscriptionId);
        if (row !== undefined && (attempts[row.ownerId] ?? 0) >= perOwner) continue;
        processed++;
        const at = this.#attemptTime(now, tick.clock), allowed = row !== undefined && row.version === delivery.version &&
          row.subscription.scopes.includes(delivery.event.kind) && this.#permitted(row.ownerId, delivery.event, at);
        // The synchronous trusted permission callback must not enable a transport if the host profile changes meanwhile.
        requireReconCompliance("publication");
        if (!allowed) {
          this.#finish(delivery, at, "cancelled");
          continue;
        }
        const secret = this.#secret(row.subscription.id);
        if (!timingSafeEqual(hash(secret), row.secretHash)) {
          this.#finish(delivery, at, "cancelled");
          continue;
        }
        // Recheck synchronously immediately before the attempt; freeze the
        // subscription against destination/identifier mutation until it settles.
        this.#activeSubscription = delivery.subscriptionId;
        delivery.attempts++;
        attempted++;
        attempts[row.ownerId] = (attempts[row.ownerId] ?? 0) + 1;
        let status: number | undefined;
        try {
          // Signed with this attempt's own time, so a slow batch cannot age it past the receiver's replay window.
          const result = await this.#transport({ url: row.subscription.url, body: delivery.body, headers: {
            "content-type": "application/json", "idempotency-key": delivery.id,
            "x-bark-timestamp": String(at), "x-bark-signature": signWebhook(secret, delivery.body, at),
          } });
          if (Number.isInteger(result) && result >= 100 && result <= 599) status = result;
        } catch { /* A transport error is an unknown result, never success. */ }
        finally { this.#activeSubscription = undefined; }
        if (status !== undefined && status >= 200 && status < 300) {
          this.#finish(delivery, at, "delivered", status);
        } else if (delivery.attempts >= this.#maxAttempts) {
          this.#finish(delivery, at, "dead-letter", status);
        } else {
          delivery.due = at + this.#delay(delivery.attempts);
          this.#log(delivery, at, "retry", status);
        }
      }
      return attempted;
    } finally { this.#running = false; }
  }
  /** Only pending (queued or retrying, including in-flight) deliveries count against maxDeliveries. */
  #pendingCount(): number {
    let count = 0;
    for (const delivery of this.#deliveries.values()) if (delivery.due !== null) count++;
    return count;
  }
  #tickBudget(tick: { readonly clock?: () => number; readonly maxPerOwner?: number }): number {
    need(tick !== null && typeof tick === "object" && (tick.clock === undefined || typeof tick.clock === "function"));
    return bounded(tick.maxPerOwner ?? OWNER_ATTEMPTS_PER_TICK, 1, 1000);
  }
  /** Time of one attempt: it signs the request, stamps the log and anchors the retry `due`. Without `clock` this is
   * the tick's `now` (previous behaviour). With a trusted host clock (integer epoch seconds, the same source as `now`)
   * it is read once per delivery, immediately before its permission check and send. A throwing, invalid or
   * backwards reading rejects the tick before that send; the delivery stays due for the next tick. The read runs under
   * the permission guard, so a reentrant clock cannot create, update, delete, enqueue or prune behind the held row. */
  #attemptTime(now: number, clock: (() => number) | undefined): number {
    if (clock === undefined) return now;
    let at: number;
    this.#checkingPermission = true;
    try { at = clock(); } catch { throw new WebhookInputError(); }
    finally { this.#checkingPermission = false; }
    this.#time(at);
    return at;
  }
  /** Settle a delivery as delivered, dead-lettered or cancelled, then keep only the newest
   * FINISHED_PER_SUBSCRIPTION finished deliveries of its subscription (oldest finish time evicted first, and at equal
   * times the one queued first).
   * One eviction is enough: rows are queued unfinished and only this method finishes them, also those that `enqueue`
   * dead-letters. Each call leaves at most FINISHED_PER_SUBSCRIPTION per subscription. The next one therefore finds at
   * most that many others. They are counted anew each time, because `enqueue` can finish rows while a send is awaited. */
  #finish(delivery: DeliveryRow, at: number, outcome: Exclude<DeliveryLog["outcome"], "retry">, status?: number): void {
    delivery.due = null;
    this.#log(delivery, at, outcome, status);
    let others = 0, oldest: DeliveryRow | undefined;
    for (const other of this.#deliveries.values()) {
      if (other.due !== null || other === delivery || other.subscriptionId !== delivery.subscriptionId) continue;
      others++;
      // Strictly less: the walk is in queue order, so the row queued first wins a tie.
      if (oldest === undefined || finishedAt(other) < finishedAt(oldest)) oldest = other;
    }
    if (oldest !== undefined && others > FINISHED_PER_SUBSCRIPTION - 1) this.#deliveries.delete(oldest.id);
  }
  /** Drop finished deliveries whose last attempt is FINISHED_RETENTION_SECONDS or more before `now`. */
  #evictFinished(now: number): void {
    for (const [id, delivery] of this.#deliveries) {
      if (delivery.due === null && finishedAt(delivery) <= now - FINISHED_RETENTION_SECONDS) this.#deliveries.delete(id);
    }
  }
}

function finishedAt(delivery: DeliveryRow): number {
  return delivery.logs[delivery.logs.length - 1]?.at ?? 0;
}

/** Local model limits for the in-memory synthetic queue (CLAUDE-server-api-011/-012). They are not approved
 * retention periods (Q05, see the frontier TODO on WebhookService).
 *
 * Finished deliveries (delivered, dead-lettered or cancelled) no longer count against `maxDeliveries`; only
 * pending ones do. They stay readable through `logs()` and keep deduplicating a repeated `enqueue` while retained:
 * - at most FINISHED_PER_SUBSCRIPTION (100) per subscription, oldest finish time evicted first when another finishes;
 * - and for FINISHED_RETENTION_SECONDS (86,400 = one day) after their last attempt, measured with the injected
 *   `now` of `enqueue`/`runDue` (evicted at the next call, not by a timer).
 * After eviction the same event can be queued and sent again; it keeps the same `idempotency-key` (delivery ID), so
 * receivers can still deduplicate. Existing tests finish at most a handful of deliveries within 100 seconds, so their
 * observable logs and dedupe are unchanged.
 *
 * OWNER_ATTEMPTS_PER_TICK (10) is the default `runDue(now, { maxPerOwner })`: at most this many sends per owner in one
 * tick, so one owner's backlog of slow endpoints cannot use the whole `maxBatch` (default 100). Skipped deliveries stay
 * due for the next tick. Existing tests send at most one delivery per owner per tick. */
const FINISHED_PER_SUBSCRIPTION = 100;
const FINISHED_RETENTION_SECONDS = 86_400;
const OWNER_ATTEMPTS_PER_TICK = 10;
/** Most subscriptions one owner can hold at the same time, so that one owner cannot use up the shared
 * `maxSubscriptions`. A smaller `maxSubscriptions` wins. Also a local model limit, not an approved policy. */
const MAX_SUBSCRIPTIONS_PER_OWNER = 20;

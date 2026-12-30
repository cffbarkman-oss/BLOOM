import { reconCompliance, requireReconCompliance } from "@bark/compliance";
import { createHash } from "node:crypto";
import { negotiateLocale, translate, type Locale } from "@bark/i18n";
import { MarketAlertService, type MarketAlertFire } from "@bark/alerts";
import { isNotificationTime, nextNotificationTime, parseNotificationConfig, parsePreference, validId } from "./preferences.js";
import {
  notificationReadView, readSavedNotifications, worseCoverage, type NotificationLoadReport, type NotificationReadCoverage,
  type NotificationReadLabel, type NotificationReadView, type SavedNotifications, type SavedNotificationsReading,
} from "./preserve-read-notifications.js";
import {
  NOTIFICATION_CATEGORIES, NOTIFICATION_CHANNELS, type InboxItem, type NotificationCategory, type NotificationChannel,
  type NotificationConfig, type NotificationEvent, type NotificationRule, type OutboxMessage, type Preference, type WalletActivityAccess,
} from "./types.js";

/** Closed, neutral status wording. Source content (including financial fields,
 * post text and case history) is never rendered into notifications. */
function notificationRules(locale: Locale): readonly NotificationRule[] {
  return Object.freeze([
    Object.freeze({ category: "launch", title: translate("notification.launch.title", {}, locale),
      body: translate("notification.launch.body", {}, locale), view: "project" } as const),
    Object.freeze({ category: "lifecycle", title: translate("notification.lifecycle.title", {}, locale),
      body: translate("notification.lifecycle.body", {}, locale), view: "lifecycle" } as const),
    Object.freeze({ category: "claims", title: translate("notification.claims.title", {}, locale),
      body: translate("notification.claims.body", {}, locale), view: "claims" } as const),
    Object.freeze({ category: "social", title: translate("notification.social.title", {}, locale),
      body: translate("notification.social.body", {}, locale), view: "profile" } as const),
    Object.freeze({ category: "support", title: translate("notification.support.title", {}, locale),
      body: translate("notification.support.body", {}, locale), view: "support" } as const),
    Object.freeze({ category: "moderation", title: translate("notification.moderation.title", {}, locale),
      body: translate("notification.moderation.body", {}, locale), view: "moderation" } as const),
    Object.freeze({ category: "wallet-activity", title: translate("notification.wallet-activity.title", {}, locale),
      body: translate("notification.wallet-activity.body", {}, locale), view: "wallet-tracking" } as const),
    Object.freeze({ category: "market-alert", title: translate("notification.market-alert.title", {}, locale),
      body: translate("notification.market-alert.body", {}, locale), view: "market-source" } as const),
  ]);
}

// Preserve the public English rule table for existing callers. Background fanout
// never uses an ambient request locale to choose another recipient's copy.
export const NOTIFICATION_RULES = notificationRules("en");
const SWEDISH_NOTIFICATION_RULES = notificationRules("sv");

/** A launch notice or social notice has no approved copy/audience scope.
 * Other fixed status notifications retain their existing host authorization
 * checks. This is a denial boundary, not a new audience or approval rule. */
export function notificationCategoryAllows(category: NotificationCategory): boolean {
  switch (category) {
    case "launch": return reconCompliance("promotion").state === "allow";
    case "social": case "market-alert": return reconCompliance("publication").state === "allow";
    case "lifecycle": case "claims": case "support": case "moderation": case "wallet-activity":
      return reconCompliance("unrestricted").state === "allow";
    default: return false;
  }
}

function href(rule: NotificationRule, subjectId: string): string {
  switch (rule.view) {
    case "support": return "/v1/views/r1/support";
    case "moderation": return "/v1/views/r2/moderation";
    case "profile": return `/v1/views/r2/profile/${encodeURIComponent(subjectId)}`;
    case "wallet-tracking": return "/v1/wallet-tracking";
    default: return `/v1/views/r1/${rule.view}/${encodeURIComponent(subjectId)}`;
  }
}
function key(...parts: readonly string[]): string { return JSON.stringify(parts); }
/** The access a wallet or market notice needs: this user's, to this tracked wallet or alert rule. */
function accessKey(category: AccessCategory, userId: string, subjectId: string): string { return key(category, userId, subjectId); }
/** Keep an ID index exact: an entry goes with its last ID. */
function addId(index: Map<string, Set<string>>, entry: string, id: string): void {
  const ids = index.get(entry);
  if (ids) ids.add(id);
  else index.set(entry, new Set([id]));
}
function removeId(index: Map<string, Set<string>>, entry: string, id: string): void {
  const ids = index.get(entry);
  if (ids?.delete(id) && ids.size === 0) index.delete(entry);
}
function idFor(userId: string, eventId: string, channel: NotificationChannel): string {
  return createHash("sha256").update(key(userId, eventId, channel)).digest("hex");
}
function requireId(id: unknown): asserts id is string {
  if (!validId(id)) throw new Error("Invalid notification identifier");
}
interface EventIdentity { readonly category: NotificationCategory; readonly subjectId: string; readonly observedAt: number; readonly expiresAt: number }
/** One event that was taken in for one user, with or without a notice. */
interface HandledEvent extends EventIdentity { readonly userId: string; readonly eventId: string }
/** An event observed before `from` may have been taken in, and read, in an
 * earlier process without a trace here. `coverage` says why. */
interface ReadHistory { readonly from: number; readonly coverage: NotificationReadCoverage }
interface CurrentOccurrence { readonly subjectId: string; readonly observedAt: number; readonly eventId: string }
/** Categories whose notices stay only while the recipient keeps access. */
type AccessCategory = "wallet-activity" | "market-alert";
/** An occurrence with the access key its notice depends on. */
interface AccessOccurrence extends CurrentOccurrence { readonly access: string }
/** The key and expiry of the dedupe window that a stored row opened. A later
 * window on the same key always ends later. The pair therefore names one
 * opener. It is private bookkeeping and never part of a listed item. */
interface OpenedWindow { readonly suppressionKey: string; readonly expiresAt: number }
interface PrivateInboxRow {
  readonly userId: string; readonly item: InboxItem; readonly notBefore: number; readonly expiresAt: number;
  readonly opened?: OpenedWindow;
  readonly wallet?: AccessOccurrence;
  readonly market?: AccessOccurrence;
  /** What a loaded copy says about an unacknowledged notice. Without it the user's read history decides. */
  readonly read?: "unread" | "unknown";
}
interface PrivateOutboxRow {
  readonly message: OutboxMessage; readonly expiresAt: number; readonly opened?: OpenedWindow; readonly market?: AccessOccurrence;
}
interface MarketWebhookReceipt extends CurrentOccurrence { readonly synthetic: true; readonly userId: string; readonly expiresAt: number }

/** A bounded, single-process synthetic store. No network, worker, durable or
 * production release hooks. Host bindings, source audience authorization and
 * clock are supplied by trusted adapters. The replay guarantees end with the
 * process, except for a user whose saved copy the host loads with
 * loadNotifications (TODO(Q08): qualified durable store). */
export class NotificationEngine {
  readonly #config: NotificationConfig;
  readonly #walletAccess: WalletActivityAccess["allows"] | undefined;
  readonly #marketAlerts: MarketAlertService | undefined;
  readonly #localeForRecipient: ((userId: string) => string | null | undefined) | undefined;
  // This is a separate synthetic admission receipt for S117, NOT a dispatch
  // of the permanently disabled notification outbox.
  readonly #marketWebhooks = new Map<string, MarketWebhookReceipt>();
  readonly #preferences = new Map<string, Preference>();
  readonly #eventIdentities = new Map<string, EventIdentity>();
  readonly #seen = new Map<string, HandledEvent>();
  /** Keys of #seen by user, so a save reads only that user's own events. */
  readonly #seenByUser = new Map<string, Set<string>>();
  /** Read histories that differ from "unknown", the default. */
  readonly #histories = new Map<string, ReadHistory>();
  readonly #dedupe = new Map<string, number>();
  readonly #inbox = new Map<string, PrivateInboxRow>();
  /** Inbox row IDs by owner, so a listing reads only the caller's own rows. */
  readonly #inboxIdsByUser = new Map<string, Set<string>>();
  readonly #outbox = new Map<string, PrivateOutboxRow>();
  /** IDs of all wallet and market rows, inbox and outbox, keyed by the access
   * they need. A revocation reads one entry. Every prune asks again whether each
   * row may stay. All other rows can only expire. */
  readonly #idsByAccess = new Map<string, Set<string>>();
  /** Revoked wallet access with the engine clock at that time. The oldest comes first. */
  readonly #revokedWallets = new Map<string, number>();
  /** No entry of any store expires before this time. */
  #firstExpiry = Infinity;
  #lastTime = 0;
  /** The first clock of this process. No earlier process saw a later event. */
  #startedAt = Infinity;

  /** localeForRecipient is an optional trusted host lookup of saved user
   * preference only. Event and request data cannot assign someone else's locale. */
  constructor(config: NotificationConfig, walletAccess?: WalletActivityAccess, marketAlerts?: MarketAlertService,
    localeForRecipient?: (userId: string) => string | null | undefined) {
    this.#config = parseNotificationConfig(config);
    // TODO(Q14): default off independently of saved user preferences. Only a
    // trusted synthetic host binding can enable any local wallet notice.
    this.#walletAccess = walletAccess?.synthetic === true && walletAccess.enabled === true &&
      typeof walletAccess.allows === "function" ? walletAccess.allows : undefined;
    this.#marketAlerts = marketAlerts instanceof MarketAlertService ? marketAlerts : undefined;
    this.#localeForRecipient = typeof localeForRecipient === "function" ? localeForRecipient : undefined;
  }

  #recipientLocale(userId: string): Locale {
    try {
      const preference = this.#localeForRecipient?.(userId);
      return negotiateLocale(typeof preference === "string" ? preference : undefined);
    } catch { return "en"; }
  }

  /** A revocation outranks the host binding, which may still hold an old answer. */
  #allowsWallet(userId: string, { access, subjectId, observedAt, eventId }: AccessOccurrence): boolean {
    if (this.#revokedWallets.has(access)) return false;
    try { return this.#walletAccess?.(userId, subjectId, observedAt, eventId) === true; }
    catch { return false; }
  }

  /** Resolve copy and link only from the current retained firing, never from
   * an unqualified event, arbitrary URL or recipient-supplied payload. */
  marketAlertOccurrence(userId: string, ruleId: string, observedAt: number, eventId: string): MarketAlertFire | null {
    requireReconCompliance("publication");
    try { return this.#marketAlerts?.getOccurrence(userId, ruleId, observedAt, eventId) ?? null; }
    catch { return null; }
  }

  ingestMarketAlert(fire: MarketAlertFire, nowSeconds: number): void {
    requireReconCompliance("publication");
    if (fire?.synthetic !== true || !this.#marketAlerts?.allowsFire(fire)) return;
    this.ingest({ synthetic: true, kind: "market-alert", eventId: fire.eventId, subjectId: fire.ruleId,
      observedAt: fire.observedAt, recipientIds: [fire.ownerId] }, nowSeconds);
  }

  /** Only an admitted occurrence, a current owner/rule, and a currently
   * eligible immediate webhook preference can authorize one S117 attempt.
   * Initial quiet/digest suppression is permanent; a later quiet period
   * cancels a queued attempt rather than bypassing the user's preference. */
  marketWebhookOccurrence(userId: string, ruleId: string, observedAt: number, eventId: string,
    nowSeconds: number): MarketAlertFire | null {
    requireReconCompliance("publication");
    if (!isNotificationTime(nowSeconds) || nowSeconds < observedAt) return null;
    // The calling host supplies a single monotonic clock for both stores.
    this.prune(nowSeconds);
    const receipt = this.#marketWebhooks.get(key(userId, eventId));
    if (!receipt || receipt.subjectId !== ruleId || receipt.observedAt !== observedAt) return null;
    const preference = this.#preferences.get(key(userId, "market-alert", "webhook"));
    if (!preference?.enabled || preference.digest === "daily" || nextNotificationTime(preference, nowSeconds) !== nowSeconds) return null;
    return this.marketAlertOccurrence(userId, ruleId, observedAt, eventId);
  }

  /** Missing preference is not permission. Revocation cancels pending in-app
   * rows and all external intents; already visible history remains until expiry.
   * Cancelling a notice nobody saw closes its dedupe window. The next event
   * after a new opt-in is then delivered. A visible notice keeps its window,
   * and so does a cancelled market webhook receipt. The cancelled event stays
   * refused on replay.
   * Quiet-hour/digest edits affect future notification rows only. S118
   * webhook attempts also check the current preference. */
  setPreference(userId: string, preference: Preference): void {
    requireId(userId);
    const checked = parsePreference(preference);
    if (checked.category === "market-alert") requireReconCompliance("publication");
    const preferenceKey = key(userId, checked.category, checked.channel);
    if (!this.#preferences.has(preferenceKey) && this.#preferences.size >= this.#config.maxEntries) this.#capacity();
    this.#preferences.set(preferenceKey, checked);
    if (!checked.enabled) {
      if (checked.category === "market-alert" && checked.channel === "webhook") {
        for (const [id, row] of this.#marketWebhooks) if (row.userId === userId) this.#marketWebhooks.delete(id);
      }
      if (checked.channel === "in-app") {
        for (const id of this.#inboxIdsByUser.get(userId) ?? []) {
          const row = this.#inbox.get(id)!;
          if (row.item.category === checked.category && row.notBefore > this.#lastTime) {
            this.#dropInbox(row);
            this.#closeWindow(row.opened);
          }
        }
      } else {
        for (const row of this.#outbox.values()) {
          const message = row.message;
          if (message.userId === userId && message.category === checked.category && message.channel === checked.channel) {
            this.#dropOutbox(row);
            this.#closeWindow(row.opened);
          }
        }
      }
    }
  }

  /** Withdraw one user's access to one tracked wallet, at once. It reads only
   * that wallet's own notices and never asks the host binding. Pending notices
   * are cancelled and visible ones leave the inbox. No replay, new event or
   * later read brings one back, even if the host binding would still allow it.
   * The user's preferences stay, and so do all other notices.
   * The arguments are those of a tracking store's removal hook. Repeating the
   * call changes nothing. There is no undo: tracking record IDs are never
   * reused, so the same wallet tracked again has a new ID. A withdrawal is not
   * a publication, so no publication check can hold it back.
   * Revocations are kept until their bounded record is full. Then the oldest
   * makes room, if everything taken in before it has expired. From then on the
   * host binding alone decides about it. If none is that old, this throws after
   * the notices are gone, and the host must repeat the call. */
  revokeWalletAccess(userId: string, subjectId: string): void {
    requireId(userId);
    requireId(subjectId);
    const access = accessKey("wallet-activity", userId, subjectId);
    for (const id of this.#idsByAccess.get(access) ?? []) {
      const row = this.#inbox.get(id)!;
      this.#dropInbox(row);
      this.#closeWindow(row.opened);
    }
    if (this.#revokedWallets.has(access)) return;
    if (this.#revokedWallets.size >= this.#config.maxEntries) {
      const [oldest, revokedAt] = this.#revokedWallets.entries().next().value!;
      if (revokedAt + this.#config.retentionSeconds > this.#lastTime) this.#capacity();
      this.#revokedWallets.delete(oldest);
    }
    this.#revokedWallets.set(access, this.#lastTime);
  }

  /** Close the window of a removed row that nobody saw. By now a later notice
   * may own a newer window on this key. That window stays. */
  #closeWindow(opened: OpenedWindow | undefined): void {
    if (opened !== undefined && this.#dedupe.get(opened.suppressionKey) === opened.expiresAt) this.#dedupe.delete(opened.suppressionKey);
  }

  // Only these methods add or remove a row. The ID sets cannot drift.
  #storeInbox(row: PrivateInboxRow): void {
    const id = row.item.id;
    this.#inbox.set(id, row);
    addId(this.#inboxIdsByUser, row.userId, id);
    const occurrence = row.wallet ?? row.market;
    if (occurrence !== undefined) addId(this.#idsByAccess, occurrence.access, id);
  }

  #dropInbox(row: PrivateInboxRow): void {
    const id = row.item.id;
    this.#inbox.delete(id);
    removeId(this.#inboxIdsByUser, row.userId, id);
    const occurrence = row.wallet ?? row.market;
    if (occurrence !== undefined) removeId(this.#idsByAccess, occurrence.access, id);
  }

  #storeOutbox(row: PrivateOutboxRow): void {
    this.#outbox.set(row.message.id, row);
    if (row.market !== undefined) addId(this.#idsByAccess, row.market.access, row.message.id);
  }

  #dropOutbox(row: PrivateOutboxRow): void {
    this.#outbox.delete(row.message.id);
    if (row.market !== undefined) removeId(this.#idsByAccess, row.market.access, row.message.id);
  }

  #storeSeen(event: HandledEvent): void {
    const eventKey = key(event.userId, event.eventId);
    this.#seen.set(eventKey, event);
    addId(this.#seenByUser, event.userId, eventKey);
    this.#firstExpiry = Math.min(this.#firstExpiry, event.expiresAt);
  }

  #capacity(): never { throw new Error("Synthetic notification capacity reached"); }

  /** Apply explicit retention to data and replay/suppression bookkeeping. An
   * expired observation cannot be reinserted even after its ID record expires.
   * Withdrawing an unseen row early also closes its dedupe window.
   * Expiry itself never shortens a window. Every read prunes, so a prune
   * before the first expiry looks only at the rows that need a recheck. */
  prune(nowSeconds: number): void {
    if (!isNotificationTime(nowSeconds) || nowSeconds < this.#lastTime) throw new Error("Invalid notification clock");
    // Every read prunes first. No read has shown a row due after the previous clock.
    const previousTime = this.#lastTime;
    this.#lastTime = nowSeconds;
    this.#startedAt = Math.min(this.#startedAt, nowSeconds);
    if (nowSeconds >= this.#firstExpiry) this.#expire(nowSeconds);
    // Recheck current tracking membership, even for already visible history.
    // A deleted record cannot retain an inbox item through a saved cursor,
    // an acknowledgement or a different incarnation of the same address.
    const marketAllowed = notificationCategoryAllows("market-alert");
    const currentMarket = (userId: string, occurrence: CurrentOccurrence): boolean =>
      this.marketAlertOccurrence(userId, occurrence.subjectId, occurrence.observedAt, occurrence.eventId) !== null;
    for (const ids of this.#idsByAccess.values()) for (const id of ids) {
      const row = this.#inbox.get(id);
      if (row !== undefined) {
        if ((row.wallet !== undefined && !this.#allowsWallet(row.userId, row.wallet)) ||
          (marketAllowed && row.market !== undefined && !currentMarket(row.userId, row.market))) {
          this.#dropInbox(row);
          if (row.notBefore > previousTime) this.#closeWindow(row.opened);
        }
        continue;
      }
      const intent = this.#outbox.get(id);
      if (marketAllowed && intent?.market !== undefined && !currentMarket(intent.message.userId, intent.market)) {
        this.#dropOutbox(intent);
        this.#closeWindow(intent.opened);
      }
    }
    if (marketAllowed) {
      for (const [id, row] of this.#marketWebhooks) if (!currentMarket(row.userId, row)) this.#marketWebhooks.delete(id);
    }
  }

  /** Walk every store once and drop what has expired. Note the next expiry.
   * A dropped row leaves its dedupe window alone. */
  #expire(nowSeconds: number): void {
    let first = Infinity;
    const expired = (expiresAt: number): boolean => {
      if (expiresAt <= nowSeconds) return true;
      first = Math.min(first, expiresAt);
      return false;
    };
    for (const [id, row] of this.#eventIdentities) if (expired(row.expiresAt)) this.#eventIdentities.delete(id);
    for (const [id, event] of this.#seen) if (expired(event.expiresAt)) {
      this.#seen.delete(id);
      removeId(this.#seenByUser, event.userId, id);
    }
    for (const [id, expiry] of this.#dedupe) if (expired(expiry)) this.#dedupe.delete(id);
    for (const row of this.#inbox.values()) if (expired(row.expiresAt)) this.#dropInbox(row);
    for (const row of this.#outbox.values()) if (expired(row.expiresAt)) this.#dropOutbox(row);
    for (const [id, row] of this.#marketWebhooks) if (expired(row.expiresAt)) this.#marketWebhooks.delete(id);
    // By now every event of an earlier process has expired, so no history has a gap.
    if (this.#histories.size > 0 && expired(this.#startedAt + this.#config.retentionSeconds)) this.#histories.clear();
    this.#firstExpiry = first;
  }

  /** Replay identity is event/user, including opted-out and window-suppressed
   * observations. Window keys also include category, subject and channel, so
   * distinct users, categories and enabled channels cannot mute each other. */
  ingest(input: NotificationEvent, nowSeconds: number): void {
    // One read per field. A redelivery cannot pass the replay check as one event
    // and then replace the notice of another.
    const event = input ? { synthetic: input.synthetic, kind: input.kind, eventId: input.eventId, subjectId: input.subjectId,
      observedAt: input.observedAt, recipientIds: input.recipientIds } : undefined;
    if (!event || event.synthetic !== true || !validId(event.eventId) || !validId(event.subjectId) ||
      !NOTIFICATION_CATEGORIES.some(category => category === event.kind) ||
      (event.eventId.startsWith("market-alert:") && event.kind !== "market-alert") || !isNotificationTime(event.observedAt) ||
      !Array.isArray(event.recipientIds) || event.recipientIds.length > this.#config.maxEntries ||
      !event.recipientIds.every(validId) || !isNotificationTime(nowSeconds) || event.observedAt > nowSeconds) {
      throw new Error("Invalid synthetic notification event");
    }
    // Recheck the category before touching retention, replay or suppression
    // bookkeeping. A saved preference or an old event id is not approval.
    if (event.kind === "launch") requireReconCompliance("promotion");
    if (event.kind === "social" || event.kind === "market-alert") requireReconCompliance("publication");
    // Validate every recipient even for sparse input arrays (Array#every skips holes).
    let recipientIds = [...new Set(event.recipientIds)];
    if (!recipientIds.every(validId)) throw new Error("Invalid synthetic notification audience");
    this.prune(nowSeconds);
    const occurrence: CurrentOccurrence = { subjectId: event.subjectId, observedAt: event.observedAt, eventId: event.eventId };
    const occurrenceFor = (category: AccessCategory, userId: string): AccessOccurrence =>
      ({ ...occurrence, access: accessKey(category, userId, occurrence.subjectId) });
    if (event.kind === "wallet-activity") {
      recipientIds = recipientIds.filter(userId => this.#allowsWallet(userId, occurrenceFor("wallet-activity", userId)));
    }
    const marketFires = new Map<string, MarketAlertFire>();
    if (event.kind === "market-alert") {
      recipientIds = recipientIds.filter(userId => {
        const fire = this.marketAlertOccurrence(userId, event.subjectId, event.observedAt, event.eventId);
        if (!fire) return false;
        marketFires.set(userId, fire);
        return true;
      });
    }
    const expiresAt = event.observedAt + this.#config.retentionSeconds;
    if (expiresAt <= nowSeconds || recipientIds.length === 0) return;
    const existing = this.#eventIdentities.get(event.eventId);
    if (existing && (existing.category !== event.kind || existing.subjectId !== event.subjectId || existing.observedAt !== event.observedAt)) {
      throw new Error("Conflicting notification event identity");
    }
    const rule = NOTIFICATION_RULES.find(rule => rule.category === event.kind)!;
    const link = href(rule, event.subjectId);
    const handled: HandledEvent[] = [];
    const handle = (userId: string): void => {
      handled.push({ userId, eventId: event.eventId, category: event.kind, subjectId: event.subjectId, observedAt: event.observedAt, expiresAt });
    };
    const dedupeUpdates = new Map<string, number>();
    const inbox: PrivateInboxRow[] = [];
    const outbox: PrivateOutboxRow[] = [];
    const marketWebhooks: MarketWebhookReceipt[] = [];
    const scheduleCache = new Map<string, number>();
    for (const userId of recipientIds) {
      if (this.#seen.has(key(userId, event.eventId))) continue;
      // A missed preference still consumes the replay identity but causes no
      // recipient-locale lookup or rendering.
      if (!NOTIFICATION_CHANNELS.some(channel => this.#preferences.get(key(userId, rule.category, channel))?.enabled)) {
        handle(userId);
        continue;
      }
      const locale = this.#recipientLocale(userId);
      const localizedRule = locale === "sv"
        ? SWEDISH_NOTIFICATION_RULES.find(candidate => candidate.category === event.kind)! : rule;
      const market = marketFires.get(userId);
      const marketBody = market ? this.#marketAlerts?.localizeFire(market, locale) : undefined;
      // The localized market body must still be bound to the current retained
      // firing. A vanished/unqualified firing cannot become generic copy.
      if (market && marketBody == null) continue;
      handle(userId);
      for (const channel of NOTIFICATION_CHANNELS) {
        // Wallet tracking creates only local in-app notices. Even disabled
        // external intents would unnecessarily retain a tracking association.
        if (event.kind === "wallet-activity" && channel !== "in-app") continue;
        const preference = this.#preferences.get(key(userId, rule.category, channel));
        if (!preference?.enabled) continue;
        const suppressionKey = key(userId, rule.category, event.subjectId, channel);
        if (this.#dedupe.has(suppressionKey)) continue;
        const scheduleKey = key(preference.digest ?? "immediate", preference.digestAt ?? "", preference.digestTimeZone ?? "",
          preference.quietHours?.start ?? "", preference.quietHours?.end ?? "", preference.quietHours?.timeZone ?? "");
        let notBefore = scheduleCache.get(scheduleKey);
        if (notBefore === undefined) {
          notBefore = nextNotificationTime(preference, nowSeconds);
          scheduleCache.set(scheduleKey, notBefore);
        }
        if (notBefore >= expiresAt) continue;
        // Never convert the disabled webhook outbox into a sender. Only a
        // separately admitted immediate market occurrence can enter S117.
        if (market && channel === "webhook") {
          if (preference.digest === "daily" || notBefore !== nowSeconds) continue;
          marketWebhooks.push({ synthetic: true, ...occurrence, userId, expiresAt });
          if (this.#config.dedupeWindowSeconds > 0) dedupeUpdates.set(suppressionKey, nowSeconds + this.#config.dedupeWindowSeconds);
          continue;
        }
        const common = { synthetic: true as const, id: idFor(userId, event.eventId, channel), category: rule.category,
          title: localizedRule.title, body: marketBody ?? localizedRule.body, href: market?.sourceHref ?? link, createdAt: nowSeconds };
        const opened: OpenedWindow | undefined = this.#config.dedupeWindowSeconds > 0
          ? { suppressionKey, expiresAt: nowSeconds + this.#config.dedupeWindowSeconds } : undefined;
        if (channel === "in-app") {
          inbox.push({ userId, item: Object.freeze({ ...common, acknowledgedAt: null }), notBefore, expiresAt, ...(opened ? { opened } : {}),
            ...(event.kind === "wallet-activity" ? { wallet: occurrenceFor("wallet-activity", userId) } : {}),
            ...(market ? { market: occurrenceFor("market-alert", userId) } : {}) });
        } else {
          outbox.push({ message: Object.freeze({ ...common, userId, channel, notBefore, state: "disabled" }), expiresAt,
            ...(opened ? { opened } : {}), ...(market ? { market: occurrenceFor("market-alert", userId) } : {}) });
        }
        if (opened) dedupeUpdates.set(suppressionKey, opened.expiresAt);
      }
    }
    // All-or-nothing insertion; no recipient receives a partial event on capacity failure.
    const maximum = this.#config.maxEntries;
    if (this.#eventIdentities.size + (existing ? 0 : 1) > maximum || this.#seen.size + handled.length > maximum ||
      this.#dedupe.size + dedupeUpdates.size > maximum || this.#inbox.size + inbox.length > maximum ||
      this.#outbox.size + outbox.length > maximum || this.#marketWebhooks.size + marketWebhooks.length > maximum) this.#capacity();
    if (!existing) this.#eventIdentities.set(event.eventId, { category: event.kind, subjectId: event.subjectId, observedAt: event.observedAt, expiresAt });
    for (const one of handled) this.#storeSeen(one);
    for (const [id, expiry] of dedupeUpdates) {
      this.#dedupe.set(id, expiry);
      this.#firstExpiry = Math.min(this.#firstExpiry, expiry);
    }
    this.#firstExpiry = Math.min(this.#firstExpiry, expiresAt);
    for (const row of inbox) this.#storeInbox(row);
    for (const row of outbox) this.#storeOutbox(row);
    for (const row of marketWebhooks) this.#marketWebhooks.set(key(row.userId, row.eventId), row);
  }

  #visibleRows(userId: string, nowSeconds: number): PrivateInboxRow[] {
    requireId(userId);
    this.prune(nowSeconds);
    return Array.from(this.#inboxIdsByUser.get(userId) ?? [], id => this.#inbox.get(id)!)
      .filter(row => row.notBefore <= nowSeconds && notificationCategoryAllows(row.item.category))
      .sort((a, b) => b.item.createdAt - a.item.createdAt || a.item.id.localeCompare(b.item.id));
  }

  /** `acknowledgedAt: null` means that no acknowledgement is known here.
   * readNotifications tells "unread" from "unknown". */
  listInbox(userId: string, nowSeconds: number): readonly InboxItem[] {
    return this.#visibleRows(userId, nowSeconds).map(row => row.item);
  }

  /** The inbox of listInbox with a read label on every notice. After a restart a
   * notice that may have been read before is "unknown" until its owner
   * acknowledges it or the last saved copy is loaded. */
  readNotifications(userId: string, nowSeconds: number): NotificationReadView {
    const rows = this.#visibleRows(userId, nowSeconds);
    const history = this.#history(userId);
    return notificationReadView(rows.map(row => Object.freeze({ item: row.item, read: this.#readLabel(row, history) })), history.coverage);
  }

  /** The user's stored preferences. Only setPreference changes them. */
  listPreferences(userId: string): readonly Preference[] {
    requireId(userId);
    return NOTIFICATION_CATEGORIES.flatMap(category => NOTIFICATION_CHANNELS.flatMap(channel =>
      this.#preferences.get(key(userId, category, channel)) ?? []));
  }

  /** What is known about this user's events at the last clock. Call it after a prune. */
  #history(userId: string): ReadHistory {
    // An event observed before this time has expired and is refused.
    const oldest = Math.max(0, this.#lastTime - this.#config.retentionSeconds + 1);
    const known = this.#histories.get(userId) ?? { from: this.#startedAt + 1, coverage: "unknown" as const };
    if (known.from <= oldest) return { from: oldest, coverage: "complete" };
    // A complete copy made under a shorter retention lacks what had expired by then.
    return { from: known.from, coverage: worseCoverage(known.coverage, "partial") };
  }

  #readLabel(row: PrivateInboxRow, history: ReadHistory): NotificationReadLabel {
    if (row.item.acknowledgedAt !== null) return "read";
    return row.read ?? (row.expiresAt - this.#config.retentionSeconds < history.from ? "unknown" : "unread");
  }

  /** Host-only. Everything needed to keep this user's read state over a restart,
   * for the host's own store. See preserve-read-notifications.ts for when to save.
   * External intents and webhook receipts are not included, so a restart cancels
   * them. Preferences are not included either: see listPreferences. */
  saveNotifications(userId: string, nowSeconds: number): SavedNotifications {
    requireId(userId);
    this.prune(nowSeconds);
    const history = this.#history(userId);
    const events = Array.from(this.#seenByUser.get(userId) ?? [], eventKey => this.#seen.get(eventKey)!)
      .sort((a, b) => a.eventId < b.eventId ? -1 : 1)
      .map(({ eventId, category, subjectId, observedAt }) => {
        const row = this.#inbox.get(idFor(userId, eventId, "in-app"));
        const notice = row ? Object.freeze({ item: row.item, notBefore: row.notBefore, read: this.#readLabel(row, history) }) : null;
        return Object.freeze({ eventId, category, subjectId, observedAt, notice });
      });
    return Object.freeze({ synthetic: true, version: 1, userId, savedAt: nowSeconds, coverage: history.coverage,
      completeFrom: history.from, events: Object.freeze(events) });
  }

  /** Host-only. Take back what saveNotifications made. Set the user's
   * preferences first: a pending notice needs a current opt-in.
   * Loading only adds knowledge, whatever the order of deliveries and copies. A
   * read notice stays read, and a worse copy never lowers the coverage. A copy
   * that cannot be used changes nothing, so the host can try again. Once the
   * history is complete, a further copy is not read. A full engine throws and
   * takes nothing from the copy.
   * The access checks for wallet and market notices apply at once. */
  loadNotifications(userId: string, reading: SavedNotificationsReading, nowSeconds: number): NotificationLoadReport {
    requireId(userId);
    this.prune(nowSeconds);
    const before = this.#history(userId);
    const copy = before.coverage === "complete" ? undefined
      : readSavedNotifications(userId, reading, nowSeconds, eventId => idFor(userId, eventId, "in-app"));
    if (!copy) return Object.freeze({ synthetic: true, coverage: before.coverage, loaded: 0, withheld: 0, refused: 0 });
    const { retentionSeconds, dedupeWindowSeconds, maxEntries } = this.#config;
    let { refused } = copy;
    let withheld = 0;
    let added = 0;
    const handled: HandledEvent[] = [];
    const rows: PrivateInboxRow[] = [];
    const cancelled: PrivateInboxRow[] = [];
    const replaced: PrivateInboxRow[] = [];
    const doubtful: PrivateInboxRow[] = [];
    const windows = new Map<string, number>();
    for (const { eventId, category, subjectId, observedAt, notice } of copy.events) {
      const expiresAt = observedAt + retentionSeconds;
      if (expiresAt <= nowSeconds) continue;
      const seen = this.#seen.get(key(userId, eventId));
      const known = this.#eventIdentities.get(eventId) ?? seen;
      const here = this.#inbox.get(idFor(userId, eventId, "in-app"));
      if (known && (known.category !== category || known.subjectId !== subjectId || known.observedAt !== observedAt)) {
        // The owner may have read this notice when its event carried other details.
        if (here) doubtful.push(here);
        refused++;
        continue;
      }
      // Only this user's record. A bad copy of one user cannot make ingest refuse the event for others.
      if (!seen) handled.push({ userId, eventId, category, subjectId, observedAt, expiresAt });
      const label = here && this.#readLabel(here, before);
      if (notice === null) {
        // The event was refused before, so a redelivery must not have brought it in.
        if (here && label === "unknown") cancelled.push(here);
        continue;
      }
      // Nobody saw a pending notice. It needs an opt-in now, and nothing revives a cancelled one.
      if (!here && notice.notBefore > copy.savedAt &&
        (seen || this.#preferences.get(key(userId, category, "in-app"))?.enabled !== true)) {
        withheld++;
        continue;
      }
      // The window runs from the first delivery. A redelivery does not extend it.
      const opened: OpenedWindow | undefined = dedupeWindowSeconds > 0
        ? { suppressionKey: key(userId, category, subjectId, "in-app"), expiresAt: notice.item.createdAt + dedupeWindowSeconds } : undefined;
      if (opened && opened.expiresAt > nowSeconds) {
        windows.set(opened.suppressionKey, Math.max(opened.expiresAt, windows.get(opened.suppressionKey) ?? 0));
      }
      const occurrence = (access: AccessCategory): AccessOccurrence =>
        ({ subjectId, observedAt, eventId, access: accessKey(access, userId, subjectId) });
      const row: PrivateInboxRow = { userId, item: notice.item, notBefore: notice.notBefore, expiresAt,
        ...(opened ? { opened } : {}), ...(notice.read !== "read" ? { read: copy.current ? notice.read : "unknown" } : {}),
        ...(category === "wallet-activity" ? { wallet: occurrence(category) } : {}),
        ...(category === "market-alert" ? { market: occurrence(category) } : {}) };
      if (!here) {
        added++;
        rows.push(row);
        continue;
      }
      // The original notice, with its first acknowledgement. A visible notice stays visible, and a known label stays.
      replaced.push(here);
      rows.push({ ...row, notBefore: Math.min(here.notBefore, notice.notBefore), read: label === "unknown" ? row.read : here.read,
        item: Object.freeze({ ...notice.item, acknowledgedAt: notice.item.acknowledgedAt ?? here.item.acknowledgedAt }) });
    }
    // The same all-or-nothing rule as in ingest.
    const newWindows = [...windows.keys()].filter(suppressionKey => !this.#dedupe.has(suppressionKey)).length;
    if (this.#seen.size + handled.length > maxEntries || this.#inbox.size + added > maxEntries || this.#dedupe.size + newWindows > maxEntries ||
      this.#histories.size + (this.#histories.has(userId) ? 0 : 1) > maxEntries) this.#capacity();
    for (const row of cancelled) this.#dropInbox(row);
    for (const row of [...cancelled, ...replaced]) this.#closeWindow(row.opened);
    for (const event of handled) this.#storeSeen(event);
    for (const row of rows) this.#storeInbox(row);
    for (const row of doubtful) this.#storeInbox({ ...row, read: "unknown" });
    for (const [suppressionKey, end] of windows) if (end > (this.#dedupe.get(suppressionKey) ?? 0)) {
      this.#dedupe.set(suppressionKey, end);
      this.#firstExpiry = Math.min(this.#firstExpiry, end);
    }
    const whole = copy.current && refused === 0;
    this.#improveHistory(userId, before, { from: whole ? copy.completeFrom : this.#startedAt + 1,
      coverage: worseCoverage(copy.coverage, whole ? "complete" : copy.current ? "partial" : "stale") });
    // Recheck access to the loaded wallet and market notices before anyone reads them.
    this.prune(nowSeconds);
    const loaded = rows.filter(row => this.#inbox.has(row.item.id)).length;
    return Object.freeze({ synthetic: true, coverage: this.#history(userId).coverage, loaded, withheld: withheld + rows.length - loaded, refused });
  }

  /** Knowledge only grows: the smaller gap wins, then the better reason. */
  #improveHistory(userId: string, before: ReadHistory, next: ReadHistory): void {
    if (next.from > before.from || (next.from === before.from && worseCoverage(next.coverage, before.coverage) === next.coverage)) return;
    this.#histories.set(userId, next);
    this.#firstExpiry = Math.min(this.#firstExpiry, this.#startedAt + this.#config.retentionSeconds);
  }

  /** Idempotent and scoped to the caller; an unavailable row cannot be acked. */
  ackInbox(userId: string, id: string, nowSeconds: number): InboxItem | undefined {
    requireId(userId);
    this.prune(nowSeconds);
    if (!/^[0-9a-f]{64}$/.test(id)) return undefined;
    const row = this.#inbox.get(id);
    if (!row || row.userId !== userId || row.notBefore > nowSeconds || !notificationCategoryAllows(row.item.category)) return undefined;
    if (row.item.acknowledgedAt !== null) return row.item;
    const item = Object.freeze({ ...row.item, acknowledgedAt: nowSeconds });
    this.#storeInbox({ ...row, item });
    return item;
  }

  /** Host-only inspection; never a dispatch/dequeue/claim operation. Rows are
   * immutable disabled intents, including those whose notBefore has arrived. */
  listOutbox(nowSeconds: number): readonly OutboxMessage[] {
    this.prune(nowSeconds);
    return [...this.#outbox.values()].filter(row => notificationCategoryAllows(row.message.category)).map(row => row.message)
      .sort((a, b) => a.notBefore - b.notBefore || a.id.localeCompare(b.id));
  }
}

/** TODO(frontier: F14): Q05 privacy, copy/audience, retention and deletion
 * approval before real-data notification processing or any external delivery.
 * TODO(Q14): real-data wallet tracking remains unavailable. */
export function notificationReleaseStatus(): { readonly state: "unavailable"; readonly reason: "frontier-pending" } {
  return { state: "unavailable", reason: "frontier-pending" };
}

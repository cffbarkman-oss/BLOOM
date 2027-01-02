/**
 * Price and graduation alerts that users attach to the tokens on their saved watchlists.
 *
 * `planWatchlistLiveRules` turns saved rules into the rules that `createLiveMarketAlerts` takes. `ownerChannels`
 * hands each alert to the account that saved its rule. Nothing here reads a trade, keeps data or sends anything.
 * The host connects the parts:
 *
 *   const plan = planWatchlistLiveRules({ network, watchlists });
 *   const alerts = createLiveMarketAlerts({ network, memory, priceRules: plan.priceRules, graduationRules: plan.graduationRules });
 *   const engine = createLiveAlertEngine({ alerts, channels: ownerChannels(plan, adapters), save });
 *
 * When a list or rule changes, make all three again with the stored memory.
 *
 * Who gets an alert. The live engine knows rules and tokens, but no accounts. So each rule gets a live id that is a
 * hash of its account and of what it watches. Two accounts never share a live rule, even when their rule ids are
 * equal. The hash also keeps account names out of the stored memory. List ids are unique only inside one account. A
 * host that joins rules by list id alone can therefore mix two accounts. That is why each rule names its owner as
 * well, and a rule on another account's list is refused.
 *
 * What a rule becomes:
 * - The same alert on several lists of one account is one live rule. It alerts once, on the channels of all those lists.
 * - The live id survives a restart, and also a new id for the same rule in its store. So the memory of the live alerts
 *   still fits. A new line, unit or cooldown makes a new rule. It first needs a price as its baseline.
 * - The line is exact. A saved threshold is a decimal number of raw quote units for one raw base unit. The live
 *   threshold is whole, so 0.0125 becomes 125 for 10,000 base units. A threshold with more than 18 decimal places
 *   does not fit. It is reported, never rounded.
 * - "above" fires at the line or over it, and "below" at the line or under it. The alert says so too.
 * - There is no band around the line, because the user gave none. The cooldown limits how often a rule fires.
 *
 * Every rule has one outcome, in the order given. "accepted" means only that the rule is in the plan. A rule is
 * "unsupported" if the engine cannot judge it, and "refused" if it must not run. An unreadable rule or list never
 * affects another account. All accounts share the MAX_LIVE_RULES places of the live alerts, in the order given, so
 * the host has to limit how many rules one account can save.
 *
 * Which trades count is decided by the live alerts alone: finalized, recent and from this network. This module has no
 * setting that could weaken that.
 */

import { createHash } from "node:crypto";
import type { AlertRule, Channel } from "./alerts.js";
import type { AlertChannel, Delivery, DeliveryResult } from "./delivery.js";
import { MAX_LIVE_RULES, livePriceUnit, type LiveAlertNetwork } from "./gate-live-alert-rollback.js";
import type { MarketAlertCondition, MarketAlertMetric } from "./market-alerts.js";
import type { PriceCrossRule } from "./price-cross-alert.js";
import { isSolanaAddress } from "./telegram-commands.js";

/** One saved alert on one token. A price rule has the words and units of `MarketAlertRule`. */
export type WatchlistLiveRule = {
  readonly id: string;
  /** The account that saved the rule, as its store says. */
  readonly ownerId: string;
  /** The network of the token. */
  readonly network: string;
  readonly mint: string;
} & (
  | { readonly metric: "graduation" }
  | {
      readonly metric: MarketAlertMetric;
      /** `quote:<quote mint>-per-base-unit` */
      readonly unit: string;
      readonly cooldownSeconds: number;
      readonly condition: MarketAlertCondition;
      /** Only on a rule about closed candles. `MarketAlertService` judges those: a single trade is not a close. */
      readonly intervalSeconds?: number;
    });

/** One saved watchlist with the alerts on it. */
export interface WatchlistLiveList {
  /** The account that has the list, as its store says. */
  readonly ownerId: string;
  readonly id: string;
  readonly mints: readonly string[];
  /** Where the owner wants to hear about this list. */
  readonly channels: readonly Channel[];
  readonly rules: readonly WatchlistLiveRule[];
}

const UNSUPPORTED = {
  network: "The token is on another network than these alerts.",
  token: "The token has no Solana address.",
  metric: "Live alerts cover only a token's price and its graduation.",
  condition: "Live alerts know only a price above or below a line, and a graduation without a condition.",
  "closed-candles": "The rule is about closed candles, and live alerts look at single trades.",
  "quote-token": "The unit names no quote token by its Solana address.",
  "zero-threshold": "A price is always above zero and never crosses that line.",
  "too-precise": "The threshold has more than 18 decimal places. It is not rounded.",
  "too-many-rules": "The live alerts are full.",
} as const;
const REFUSED = {
  "unreadable-list": "The watchlist cannot be read.",
  "unreadable-rule": "The rule cannot be read.",
  "other-owner": "The rule and the watchlist belong to different accounts.",
  "not-on-watchlist": "The token is not on the watchlist.",
  "no-channel": "The watchlist has no channel, so nobody would get the alert.",
} as const;
export type WatchlistRuleUnsupported = keyof typeof UNSUPPORTED;
export type WatchlistRuleRefusal = keyof typeof REFUSED;

/** What became of one saved rule. */
export type WatchlistRuleOutcome = {
  /** The place of the list in the input, and of the rule on it. `rule` is null if the list's rules cannot be read. */
  readonly list: number;
  readonly rule: number | null;
  /** The account that the rule itself names. Tell nobody else. Null if it cannot be read. */
  readonly ownerId: string | null;
  readonly ruleId: string | null;
} & (
  | { readonly status: "accepted"; readonly liveRuleId: string }
  | { readonly status: "unsupported"; readonly reason: WatchlistRuleUnsupported; readonly message: string }
  | { readonly status: "refused"; readonly reason: WatchlistRuleRefusal; readonly message: string });

export interface WatchlistAlertRecipient {
  readonly ownerId: string;
  /** The saved rules behind the alert. There are several if the user saved the same alert on several lists. */
  readonly rules: readonly { readonly watchlistId: string; readonly ruleId: string }[];
}

export interface WatchlistLivePlan {
  readonly network: LiveAlertNetwork;
  readonly priceRules: readonly PriceCrossRule[];
  readonly graduationRules: readonly AlertRule[];
  /** One for each rule in the input, and one for each list whose rules cannot be read. */
  readonly outcomes: readonly WatchlistRuleOutcome[];
  /** The one account that may get the alerts of this rule. Null for a rule that is not in the plan. */
  recipientOf(liveRuleId: string): WatchlistAlertRecipient | null;
}

/** A channel that can reach one account. */
export interface OwnerAlertChannel {
  readonly channel: Channel;
  /** From the live engine, `delivery` is a `LiveAlertDelivery`. Send it to this recipient only. */
  send(recipient: WatchlistAlertRecipient, delivery: Delivery): Promise<DeliveryResult>;
}

/** Most lists in one plan. */
export const MAX_LIVE_WATCHLISTS = 100_000;
/** As in `livePriceUnit`, which takes up to 10^18 base units. */
const MAX_PLACES = 18;
/** 30 days, as in `MarketAlertService`. */
const MAX_COOLDOWN = 2_592_000;
const thresholdPattern = /^(0|[1-9][0-9]{0,127})(?:\.([0-9]{1,30}))?$/u;
const unitPattern = /^quote:([1-9A-HJ-NP-Za-km-z]{32,44})-per-base-unit$/u;
const channelNames: readonly unknown[] = ["app", "telegram", "discord", "webhook"] satisfies Channel[];

type Line = Pick<PriceCrossRule, "direction" | "threshold" | "unit" | "bandBps"> & { readonly throttleSeconds: number };
/** What the engine has to watch. `line` is null for a graduation. */
interface Watch { readonly mint: string; readonly line: Line | null }
interface OwnList { readonly ownerId: string; readonly id: string; readonly mints: readonly unknown[]; readonly channels: readonly Channel[] }
interface LiveRule { readonly rule: AlertRule | PriceCrossRule; readonly ownerId: string; readonly saved: { watchlistId: string; ruleId: string }[] }

const isId = (value: unknown): value is string => typeof value === "string" && value.trim() !== "" && value.length <= 256;

/** An own copy without a prototype. Each field is read once. Null for anything that is no readable record. */
function copyOf(value: unknown): Readonly<Record<string, unknown>> | null {
  if (typeof value !== "object" || value === null) return null;
  try { return Object.assign(Object.create(null) as Record<string, unknown>, value); } catch { return null; }
}

/** An own copy, read by position. Null for anything that is no readable list of at most `most` values. */
function listOf(value: unknown, most: number): readonly unknown[] | null {
  try {
    if (!Array.isArray(value)) return null;
    const size: unknown = value.length, copy: unknown[] = [];
    if (typeof size !== "number" || !Number.isSafeInteger(size) || size < 0 || size > most) return null;
    for (let position = 0; position < size; position += 1) copy.push(value[position]);
    return copy;
  } catch { return null; }
}

function ownListOf({ ownerId, id, mints: given, channels: wanted }: Readonly<Record<string, unknown>>): OwnList | null {
  const mints = listOf(given, MAX_LIVE_RULES), channels = listOf(wanted, channelNames.length);
  if (!isId(ownerId) || !isId(id) || mints === null || channels === null || !channels.every(name => channelNames.includes(name))) return null;
  return { ownerId, id, mints, channels: channels as readonly Channel[] };
}

/** A price rule's exact line, or why there is none. */
function lineOf({ unit, cooldownSeconds, condition: given }: Readonly<Record<string, unknown>>): Line | WatchlistRuleUnsupported | "unreadable-rule" {
  const condition = copyOf(given);
  if (condition === null || typeof unit !== "string" || typeof cooldownSeconds !== "number" ||
      !Number.isSafeInteger(cooldownSeconds) || cooldownSeconds < 0 || cooldownSeconds > MAX_COOLDOWN) return "unreadable-rule";
  const { kind: direction, threshold: text } = condition;
  if (direction !== "above" && direction !== "below") return "condition";
  const digits = typeof text === "string" ? thresholdPattern.exec(text) : null;
  if (digits === null) return "unreadable-rule";
  const quoteMint = unitPattern.exec(unit)?.[1];
  if (quoteMint === undefined || !isSolanaAddress(quoteMint)) return "quote-token";
  // Only zeros at the end go. They do not change the number.
  const places = (digits[2] ?? "").replace(/0+$/u, "");
  if (places.length > MAX_PLACES) return "too-precise";
  const threshold = BigInt(digits[1]! + places);
  if (threshold === 0n) return "zero-threshold";
  return { direction, threshold, unit: livePriceUnit(quoteMint, 10n ** BigInt(places.length)), bandBps: 0, throttleSeconds: cooldownSeconds };
}

/** What a rule watches, or why it cannot run. First comes whether it may run at all. */
function watchOf(rule: Readonly<Record<string, unknown>>, list: OwnList, network: LiveAlertNetwork): Watch | WatchlistRuleUnsupported | WatchlistRuleRefusal {
  const { ownerId, mint, metric } = rule;
  if (!isId(rule.id) || !isId(ownerId) || typeof mint !== "string") return "unreadable-rule";
  if (ownerId !== list.ownerId) return "other-owner";
  if (!list.mints.includes(mint)) return "not-on-watchlist";
  if (list.channels.length === 0) return "no-channel";
  if (rule.network !== network) return "network";
  if (!isSolanaAddress(mint)) return "token";
  if (metric === "graduation") return rule.condition === undefined ? { mint, line: null } : "condition";
  if (metric !== "price") return "metric";
  if (rule.intervalSeconds !== undefined) return "closed-candles";
  const line = lineOf(rule);
  return typeof line === "string" ? line : { mint, line };
}

function isUnsupported(reason: WatchlistRuleUnsupported | WatchlistRuleRefusal): reason is WatchlistRuleUnsupported {
  return Object.hasOwn(UNSUPPORTED, reason);
}

/** Plan the live alerts of all accounts. Throws only for a wrong network or an unreadable input as a whole. */
export function planWatchlistLiveRules(input: {
  readonly network: LiveAlertNetwork;
  /** The host's lists of all accounts that want live alerts. */
  readonly watchlists: readonly WatchlistLiveList[];
}): WatchlistLivePlan {
  const { network, watchlists: given } = input;
  if (network !== "devnet" && network !== "localnet") throw new RangeError("live alerts support only devnet and localnet");
  const watchlists = listOf(given, MAX_LIVE_WATCHLISTS);
  if (watchlists === null) throw new TypeError("a plan needs a list of at most " + String(MAX_LIVE_WATCHLISTS) + " watchlists");

  const live: Record<string, LiveRule> = Object.create(null) as Record<string, LiveRule>;
  let size = 0;
  /** The live rule for what is watched, new or already there. Null when the live alerts are full. */
  const attach = ({ ownerId, id: watchlistId, channels }: OwnList, ruleId: string, { mint, line }: Watch): string | null => {
    const watched = line === null ? ["graduation"] : ["price", line.direction, line.threshold.toString(), line.unit, line.throttleSeconds];
    const id = "watchlist-live:" + createHash("sha256").update(JSON.stringify([network, ownerId, mint, ...watched])).digest("hex");
    if (live[id] === undefined) {
      if (size >= MAX_LIVE_RULES) return null;
      size += 1;
      live[id] = { rule: { id, source: { kind: "token", mint }, channels: [], ...line }, ownerId, saved: [] };
    }
    const { rule, saved } = live[id];
    for (const channel of channels) if (!rule.channels.includes(channel)) rule.channels.push(channel);
    saved.push({ watchlistId, ruleId });
    return id;
  };

  const outcomes = watchlists.flatMap((value, list): WatchlistRuleOutcome[] => {
    const fields = copyOf(value), own = fields && ownListOf(fields), rules = listOf(fields?.rules, MAX_LIVE_RULES);
    const stop = (rule: number | null, ownerId: string | null, ruleId: string | null, reason: WatchlistRuleUnsupported | WatchlistRuleRefusal): WatchlistRuleOutcome =>
      ({ list, rule, ownerId, ruleId, ...(isUnsupported(reason) ? { status: "unsupported", reason, message: UNSUPPORTED[reason] }
        : { status: "refused", reason, message: REFUSED[reason] }) });
    if (rules === null) return [stop(null, own?.ownerId ?? null, null, "unreadable-list")];
    return rules.map((entry, rule): WatchlistRuleOutcome => {
      const saved = copyOf(entry);
      const ownerId = isId(saved?.ownerId) ? saved.ownerId : null, ruleId = isId(saved?.id) ? saved.id : null;
      if (own === null) return stop(rule, ownerId, ruleId, "unreadable-list");
      if (saved === null || ruleId === null) return stop(rule, ownerId, ruleId, "unreadable-rule");
      const watch = watchOf(saved, own, network);
      if (typeof watch === "string") return stop(rule, ownerId, ruleId, watch);
      const liveRuleId = attach(own, ruleId, watch);
      return liveRuleId === null ? stop(rule, ownerId, ruleId, "too-many-rules") : { list, rule, ownerId, ruleId, status: "accepted", liveRuleId };
    });
  });

  const rules = Object.values(live).map(({ rule }) => rule);
  const isPrice = (rule: AlertRule | PriceCrossRule): rule is PriceCrossRule => "threshold" in rule;
  return {
    network, outcomes, priceRules: rules.filter(isPrice), graduationRules: rules.filter(rule => !isPrice(rule)),
    recipientOf(liveRuleId) {
      const found = live[liveRuleId];
      return found === undefined ? null : { ownerId: found.ownerId, rules: found.saved.map(saved => ({ ...saved })) };
    },
  };
}

/** Channels for `createLiveAlertEngine`. An alert goes to the owner of its rule. Without a known owner it goes to nobody. */
export function ownerChannels(plan: Pick<WatchlistLivePlan, "recipientOf">, adapters: readonly OwnerAlertChannel[]): AlertChannel[] {
  return adapters.map((adapter): AlertChannel => {
    const { channel } = adapter;
    return { channel, async send(delivery) {
      const recipient = plan.recipientOf(delivery.ruleId);
      return recipient === null ? { channel, ok: false, error: "no account has this alert in the plan, so it was not sent" }
        : adapter.send(recipient, delivery);
    } };
  });
}

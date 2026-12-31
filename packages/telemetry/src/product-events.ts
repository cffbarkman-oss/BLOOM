import { isProxy } from "node:util/types";
import { PRODUCT_EVENT_REFUSALS, redactLogFields, type RedactedLogValue } from "./gate-log-redaction.js";
import {
  marketplaceEventData, ownField, storedMarketplaceEventData, type MarketplaceEventData,
} from "./private-product-event-fields.js";

/** Closed product surfaces, not dynamic paths, labels or user-supplied names. */
export type ProductViewId = "home" | "launch" | "market" | "claims" | "support";

export type ProductEvent =
  | { readonly kind: "page_view"; readonly page: ProductViewId }
  | { readonly kind: "screen_view"; readonly screen: ProductViewId }
  | { readonly kind: "launch"; readonly step: "started" | "details_viewed" | "review_viewed" }
  | { readonly kind: "trade_intent"; readonly step: "started" | "review_viewed" }
  | { readonly kind: "claim_view" }
  | { readonly kind: "support"; readonly step: "opened" | "request_started" };

/**
 * The only address-bearing shape; transient at the trusted ingestion boundary.
 * An event with a `marketplace` part is a marketplace event. It never keeps a wallet.
 */
export type ProductAnalyticsInput = ProductEvent & {
  readonly synthetic: true;
  readonly walletAddress?: string;
  readonly marketplace?: MarketplaceEventData;
};

/**
 * Minimized stored event. The hour is assigned at ingestion, not client-supplied.
 * A wallet hash is still a sensitive pseudonym, not an anonymous identity.
 */
export type ProductAnalyticsRecord = ProductEvent & {
  readonly schemaVersion: 1;
  readonly synthetic: true;
  readonly hour: string;
  readonly walletHash?: string;
  readonly marketplace?: MarketplaceEventData;
};

export type ProductEventRefusal = typeof PRODUCT_EVENT_REFUSALS[number];

/** Why ingestion refused an event, and the facts of its payload that are safe to keep. */
export interface ProductEventRefusalDiagnostic {
  readonly reason: ProductEventRefusal;
  readonly fields: RedactedLogValue;
}

const VIEW_IDS = ["home", "launch", "market", "claims", "support"] as const;
const LAUNCH_STEPS = ["started", "details_viewed", "review_viewed"] as const;
const TRADE_INTENT_STEPS = ["started", "review_viewed"] as const;
const SUPPORT_STEPS = ["opened", "request_started"] as const;

function allowed<T extends string>(value: unknown, values: readonly T[]): value is T {
  return typeof value === "string" && (values as readonly string[]).includes(value);
}

function isPlain(input: unknown): input is object {
  if (typeof input !== "object" || input === null || isProxy(input)) return false;
  const prototype: unknown = Object.getPrototypeOf(input);
  return prototype === Object.prototype || prototype === null;
}

/** Read only own enumerable data descriptors. Never invoke a user accessor or proxy. */
function plainFields(input: unknown, maxKeys: number): Record<string, unknown> | null {
  if (!isPlain(input)) return null;
  const keys = Reflect.ownKeys(input);
  if (keys.length > maxKeys) return null;

  const fields: Record<string, unknown> = Object.create(null);
  for (const key of keys) {
    if (typeof key !== "string") return null;
    const descriptor = Object.getOwnPropertyDescriptor(input, key);
    if (!descriptor || !descriptor.enumerable || !Object.hasOwn(descriptor, "value")) return null;
    fields[key] = descriptor.value;
  }
  return fields;
}

function eventFromFields(fields: Record<string, unknown>): ProductEvent | null {
  switch (fields.kind) {
    case "page_view":
      return allowed(fields.page, VIEW_IDS) ? { kind: "page_view", page: fields.page } : null;
    case "screen_view":
      return allowed(fields.screen, VIEW_IDS) ? { kind: "screen_view", screen: fields.screen } : null;
    case "launch":
      return allowed(fields.step, LAUNCH_STEPS) ? { kind: "launch", step: fields.step } : null;
    case "trade_intent":
      return allowed(fields.step, TRADE_INTENT_STEPS) ? { kind: "trade_intent", step: fields.step } : null;
    case "claim_view":
      return { kind: "claim_view" };
    case "support":
      return allowed(fields.step, SUPPORT_STEPS) ? { kind: "support", step: fields.step } : null;
    default:
      return null;
  }
}

/**
 * Rebuilds a marketplace event from its allowed fields. Everything else is removed without being read:
 * unknown fields at every depth, all wallet addresses and hashes, balances and messages. Any other input
 * comes back as it is, because the strict checks refuse its unknown fields.
 */
function withoutPrivateFields(input: unknown, envelopeKeys: readonly string[]): unknown {
  if (!isPlain(input) || !Object.hasOwn(input, "marketplace")) return input;
  const read = (keys: readonly string[]) => Object.fromEntries(keys.map(key => [key, ownField(input, key)]));
  // Without an allowed event no `kind` is left, so the strict checks refuse it.
  const event = eventFromFields(read(["kind", "page", "screen", "step"]));
  return { ...read(envelopeKeys), ...event, marketplace: marketplaceEventData(ownField(input, "marketplace")) };
}

function onlyKnownFields(fields: Record<string, unknown>, event: ProductEvent, envelopeKeys: readonly string[]): boolean {
  const known = [...Object.keys(event), ...envelopeKeys];
  return Object.keys(fields).every(key => known.includes(key));
}

const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

/** Canonical base58 representation of exactly 32 bytes, not proof of ownership. */
function isAddress(value: unknown): value is string {
  if (typeof value !== "string" || value.length < 32 || value.length > 44) return false;
  let leadingZeros = 0;
  while (value[leadingZeros] === "1") leadingZeros += 1;
  let body = 0n;
  for (let i = leadingZeros; i < value.length; i += 1) {
    const digit = BASE58.indexOf(value[i]!);
    if (digit < 0) return false;
    body = body * 58n + BigInt(digit);
  }
  // No padded nonzero bodies. Leading '1' characters supply the zero bytes.
  const bytes = body === 0n ? 0 : Math.ceil(body.toString(16).length / 2);
  return leadingZeros + bytes === 32;
}

/** A canonical UTC whole hour, with calendar validity (not just lexical shape). */
export function isProductAnalyticsHour(value: unknown): value is string {
  if (typeof value !== "string" || value.length !== 24 || !/^\d{4}-\d{2}-\d{2}T\d{2}:00:00\.000Z$/.test(value)) return false;
  const time = new Date(value);
  return Number.isFinite(time.getTime()) && time.toISOString() === value;
}

function isWalletHash(value: unknown): value is string {
  return typeof value === "string" && value.length === 74 && /^wallet:v1:[0-9a-f]{64}$/.test(value);
}

function checkInput(input: unknown): ProductAnalyticsInput | ProductEventRefusal {
  // Four fields are the most an event has. With the higher limit, a payload with extras gets its exact reason.
  const fields = plainFields(withoutPrivateFields(input, ["synthetic"]), 48);
  if (!fields) return "malformed";
  if (fields.synthetic !== true) return "not-synthetic";
  const event = eventFromFields(fields);
  if (!event) return "unknown-event";
  if (!onlyKnownFields(fields, event, ["synthetic", "walletAddress", "marketplace"])) return "unexpected-field";
  if (Object.hasOwn(fields, "marketplace")) {
    return Object.freeze({ synthetic: true, ...event, marketplace: marketplaceEventData(fields.marketplace) });
  }
  if (Object.hasOwn(fields, "walletAddress")) {
    if (!isAddress(fields.walletAddress)) return "invalid-wallet";
    return Object.freeze({ synthetic: true, ...event, walletAddress: fields.walletAddress });
  }
  return Object.freeze({ synthetic: true, ...event });
}

/**
 * Strict v1 ingress schema: unknown keys, variants and metadata are rejected, not logged.
 * In a marketplace event they are removed instead, so its name and counts are not lost.
 */
export function validateProductAnalyticsInput(input: unknown): ProductAnalyticsInput | null {
  const checked = checkInput(input);
  return typeof checked === "string" ? null : checked;
}

/**
 * Explains a refusal without exposing the refused payload. It returns null exactly when
 * `validateProductAnalyticsInput` accepts the input. Pass the result to a logger as `details`, or keep
 * it as it is. A wallet address in the payload is redacted, not hashed. Never log the payload itself elsewhere.
 */
export function explainProductEventRefusal(input: unknown): ProductEventRefusalDiagnostic | null {
  const checked = checkInput(input);
  return typeof checked === "string" ? Object.freeze({ reason: checked, fields: redactLogFields(input) }) : null;
}

/**
 * Revalidate and reconstruct sink/read inputs. Hash shape alone does not prove
 * that the trusted ingestion pipeline generated a hash or checked consent.
 * A marketplace record with a wallet hash or a private field is refused too.
 */
export function validateProductAnalyticsRecord(input: unknown): ProductAnalyticsRecord | null {
  const fields = plainFields(input, 6);
  if (!fields || fields.synthetic !== true || fields.schemaVersion !== 1 || !isProductAnalyticsHour(fields.hour)) return null;
  const event = eventFromFields(fields);
  if (!event || !onlyKnownFields(fields, event, ["schemaVersion", "synthetic", "hour", "walletHash", "marketplace"])) return null;
  const envelope = { schemaVersion: 1 as const, synthetic: true as const, hour: fields.hour, ...event };
  if (Object.hasOwn(fields, "marketplace")) {
    const marketplace = storedMarketplaceEventData(fields.marketplace);
    return marketplace === null || Object.hasOwn(fields, "walletHash") ? null : Object.freeze({ ...envelope, marketplace });
  }
  if (Object.hasOwn(fields, "walletHash")) {
    if (!isWalletHash(fields.walletHash)) return null;
    return Object.freeze({ ...envelope, walletHash: fields.walletHash });
  }
  return Object.freeze(envelope);
}

/** The record that a sink may store. Private fields of a marketplace record are removed first, then it is validated. */
export function storableProductAnalyticsRecord(input: unknown): ProductAnalyticsRecord | null {
  return validateProductAnalyticsRecord(withoutPrivateFields(input, ["schemaVersion", "synthetic", "hour"]));
}

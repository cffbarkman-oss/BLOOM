/**
 * Display badges derived from a Believe coin record.
 *
 * The record carries product-side state that a token page should show without interpreting: presale,
 * verification, whether creator fees are blocked, a health label and the launch source. Each badge names the
 * field it came from, so a reader can tell a product label from a chain fact.
 *
 * The function checks the record's shape at runtime, because a record can reach it hand-built or cast from
 * captured JSON instead of through `parseBelieveCoinRecord`:
 * - the record must be a non-null, non-array object;
 * - `blockCreatorFees` must be a boolean, and only `true` adds the creator-fees badge;
 * - `coinHealth`, `source` and `vanityId` must each be a string or null. A string with no visible text
 *   (empty, or only whitespace, control or format characters) adds no badge, so no label ends in a bare
 *   prefix such as "Health: ". A visible value is shown without its leading and trailing blank characters.
 *
 * Any other shape throws a `TypeError` naming the field and the type found, never the value itself.
 */

import type { BelieveCoinRecord } from "./believe-record.js";

export type BadgeTone = "info" | "good" | "warn" | "neutral";

export interface BelieveBadge {
  id: string;
  label: string;
  tone: BadgeTone;
  /** The record field the badge was derived from. */
  field: string;
}

/**
 * Leading and trailing characters that render as nothing: whitespace, control and format characters.
 * The trailing pattern starts only right after a visible character. So a long inner blank run is scanned
 * once, not once per start position. An unanchored `[...]+$` is quadratic there.
 */
const LEADING_BLANK = /^[\p{White_Space}\p{Cc}\p{Cf}]+/u;
const TRAILING_BLANK = /(?<![\p{White_Space}\p{Cc}\p{Cf}])[\p{White_Space}\p{Cc}\p{Cf}]+$/u;

function typeName(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value;
}

/** A string-or-null record field as display text: null when absent or blank, else the trimmed value. */
function optionalText(value: unknown, field: "coinHealth" | "source" | "vanityId"): string | null {
  if (value === null) return null;
  if (typeof value !== "string") {
    throw new TypeError("believeBadges: record." + field + " must be a string or null, got " + typeName(value));
  }
  const text = value.replace(LEADING_BLANK, "").replace(TRAILING_BLANK, "");
  return text.length > 0 ? text : null;
}

export function believeBadges(record: BelieveCoinRecord): BelieveBadge[] {
  const input: unknown = record;
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new TypeError("believeBadges: record must be an object, got " + typeName(input));
  }
  const blockCreatorFees: unknown = record.blockCreatorFees;
  if (typeof blockCreatorFees !== "boolean") {
    throw new TypeError("believeBadges: record.blockCreatorFees must be a boolean, got " + typeName(blockCreatorFees));
  }
  const coinHealth = optionalText(record.coinHealth, "coinHealth");
  const source = optionalText(record.source, "source");
  const vanityId = optionalText(record.vanityId, "vanityId");

  const badges: BelieveBadge[] = [];
  if (record.status === "IN_PRESALE") {
    badges.push({ id: "presale", label: "Pre-sale", tone: "info", field: "status" });
  }
  if (record.verificationStatus === "UNVERIFIED") {
    badges.push({ id: "unverified", label: "Unverified", tone: "warn", field: "verificationStatus" });
  }
  if (blockCreatorFees === true) {
    badges.push({ id: "creator-fees-blocked", label: "Creator fees blocked", tone: "warn", field: "blockCreatorFees" });
  }
  if (coinHealth !== null) {
    const tone: BadgeTone = coinHealth === "GOOD" ? "good" : coinHealth === "BAD" ? "warn" : "neutral";
    badges.push({ id: "health", label: "Health: " + coinHealth, tone, field: "flags.coinHealth" });
  }
  if (source !== null) {
    badges.push({ id: "source", label: "Launched on " + source, tone: "neutral", field: "flags.source" });
  }
  if (vanityId !== null) {
    badges.push({ id: "vanity", label: "Vanity " + vanityId, tone: "neutral", field: "vanityId" });
  }
  return badges;
}

/**
 * Display badges derived from a Believe coin record.
 *
 * The record carries product-side state that a token page should show without interpreting: presale,
 * verification, whether creator fees are blocked, a health label and the launch source. Each badge names the
 * field it came from, so a reader can tell a product label from a chain fact.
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

export function believeBadges(record: BelieveCoinRecord): BelieveBadge[] {
  const badges: BelieveBadge[] = [];
  if (record.status === "IN_PRESALE") {
    badges.push({ id: "presale", label: "Pre-sale", tone: "info", field: "status" });
  }
  if (record.verificationStatus === "UNVERIFIED") {
    badges.push({ id: "unverified", label: "Unverified", tone: "warn", field: "verificationStatus" });
  }
  if (record.blockCreatorFees) {
    badges.push({ id: "creator-fees-blocked", label: "Creator fees blocked", tone: "warn", field: "blockCreatorFees" });
  }
  if (record.coinHealth !== null) {
    const tone: BadgeTone = record.coinHealth === "GOOD" ? "good" : record.coinHealth === "BAD" ? "warn" : "neutral";
    badges.push({ id: "health", label: "Health: " + record.coinHealth, tone, field: "flags.coinHealth" });
  }
  if (record.source !== null) {
    badges.push({ id: "source", label: "Launched on " + record.source, tone: "neutral", field: "flags.source" });
  }
  if (record.vanityId !== null) {
    badges.push({ id: "vanity", label: "Vanity " + record.vanityId, tone: "neutral", field: "vanityId" });
  }
  return badges;
}

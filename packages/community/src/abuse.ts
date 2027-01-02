import { domainToASCII } from "node:url";
import { rollingBudget } from "@bark/api";
import { requireReconCompliance } from "@bark/compliance";
import { requireRead } from "./moderation.js";
import { assertId, assertTime } from "./moderation-rules.js";
import { comparableText, textReadings } from "./policy.js";
import { validateAllowedHosts } from "./sanitize.js";
import type { CommunityIdentity, MarkupNode } from "./types.js";

/** Advisory content-review signals, not reports of verified misconduct.
 * No defaults: the host supplies these synthetic thresholds explicitly.
 * TODO(Q04): approved conduct, escalation, domain and review policy.
 * TODO(Q07): approved appeals and adjudication. */
export const ABUSE_REASONS = Object.freeze([
  "repeated-content", "link-shortener", "lookalike-domain", "address-poisoning",
  "mass-mention", "room-raid", "new-account-raid", "slow-mode",
] as const);
export type AbuseReason = typeof ABUSE_REASONS[number];

export interface AbusePolicy {
  readonly synthetic: true;
  readonly windowSeconds: number;
  readonly duplicateWindowSeconds: number;
  readonly massMentionMin: number;
  readonly addressEdgeLength: number;
  readonly shortenerHosts: readonly string[];
  readonly protectedHosts: readonly string[];
  readonly roomMax: number;
  readonly newAccountSeconds: number;
  readonly newAccountMax: number;
  readonly slowModeSeconds: number;
}
export interface AbusePrior {
  readonly authorId: string;
  readonly at: number;
  readonly accountCreatedAt: number | null;
  /** null for a charge when its content must not be inspected by this submission. */
  readonly content: readonly MarkupNode[] | null;
}
export interface AbuseInput {
  readonly now: number;
  readonly authorId: string;
  /** Trusted host creation timestamp only; null = unknown, never trusted old. */
  readonly accountCreatedAt: number | null;
  readonly content: readonly MarkupNode[];
  /** Same thread only. Caller must filter to current viewer-visible content;
   * only accepted charges enter room budgets. No caller-supplied thread scope. */
  readonly prior: readonly AbusePrior[];
  readonly room: boolean;
}
export interface AbuseAssessment {
  readonly synthetic: true;
  readonly reasons: readonly AbuseReason[];
  /** null is not a safety verdict; only that this configured guard did not throttle. */
  readonly retryAfterSeconds: number | null;
}
export interface AbuseEvidence {
  readonly synthetic: true;
  /** Opaque host-generated case reference, never original content. */
  readonly id: string;
  readonly at: number;
  readonly assessment: AbuseAssessment;
  readonly appeal: "unfiled" | "pending";
}
export interface AbuseReviewRow {
  readonly synthetic: true;
  readonly id: string;
  readonly at: number;
  readonly reasons: readonly AbuseReason[];
  readonly retryAfterSeconds: number | null;
  readonly appeal: "unfiled" | "pending";
  readonly disposition: "pending-review";
}
export interface AbuseMetrics {
  readonly synthetic: true;
  readonly total: number;
  readonly pendingAppeals: number;
  readonly counts: Readonly<Record<AbuseReason, number>>;
}

function invalid(): never { throw new Error("Invalid synthetic abuse input"); }
function shape(value: unknown, keys: readonly string[]): asserts value is Record<string, unknown> {
  if (!value || typeof value !== "object" || ![Object.prototype, null].includes(Object.getPrototypeOf(value)) ||
      Reflect.ownKeys(value).length !== keys.length ||
      keys.some(key => {
        const descriptor = Object.getOwnPropertyDescriptor(value, key);
        return !descriptor?.enumerable || !("value" in descriptor);
      })) invalid();
}
function integer(value: unknown, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max) invalid();
  return value;
}
function denseArray(value: unknown, max: number): readonly unknown[] {
  if (!Array.isArray(value) || value.length > max || Reflect.ownKeys(value).length !== value.length + 1) invalid();
  for (let i = 0; i < value.length; i++) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(i));
    if (!descriptor?.enumerable || !("value" in descriptor)) invalid();
  }
  return value;
}
function hosts(value: unknown): readonly string[] {
  const array = denseArray(value, 100);
  if (!array.every(host => typeof host === "string") || new Set(array).size !== array.length) invalid();
  validateAllowedHosts(array as readonly string[]);
  return Object.freeze([...array] as string[]);
}

export function parseAbusePolicy(value: unknown): AbusePolicy {
  requireReconCompliance("privacy");
  shape(value, ["synthetic", "windowSeconds", "duplicateWindowSeconds", "massMentionMin", "addressEdgeLength",
    "shortenerHosts", "protectedHosts", "roomMax", "newAccountSeconds", "newAccountMax", "slowModeSeconds"]);
  if (value.synthetic !== true) invalid();
  return Object.freeze({
    synthetic: true,
    windowSeconds: integer(value.windowSeconds, 1, 86_400),
    duplicateWindowSeconds: integer(value.duplicateWindowSeconds, 1, 86_400),
    massMentionMin: integer(value.massMentionMin, 1, 1000),
    addressEdgeLength: integer(value.addressEdgeLength, 4, 12),
    shortenerHosts: hosts(value.shortenerHosts), protectedHosts: hosts(value.protectedHosts),
    roomMax: integer(value.roomMax, 1, 10_000),
    newAccountSeconds: integer(value.newAccountSeconds, 1, 31_536_000),
    newAccountMax: integer(value.newAccountMax, 1, 10_000),
    slowModeSeconds: integer(value.slowModeSeconds, 1, 86_400),
  });
}

function isThrottle(reason: AbuseReason): boolean {
  return reason === "room-raid" || reason === "new-account-raid" || reason === "slow-mode";
}
/** Structural replay validation stays available even when fresh assessments
 * and exports are forbidden by profile. Reopen cannot release a prior hold. */
export function validateAbuseAssessment(value: unknown): asserts value is AbuseAssessment {
  shape(value, ["synthetic", "reasons", "retryAfterSeconds"]);
  if (value.synthetic !== true) invalid();
  let previous = -1;
  const reasons = denseArray(value.reasons, ABUSE_REASONS.length);
  for (const reason of reasons) {
    const position = ABUSE_REASONS.indexOf(reason as AbuseReason);
    if (position <= previous) invalid();
    previous = position;
  }
  if (reasons.some(reason => isThrottle(reason as AbuseReason))) integer(value.retryAfterSeconds, 1, 86_400);
  else if (value.retryAfterSeconds !== null) invalid();
}
export function validateAbuseEvidence(value: unknown): asserts value is AbuseEvidence {
  shape(value, ["synthetic", "id", "at", "assessment", "appeal"]);
  if (value.synthetic !== true || (value.appeal !== "unfiled" && value.appeal !== "pending")) invalid();
  assertId(value.id as string);
  assertTime(value.at as number);
  validateAbuseAssessment(value.assessment);
  if (!value.assessment.reasons.length) invalid();
}
/** Transition only. Trusted owning domain must bind the affected actor and
 * persist the appeal. No reviewer assignment or release is implied. */
export function pendingAbuseAppeal(evidence: AbuseEvidence): AbuseEvidence {
  validateAbuseEvidence(evidence);
  if (evidence.appeal !== "unfiled") invalid();
  return { ...structuredClone(evidence), appeal: "pending" };
}

interface Content {
  readonly text: string;
  readonly links: readonly string[];
  readonly size: number;
}
function collect(content: unknown): Content {
  const nodes = denseArray(content, 16_000);
  const texts: string[] = [], links: string[] = [];
  let size = 0;
  for (const node of nodes) {
    if (!node || typeof node !== "object") invalid();
    const kind = Object.getOwnPropertyDescriptor(node, "kind")?.value;
    shape(node, kind === "link" ? ["kind", "text", "href"] : ["kind", "text"]);
    if (kind !== "link" && kind !== "text" && kind !== "strong" && kind !== "emphasis" && kind !== "code") invalid();
    if (typeof node.text !== "string") invalid();
    size += node.text.length;
    texts.push(node.text);
    if (kind === "link") {
      if (typeof node.href !== "string") invalid();
      size += node.href.length;
      links.push(node.href);
    }
    if (size > 32_000) invalid();
  }
  return { text: texts.join(""), links, size };
}
function duplicateKey(content: Content): string {
  return JSON.stringify([comparableText(content.text), content.links]);
}
function candidateHosts(links: readonly string[], readings: readonly string[]): Set<string> {
  const candidates = new Set<string>();
  const add = (value: string) => {
    try {
      // URL parsing only, no DNS or external fetch.
      const hostname = new URL(value).hostname.toLowerCase().replace(/\.$/, "");
      if (hostname && hostname.length <= 253) candidates.add(hostname);
    } catch { /* malformed candidates remain subject to existing admission */ }
  };
  for (const link of links) add(link);
  for (const text of readings) {
    for (const match of text.matchAll(/https?:\/\/[^\s<>"'`]+/giu)) add(match[0]);
    // Plain hostname-like words can be suspicious even without any clickable URL.
    for (const match of text.matchAll(/(?<![\p{L}\p{N}-])[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu)) {
      const token = match[0];
      if (token.length > 253 || !/^\p{L}/u.test(token.split(".").at(-1)!)) continue;
      const ascii = domainToASCII(token).toLowerCase();
      if (ascii && ascii.length <= 253) candidates.add(ascii);
    }
  }
  return candidates;
}

function hostMatches(candidate: string, reference: string): boolean {
  return candidate === reference || candidate.endsWith("." + reference);
}
function skeleton(label: string): string {
  return label.replace(/0/g, "o").replace(/1/g, "l").replace(/5/g, "s").replace(/-/g, "");
}
/** At most one edit on a short comparable label. This is not a registry,
 * Unicode identity verdict, PSL parser or proof of destination safety. */
function nearLabel(a: string, b: string): boolean {
  if (a.length < 4 || b.length < 4 || Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++edits > 1) return false;
    if (a.length >= b.length) i++;
    if (b.length >= a.length) j++;
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}
function looksLikeHost(candidate: string, protectedHost: string): boolean {
  if (hostMatches(candidate, protectedHost)) return false;
  const labels = candidate.split("."), reference = protectedHost.split(".");
  // Embedded exact protected name or punycode in a candidate domain needs review.
  if (candidate.includes(protectedHost + ".") || labels.some(label => label.startsWith("xn--"))) return true;
  // Compare corresponding registrant-like labels without inventing a PSL: the
  // brand label is the one before the suffix, so app.example.com compares on
  // example, also on a different suffix. Multi-label suffixes are not modelled.
  const wanted = skeleton(reference.at(-2)!);
  return labels.slice(0, -1).some(label => {
    const seen = skeleton(label);
    return seen === wanted || nearLabel(seen, wanted);
  });
}
function addressTokens(readings: readonly string[]): Set<string> {
  // Lexical address-like Base58 tokens only. No derivation, decoding,
  // ownership proof, account lookup or funds.
  return new Set(readings.flatMap(text =>
    [...text.matchAll(/(?<![0-9A-Za-z])[1-9A-HJ-NP-Za-km-z]{32,44}(?![0-9A-Za-z])/g)].map(match => match[0])));
}
function massMention(text: string, min: number): boolean {
  const mentions = [...text.matchAll(/(?<![\p{L}\p{N}_@])@([A-Za-z0-9_]{1,32})(?![A-Za-z0-9_])/gu)];
  return mentions.length >= min || mentions.some(mention => /^(?:everyone|here)$/i.test(mention[1]!));
}
function edgeKey(address: string, edge: number): string {
  return address.slice(0, edge) + ":" + address.slice(-edge);
}
function isNew(created: number | null, at: number, policy: AbusePolicy): boolean {
  if (created === null) return true;
  integer(created, 0, at);
  return at - created < policy.newAccountSeconds;
}

/** Bounded deterministic assessment of trusted synthetic content and context.
 * Positive signals only enter a pending moderation review; absence of signals
 * cannot authorize a post or relax an existing admission or rate limit. */
export function assessAbuse(input: AbuseInput, policy: AbusePolicy): AbuseAssessment {
  const config = parseAbusePolicy(policy);
  shape(input, ["now", "authorId", "accountCreatedAt", "content", "prior", "room"]);
  assertTime(input.now);
  assertId(input.authorId);
  if (typeof input.room !== "boolean") invalid();
  const newAccount = isNew(input.accountCreatedAt, input.now, config);
  const content = collect(input.content), currentKey = duplicateKey(content), readings = textReadings(content.text);
  const reasons = new Set<AbuseReason>();
  const edges = new Map<string, { first: string; multiple: boolean }>();
  const roomTimes: number[] = [], newTimes: number[] = [], authorTimes: number[] = [];
  let contextSize = content.size;
  for (const row of denseArray(input.prior, 10_000)) {
    shape(row, ["authorId", "at", "accountCreatedAt", "content"]);
    const at = integer(row.at, 0, input.now);
    assertId(row.authorId as string);
    const fresh = isNew(row.accountCreatedAt as number | null, at, config);
    if (input.room) {
      roomTimes.push(at);
      if (fresh) newTimes.push(at);
      if (row.authorId === input.authorId) authorTimes.push(at);
    }
    if (row.content === null) continue;
    const previous = collect(row.content);
    contextSize += previous.size;
    if (contextSize > 2_000_000) invalid(); // no silent truncation
    if (input.now - at < config.duplicateWindowSeconds && duplicateKey(previous) === currentKey)
      reasons.add("repeated-content");
    if (input.now - at < config.windowSeconds) {
      for (const address of addressTokens(textReadings(previous.text))) {
        const key = edgeKey(address, config.addressEdgeLength), existing = edges.get(key);
        if (existing) {
          if (existing.first !== address) existing.multiple = true;
        } else edges.set(key, { first: address, multiple: false });
      }
    }
  }
  for (const host of candidateHosts(content.links, readings)) {
    if (config.shortenerHosts.some(reference => hostMatches(host, reference))) reasons.add("link-shortener");
    if (config.protectedHosts.some(reference => looksLikeHost(host, reference)) &&
        !config.protectedHosts.some(reference => hostMatches(host, reference))) reasons.add("lookalike-domain");
  }
  for (const address of addressTokens(readings)) {
    const existing = edges.get(edgeKey(address, config.addressEdgeLength));
    if (existing && (existing.first !== address || existing.multiple)) reasons.add("address-poisoning");
  }
  if (readings.some(text => massMention(text, config.massMentionMin))) reasons.add("mass-mention");

  let retryAfterSeconds = 0;
  if (input.room) {
    const budget = (reason: AbuseReason, max: number, windowSeconds: number, times: readonly number[]) => {
      const result = rollingBudget({ max, windowSeconds }, times, input.now);
      if (!result.allowed) { reasons.add(reason); retryAfterSeconds = Math.max(retryAfterSeconds, result.retryAfterSeconds); }
    };
    budget("room-raid", config.roomMax, config.windowSeconds, roomTimes);
    if (newAccount) budget("new-account-raid", config.newAccountMax, config.windowSeconds, newTimes);
    budget("slow-mode", 1, config.slowModeSeconds, authorTimes);
  }
  requireReconCompliance("privacy");
  return { synthetic: true, reasons: ABUSE_REASONS.filter(reason => reasons.has(reason)),
    retryAfterSeconds: retryAfterSeconds || null };
}

function reviewRows(identity: CommunityIdentity, evidence: readonly AbuseEvidence[]): AbuseReviewRow[] {
  requireReconCompliance("privacy");
  requireRead(identity);
  if (!Array.isArray(identity.roles) || !identity.roles.some(grant =>
    grant.role === "bark-moderator" && !Object.hasOwn(grant, "projectId"))) throw new Error("Abuse review access denied");
  const seen = new Set<string>();
  const cases: AbuseReviewRow[] = [];
  for (const row of evidence) {
    validateAbuseEvidence(row);
    if (seen.has(row.id)) invalid();
    seen.add(row.id);
    cases.push({ synthetic: true, id: row.id, at: row.at, reasons: [...row.assessment.reasons],
      retryAfterSeconds: row.assessment.retryAfterSeconds, appeal: row.appeal, disposition: "pending-review" });
  }
  requireReconCompliance("privacy");
  return cases;
}
/** Restricted false-positive review worklist. No content, scope, destination,
 * address, author identity or reporter identity is exported.
 * TODO(frontier: F14) No real-data moderation export or retention schedule
 * until Q05 approval and independent qualification. */
export function abuseReviewExport(identity: CommunityIdentity, evidence: readonly AbuseEvidence[]): readonly AbuseReviewRow[] {
  return reviewRows(identity, evidence);
}
export function abuseMetrics(identity: CommunityIdentity, evidence: readonly AbuseEvidence[]): AbuseMetrics {
  const rows = reviewRows(identity, evidence);
  const counts = Object.fromEntries(ABUSE_REASONS.map(reason => [reason, 0])) as Record<AbuseReason, number>;
  for (const row of rows) for (const reason of row.reasons) counts[reason]++;
  return { synthetic: true, total: rows.length, pendingAppeals: rows.filter(row => row.appeal === "pending").length, counts };
}

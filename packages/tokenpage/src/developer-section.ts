/**
 * The developer history section of a token page (docs/TOKEN_PAGE_SPEC.md section 4.6).
 *
 * User question: has whoever deployed this token built tokens before, and what was last observed on
 * them? The section answers with facts only:
 *
 * - The deployer address and the wallet age of the deployer always appear together. A wallet age can
 *   only be supplied inside an observed deployer, and the two share one line.
 * - Each prior token shows its last observed activity: an activity kind, when it happened, who
 *   observed it and when, and what the read covers. When no activity read answered, it says
 *   "unknown" or "unavailable". There is no status label and no day-count threshold: spec section
 *   4.6 retired both the old status label and its threshold replacement, and the methodology for any
 *   such classification is unapproved. The builder never emits those labels and refuses caller
 *   wording that contains them.
 * - The rollup line is the single most recent activity observed across the examined prior tokens,
 *   with its observation time and the number of tokens whose activity read answered. A token nobody
 *   could read may hold later activity, so the line always states how many of them were read. It names
 *   a read scope only when every answered read stated that same scope.
 * - Coverage is stated as examined/total. A source that is not an address-wide census gives total
 *   null: the count is then "at least" the examined tokens, and an empty list is never "no prior
 *   tokens".
 * - Attribution confidence (are these prior tokens really this deployer's?) is always stated. Low,
 *   unknown and unavailable confidence say so in plain words and mark the list as tentative; a
 *   missing confidence never reads as high.
 *
 * Pure, like the other sections: every fact is passed in, nothing is fetched, and the output is a value
 * a renderer draws without deciding anything. Composing this section leaves the R2 disclosure policy
 * (Q05) as it is: developer history stays unavailable on the wire until that question gets an answer.
 *
 * Proposal: the activity kinds and the sentence wording follow spec section 4.6 and wireframe section
 * 8.3. The attribution methodology itself stays an open question (spec section 4.6, open Decision 1).
 */

/** Activity kinds a read can report or cover (spec section 4.6). */
export const DEVELOPER_ACTIVITY_KINDS = ["trade", "liquidity-withdrawal", "authority-change"] as const;
export type DeveloperActivityKind = (typeof DEVELOPER_ACTIVITY_KINDS)[number];

export const DEVELOPER_ATTRIBUTION_LEVELS = ["low", "medium", "high"] as const;
export type DeveloperAttributionLevel = (typeof DEVELOPER_ATTRIBUTION_LEVELS)[number];

/** Latest instant the section can print: 9999-12-31T23:59:59Z, in unix seconds. */
export const DEVELOPER_SECTION_MAX_UNIX_SECONDS = 253_402_300_799;

/** A read that ran but could not resolve the fact. */
interface UnknownFact {
  state: "unknown";
  reason: string;
  source: string;
  /** Unix seconds of the attempt. */
  observedAt: number;
}

/** No read could be made. */
interface UnavailableFact {
  state: "unavailable";
  reason: string;
}

/** The deployer wallet's earliest activity a source saw. The wallet can be older than that. */
export type DeveloperWalletAgeFact =
  | { state: "observed"; /** Unix seconds. */ firstActivityAt: number; source: string; /** Unix seconds. */ observedAt: number }
  | UnknownFact
  | UnavailableFact;

/** The deployer of the page's token. A wallet age exists only inside an observed deployer. */
export type DeveloperDeployerFact =
  | { state: "observed"; address: string; walletAge: DeveloperWalletAgeFact }
  | UnknownFact
  | UnavailableFact;

/** The last activity a read found on one prior token. */
export type DeveloperLastActivityFact =
  | {
    state: "observed";
    /** The activity kind; null when the source reported a time but no kind. */
    kind: DeveloperActivityKind | null;
    /** Unix seconds of the activity itself (block time). */
    activityAt: number;
    /** Activity kinds the read examines; null when the source did not state them. */
    covers: readonly DeveloperActivityKind[] | null;
    source: string;
    /** Unix seconds of the read. */
    observedAt: number;
  }
  | {
    /** The read examined the kinds it covers and found none. Needs a stated scope to mean anything. */
    state: "none-observed";
    covers: readonly DeveloperActivityKind[];
    source: string;
    observedAt: number;
  }
  | UnknownFact
  | UnavailableFact;

export interface DeveloperPriorTokenFact {
  mint: string;
  /** Unix seconds of the prior token's launch. */
  launchedAt: number;
  lastActivity: DeveloperLastActivityFact;
}

/** The deployer's prior tokens as one source read them. */
export type DeveloperPriorTokensFact =
  | {
    state: "observed";
    /** The prior tokens examined; the examined count is this list's length. */
    tokens: readonly DeveloperPriorTokenFact[];
    /** The deployer's total prior token count from a census; null when the source is not one. */
    total: number | null;
    source: string;
    observedAt: number;
  }
  | UnknownFact
  | UnavailableFact;

/** Confidence that the prior tokens belong to this deployer. */
export type DeveloperAttributionFact =
  | {
    state: "observed";
    level: DeveloperAttributionLevel;
    /** What the attribution rests on, for example "creator field of each launch record". */
    basis: string;
    source: string;
    observedAt: number;
  }
  | UnknownFact
  | UnavailableFact;

export interface DeveloperSectionInput {
  /** The token the page is about. It can never be one of its own prior tokens. */
  mint: string;
  deployer: DeveloperDeployerFact;
  priorTokens: DeveloperPriorTokensFact;
  attribution: DeveloperAttributionFact;
  /** Unix seconds when the section is composed. */
  now: number;
}

export type DeveloperFactState = "observed" | "unknown" | "unavailable";
export type DeveloperActivityState = "observed" | "none-observed" | "unknown" | "unavailable";

export interface DeveloperWalletAgeLine {
  state: DeveloperFactState;
  firstActivityAt: number | null;
  /** now minus firstActivityAt: a lower bound on the wallet's age. */
  atLeastSeconds: number | null;
  source: string | null;
  observedAt: number | null;
  reason: string | null;
}

export type DeveloperDeployerLine =
  | { state: "observed"; address: string; walletAge: DeveloperWalletAgeLine; text: string }
  | {
    state: "unknown" | "unavailable";
    address: null;
    walletAge: null;
    source: string | null;
    observedAt: number | null;
    reason: string;
    text: string;
  };

export interface DeveloperActivityLine {
  state: DeveloperActivityState;
  kind: DeveloperActivityKind | null;
  activityAt: number | null;
  covers: readonly DeveloperActivityKind[] | null;
  source: string | null;
  observedAt: number | null;
  reason: string | null;
  /** What an answered read covers and cannot show; null when no read answered. */
  limitation: string | null;
  text: string;
}

export interface DeveloperPriorTokenRow {
  mint: string;
  launchedAt: number;
  lastActivity: DeveloperActivityLine;
}

export interface DeveloperPriorTokens {
  state: DeveloperFactState;
  /** "exact" when a census total is known; otherwise "at-least" the number of examined tokens. Null unless observed. */
  count: { bound: "exact" | "at-least"; value: number } | null;
  /** Examined prior tokens over the census total (null when there is no census). Null unless observed. */
  coverage: { examined: number; total: number | null } | null;
  /** Prior tokens, newest launch first, then by mint. */
  tokens: DeveloperPriorTokenRow[];
  source: string | null;
  observedAt: number | null;
  reason: string | null;
  text: string;
}

export interface DeveloperActivityRollup {
  state: DeveloperActivityState;
  /** The prior token with the most recent observed activity, or null unless observed. */
  mint: string | null;
  kind: DeveloperActivityKind | null;
  activityAt: number | null;
  source: string | null;
  /**
   * Observed: when that activity was read. None-observed: the earliest answered read, so every read that
   * found nothing is at least this recent. Null otherwise.
   */
  observedAt: number | null;
  /** Prior tokens whose activity read answered (observed or none-observed), out of those examined. */
  coverage: { answered: number; examined: number };
  text: string;
}

export interface DeveloperAttributionLine {
  state: DeveloperFactState;
  level: DeveloperAttributionLevel | null;
  basis: string | null;
  source: string | null;
  observedAt: number | null;
  reason: string | null;
  /** True unless the level is medium or high: the prior-token list is then not to be read as confirmed. */
  tentative: boolean;
  text: string;
}

export interface DeveloperSection {
  mint: string;
  /** The deployer read's state: the section resolves only when the deployer is known. */
  state: DeveloperFactState;
  deployer: DeveloperDeployerLine;
  priorTokens: DeveloperPriorTokens;
  lastActivity: DeveloperActivityRollup;
  attribution: DeveloperAttributionLine;
  /** Summary lines in display order: deployer and wallet age, prior tokens, rollup, attribution. */
  summary: string[];
  /** Unix seconds when the section was composed. */
  generatedAt: number;
}

const DAY_SECONDS = 86_400;

/**
 * Status labels the spec retired (section 4.6). Screened in caller wording so no input can put them
 * back on the page. Identifiers (mints, addresses) are not wording and are not screened.
 */
const RETIRED_STATUS_LABEL = /abandon|inactiv|\bactive\b/i;
const CONTROL = /[\u0000-\u001f\u007f]/;

const KIND_TEXT: Record<DeveloperActivityKind, { one: string; many: string }> = {
  "trade": { one: "trade", many: "trades" },
  "liquidity-withdrawal": { one: "liquidity withdrawal", many: "liquidity withdrawals" },
  "authority-change": { one: "mint/freeze authority change", many: "mint/freeze authority changes" },
};

const OFF_CHAIN =
  "Off-chain signals such as social presence and team communication are not covered, and no project status is inferred from this.";

/** Messages name the field only; rejected input is never echoed. */
function fail(field: string, message: string): never {
  throw new TypeError("developer section " + field + ": " + message);
}

function record(value: unknown, field: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) fail(field, "must be an object");
  return value as Record<string, unknown>;
}

function identifier(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim().length === 0 || CONTROL.test(value)) {
    fail(field, "must be a non-empty string without control characters");
  }
  return value;
}

function wording(value: unknown, field: string): string {
  const text = identifier(value, field);
  if (RETIRED_STATUS_LABEL.test(text.normalize("NFKC"))) fail(field, "uses a retired status label");
  return text;
}

function unixSeconds(value: unknown, field: string, notAfter: number): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    fail(field, "must be a nonnegative integer of unix seconds");
  }
  if (value > notAfter) fail(field, "is later than the time it is read or composed at");
  return value;
}

function iso(seconds: number): string {
  return new Date(seconds * 1000).toISOString().replace(".000Z", "Z");
}

function plural(count: number, one: string, many: string): string {
  return count.toString() + " " + (count === 1 ? one : many);
}

function listing(items: readonly string[]): string {
  return items.length === 1 ? items[0] ?? "" : items.slice(0, -1).join(", ") + " and " + (items[items.length - 1] ?? "");
}

function provenance(source: string, observedAt: number): string {
  return "source " + source + ", observed " + iso(observedAt);
}

/** Unknown or unavailable fact, checked. Returns null for any other state. */
function missing(
  raw: Record<string, unknown>,
  field: string,
  now: number,
): { state: "unknown" | "unavailable"; reason: string; source: string | null; observedAt: number | null } | null {
  if (raw.state === "unknown") {
    return {
      state: "unknown",
      reason: wording(raw.reason, field + ".reason"),
      source: wording(raw.source, field + ".source"),
      observedAt: unixSeconds(raw.observedAt, field + ".observedAt", now),
    };
  }
  if (raw.state === "unavailable") {
    return { state: "unavailable", reason: wording(raw.reason, field + ".reason"), source: null, observedAt: null };
  }
  return null;
}

function missingDetail(fact: { reason: string; source: string | null; observedAt: number | null }): string {
  return fact.source === null || fact.observedAt === null
    ? fact.reason
    : fact.reason + "; " + provenance(fact.source, fact.observedAt);
}

function kinds(value: unknown, field: string): DeveloperActivityKind[] {
  if (!Array.isArray(value) || value.length === 0) fail(field, "must be a non-empty list of activity kinds");
  const seen = new Set<string>();
  for (const item of value as unknown[]) {
    if (typeof item !== "string" || !(DEVELOPER_ACTIVITY_KINDS as readonly string[]).includes(item)) {
      fail(field, "lists an activity kind outside " + DEVELOPER_ACTIVITY_KINDS.join(", "));
    }
    if (seen.has(item)) fail(field, "lists an activity kind twice");
    seen.add(item);
  }
  // Spec order, so the same scope always reads the same way.
  return DEVELOPER_ACTIVITY_KINDS.filter((kind) => seen.has(kind));
}

function activityName(kind: DeveloperActivityKind | null): string {
  return kind === null ? "on-chain activity of a kind the source did not report" : KIND_TEXT[kind].one;
}

function limitation(covers: readonly DeveloperActivityKind[] | null): string {
  if (covers === null) return "The source did not state which on-chain activity it covers. " + OFF_CHAIN;
  return "Covers on-chain " + listing(covers.map((kind) => KIND_TEXT[kind].many)) + " only. " + OFF_CHAIN;
}

/** Rollup scope text when the answered reads do not all state one and the same scope. */
const MIXED_SCOPE =
  "Read scopes differ between prior tokens or are not stated, so later activity of a kind one read did not cover may exist. "
  + "Each prior token lists its own scope. " + OFF_CHAIN;

/** Same stated scope; kinds() already puts every scope in spec order. A scope that was not stated matches nothing. */
function sameScope(a: readonly DeveloperActivityKind[] | null, b: readonly DeveloperActivityKind[] | null): boolean {
  return a !== null && b !== null && a.length === b.length && a.every((kind, index) => kind === b[index]);
}

/** The wallet age line and its wording, read together so the text never disagrees with the fields. */
function walletAge(value: unknown, now: number): { line: DeveloperWalletAgeLine; text: string } {
  const raw = record(value, "deployer.walletAge");
  const gap = missing(raw, "deployer.walletAge", now);
  if (gap !== null) {
    return {
      line: { state: gap.state, firstActivityAt: null, atLeastSeconds: null, source: gap.source, observedAt: gap.observedAt, reason: gap.reason },
      text: "wallet age: " + gap.state + " (" + missingDetail(gap) + ")",
    };
  }
  if (raw.state !== "observed") fail("deployer.walletAge.state", "must be observed, unknown or unavailable");
  const source = wording(raw.source, "deployer.walletAge.source");
  const observedAt = unixSeconds(raw.observedAt, "deployer.walletAge.observedAt", now);
  const firstActivityAt = unixSeconds(raw.firstActivityAt, "deployer.walletAge.firstActivityAt", observedAt);
  const atLeastSeconds = now - firstActivityAt;
  // The earliest activity a source saw bounds the age from below only: the wallet may be older.
  const days = Math.floor(atLeastSeconds / DAY_SECONDS);
  const bound = days === 0 ? "less than one day of observed history" : "at least " + plural(days, "day", "days");
  return {
    line: { state: "observed", firstActivityAt, atLeastSeconds, source, observedAt, reason: null },
    text: "wallet age: " + bound + " (first observed activity " + iso(firstActivityAt) + "; " + provenance(source, observedAt) + ")",
  };
}

function deployerLine(value: unknown, now: number): DeveloperDeployerLine {
  const raw = record(value, "deployer");
  const gap = missing(raw, "deployer", now);
  if (gap !== null) {
    if (raw.walletAge !== undefined) fail("deployer.walletAge", "needs an observed deployer address");
    return {
      state: gap.state, address: null, walletAge: null, source: gap.source, observedAt: gap.observedAt, reason: gap.reason,
      text: "Deployer: " + gap.state + " (" + missingDetail(gap) + "); wallet age needs the deployer address.",
    };
  }
  if (raw.state !== "observed") fail("deployer.state", "must be observed, unknown or unavailable");
  const address = identifier(raw.address, "deployer.address");
  const age = walletAge(raw.walletAge, now);
  return { state: "observed", address, walletAge: age.line, text: "Deployer: " + address + " · " + age.text + "." };
}

function activityLine(value: unknown, field: string, now: number): DeveloperActivityLine {
  const raw = record(value, field);
  const gap = missing(raw, field, now);
  if (gap !== null) {
    return {
      state: gap.state, kind: null, activityAt: null, covers: null, source: gap.source, observedAt: gap.observedAt,
      reason: gap.reason, limitation: null,
      text: "Last observed activity: " + gap.state + " (" + missingDetail(gap) + ").",
    };
  }
  if (raw.state !== "observed" && raw.state !== "none-observed") {
    fail(field + ".state", "must be observed, none-observed, unknown or unavailable");
  }
  const source = wording(raw.source, field + ".source");
  const observedAt = unixSeconds(raw.observedAt, field + ".observedAt", now);
  if (raw.state === "none-observed") {
    const covers = kinds(raw.covers, field + ".covers");
    const scope = limitation(covers);
    return {
      state: "none-observed", kind: null, activityAt: null, covers, source, observedAt, reason: null, limitation: scope,
      text: "Last observed activity: none observed (" + provenance(source, observedAt) + "). " + scope,
    };
  }
  const covers = raw.covers === null ? null : kinds(raw.covers, field + ".covers");
  let kind: DeveloperActivityKind | null = null;
  if (raw.kind !== null) {
    if (typeof raw.kind !== "string" || !(DEVELOPER_ACTIVITY_KINDS as readonly string[]).includes(raw.kind)) {
      fail(field + ".kind", "must be null or one of " + DEVELOPER_ACTIVITY_KINDS.join(", "));
    }
    kind = raw.kind as DeveloperActivityKind;
    if (covers !== null && !covers.includes(kind)) fail(field + ".kind", "is outside the kinds the read covers");
  }
  const activityAt = unixSeconds(raw.activityAt, field + ".activityAt", observedAt);
  const scope = limitation(covers);
  return {
    state: "observed", kind, activityAt, covers, source, observedAt, reason: null, limitation: scope,
    text: "Last observed activity: " + activityName(kind) + " at " + iso(activityAt) + " (" + provenance(source, observedAt) + "). " + scope,
  };
}

function byLaunchThenMint(a: DeveloperPriorTokenRow, b: DeveloperPriorTokenRow): number {
  if (a.launchedAt !== b.launchedAt) return b.launchedAt - a.launchedAt;
  return a.mint < b.mint ? -1 : a.mint > b.mint ? 1 : 0;
}

function priorTokens(value: unknown, pageMint: string, deployerKnown: boolean, now: number): DeveloperPriorTokens {
  const raw = record(value, "priorTokens");
  const gap = missing(raw, "priorTokens", now);
  if (gap !== null) {
    return {
      state: gap.state, count: null, coverage: null, tokens: [], source: gap.source, observedAt: gap.observedAt,
      reason: gap.reason, text: "Prior tokens: " + gap.state + " (" + missingDetail(gap) + ").",
    };
  }
  if (raw.state !== "observed") fail("priorTokens.state", "must be observed, unknown or unavailable");
  if (!deployerKnown) fail("priorTokens", "needs an observed deployer address");
  const source = wording(raw.source, "priorTokens.source");
  const observedAt = unixSeconds(raw.observedAt, "priorTokens.observedAt", now);
  if (!Array.isArray(raw.tokens)) fail("priorTokens.tokens", "must be an array");
  const seen = new Set<string>();
  const tokens = (raw.tokens as unknown[]).map((item, index): DeveloperPriorTokenRow => {
    const field = "priorTokens.tokens[" + index.toString() + "]";
    const token = record(item, field);
    const mint = identifier(token.mint, field + ".mint");
    if (mint === pageMint) fail(field + ".mint", "is the page's own token");
    if (seen.has(mint)) fail(field + ".mint", "repeats an earlier prior token");
    seen.add(mint);
    // Built field by field, so anything else on the fact (a retired status flag, for example) is not carried over.
    return {
      mint,
      launchedAt: unixSeconds(token.launchedAt, field + ".launchedAt", observedAt),
      lastActivity: activityLine(token.lastActivity, field + ".lastActivity", now),
    };
  });
  tokens.sort(byLaunchThenMint);
  const examined = tokens.length;
  let total: number | null = null;
  if (raw.total !== null) {
    if (typeof raw.total !== "number" || !Number.isSafeInteger(raw.total) || raw.total < examined) {
      fail("priorTokens.total", "must be null or an integer at least the examined count");
    }
    total = raw.total;
  }
  const where = "; " + provenance(source, observedAt) + ").";
  let text: string;
  if (total !== null) {
    text = "Prior tokens: " + total.toString() + " (" + examined.toString() + " of " + total.toString() + " examined" + where;
  } else if (examined === 0) {
    text = "Prior tokens: none observed (0 examined; total unknown" + where;
  } else {
    text = "Prior tokens: at least " + examined.toString() + " (" + examined.toString() + " examined; total unknown" + where;
  }
  return {
    state: "observed",
    count: total === null ? { bound: "at-least", value: examined } : { bound: "exact", value: total },
    coverage: { examined, total },
    tokens, source, observedAt, reason: null, text,
  };
}

function rollup(prior: DeveloperPriorTokens): DeveloperActivityRollup {
  const examined = prior.tokens.length;
  const none = { mint: null, kind: null, activityAt: null, source: null, observedAt: null };
  if (prior.state !== "observed") {
    return {
      state: prior.state, ...none, coverage: { answered: 0, examined },
      text: "Last observed activity (rollup): " + prior.state + "; no prior-token list was read.",
    };
  }
  if (examined === 0) {
    return {
      state: "unavailable", ...none, coverage: { answered: 0, examined },
      text: "Last observed activity (rollup): unavailable; no prior tokens were examined.",
    };
  }
  let latest: { mint: string; line: DeveloperActivityLine; activityAt: number; source: string; observedAt: number } | null = null;
  let earliestEmptyRead: number | null = null;
  let answered = 0;
  let unknown = 0;
  // Scope of every answered read. The rollup states a scope only when all of them stated the same one:
  // a read with a narrower or unstated scope cannot rule out later activity of kinds it did not examine.
  const scopes: (readonly DeveloperActivityKind[] | null)[] = [];
  for (const row of prior.tokens) {
    const line = row.lastActivity;
    if (line.state === "unknown") unknown += 1;
    if (line.state === "none-observed" && line.observedAt !== null) {
      answered += 1;
      scopes.push(line.covers);
      if (earliestEmptyRead === null || line.observedAt < earliestEmptyRead) earliestEmptyRead = line.observedAt;
    } else if (line.state === "observed" && line.activityAt !== null && line.source !== null && line.observedAt !== null) {
      answered += 1;
      scopes.push(line.covers);
      // Most recent activity wins; equal times go to the lower mint, so input order never matters.
      if (latest === null || line.activityAt > latest.activityAt || (line.activityAt === latest.activityAt && row.mint < latest.mint)) {
        latest = { mint: row.mint, line, activityAt: line.activityAt, source: line.source, observedAt: line.observedAt };
      }
    }
  }
  const coverage = { answered, examined };
  const read = "activity read for " + answered.toString() + " of " + plural(examined, "examined prior token", "examined prior tokens");
  if (latest !== null) {
    const { line } = latest;
    const uniformScope = scopes.every((covers) => sameScope(line.covers, covers));
    return {
      state: "observed", mint: latest.mint, kind: line.kind, activityAt: latest.activityAt, source: latest.source,
      observedAt: latest.observedAt, coverage,
      text: "Last observed activity (rollup): " + activityName(line.kind) + " at " + iso(latest.activityAt) + " on prior token "
        + latest.mint + " (" + provenance(latest.source, latest.observedAt) + "); " + read + ". "
        + (uniformScope ? limitation(line.covers) : MIXED_SCOPE),
    };
  }
  if (earliestEmptyRead !== null) {
    return {
      state: "none-observed", ...none, observedAt: earliestEmptyRead, coverage,
      text: "Last observed activity (rollup): none observed in what each read covers, as of "
        + iso(earliestEmptyRead) + "; " + read + ". Each prior token lists its own scope. " + OFF_CHAIN,
    };
  }
  const state = unknown > 0 ? "unknown" : "unavailable";
  return {
    state, ...none, coverage,
    text: "Last observed activity (rollup): " + state + "; " + read + ".",
  };
}

function attributionLine(value: unknown, prior: DeveloperPriorTokens, now: number): DeveloperAttributionLine {
  const raw = record(value, "attribution");
  const gap = missing(raw, "attribution", now);
  if (gap !== null) {
    return {
      state: gap.state, level: null, basis: null, source: gap.source, observedAt: gap.observedAt, reason: gap.reason,
      tentative: true,
      text: "Attribution confidence: " + gap.state + " (" + missingDetail(gap)
        + "). The prior tokens are not confirmed as belonging to this deployer; treat the list as tentative.",
    };
  }
  if (raw.state !== "observed") fail("attribution.state", "must be observed, unknown or unavailable");
  if (prior.state !== "observed") fail("attribution", "needs observed prior tokens to attribute");
  if (typeof raw.level !== "string" || !(DEVELOPER_ATTRIBUTION_LEVELS as readonly string[]).includes(raw.level)) {
    fail("attribution.level", "must be low, medium or high");
  }
  const level = raw.level as DeveloperAttributionLevel;
  const basis = wording(raw.basis, "attribution.basis");
  const source = wording(raw.source, "attribution.source");
  const observedAt = unixSeconds(raw.observedAt, "attribution.observedAt", now);
  const tentative = level === "low";
  return {
    state: "observed", level, basis, source, observedAt, reason: null, tentative,
    text: "Attribution confidence: " + level + " (" + basis + "; " + provenance(source, observedAt) + ")."
      + (tentative ? " These prior tokens may not be this deployer's; treat the list as tentative." : ""),
  };
}

/**
 * Build the developer history section. Throws on malformed or self-contradictory facts (a read dated
 * after the page, an activity read before it happened, a duplicate or self-referencing prior token, a
 * census total below the examined count, an activity kind outside the read's stated scope, prior tokens
 * or attribution without a known deployer, a retired status label in caller wording) rather than
 * guessing.
 */
export function composeDeveloperSection(input: DeveloperSectionInput): DeveloperSection {
  const raw = record(input, "input");
  if (typeof raw.now !== "number" || !Number.isSafeInteger(raw.now) || raw.now < 0
    || raw.now > DEVELOPER_SECTION_MAX_UNIX_SECONDS) {
    fail("now", "must be integer unix seconds within 0.." + DEVELOPER_SECTION_MAX_UNIX_SECONDS.toString());
  }
  const now = raw.now;
  const mint = identifier(raw.mint, "mint");
  const deployer = deployerLine(raw.deployer, now);
  const prior = priorTokens(raw.priorTokens, mint, deployer.state === "observed", now);
  const lastActivity = rollup(prior);
  const attribution = attributionLine(raw.attribution, prior, now);
  return {
    mint,
    state: deployer.state,
    deployer,
    priorTokens: prior,
    lastActivity,
    attribution,
    summary: [deployer.text, prior.text, lastActivity.text, attribution.text],
    generatedAt: now,
  };
}

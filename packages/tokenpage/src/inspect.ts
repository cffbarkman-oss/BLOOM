/**
 * The token inspect read model: one object joining the risk, holders and venues sections.
 *
 * The token page spec (docs/TOKEN_PAGE_SPEC.md sections 2, 6 and 8) asks the inspect step to show
 * what is actually known, where it came from, and to say plainly what is not known. This module is
 * that join, for the three section builders that exist today. It is pure like them: every fact is
 * passed in, nothing is fetched, nothing is rendered.
 *
 * Rules the output keeps:
 * - Every section key is always present. A section with no facts supplied is
 *   `{ state: "unavailable", reason }`, never an empty list, a zero or a missing key. A caller whose
 *   source failed passes `{ state: "unavailable", reason }` itself so the page says why.
 * - Each section carries `fieldsObserved` and `fieldsTotal` over the fields it tracks for this token,
 *   and every field that is not observed is listed once in the page-level `notKnown`. A count of all
 *   fields observed is a statement about that section's own fields, not that the token is understood.
 * - An empty risk list or an empty route list is missing evidence. It is kept as a present section
 *   with a whole-section `notKnown` entry, so it cannot read as a clean result.
 * - There is no score, rating, verdict or "safe"/"verified" key, and the output does not depend on
 *   the order of any input list: each builder sorts its rows, and `notKnown` follows those rows.
 *
 * Malformed facts are refused (the builders throw), not turned into an unavailable section: a caller
 * that cannot produce valid facts says so with an explicit unavailable reason.
 *
 * Proposal: each section's tracked field list (below) is Bark's proposal. The spec's section
 * contract (section 8, provisional) defines fields observed and fields total but leaves each section's
 * field list open; that question stays open until the spec names the fields.
 */

import { buildRiskSection, type RiskFact, type RiskSection } from "./risk-section.js";
import { composeHoldersSection, type HoldersSection, type HoldersSectionInput } from "./holders-section.js";
import { buildVenuesSection, type VenueRouteFact, type VenuesSection } from "./venues-section.js";

/** The section keys of the inspect read model, in reading order. Every one is always present. */
export const INSPECT_SECTION_KEYS = ["risk", "holders", "venues"] as const;
export type InspectSectionKey = (typeof INSPECT_SECTION_KEYS)[number];

/** A section the caller could not supply, with the reason shown to the reader. */
export interface InspectSectionUnavailable {
  state: "unavailable";
  reason: string;
}

/** Holder facts without the page-level mint and time, which the inspect input supplies. */
export type InspectHoldersFacts = Omit<HoldersSectionInput, "mint" | "now">;

export interface TokenInspectInput {
  /** The token the page is about. */
  mint: string;
  /** Unix seconds when the read model is composed. */
  now: number;
  /** Risk facts; omit when none were gathered. */
  risk?: readonly RiskFact[] | InspectSectionUnavailable;
  /** Holder facts; omit when none were gathered. */
  holders?: InspectHoldersFacts | InspectSectionUnavailable;
  /** Venue route facts; omit when none were gathered. */
  venues?: readonly VenueRouteFact[] | InspectSectionUnavailable;
}

/**
 * One section of the read model.
 * - "present": built from supplied facts. Its content may still hold unknown fields.
 * - "unavailable": no facts were supplied. It tracks no fields, so both counts are 0, and it is
 *   listed once in `notKnown`.
 */
export type InspectSection<S> =
  | {
    readonly state: "present";
    /** Tracked fields of this section that were observed. */
    readonly fieldsObserved: number;
    /** Tracked fields of this section for this token: the denominator. */
    readonly fieldsTotal: number;
    readonly content: S;
  }
  | {
    readonly state: "unavailable";
    readonly reason: string;
    readonly fieldsObserved: 0;
    readonly fieldsTotal: 0;
  };

/** Something the page does not know: a whole section or one field of it. */
export interface InspectNotKnown {
  readonly section: InspectSectionKey;
  /**
   * Where the field sits in the section; empty when the whole section is meant. Risk: `[flag id]`.
   * Holders: `[field]`. Venues: `[venue, pool, "liquidity" | "venueFeeBps"]`.
   */
  readonly path: readonly string[];
  /** "unknown": looked at but not established. "unavailable": could not be looked at. */
  readonly state: "unknown" | "unavailable";
  /** The reason the source or section gave; null when the input carried none. */
  readonly reason: string | null;
}

export interface TokenInspect {
  readonly mint: string;
  /** Unix seconds when the read model was composed. */
  readonly generatedAt: number;
  readonly sections: {
    readonly risk: InspectSection<RiskSection>;
    readonly holders: InspectSection<HoldersSection>;
    readonly venues: InspectSection<VenuesSection>;
  };
  /** Every whole section and every tracked field that is not observed, in section then row order. */
  readonly notKnown: readonly InspectNotKnown[];
}

/**
 * Proposal: the fixed fields the holders section tracks, in reading order. `concentrationLevel` is
 * separate from `concentration` because lower-bound shares can be observed while they prove no level.
 */
export const INSPECT_HOLDERS_FIELDS = [
  "balances",
  "totalSupply",
  "holderCount",
  "concentration",
  "concentrationLevel",
  "clusters",
] as const;

/** Proposal: the fields tracked for each venue pool. Bark's fee is a 0 bps policy constant, not a field. */
export const INSPECT_POOL_FIELDS = ["liquidity", "venueFeeBps"] as const;

const NOT_SUPPLIED: Record<InspectSectionKey, string> = {
  risk: "no risk facts were supplied",
  holders: "no holder facts were supplied",
  venues: "no venue route facts were supplied",
};
const RISK_EMPTY = "no risk flag was checked; missing evidence is not an all-clear";
const VENUES_EMPTY = "no pool was observed, which does not mean the token has no pool";
const LEVEL_NOT_PROVEN = "the observed shares are lower bounds and prove no concentration level";
const INPUT_KEYS: readonly string[] = ["mint", "now", ...INSPECT_SECTION_KEYS];

interface TrackedField {
  path: readonly string[];
  state: "observed" | "unknown" | "unavailable";
  reason: string | null;
}

type SectionSource<T> = { kind: "facts"; facts: T } | { kind: "unavailable"; reason: string };

function nonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Messages name the section and the rule only; rejected input is never echoed. */
function refuse(key: InspectSectionKey, rule: string): never {
  throw new TypeError(key + " section input " + rule);
}

/** Reads one section input: omitted, explicitly unavailable, or facts of the expected shape. */
function sectionSource<T>(key: InspectSectionKey, raw: unknown, expectArray: boolean): SectionSource<T> {
  if (raw === undefined) return { kind: "unavailable", reason: NOT_SUPPLIED[key] };
  if (isPlainObject(raw) && raw.state === "unavailable") {
    if (!nonEmptyString(raw.reason)) refuse(key, "marked unavailable needs a non-empty reason");
    return { kind: "unavailable", reason: raw.reason };
  }
  if (expectArray ? !Array.isArray(raw) : !isPlainObject(raw)) {
    refuse(key, "must be omitted, " + (expectArray ? "an array of facts" : "an object of facts")
      + " or { state: \"unavailable\", reason }");
  }
  return { kind: "facts", facts: raw as T };
}

function riskFields(section: RiskSection): TrackedField[] {
  return section.rows.map((row) => ({
    path: [row.id],
    state: row.state,
    reason: row.state === "observed" ? null : row.text,
  }));
}

type FieldReading = Omit<TrackedField, "path">;
const OBSERVED: FieldReading = { state: "observed", reason: null };

function stated(fact: { state: "observed" } | { state: "unknown" | "unavailable"; reason: string }): FieldReading {
  return fact.state === "observed" ? OBSERVED : { state: fact.state, reason: fact.reason };
}

function holdersFields(facts: InspectHoldersFacts, section: HoldersSection): TrackedField[] {
  const concentration = section.concentration;
  let level: FieldReading;
  if (concentration.state !== "observed") level = stated(concentration);
  else if (concentration.level === "unknown") level = { state: "unknown", reason: LEVEL_NOT_PROVEN };
  else level = OBSERVED;
  const states: Record<(typeof INSPECT_HOLDERS_FIELDS)[number], FieldReading> = {
    // Without balances, the builder puts the holder source's reason on its concentration field.
    balances: section.state === "observed" ? OBSERVED : { state: section.state, reason: stated(concentration).reason },
    // composeHoldersSection has already refused anything but a positive bigint or null.
    totalSupply: facts.totalSupply === null ? { state: "unknown", reason: null } : OBSERVED,
    holderCount: section.holderCount.state === "observed" ? OBSERVED : { state: "unknown", reason: null },
    concentration: stated(concentration),
    concentrationLevel: level,
    clusters: stated(section.clusters),
  };
  return INSPECT_HOLDERS_FIELDS.map((name) => ({ path: [name], ...states[name] }));
}

function venuesFields(section: VenuesSection): TrackedField[] {
  const fields: TrackedField[] = [];
  for (const line of section.pools) {
    for (const name of INSPECT_POOL_FIELDS) {
      const fact = line[name];
      fields.push({
        path: [line.venue, line.pool, name],
        state: fact.status,
        reason: fact.status === "unavailable" ? fact.reason : null,
      });
    }
  }
  return fields;
}

function present<S>(
  key: InspectSectionKey,
  content: S,
  fields: readonly TrackedField[],
  emptyReason: string | null,
  notKnown: InspectNotKnown[],
): InspectSection<S> {
  if (emptyReason !== null) notKnown.push({ section: key, path: [], state: "unknown", reason: emptyReason });
  let observed = 0;
  for (const field of fields) {
    if (field.state === "observed") observed += 1;
    else notKnown.push({ section: key, path: field.path, state: field.state, reason: field.reason });
  }
  return { state: "present", fieldsObserved: observed, fieldsTotal: fields.length, content };
}

function unavailable(key: InspectSectionKey, reason: string, notKnown: InspectNotKnown[]): InspectSection<never> {
  notKnown.push({ section: key, path: [], state: "unavailable", reason });
  return { state: "unavailable", reason, fieldsObserved: 0, fieldsTotal: 0 };
}

/**
 * Build the token inspect read model. Throws on a malformed page input, on an unexpected input key,
 * on a holders input that names its own mint or time, and on any fact a section builder refuses.
 */
export function buildTokenInspect(input: TokenInspectInput): TokenInspect {
  if (!isPlainObject(input)) throw new TypeError("token inspect input must be an object");
  for (const key of Object.keys(input)) {
    if (!INPUT_KEYS.includes(key)) throw new TypeError("token inspect input has a key that is not mint, now or a section");
  }
  if (!nonEmptyString(input.mint)) throw new TypeError("mint must be a non-empty string");
  const now: unknown = input.now;
  if (typeof now !== "number" || !Number.isSafeInteger(now) || now < 0) {
    throw new RangeError("now must be a nonnegative integer of unix seconds");
  }
  const mint = input.mint;

  // All sources are read first, so a refused input fails before any builder runs.
  const riskSource = sectionSource<readonly RiskFact[]>("risk", input.risk, true);
  const holdersSource = sectionSource<InspectHoldersFacts>("holders", input.holders, false);
  const venuesSource = sectionSource<readonly VenueRouteFact[]>("venues", input.venues, true);
  if (holdersSource.kind === "facts" && (Object.hasOwn(holdersSource.facts, "mint") || Object.hasOwn(holdersSource.facts, "now"))) {
    refuse("holders", "must not carry its own mint or now, because the page supplies both");
  }

  const notKnown: InspectNotKnown[] = [];

  let risk: InspectSection<RiskSection>;
  if (riskSource.kind === "unavailable") {
    risk = unavailable("risk", riskSource.reason, notKnown);
  } else {
    const section = buildRiskSection(riskSource.facts);
    for (const row of section.rows) {
      if (row.observedAt !== null && row.observedAt > now) {
        throw new RangeError("risk observedAt cannot exceed now");
      }
    }
    risk = present("risk", section, riskFields(section), section.rows.length === 0 ? RISK_EMPTY : null, notKnown);
  }

  let holders: InspectSection<HoldersSection>;
  if (holdersSource.kind === "unavailable") {
    holders = unavailable("holders", holdersSource.reason, notKnown);
  } else {
    if (holdersSource.facts.clusters !== undefined && !Array.isArray(holdersSource.facts.clusters)) {
      throw new TypeError("holders clusters must be an array when supplied");
    }
    const section = composeHoldersSection({ ...holdersSource.facts, mint, now });
    holders = present("holders", section, holdersFields(holdersSource.facts, section), null, notKnown);
  }

  let venues: InspectSection<VenuesSection>;
  if (venuesSource.kind === "unavailable") {
    venues = unavailable("venues", venuesSource.reason, notKnown);
  } else {
    const section = buildVenuesSection({ mint, routes: venuesSource.facts });
    for (const line of section.pools) {
      if (line.liquidity.status === "observed" && line.liquidity.observedAt > now) {
        throw new RangeError("venue liquidity observedAt cannot exceed now");
      }
      if (line.venueFeeBps.status === "observed" && line.venueFeeBps.observedAt > now) {
        throw new RangeError("venue fee observedAt cannot exceed now");
      }
    }
    venues = present("venues", section, venuesFields(section), section.status === "none-observed" ? VENUES_EMPTY : null, notKnown);
  }

  return { mint, generatedAt: now, sections: { risk, holders, venues }, notKnown };
}

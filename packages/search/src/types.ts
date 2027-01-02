import type { LaunchOrigin } from "@bark/market";

/** Synthetic search projection. Unknown facts remain null/unknown, never inferred. */
export const SEARCH_KINDS = ["token", "project", "profile", "post", "room"] as const;
export type SearchKind = typeof SEARCH_KINDS[number];
export type SearchVisibility = "public" | "followers" | "friends" | "private" | "unknown";
export type SearchState = "visible" | "hidden" | "removed" | "unknown";

export interface SearchDocument {
  readonly synthetic: true;
  readonly kind: SearchKind;
  readonly id: string;
  readonly title: string;
  /** Profiles only: the current lower-case handle from the community service. It
   * belongs to this profile alone, while anybody can copy a display name or quote
   * a handle. So it is the only exact name of a row that has one. */
  readonly handle?: string;
  readonly ticker: string | null;
  readonly text: string;
  readonly address: string | null;
  readonly ownerId: string | null;
  /** Host-bound token/project association, never exposed in search hits. */
  readonly associatedProjectId?: string;
  readonly visibility: SearchVisibility;
  readonly state: SearchState;
  /** Observed source time in whole Unix seconds, or unavailable. */
  readonly observedAt: number | null;
  readonly barkLaunched: boolean | null;
  /** Explicit project identity evidence supplied by the trusted synthetic host. */
  readonly verifiedProject: boolean | null;
}

/** Host-only policy, never a caller-supplied audience claim. Evaluate CURRENT
 * access for each candidate, including both directions of a block and all
 * relationship, moderation, content and source visibility checks. A null
 * viewer is anonymous. Exceptions, absent grants and other values deny.
 */
export interface SearchAudience {
  readonly viewerId: string | null;
  readonly canView: (doc: Readonly<SearchDocument>) => boolean;
}

/** 3: exact name/ticker (exact handle only, when the row has one); 2: all exact
 * words; 1: prefix or skeleton; 0: address only. */
export type SearchTextMatch = 0 | 1 | 2 | 3;

/** Ordinal match categories, not learned or weighted scores. */
export interface SearchComponents {
  readonly verifiedMatch: boolean;
  readonly exactAddress: boolean;
  readonly textMatch: SearchTextMatch;
  readonly recency: number | null;
  readonly barkLaunched: boolean | null;
}

export interface SearchHit {
  /** Stable kind-qualified cursor position, not an access grant. */
  readonly id: string;
  readonly kind: SearchKind;
  readonly subjectId: string;
  readonly title: string;
  /** The profile's own handle, absent for every other kind. A hit that has one is
   * an exact handle match when `components.textMatch` is 3, and only then. */
  readonly handle?: string;
  readonly ticker: string | null;
  readonly address: string | null;
  readonly label: "similar name" | null;
  readonly components: SearchComponents;
}

/** Hit counts by result type and by the categories a hit already shows. They
 * are computed from `items` alone, after every visibility check. So they tell
 * the viewer nothing new. Each group lists all its categories and adds up to
 * `total`. A category without a hit has 0. When a host pages `items`, the
 * counts still cover all pages.
 */
export interface SearchFacets {
  readonly kind: Readonly<Record<SearchKind, number>>;
  /** By `components.textMatch`. */
  readonly textMatch: Readonly<Record<SearchTextMatch, number>>;
  /** By `components.barkLaunched`. A null origin counts as `unknown`, never as
   * `external`. Posts, profiles and rooms from `SearchSources` have no origin. */
  readonly origin: Readonly<Record<LaunchOrigin | "unknown", number>>;
}

export interface SearchFacetOptions {
  /** Only `true` adds the counts. Items, order, total and suggestions stay the same. */
  readonly facets?: boolean;
}

export interface SearchResponse {
  readonly synthetic: true;
  readonly rankingVersion: string;
  readonly items: SearchHit[];
  readonly total: number;
  readonly suggestions: string[];
  /** Present only when the caller asked for it. */
  readonly facets?: SearchFacets;
}

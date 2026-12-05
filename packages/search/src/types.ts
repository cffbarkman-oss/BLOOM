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

/** Ordinal match categories, not learned or weighted scores. */
export interface SearchComponents {
  readonly verifiedMatch: boolean;
  readonly exactAddress: boolean;
  /** 3: exact name/ticker; 2: all exact words; 1: prefix or skeleton; 0: address only. */
  readonly textMatch: number;
  readonly recency: number | null;
  readonly barkLaunched: boolean | null;
}

export interface SearchHit {
  /** Stable kind-qualified cursor position, not an access grant. */
  readonly id: string;
  readonly kind: SearchKind;
  readonly subjectId: string;
  readonly title: string;
  readonly ticker: string | null;
  readonly address: string | null;
  readonly label: "similar name" | null;
  readonly components: SearchComponents;
}

export interface SearchResponse {
  readonly synthetic: true;
  readonly rankingVersion: string;
  readonly items: SearchHit[];
  readonly total: number;
  readonly suggestions: string[];
}

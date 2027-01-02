import {
  array, bool, choices, literal, nonnegative, nullable, obj, pagination, query, ref, str, type WireRoute,
} from "./wire-schema.js";

/** Current visible matches only; no private owner, index text or internal policy data. */
export interface SearchRankingComponents {
  readonly verifiedMatch: boolean;
  readonly exactAddress: boolean;
  readonly textMatch: number;
  readonly recency: number | null;
  readonly barkLaunched: boolean | null;
}

export interface SearchResultItem {
  readonly id: string;
  readonly kind: "token" | "project" | "profile" | "post" | "room";
  readonly subjectId: string;
  readonly title: string;
  /** Profiles only. See the schema for when it is an exact match. */
  readonly handle?: string;
  readonly ticker: string | null;
  readonly address: string | null;
  readonly label: "similar name" | null;
  readonly components: SearchRankingComponents;
}

export interface SearchPage {
  readonly synthetic: true;
  readonly rankingVersion: string;
  readonly items: readonly SearchResultItem[];
  readonly total: number;
  readonly suggestions: readonly string[];
  readonly nextCursor?: string;
}

export const searchSchemas = {
  SearchRankingComponents: obj({
    verifiedMatch: bool, exactAddress: bool,
    textMatch: { ...nonnegative, maximum: 3, description: "3 exact name or ticker (for an item with a handle: only that handle); 2 all exact words; 1 prefix or skeleton; 0 address only." },
    recency: nullable(nonnegative),
    barkLaunched: nullable(bool),
  }),
  SearchResultItem: obj({
    id: str, kind: choices("token", "project", "profile", "post", "room"), subjectId: str, title: str,
    handle: { ...str, pattern: "^[a-z0-9_]{1,32}$",
      description: "The own handle of a profile, absent for every other kind. The item is an exact handle match only when components.textMatch is 3." },
    ticker: nullable(str), address: nullable(str), label: nullable(literal("similar name")),
    components: ref("SearchRankingComponents"),
  }, ["handle"]),
  SearchPage: obj({
    synthetic: literal(true), rankingVersion: str, items: array(ref("SearchResultItem")),
    total: nonnegative, suggestions: array(str), nextCursor: str,
  }, ["nextCursor"]),
};

export const searchWire: Record<string, WireRoute> = {
  "/v1/search": {
    query: {
      q: query({ ...str, minLength: 1, maxLength: 256, description: "Search text; at most 256 UTF-16 code units, with at least one searchable term or an exact address." }, true),
      ...pagination,
    },
    response: ref("SearchPage"),
  },
};

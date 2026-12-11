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
    textMatch: { ...nonnegative, maximum: 3, description: "3 exact name or ticker; 2 all exact words; 1 prefix or skeleton; 0 address only." },
    recency: nullable(nonnegative),
    barkLaunched: nullable(bool),
  }),
  SearchResultItem: obj({
    id: str, kind: choices("token", "project", "profile", "post", "room"), subjectId: str, title: str,
    ticker: nullable(str), address: nullable(str), label: nullable(literal("similar name")),
    components: ref("SearchRankingComponents"),
  }),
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

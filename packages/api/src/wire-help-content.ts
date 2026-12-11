/** Synthetic help content. Editorial identity/history never accompanies public reads. */
import { array, choices, int, literal, nullable, obj, query, ref, str, type WireRoute } from "./wire-schema.js";

export const HELP_CONTENT_SLUG_PATTERN = "^(?!(?:search|editor|create)$)[a-z0-9]+(?:-[a-z0-9]+)*$(?![\\s\\S])";
export const HELP_CONTENT_LOCALE_PATTERN = "^[a-z]{2,3}(?:-[A-Z][a-z]{3})?(?:-(?:[A-Z]{2}|[0-9]{3}))?$(?![\\s\\S])";
export type HelpContentKindDto = "article" | "checklist";
export type HelpContentStatusDto = "draft" | "review" | "published";
export interface HelpContentCreateDto {
  readonly slug: string;
  readonly locale: string;
  readonly kind: HelpContentKindDto;
  readonly title: string;
  readonly body: string;
}
export interface HelpContentVersionDto {
  readonly locale: string;
  readonly expectedVersion: number;
}
export interface HelpContentUpdateDto extends HelpContentVersionDto {
  readonly title: string;
  readonly body: string;
}
export interface HelpContentDto extends HelpContentCreateDto {
  readonly synthetic: true;
  readonly version: number;
  readonly status: "published";
}
export interface HelpContentRevisionDto extends HelpContentCreateDto {
  readonly synthetic: true;
  readonly version: number;
  readonly status: HelpContentStatusDto;
  readonly authorId: string;
  readonly reviewerId: string | null;
}
export interface HelpContentListDto {
  readonly synthetic: true;
  readonly items: readonly HelpContentDto[];
}
export interface HelpContentEditorialListDto {
  readonly synthetic: true;
  readonly items: readonly HelpContentRevisionDto[];
}
export interface HelpContentSearchDto extends HelpContentListDto {
  readonly total: number;
  readonly suggestions: readonly string[];
  readonly rankingVersion: string;
}
export interface HelpContentDeletedDto {
  readonly synthetic: true;
  readonly deleted: true;
  readonly slug: string;
  readonly locale: string;
  readonly version: number;
}

const slug = { ...str, minLength: 1, maxLength: 80, pattern: HELP_CONTENT_SLUG_PATTERN };
const locale = { ...str, minLength: 2, maxLength: 12, pattern: HELP_CONTENT_LOCALE_PATTERN,
  description: "Exact canonical locale; no implicit fallback or aliasing." };
const kind = choices("article", "checklist");
const title = { ...str, minLength: 1, maxLength: 512 };
const body = { ...str, minLength: 1, maxLength: 4096,
  description: "Validated restricted Markdown; no raw HTML or active links." };
const version = { ...int, minimum: 1, maximum: Number.MAX_SAFE_INTEGER };
const expected = { locale, expectedVersion: version };
const create = { slug, locale, kind, title, body };
const revision = { ...create, synthetic: literal(true), version };
const authorId = { ...str, minLength: 1, maxLength: 200, pattern: "^[A-Za-z0-9][A-Za-z0-9:._-]{0,199}$(?![\\s\\S])" };
const queryLocale = { locale: query(locale, true) };
const base = "/v1/help-content";

export const helpContentSchemas = {
  HelpContentCreateDto: obj(create),
  HelpContentVersionDto: obj(expected),
  HelpContentUpdateDto: obj({ ...expected, title, body }),
  HelpContentDto: obj({ ...revision, status: literal("published") }),
  HelpContentRevisionDto: obj({ ...revision, status: choices("draft", "review", "published"), authorId, reviewerId: nullable(authorId) }),
  HelpContentListDto: obj({ synthetic: literal(true), items: array(ref("HelpContentDto")) }),
  HelpContentEditorialListDto: obj({ synthetic: literal(true), items: array(ref("HelpContentRevisionDto")) }),
  HelpContentSearchDto: obj({
    synthetic: literal(true), items: array(ref("HelpContentDto")), total: { ...int, minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
    suggestions: { ...array(title), maxItems: 10 }, rankingVersion: str,
  }),
  HelpContentDeletedDto: obj({ synthetic: literal(true), deleted: literal(true), slug, locale, version }),
};

export const helpContentWire: Record<string, WireRoute> = {
  [base]: { query: queryLocale, response: ref("HelpContentListDto") },
  [base + "/search"]: { query: { ...queryLocale, q: query({ ...str, minLength: 1, maxLength: 256 }, true) }, response: ref("HelpContentSearchDto") },
  [base + "/:slug"]: { query: queryLocale, response: ref("HelpContentDto") },
  [base + "/editor"]: { query: queryLocale, response: ref("HelpContentEditorialListDto") },
  [base + "/editor/:slug"]: { query: queryLocale, response: ref("HelpContentEditorialListDto") },
  [base + "/create"]: { body: ref("HelpContentCreateDto"), response: ref("HelpContentRevisionDto") },
  [base + "/:slug/update"]: { body: ref("HelpContentUpdateDto"), response: ref("HelpContentRevisionDto") },
  [base + "/:slug/review"]: { body: ref("HelpContentVersionDto"), response: ref("HelpContentRevisionDto") },
  [base + "/:slug/publish"]: { body: ref("HelpContentVersionDto"), response: ref("HelpContentRevisionDto") },
  [base + "/:slug/delete"]: { body: ref("HelpContentVersionDto"), response: ref("HelpContentDeletedDto") },
};

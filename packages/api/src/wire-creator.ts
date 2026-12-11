import { array, choices, int, literal, nullable, obj, ref, str, type WireRoute } from "./wire-schema.js";

/** Closed wire records for the explicitly synthetic, nonfinancial creator service. */
export interface CreatorMetadata {
  readonly name: string;
  readonly ticker: string;
  readonly description: string;
  readonly links: readonly { readonly label: string; readonly url: string }[];
  readonly mediaIds: readonly string[];
}
export interface CreatorDraftInput {
  readonly expectedVersion: number;
  readonly metadata: CreatorMetadata;
}
export interface CreatorValidationIssue {
  readonly field: "name" | "ticker" | "description" | "links" | "mediaIds";
  readonly code: "length" | "characters" | "url-scheme" | "url-format" | "confusable-ticker" | "catalog-unavailable" |
    "prohibited-word" | "unknown-media" | "duplicate-reference";
  readonly index?: number;
}
export interface CreatorValidationReport {
  readonly status: "valid" | "invalid" | "unavailable";
  readonly policy: "local-planning-Q04";
  readonly issues: readonly CreatorValidationIssue[];
}
export interface CreatorDraftVersion {
  readonly synthetic: true;
  readonly projectId: string;
  readonly version: number;
  readonly createdAt: number;
  readonly metadata: CreatorMetadata;
  readonly validation: CreatorValidationReport;
}
export interface CreatorMediaInput {
  readonly sha256: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
}
export interface CreatorMediaRecord extends CreatorMediaInput {
  readonly synthetic: true;
  readonly id: string;
}
export interface CreatorSubmitInput { readonly draftVersion: number }
export interface CreatorLaunchRequest {
  readonly synthetic: true;
  readonly id: string;
  readonly projectId: string;
  readonly draftVersion: number;
  readonly createdAt: number;
  readonly status: "frontier-pending (F6/F8/F9)";
}
export interface CreatorContentSnapshotDto {
  readonly synthetic: true;
  readonly projectId: string;
  readonly drafts: readonly CreatorDraftVersion[];
  readonly media: readonly CreatorMediaRecord[];
  readonly launchRequests: readonly CreatorLaunchRequest[];
}
export interface CreatorAnnouncementEditInput {
  readonly expectedVersion: number;
  readonly text: string;
  readonly publishAt: number | null;
}
export interface CreatorAnnouncementPublishInput { readonly expectedVersion: number }
export interface CreatorAnnouncementRevision {
  readonly version: number;
  readonly createdAt: number;
  readonly text: string;
  readonly publishAt: number | null;
}
export interface CreatorAnnouncementSnapshot {
  readonly synthetic: true;
  readonly projectId: string;
  readonly announcementId: string;
  readonly moderationTargetId: string;
  readonly status: "draft" | "scheduled" | "due" | "held" | "published-local";
  readonly admission: "allow" | "hold" | "deny" | "unavailable";
  readonly revisions: readonly CreatorAnnouncementRevision[];
  readonly publication: { readonly version: number; readonly publishedAt: number } | null;
}

const id = { ...str, minLength: 1, maxLength: 256, pattern: "^[A-Za-z0-9][A-Za-z0-9:._-]{0,255}$" };
const safeInteger = { ...int, minimum: 0, maximum: Number.MAX_SAFE_INTEGER };
const version = { ...safeInteger, minimum: 1 };
const seconds = { ...safeInteger, description: "Unix seconds in the injected local synthetic clock." };
const maxLength = (n: number) => ({ ...str, maxLength: n });
const metadata = { name: maxLength(128), ticker: maxLength(64), description: maxLength(8192),
  links: array(obj({ label: maxLength(128), url: maxLength(2048) })), mediaIds: array(id) };
const media = { sha256: { ...str, pattern: "^[0-9a-f]{64}$" },
  mimeType: choices("image/jpeg", "image/png", "image/webp", "image/gif"),
  sizeBytes: { ...int, minimum: 1, maximum: 10 * 1024 * 1024 } };
const announcement = { text: { ...str, minLength: 1, maxLength: 4000 }, publishAt: nullable(seconds) };
const project = { synthetic: literal(true), projectId: id };

export const creatorSchemas = {
  CreatorMetadata: obj(metadata),
  CreatorDraftInput: obj({ expectedVersion: safeInteger, metadata: ref("CreatorMetadata") }),
  CreatorValidationIssue: obj({
    field: choices("name", "ticker", "description", "links", "mediaIds"),
    code: choices("length", "characters", "url-scheme", "url-format", "confusable-ticker", "catalog-unavailable",
      "prohibited-word", "unknown-media", "duplicate-reference"),
    index: safeInteger,
  }, ["index"]),
  CreatorValidationReport: obj({ status: choices("valid", "invalid", "unavailable"), policy: literal("local-planning-Q04"),
    issues: array(ref("CreatorValidationIssue")) }),
  CreatorDraftVersion: obj({ ...project, version, createdAt: seconds, metadata: ref("CreatorMetadata"), validation: ref("CreatorValidationReport") }),
  CreatorMediaInput: obj(media),
  CreatorMediaRecord: obj({ synthetic: literal(true), id, ...media }),
  CreatorSubmitInput: obj({ draftVersion: version }),
  CreatorLaunchRequest: obj({ ...project, id, draftVersion: version, createdAt: seconds, status: literal("frontier-pending (F6/F8/F9)") }),
  CreatorContentSnapshotDto: obj({ ...project, drafts: array(ref("CreatorDraftVersion")), media: array(ref("CreatorMediaRecord")),
    launchRequests: array(ref("CreatorLaunchRequest")) }),
  CreatorAnnouncementEditInput: obj({ expectedVersion: safeInteger, ...announcement }),
  CreatorAnnouncementPublishInput: obj({ expectedVersion: version }),
  CreatorAnnouncementRevision: obj({ version, createdAt: seconds, ...announcement }),
  CreatorAnnouncementSnapshot: obj({ ...project, announcementId: id, moderationTargetId: id,
    status: choices("draft", "scheduled", "due", "held", "published-local"),
    admission: choices("allow", "hold", "deny", "unavailable"), revisions: array(ref("CreatorAnnouncementRevision")),
    publication: nullable(obj({ version, publishedAt: seconds })) }),
};
export const creatorWire: Record<string, WireRoute> = {
  "/v1/creator/projects/:projectId/content": { response: ref("CreatorContentSnapshotDto") },
  "/v1/creator/projects/:projectId/drafts": { body: ref("CreatorDraftInput"), response: ref("CreatorDraftVersion") },
  "/v1/creator/projects/:projectId/media": { body: ref("CreatorMediaInput"), response: ref("CreatorMediaRecord") },
  "/v1/creator/projects/:projectId/submit": { body: ref("CreatorSubmitInput"), response: ref("CreatorLaunchRequest") },
  "/v1/creator/projects/:projectId/announcements/:announcementId": { response: ref("CreatorAnnouncementSnapshot") },
  "/v1/creator/projects/:projectId/announcements/:announcementId/revisions": {
    body: ref("CreatorAnnouncementEditInput"), response: ref("CreatorAnnouncementSnapshot"),
  },
  "/v1/creator/projects/:projectId/announcements/:announcementId/publish": {
    body: ref("CreatorAnnouncementPublishInput"), response: ref("CreatorAnnouncementSnapshot"),
  },
};

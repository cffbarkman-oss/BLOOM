import { array, choices, literal, obj, ref, str, int, num, bool, nil, type WireRoute } from "./wire-schema.js";

/** This is a synthetic rights-request record, not an erasure assurance. */
export type PrivacyRequestKind = "export" | "delete";
export interface PrivacyRequestInput {
  readonly kind: PrivacyRequestKind;
}
export type PrivacyStoreStatus = "exported" | "tombstoned" | "purged" | "retained-pseudonymous" | "review-required" | "unavailable";
export type PrivacyStoreReason = "store-unavailable" | "retention-unresolved" | "trigger-unknown" | "retention-window" |
  "legal-hold" | "hold-unknown" | "protected-store" | "adapter-failed" | "history-required" | "deletion-requested";
export interface PrivacyStoreProgress {
  readonly storeId: string;
  readonly status: PrivacyStoreStatus;
  readonly reason?: PrivacyStoreReason;
}
/** Neither admin nor user status includes a subject reference or source record. */
export interface PrivacyRequestDto {
  readonly synthetic: true;
  readonly id: string;
  readonly kind: PrivacyRequestKind;
  readonly status: "pending" | "review-required" | "complete";
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly stores: readonly PrivacyStoreProgress[];
}
export type PrivacyExportRow = Readonly<Record<string, string | boolean | number | null>>;
export interface PrivacyBundleDto {
  readonly synthetic: true;
  readonly schemaVersion: 1;
  readonly manifest: {
    readonly requestId: string;
    readonly createdAt: string;
    readonly expiresAt: string;
    readonly stores: readonly { readonly storeId: string; readonly rowCount: number; readonly sha256: string }[];
  };
  readonly manifestSha256: string;
  readonly stores: readonly { readonly storeId: string; readonly rows: readonly PrivacyExportRow[] }[];
}
const synthetic = literal(true);
const id = { ...str, minLength: 1, maxLength: 128, pattern: "^[A-Za-z0-9][A-Za-z0-9:._-]{0,127}$" };
const instant = { ...str, pattern: "^(0|[1-9][0-9]*)$", description: "Exact Unix seconds." };
const hash = { ...str, pattern: "^[0-9a-f]{64}$" };
const kind = choices("export", "delete");
const storeStatus = choices("exported", "tombstoned", "purged", "retained-pseudonymous", "review-required", "unavailable");
const storeReason = choices("store-unavailable", "retention-unresolved", "trigger-unknown", "retention-window", "legal-hold",
  "hold-unknown", "protected-store", "adapter-failed", "history-required", "deletion-requested");
const scalar = { anyOf: [str, bool, num, nil] };
export const privacySchemas = {
  PrivacyRequestInput: obj({ kind }),
  PrivacyStoreProgress: obj({ storeId: id, status: storeStatus, reason: storeReason }, ["reason"]),
  PrivacyRequestDto: obj({ synthetic, id, kind, status: choices("pending", "review-required", "complete"),
    createdAt: instant, updatedAt: instant, stores: array(ref("PrivacyStoreProgress")) }),
  PrivacyExportRow: obj({}, [], scalar),
  PrivacyBundleDto: obj({ synthetic, schemaVersion: literal(1),
    manifest: obj({ requestId: id, createdAt: instant, expiresAt: instant,
      stores: array(obj({ storeId: id, rowCount: { ...int, minimum: 0, maximum: Number.MAX_SAFE_INTEGER }, sha256: hash })) }),
    manifestSha256: hash, stores: array(obj({ storeId: id, rows: array(ref("PrivacyExportRow")) })) }),
};
export const privacyWire: Record<string, WireRoute> = {
  "/v1/privacy/requests": { body: ref("PrivacyRequestInput"), response: ref("PrivacyRequestDto") },
  "/v1/privacy/requests/:requestId": { response: ref("PrivacyRequestDto") },
  "/v1/privacy/requests/:requestId/bundle": { response: ref("PrivacyBundleDto") },
  "/v1/privacy/admin/requests/:requestId": { response: ref("PrivacyRequestDto") },
  "/v1/privacy/admin/requests/:requestId/run": { response: ref("PrivacyRequestDto") },
};

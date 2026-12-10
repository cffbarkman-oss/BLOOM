/** Local synthetic attachment intake. Inspect transient content, retain metadata only.
 * A declared media type and basic signature check are not a content safety opinion. */
import { createHash } from "node:crypto";
import { isProxy } from "node:util/types";
import { assertNoSecrets, detectSecret, SecretInputError } from "./secrets.js";

export const MAX_ATTACHMENT_BYTES = 32 * 1024;
export const ATTACHMENT_TYPES = Object.freeze([
  "text/plain", "application/json", "image/png", "image/jpeg", "application/pdf",
] as const);
export type AttachmentMimeType = typeof ATTACHMENT_TYPES[number];
export interface AttachmentMetadata {
  readonly synthetic: true;
  readonly sha256: string;
  readonly mimeType: AttachmentMimeType;
  readonly sizeBytes: number;
}

export class AttachmentInputError extends Error {
  override readonly name = "AttachmentInputError";
  constructor() { super("Invalid support attachment"); }
}

function invalid(): never { throw new AttachmentInputError(); }

function record(value: unknown, fields: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || isProxy(value) || Array.isArray(value) ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(value))) invalid();
  const keys = Reflect.ownKeys(value);
  if (keys.length !== fields.length || !keys.every(key => {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return typeof key === "string" && fields.includes(key) && descriptor?.enumerable && "value" in descriptor;
  })) invalid();
  return value as Record<string, unknown>;
}

function supportedType(value: unknown): value is AttachmentMimeType {
  return ATTACHMENT_TYPES.some(type => type === value);
}

/** Screen exactly the decoded text with the existing conservative detector.
 * For JSON also use the existing recursive guard on parsed data. Reject duplicate
 * members so no earlier member can be silently dropped before inspection. */
function screenJson(content: string): void {
  let parsed: unknown;
  try { parsed = JSON.parse(content); } catch { invalid(); }
  assertNoSecrets(parsed);
  const stack: (Set<string> | null)[] = [];
  const tokens = /"(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"|[{}\[\]]/gu;
  for (const match of content.matchAll(tokens)) {
    const token = match[0];
    if (token === "{") stack.push(new Set());
    else if (token === "[") stack.push(null);
    else if (token === "}" || token === "]") stack.pop();
    else if (token.startsWith('"')) {
      let next = match.index! + token.length;
      while (/\s/u.test(content[next] ?? "")) next++;
      if (content[next] !== ":") continue;
      const fields = stack.at(-1);
      const field = JSON.parse(token) as string;
      if (!fields || fields.has(field)) invalid();
      fields.add(field);
    }
  }
}

function textBytes(content: string, type: AttachmentMimeType): Buffer {
  if (content.length > MAX_ATTACHMENT_BYTES ||
      /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(content)) invalid();
  const bytes = Buffer.from(content, "utf8");
  if (bytes.length > MAX_ATTACHMENT_BYTES || bytes.toString("utf8") !== content) invalid();
  if (detectSecret(content)) throw new SecretInputError();
  if (type === "application/json") screenJson(content);
  return bytes;
}

const signatures = {
  "image/png": Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  "image/jpeg": Buffer.from([0xff, 0xd8, 0xff]),
  "application/pdf": Buffer.from("%PDF-", "ascii"),
} as const;

function binaryBytes(content: string, type: keyof typeof signatures): Buffer {
  if (content.length > 4 * Math.ceil(MAX_ATTACHMENT_BYTES / 3) || content.length % 4 !== 0 ||
      !/^[A-Za-z0-9+/]+={0,2}$/u.test(content)) invalid();
  const bytes = Buffer.from(content, "base64");
  if (bytes.length > MAX_ATTACHMENT_BYTES || bytes.toString("base64") !== content) invalid();
  const signature = signatures[type];
  if (bytes.length <= signature.length || !bytes.subarray(0, signature.length).equals(signature)) invalid();
  return bytes;
}

/** Closed input record: MIME label and a UTF-8 string (text types) or canonical
 * base64 (binary types). Text is screened before hashing. No bytes, names, URLs,
 * paths or supplied digests are returned; callers must not retain the input.
 * Detector misses are possible and binary types are not scanned as text. */
export function describeAttachment(input: unknown): AttachmentMetadata {
  const { mimeType, content } = record(input, ["mimeType", "content"]);
  if (!supportedType(mimeType) || typeof content !== "string" || !content.length) invalid();
  const bytes = mimeType === "text/plain" || mimeType === "application/json"
    ? textBytes(content, mimeType) : binaryBytes(content, mimeType);
  return { synthetic: true, mimeType, sizeBytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") };
}

/** Defensive metadata projection for a trusted scoped store. A digest shape
 * is not evidence that bytes were screened; only describeAttachment performs intake.
 * Do not run the free-text detector on the generated digest itself. */
export function snapshotAttachmentMetadata(input: unknown): AttachmentMetadata {
  const { synthetic, mimeType, sizeBytes, sha256 } = record(input, ["synthetic", "mimeType", "sizeBytes", "sha256"]);
  if (synthetic !== true || !supportedType(mimeType) || typeof sizeBytes !== "number" ||
      !Number.isSafeInteger(sizeBytes) || sizeBytes <= 0 || sizeBytes > MAX_ATTACHMENT_BYTES ||
      typeof sha256 !== "string" || !/^[a-f0-9]{64}$/u.test(sha256)) invalid();
  return { synthetic, mimeType, sizeBytes, sha256 };
}

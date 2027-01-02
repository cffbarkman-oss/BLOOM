import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

/** Synthetic owner-private content records only. No media bytes, hosted assets,
 * publication, launch configuration or chain effects are accepted. */
export interface ProjectContentMetadata {
  readonly name: string;
  readonly ticker: string;
  readonly description: string;
  readonly links: readonly { readonly label: string; readonly url: string }[];
  readonly mediaIds: readonly string[];
}
export interface DraftInput {
  readonly expectedVersion: number;
  readonly metadata: ProjectContentMetadata;
}
export interface ValidationIssue {
  readonly field: "name" | "ticker" | "description" | "links" | "mediaIds";
  readonly code: "length" | "characters" | "url-scheme" | "url-format" | "confusable-ticker" |
    "catalog-unavailable" | "prohibited-word" | "unknown-media" | "duplicate-reference";
  readonly index?: number;
}
export interface DraftValidationReport {
  /** "valid" is local structural admission only, never verified identity or
   * a decision that content, a destination, or a launch is safe. */
  readonly status: "valid" | "invalid" | "unavailable";
  readonly policy: "local-planning-Q04";
  readonly issues: readonly ValidationIssue[];
}
export interface DraftVersion {
  readonly synthetic: true;
  readonly projectId: string;
  readonly version: number;
  readonly createdAt: number;
  readonly metadata: ProjectContentMetadata;
  readonly validation: DraftValidationReport;
}
export interface MediaInput {
  readonly sha256: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
}
export interface MediaRecord extends MediaInput {
  readonly synthetic: true;
  readonly id: string;
}
export interface SubmitInput {
  readonly draftVersion: number;
}
export interface LaunchRequest {
  readonly synthetic: true;
  readonly id: string;
  readonly projectId: string;
  readonly draftVersion: number;
  readonly createdAt: number;
  readonly status: "frontier-pending (F6/F8/F9)";
}
export interface CreatorContentSnapshot {
  readonly synthetic: true;
  readonly projectId: string;
  readonly drafts: readonly DraftVersion[];
  readonly media: readonly MediaRecord[];
  readonly launchRequests: readonly LaunchRequest[];
}

/** TODO(Q04): authoritative prohibited word, link, identity and media policies.
 * These values are local synthetic planning inputs, not product policy. */
export interface CreatorContentPolicy {
  readonly synthetic: true;
  readonly status: "local-planning-Q04";
  readonly prohibitedWords: readonly string[];
}
export interface ExistingTicker {
  readonly projectId: string;
  readonly ticker: string;
}
export interface CreatorContentOptions {
  readonly synthetic: true;
  readonly clock: () => number;
  readonly ownerOf: (projectId: string) => string | null;
  /** Complete local snapshot supplied by the host; null means unavailable.
   * Neither this port nor the workspace fetches an external ticker catalog. */
  readonly existingTickers: () => readonly ExistingTicker[] | null;
  readonly policy?: CreatorContentPolicy;
  readonly mediaStore?: MediaStore;
}
export class CreatorContentError extends Error {
  override readonly name = "CreatorContentError";
  constructor(readonly code: "invalid" | "denied" | "conflict" | "unavailable") {
    super("Creator content " + code);
  }
}
function fail(code: CreatorContentError["code"]): never { throw new CreatorContentError(code); }
const MAX_PROJECTS = 64;
const MAX_VERSIONS = 32;
const MAX_MEDIA = 32;
const MAX_RETRIES = 8192;
const MAX_CATALOG = 10_000;
const MAX_MEDIA_SIZE = 10 * 1024 * 1024;
const MIME_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];

function shape(value: unknown, fields: readonly string[]): asserts value is Record<string, unknown> {
  if (!value || typeof value !== "object" || ![Object.prototype, null].includes(Object.getPrototypeOf(value)) ||
      Reflect.ownKeys(value).length !== fields.length || !fields.every(key => {
        const field = Object.getOwnPropertyDescriptor(value, key);
        return field?.enumerable && "value" in field;
      })) fail("invalid");
}
function list(value: unknown, max: number): asserts value is unknown[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype || value.length > max ||
      Reflect.ownKeys(value).length !== value.length + 1) fail("invalid");
  for (let i = 0; i < value.length; i++) {
    const field = Object.getOwnPropertyDescriptor(value, String(i));
    if (!field?.enumerable || !("value" in field)) fail("invalid");
  }
}
function string(value: unknown, max: number): string {
  if (typeof value !== "string" || value.length > max) fail("invalid");
  return value;
}
function id(value: unknown): asserts value is string {
  if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9:._-]{0,255}$/.test(value)) fail("invalid");
}
function integer(value: unknown, min: number, max = Number.MAX_SAFE_INTEGER): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || Object.is(value, -0) || value < min || value > max) fail("invalid");
  return value;
}
function digest(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}
function draftInput(value: unknown): DraftInput {
  shape(value, ["expectedVersion", "metadata"]);
  const expectedVersion = integer(value.expectedVersion, 0);
  const m = value.metadata;
  shape(m, ["name", "ticker", "description", "links", "mediaIds"]);
  list(m.links, 8);
  list(m.mediaIds, 8);
  return {
    expectedVersion,
    metadata: {
      name: string(m.name, 128), ticker: string(m.ticker, 64), description: string(m.description, 8192),
      links: m.links.map(link => {
        shape(link, ["label", "url"]);
        return { label: string(link.label, 128), url: string(link.url, 2048) };
      }),
      mediaIds: m.mediaIds.map(mediaId => { id(mediaId); return mediaId; }),
    },
  };
}
function mediaInput(value: unknown): MediaInput {
  shape(value, ["sha256", "mimeType", "sizeBytes"]);
  const sha256 = string(value.sha256, 64);
  const mimeType = string(value.mimeType, 32);
  if (!/^[a-f0-9]{64}$/.test(sha256) || !MIME_TYPES.includes(mimeType)) fail("invalid");
  return { sha256, mimeType, sizeBytes: integer(value.sizeBytes, 1, MAX_MEDIA_SIZE) };
}
function parseMediaRecord(value: unknown): MediaRecord {
  shape(value, ["synthetic", "id", "sha256", "mimeType", "sizeBytes"]);
  if (value.synthetic !== true) fail("invalid");
  id(value.id);
  return { synthetic: true, id: value.id,
    ...mediaInput({ sha256: value.sha256, mimeType: value.mimeType, sizeBytes: value.sizeBytes }) };
}

export function parseCreatorContentPolicy(value: unknown): CreatorContentPolicy {
  shape(value, ["synthetic", "status", "prohibitedWords"]);
  if (value.synthetic !== true || value.status !== "local-planning-Q04") fail("invalid");
  list(value.prohibitedWords, 128);
  const prohibitedWords = value.prohibitedWords.map(word => {
    if (typeof word !== "string" || !/^[a-z0-9]{1,64}$/.test(word)) fail("invalid");
    return word;
  });
  if (new Set(prohibitedWords).size !== prohibitedWords.length) fail("invalid");
  return Object.freeze({ synthetic: true, status: "local-planning-Q04", prohibitedWords: Object.freeze(prohibitedWords) });
}
export function loadCreatorContentPolicy(
  path: string | URL = new URL("../../../../config/creator-content.synthetic.json", import.meta.url),
): CreatorContentPolicy {
  try {
    const source = readFileSync(path, "utf8");
    const value: unknown = JSON.parse(source);
    // JSON's last-key-wins semantics are not appropriate for policy inputs.
    const keys = new Set<string>();
    for (const token of source.matchAll(/"(?:[^"\\]|\\.)*"/g)) {
      const next = source.slice(token.index! + token[0].length).trimStart();
      if (!next.startsWith(":")) continue;
      const key = JSON.parse(token[0]) as string;
      if (keys.has(key)) fail("invalid");
      keys.add(key);
    }
    return parseCreatorContentPolicy(value);
  } catch { return fail("unavailable"); }
}

/** The store owns only metadata and receives the trusted owner/project scope;
 * it must return records from that exact scope and never perform uploads. */
export interface MediaStore {
  list(principalId: string, projectId: string): readonly MediaRecord[];
  put(principalId: string, projectId: string, record: MediaRecord): void;
}
export class InMemoryMediaStore implements MediaStore {
  private readonly records = new Map<string, Map<string, MediaRecord>>();
  list(principalId: string, projectId: string): readonly MediaRecord[] {
    id(principalId); id(projectId);
    const scope = JSON.stringify([principalId, projectId]);
    return [...(this.records.get(scope)?.values() ?? [])].map(record => structuredClone(record));
  }
  put(principalId: string, projectId: string, input: MediaRecord): void {
    id(principalId); id(projectId);
    const record = parseMediaRecord(input);
    const scope = JSON.stringify([principalId, projectId]);
    let rows = this.records.get(scope);
    if (rows === undefined) {
      if (this.records.size >= MAX_PROJECTS) fail("unavailable");
      rows = new Map();
      this.records.set(scope, rows);
    }
    if (rows.has(record.id) || [...rows.values()].some(row => row.sha256 === record.sha256)) fail("conflict");
    if (rows.size >= MAX_MEDIA) fail("unavailable");
    rows.set(record.id, record);
  }
}
function textCharacters(value: string, multiline: boolean): boolean {
  // No markup, control/bidi formatting or ill-formed surrogate code units.
  return value === (multiline ? value : value.trim()) &&
    !/[<>\p{Cf}\p{Cs}]/u.test(value) &&
    !/\p{Cc}/u.test(multiline ? value.replace(/[\n\t\r]/g, "") : value);
}
function containsProhibited(value: string, words: ReadonlySet<string>): boolean {
  const tokens = value.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  return tokens.some(word => words.has(word));
}

/** Deliberately limited local skeleton, not comprehensive Unicode identity
 * or UTS #39 policy. Creator tickers must be ASCII; common existing ticker
 * lookalikes and compatibility forms are compared. Unsupported catalog script
 * coverage is unavailable, never a successful uniqueness check. */
const LOOKALIKES = new Map<string, string>();
for (const alternatives of [
  "0OΟО", "1ILΙІӀ", "2ZΖ", "5SЅ", "8BΒВ", "6G", "AΑА", "CϹС", "EΕЕ",
  "HΗН", "JЈ", "KΚК", "MΜМ", "NΝ", "PΡР", "TΤТ", "XΧХ", "YΥУ",
]) {
  for (const char of alternatives) LOOKALIKES.set(char, alternatives[0]);
}
function tickerSkeleton(value: string): string | null {
  const skeleton = Array.from(value.normalize("NFKC").toUpperCase(), char => LOOKALIKES.get(char) ?? char).join("");
  return /^[A-Z0-9]+$/.test(skeleton) ? skeleton : null;
}
function validUrl(value: string): ValidationIssue["code"] | null {
  if (!/^https:\/\//i.test(value)) return "url-scheme";
  // Structural link reference only: no dereference, no credentials, Unicode
  // or escaped authority, ports, local/unqualified hosts, or active markup.
  if (/[^\x21-\x7e]|[<>\\]/u.test(value)) return "url-format";
  const host = /^https:\/\/([^/?#]+)/i.exec(value)?.[1];
  if (!host || host.length > 253 || !/^[A-Za-z0-9.-]+$/.test(host)) return "url-format";
  const labels = host.toLowerCase().split(".");
  if (labels.length < 2 || labels.some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label) ||
      label.startsWith("xn--")) || !/[a-z]/.test(labels[labels.length - 1]) ||
      ["local", "localhost"].includes(labels[labels.length - 1])) return "url-format";
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.hostname !== host.toLowerCase() || url.username || url.password || url.port) return "url-format";
    // Detect invalid percent encodings instead of silently normalizing them.
    decodeURI(value);
  } catch { return "url-format"; }
  return null;
}

type Result = DraftVersion | MediaRecord | LaunchRequest;
type Operation = "draft" | "media" | "submit";
interface Retry {
  readonly fingerprint: string;
  readonly result: Result;
}
interface ProjectState {
  readonly ownerId: string;
  readonly drafts: DraftVersion[];
  readonly launchRequests: LaunchRequest[];
  readonly mediaFingerprints: Map<string, string>;
  unavailable: boolean;
}
interface Attempt {
  readonly key: string;
  readonly fingerprint: string;
  readonly previous?: Result;
}

/** Single-process bounded, synthetic-only workspace. Nonfinancial record
 * retries are not a durable effect fence, receipt, consent or launch authority. */
export class CreatorContent {
  private readonly projects = new Map<string, ProjectState>();
  private readonly retries = new Map<string, Retry>();
  private readonly words: ReadonlySet<string>;
  private readonly mediaStore: MediaStore;
  private readonly options: Omit<CreatorContentOptions, "policy" | "mediaStore">;
  constructor(options: CreatorContentOptions) {
    if (options?.synthetic !== true || typeof options.clock !== "function" || typeof options.ownerOf !== "function" ||
        typeof options.existingTickers !== "function") fail("invalid");
    this.options = { synthetic: true, clock: options.clock, ownerOf: options.ownerOf, existingTickers: options.existingTickers };
    const policy = options.policy === undefined ? loadCreatorContentPolicy() : parseCreatorContentPolicy(options.policy);
    this.words = new Set(policy.prohibitedWords);
    this.mediaStore = options.mediaStore ?? new InMemoryMediaStore();
  }
  assertOwner(principalId: string, projectId: string): void {
    id(principalId); id(projectId);
    let owner: string | null;
    try { owner = this.options.ownerOf(projectId); } catch { return fail("unavailable"); }
    const state = this.projects.get(projectId);
    // No implicit transfer of private history on rebinding (Q05/Q08).
    if (owner !== principalId || (state !== undefined && state.ownerId !== principalId)) fail("denied");
    if (state?.unavailable) fail("unavailable");
  }
  /** The host's current creator of this project, or null when it names none. It throws "unavailable"
   * when the host cannot say. Unlike assertOwner it ignores the owner pinned to private history here,
   * so after a transfer it names the new creator. */
  currentOwner(projectId: string): string | null {
    id(projectId);
    let owner: unknown;
    try { owner = this.options.ownerOf(projectId); } catch { return fail("unavailable"); }
    if (owner === null) return null;
    try { id(owner); } catch { return fail("unavailable"); }
    return owner;
  }
  /** Pin the current host owner for other composed local content mutations.
   * Read-only requests never allocate state. */
  pinOwner(principalId: string, projectId: string): void {
    this.assertOwner(principalId, projectId);
    this.stateForWrite(principalId, projectId);
  }
  private stateForWrite(principalId: string, projectId: string): ProjectState {
    const found = this.projects.get(projectId);
    if (found !== undefined) return found;
    if (this.projects.size >= MAX_PROJECTS) fail("unavailable");
    // No implicit adoption of previously stored metadata after restart or a
    // host binding change. Reviewed durable replay is a separate Q08 task.
    this.media(principalId, projectId);
    this.assertOwner(principalId, projectId);
    const state: ProjectState = { ownerId: principalId, drafts: [], launchRequests: [],
      mediaFingerprints: new Map(), unavailable: false };
    this.projects.set(projectId, state);
    return state;
  }
  private media(principalId: string, projectId: string): MediaRecord[] {
    try {
      const raw = this.mediaStore.list(principalId, projectId);
      list(raw, MAX_MEDIA);
      const rows = raw.map(parseMediaRecord);
      const expected = this.projects.get(projectId)?.mediaFingerprints;
      if (new Set(rows.map(row => row.id)).size !== rows.length ||
          new Set(rows.map(row => row.sha256)).size !== rows.length ||
          rows.length !== (expected?.size ?? 0) ||
          rows.some(row => expected?.get(row.id) !== digest(row))) fail("invalid");
      return rows;
    } catch { return fail("unavailable"); }
  }
  read(principalId: string, projectId: string): CreatorContentSnapshot {
    this.assertOwner(principalId, projectId);
    const state = this.projects.get(projectId);
    const media = this.media(principalId, projectId);
    this.assertOwner(principalId, projectId);
    return structuredClone({
      synthetic: true, projectId, drafts: state?.drafts ?? [], media, launchRequests: state?.launchRequests ?? [],
    });
  }
  private attempt(principalId: string, projectId: string, retryKey: string, operation: Operation, input: unknown): Attempt {
    if (typeof retryKey !== "string" || !/^[!-~]{1,128}$/.test(retryKey) || retryKey.includes(",")) fail("invalid");
    const key = digest(["creator-content", principalId, retryKey]);
    const fingerprint = digest([operation, projectId, input]);
    const prior = this.retries.get(key);
    if (prior !== undefined) {
      if (prior.fingerprint !== fingerprint) fail("conflict");
      return { key, fingerprint, previous: structuredClone(prior.result) };
    }
    if (this.retries.size >= MAX_RETRIES) fail("unavailable");
    return { key, fingerprint };
  }
  private record<T extends Result>(attempt: Attempt, result: T): T {
    this.retries.set(attempt.key, { fingerprint: attempt.fingerprint, result: structuredClone(result) });
    return structuredClone(result);
  }
  private time(state?: ProjectState): number {
    try {
      const now = integer(this.options.clock(), 0);
      if (now < (state?.drafts.at(-1)?.createdAt ?? 0) ||
          now < (state?.launchRequests.at(-1)?.createdAt ?? 0)) fail("unavailable");
      return now;
    } catch { return fail("unavailable"); }
  }
  private tickerCheck(projectId: string, ticker: string): { collision: boolean; available: boolean } {
    const skeleton = tickerSkeleton(ticker);
    if (skeleton === null) return { collision: false, available: false };
    let available = true;
    let collision = false;
    try {
      const rows = this.options.existingTickers();
      list(rows, MAX_CATALOG);
      for (const row of rows) {
        shape(row, ["projectId", "ticker"]);
        id(row.projectId);
        const other = string(row.ticker, 64);
        if (row.projectId === projectId) continue;
        const candidate = tickerSkeleton(other);
        if (candidate === null) available = false;
        else if (skeleton === candidate) collision = true;
      }
    } catch { available = false; }
    // Only the host's existing-project catalog participates. Never probe
    // another owner's unpublished drafts or imply a ticker reservation.
    return { collision, available };
  }
  private validate(projectId: string, metadata: ProjectContentMetadata, media: readonly MediaRecord[]): DraftValidationReport {
    const issues: ValidationIssue[] = [];
    const issue = (field: ValidationIssue["field"], code: ValidationIssue["code"], index?: number) => {
      issues.push({ field, code, ...(index === undefined ? {} : { index }) });
    };
    if (!metadata.name.trim() || metadata.name.length > 64) issue("name", "length");
    if (!textCharacters(metadata.name, false)) issue("name", "characters");
    if (metadata.ticker.length === 0 || metadata.ticker.length > 12) issue("ticker", "length");
    if (!/^[a-zA-Z0-9]*$/.test(metadata.ticker)) issue("ticker", "characters");
    if (metadata.description.length > 4000) issue("description", "length");
    if (!textCharacters(metadata.description, true)) issue("description", "characters");
    for (const field of ["name", "ticker", "description"] as const) {
      if (containsProhibited(metadata[field], this.words)) issue(field, "prohibited-word");
    }
    if (/^[a-zA-Z0-9]{1,12}$/.test(metadata.ticker)) {
      const check = this.tickerCheck(projectId, metadata.ticker);
      if (check.collision) issue("ticker", "confusable-ticker");
      if (!check.available) issue("ticker", "catalog-unavailable");
    }
    const seenLinks = new Set<string>();
    for (const [index, link] of metadata.links.entries()) {
      if (!link.label.trim() || link.label.length > 64 || link.url.length === 0) issue("links", "length", index);
      if (!textCharacters(link.label, false)) issue("links", "characters", index);
      const code = validUrl(link.url);
      if (code !== null) issue("links", code, index);
      else {
        const key = new URL(link.url).href;
        if (seenLinks.has(key)) issue("links", "duplicate-reference", index);
        seenLinks.add(key);
      }
      if (containsProhibited(link.label, this.words) || containsProhibited(link.url, this.words)) issue("links", "prohibited-word", index);
    }
    const knownMedia = new Set(media.map(row => row.id));
    const seenMedia = new Set<string>();
    for (const [index, mediaId] of metadata.mediaIds.entries()) {
      if (!knownMedia.has(mediaId)) issue("mediaIds", "unknown-media", index);
      if (seenMedia.has(mediaId)) issue("mediaIds", "duplicate-reference", index);
      seenMedia.add(mediaId);
    }
    return {
      status: issues.some(row => row.code !== "catalog-unavailable") ? "invalid" : issues.length ? "unavailable" : "valid",
      policy: "local-planning-Q04", issues,
    };
  }
  saveDraft(principalId: string, projectId: string, retryKey: string, raw: unknown): DraftVersion {
    this.assertOwner(principalId, projectId);
    const input = draftInput(raw);
    const attempt = this.attempt(principalId, projectId, retryKey, "draft", input);
    if (attempt.previous !== undefined) return attempt.previous as DraftVersion;
    const state = this.projects.get(projectId);
    const previous = state?.drafts.at(-1)?.version ?? 0;
    if (previous !== input.expectedVersion) fail("conflict");
    if (previous >= MAX_VERSIONS) fail("unavailable");
    const validation = this.validate(projectId, input.metadata, this.media(principalId, projectId));
    const result: DraftVersion = {
      synthetic: true, projectId, version: previous + 1, createdAt: this.time(state), metadata: input.metadata, validation,
    };
    this.assertOwner(principalId, projectId);
    this.stateForWrite(principalId, projectId).drafts.push(result);
    return this.record(attempt, result);
  }
  addMedia(principalId: string, projectId: string, retryKey: string, raw: unknown): MediaRecord {
    this.assertOwner(principalId, projectId);
    const input = mediaInput(raw);
    const attempt = this.attempt(principalId, projectId, retryKey, "media", input);
    if (attempt.previous !== undefined) return attempt.previous as MediaRecord;
    const rows = this.media(principalId, projectId);
    const prior = rows.find(row => row.sha256 === input.sha256);
    this.assertOwner(principalId, projectId);
    if (prior !== undefined) {
      if (prior.mimeType !== input.mimeType || prior.sizeBytes !== input.sizeBytes) fail("conflict");
      return this.record(attempt, prior);
    }
    if (rows.length >= MAX_MEDIA) fail("unavailable");
    const state = this.stateForWrite(principalId, projectId);
    const result: MediaRecord = { synthetic: true, id: "media-" + attempt.key, ...input };
    try {
      this.mediaStore.put(principalId, projectId, structuredClone(result));
      state.mediaFingerprints.set(result.id, digest(result));
      this.media(principalId, projectId);
    } catch {
      // Unknown write outcomes cannot be bypassed with a fresh retry key.
      // There is no recovery/durability guarantee for this local workspace.
      state.unavailable = true;
      return fail("unavailable");
    }
    this.assertOwner(principalId, projectId);
    return this.record(attempt, result);
  }
  submit(principalId: string, projectId: string, retryKey: string, raw: unknown): LaunchRequest {
    this.assertOwner(principalId, projectId);
    shape(raw, ["draftVersion"]);
    const draftVersion = integer(raw.draftVersion, 1);
    const attempt = this.attempt(principalId, projectId, retryKey, "submit", { draftVersion });
    if (attempt.previous !== undefined) return attempt.previous as LaunchRequest;
    const state = this.projects.get(projectId);
    const latest = state?.drafts.at(-1);
    if (state === undefined || latest?.version !== draftVersion ||
        state.launchRequests.some(request => request.draftVersion === draftVersion)) fail("conflict");
    const check = this.validate(projectId, latest.metadata, this.media(principalId, projectId));
    if (latest.validation.status === "invalid" || check.status === "invalid") fail("invalid");
    if (latest.validation.status !== "valid" || check.status !== "valid") fail("unavailable");
    const result: LaunchRequest = {
      synthetic: true, id: "request-" + attempt.key, projectId, draftVersion, createdAt: this.time(state),
      // TODO(frontier: F6) No transaction planning or build port here.
      // TODO(frontier: F8) No migration/graduation or lifecycle effect port.
      // TODO(frontier: F9) Never create consent, invoke signing or dispatch.
      status: "frontier-pending (F6/F8/F9)",
    };
    this.assertOwner(principalId, projectId);
    state.launchRequests.push(result);
    return this.record(attempt, result);
  }
}

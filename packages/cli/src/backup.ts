/** Offline, checkpoint-bound backup of a closed synthetic file-store directory.
 * No host discovery, live writer fencing, journal repair or effectful service adapter. */
import { createHash } from "node:crypto";
import {
  closeSync, constants, fstatSync, fsyncSync, lstatSync, mkdtempSync, openSync,
  readdirSync, readSync, realpathSync, renameSync, rmSync, writeFileSync, type BigIntStats,
} from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";
import { assertNoSecrets, detectSecret } from "@bark/support";
import { requireReconCompliance } from "@bark/compliance";
import { assertFixtureMetadata, createProgramRegistry } from "@bark/projection";
import { decodeFileRepositoryRecord } from "@bark/project";
import { canonicalEventId, type EventEnvelope } from "@bark/stream";

export type BackupErrorCode = "invalid-manifest" | "unsupported-schema" | "checkpoint-mismatch" |
  "invalid-member" | "checksum-mismatch" | "source-changed" | "target-not-empty" | "secret-detected" | "io-error";

/** Do not attach raw input, paths or exception causes to a public diagnostic. */
export class BackupError extends Error {
  override readonly name = "BackupError";
  constructor(readonly code: BackupErrorCode) { super("Backup refused: " + code); }
}

const fail = (code: BackupErrorCode): never => { throw new BackupError(code); };
const descriptorName = "checkpoint.synthetic.json";
const manifestName = "manifest.synthetic.json";
const MAX_MEMBERS = 64;
const MAX_MEMBER_BYTES = 16 * 1024 * 1024;
const MAX_TOTAL_BYTES = 64 * 1024 * 1024;

type Kind = "journal" | "store" | "repository";
interface CheckpointMember {
  readonly path: string;
  readonly kind: Kind;
  readonly schemaVersion: 1;
  readonly sha256: string;
}
interface Checkpoint {
  readonly synthetic: true;
  readonly schemaVersion: 1;
  readonly checkpointId: string;
  readonly files: readonly CheckpointMember[];
}
export interface BackupMember {
  readonly path: string;
  readonly kind: Kind | "checkpoint";
  readonly schemaVersion: 1;
  readonly sha256: string;
  readonly bytes: number;
}
export interface BackupManifest {
  readonly synthetic: true;
  readonly schemaVersion: 1;
  readonly checkpointId: string;
  readonly files: readonly BackupMember[];
}
interface Snapshot {
  readonly directory: string;
  readonly members: ReadonlyMap<string, Buffer>;
}

function gate(): void {
  // TODO(frontier: F14): real-data backups/restores require an approved Q05 retention
  // policy, Q08 durable and concurrent deletion fences, and independent review.
  requireReconCompliance("privacy");
}
function checked<T>(action: () => T): T {
  try { return action(); }
  catch (error) { if (error instanceof BackupError) throw error; return fail("io-error"); }
}
const hash = (bytes: Buffer): string => createHash("sha256").update(bytes).digest("hex");
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
function exact(value: unknown, keys: readonly string[], code: BackupErrorCode): Record<string, unknown> {
  if (!isObject(value) || Object.keys(value).length !== keys.length || !keys.every(key => Object.hasOwn(value, key))) return fail(code);
  return value;
}
function schema(value: unknown, code: BackupErrorCode): void {
  if (value === 1) return;
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 1) fail("unsupported-schema");
  fail(code);
}
function text(bytes: Buffer, code: BackupErrorCode): string {
  try { return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes); }
  catch { return fail(code); }
}
/** JSON.parse allows duplicate keys, including escaped aliases; refuse before
 * validation. Syntax validation guarantees the token stream is well formed. */
function parse(text: string, code: BackupErrorCode): unknown {
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { return fail(code); }
  const scopes: (Set<string> | undefined)[] = [];
  for (const match of text.matchAll(/"(?:[^"\\]|\\.)*"|-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?|[{}\[\]]/gu)) {
    const token = match[0];
    if (token === "{") scopes.push(new Set<string>());
    else if (token === "[") scopes.push(undefined);
    else if (token === "}" || token === "]") scopes.pop();
    else if (token.startsWith('"')) {
      let offset = match.index + token.length;
      while (offset < text.length && /[ \t\r\n]/u.test(text[offset])) offset++;
      if (text[offset] !== ":") continue;
      const key: string = JSON.parse(token);
      const scope = scopes.at(-1);
      if (!scope || scope.has(key)) return fail(code);
      scope.add(key);
      if (key === "schemaVersion") {
        const versionToken = /^\s*:\s*(-?(?:0|[1-9][0-9]*))(?=\s*[,}])/u.exec(text.slice(offset));
        if (!versionToken) return fail(code);
      }
    } else if (code === "invalid-manifest" && !/^(?:0|[1-9][0-9]*)$/u.test(token)) {
      return fail(code);
    }
    if (scopes.length > 64) return fail(code);
  }
  return parsed;
}
function extraSecret(text: string): boolean {
  return /(?<![a-z0-9])(?:AIza|npm_|rk_live_|pk_live_)[a-z0-9_-]{12,}/iu.test(text.normalize("NFKC"));
}
function safeName(path: unknown, code: BackupErrorCode): string {
  // No recursion, absolute path, traversal, platform separators, environment
  // files, hidden files, arbitrary binaries or unmarked fixture names.
  if (typeof path !== "string" || !/^[a-z0-9][a-z0-9._-]{0,79}\.synthetic\.(?:json|jsonl)$/u.test(path) ||
      path.includes("..")) return fail(code);
  if (detectSecret(path) || extraSecret(path)) return fail("secret-detected");
  return path;
}
function checkpointName(id: unknown): string {
  if (typeof id !== "string" || !/^synthetic-[a-z0-9][a-z0-9-]{0,39}$/u.test(id)) return fail("invalid-manifest");
  if (detectSecret(id) || extraSecret(id)) return fail("secret-detected");
  return id;
}
function checksum(value: unknown): string {
  // SHA-256 metadata is a validated digest field, not a payload exemption.
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/u.test(value)) return fail("invalid-manifest");
  return value;
}
function kind(value: unknown, path: string): Kind {
  if ((value === "journal" || value === "repository") && path.endsWith(".jsonl")) return value;
  if (value === "store" && path.endsWith(".json")) return value;
  return fail("invalid-manifest");
}
function checkpoint(bytes: Buffer, expected: string): Checkpoint {
  const row = exact(parse(text(bytes, "invalid-manifest"), "invalid-manifest"),
    ["synthetic", "schemaVersion", "checkpointId", "files"], "invalid-manifest");
  schema(row.schemaVersion, "invalid-manifest");
  if (row.synthetic !== true || !Array.isArray(row.files) || row.files.length > MAX_MEMBERS - 2) return fail("invalid-manifest");
  if (checkpointName(row.checkpointId) !== expected) return fail("checkpoint-mismatch");
  const files: CheckpointMember[] = [];
  const unique = new Set<string>([descriptorName, manifestName]);
  for (const value of row.files) {
    const item = exact(value, ["path", "kind", "schemaVersion", "sha256"], "invalid-manifest");
    schema(item.schemaVersion, "invalid-manifest");
    const path = safeName(item.path, "invalid-manifest");
    if (unique.has(path)) return fail("invalid-manifest");
    unique.add(path);
    files.push({ path, kind: kind(item.kind, path), schemaVersion: 1, sha256: checksum(item.sha256) });
  }
  if (!files.some(item => item.kind === "journal") || !files.some(item => item.kind === "store" || item.kind === "repository")) {
    return fail("invalid-manifest");
  }
  return { synthetic: true, schemaVersion: 1, checkpointId: expected, files };
}
function manifest(bytes: Buffer, expected: string): BackupManifest {
  const row = exact(parse(text(bytes, "invalid-manifest"), "invalid-manifest"),
    ["synthetic", "schemaVersion", "checkpointId", "files"], "invalid-manifest");
  schema(row.schemaVersion, "invalid-manifest");
  if (row.synthetic !== true || !Array.isArray(row.files) || row.files.length > MAX_MEMBERS - 1) return fail("invalid-manifest");
  if (checkpointName(row.checkpointId) !== expected) return fail("checkpoint-mismatch");
  const files: BackupMember[] = [];
  const unique = new Set<string>([manifestName]);
  for (const value of row.files) {
    const item = exact(value, ["path", "kind", "schemaVersion", "sha256", "bytes"], "invalid-manifest");
    schema(item.schemaVersion, "invalid-manifest");
    const path = safeName(item.path, "invalid-manifest");
    if (unique.has(path)) return fail("invalid-manifest");
    unique.add(path);
    if (typeof item.bytes !== "number" || !Number.isSafeInteger(item.bytes) || item.bytes < 0 || item.bytes > MAX_MEMBER_BYTES) {
      return fail("invalid-manifest");
    }
    const memberKind = path === descriptorName && item.kind === "checkpoint" ? "checkpoint" : kind(item.kind, path);
    if ((path === descriptorName) !== (memberKind === "checkpoint")) return fail("invalid-manifest");
    files.push({ path, kind: memberKind, schemaVersion: 1, sha256: checksum(item.sha256), bytes: item.bytes });
  }
  if (!unique.has(descriptorName)) return fail("invalid-manifest");
  return { synthetic: true, schemaVersion: 1, checkpointId: expected, files };
}

function scan(value: unknown): void {
  try { assertNoSecrets(value); } catch { return fail("secret-detected"); }
  // Repository scan also detects these longer API-prefix shapes; inspect
  // every parsed string and key (including escaped JSON values) here.
  function extra(item: unknown): void {
    if (typeof item === "string" && extraSecret(item)) {
      return fail("secret-detected");
    }
    if (Array.isArray(item)) for (const entry of item) extra(entry);
    else if (isObject(item)) for (const [key, entry] of Object.entries(item)) { extra(key); extra(entry); }
  }
  extra(value);
}
function synthetic(value: unknown): Record<string, unknown> {
  if (!isObject(value) || value.synthetic !== true) return fail("invalid-member");
  if (Object.hasOwn(value, "schemaVersion")) schema(value.schemaVersion, "invalid-member");
  return value;
}
function validateJournal(value: unknown): void {
  const row = synthetic(value);
  try {
    const event = row as unknown as EventEnvelope;
    assertFixtureMetadata(event);
    if (canonicalEventId(event) !== event.id) return fail("invalid-member");
    // Mirror the journal codec's exact integer admission without calculating
    // any balances. Payloads may be quarantined by downstream projection.
    if (isObject(row.payload)) for (const field of ["baseSize", "quoteSize"]) {
      if (!Object.hasOwn(row.payload, field)) continue;
      const amount = row.payload[field];
      if (!(typeof amount === "string" && /^(?:0|-?[1-9][0-9]*)$/u.test(amount)) &&
          !(typeof amount === "number" && Number.isSafeInteger(amount) && !Object.is(amount, -0))) return fail("invalid-member");
    }
  } catch { return fail("invalid-member"); }
  // The pinned public registry program addresses are not credentials. Only
  // permit exact known addresses in this schema-validated field. No general
  // address, signature, field-name or raw-file exemptions.
  if (typeof row.programId === "string" && createProgramRegistry().has(row.programId)) {
    const { programId: _publicProgramId, ...rest } = row;
    scan(rest);
  } else scan(row);
}
function validateMember(bytes: Buffer, member: CheckpointMember): void {
  const data = text(bytes, "invalid-member");
  if (member.kind === "store") {
    const row = synthetic(parse(data, "invalid-member"));
    scan(row);
    return;
  }
  // Empty journals can legitimately have zero rows; their presence and
  // exact zero bytes are still bound by the explicitly synthetic checkpoint.
  if (!data.length) return;
  if (!data.endsWith("\n")) return fail("invalid-member");
  const versions = new Map<string, number>();
  for (const line of data.slice(0, -1).split("\n")) {
    const value = parse(line, "invalid-member");
    if (member.kind === "journal") validateJournal(value);
    else {
      scan(value); // includes every encoded field, never just its decoded projection
      let row: ReturnType<typeof decodeFileRepositoryRecord<{readonly id: string}>>;
      try { row = decodeFileRepositoryRecord<{readonly id: string}>(line); }
      catch { return fail("invalid-member"); }
      scan(synthetic(row.value)); // detects credential property keys in tagged data
      if (row.version !== (versions.get(row.id) ?? 0) + 1) return fail("invalid-member");
      versions.set(row.id, row.version);
    }
  }
}
const missing = (error: unknown): boolean => (error as NodeJS.ErrnoException | null)?.code === "ENOENT";
const sameStamp = (a: BigIntStats, b: BigIntStats): boolean =>
  a.dev === b.dev && a.ino === b.ino && a.mode === b.mode && a.nlink === b.nlink &&
  a.size === b.size && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs;
function stamp(path: string, code: BackupErrorCode): BigIntStats {
  try { return lstatSync(path, { bigint: true }); }
  catch { return fail(code); }
}
function names(directory: string): string[] {
  try { return readdirSync(directory).sort(); }
  catch { return fail("invalid-member"); }
}
function requireNames(actual: readonly string[], expected: readonly string[]): void {
  if (actual.length !== expected.length || [...expected].sort().some((path, idx) => path !== actual[idx])) {
    return fail("invalid-member");
  }
}
function stableRead(path: string, before: BigIntStats): Buffer {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
  try {
    if (!sameStamp(before, fstatSync(fd, { bigint: true }))) return fail("source-changed");
    const bytes = Buffer.alloc(Number(before.size));
    for (let offset = 0; offset < bytes.length;) {
      const read = readSync(fd, bytes, offset, bytes.length - offset, offset);
      if (read === 0) return fail("source-changed");
      offset += read;
    }
    if (!sameStamp(before, fstatSync(fd, { bigint: true }))) return fail("source-changed");
    return bytes;
  } finally { closeSync(fd); }
}
/** Take all member identity/size/time stamps before any file read, and recheck
 * every stamp, directory and name set after the last read. This detects a
 * changing input; does not replace the operator's quiescence requirement. */
function snapshot(input: string): Snapshot {
  if (typeof input !== "string" || !input.trim()) return fail("invalid-member");
  const directory = resolve(input);
  const before = stamp(directory, "invalid-member");
  if (!before.isDirectory() || realpathSync(directory) !== directory) return fail("invalid-member");
  const paths = names(directory);
  if (!paths.length || paths.length > MAX_MEMBERS) return fail("invalid-member");
  const stamps = new Map<string, BigIntStats>();
  let size = 0;
  for (const path of paths) {
    safeName(path, "invalid-member");
    const info = stamp(join(directory, path), "invalid-member");
    if (!info.isFile() || info.nlink !== 1n || info.size > BigInt(MAX_MEMBER_BYTES)) return fail("invalid-member");
    size += Number(info.size);
    if (size > MAX_TOTAL_BYTES) return fail("invalid-member");
    stamps.set(path, info);
  }
  const members = new Map<string, Buffer>();
  for (const [path, info] of stamps) members.set(path, stableRead(join(directory, path), info));
  for (const [path, info] of stamps) if (!sameStamp(info, stamp(join(directory, path), "source-changed"))) return fail("source-changed");
  if (!sameStamp(before, stamp(directory, "source-changed")) || realpathSync(directory) !== directory ||
      paths.join("\0") !== names(directory).join("\0")) return fail("source-changed");
  return { directory, members };
}
function required(s: Snapshot, name: string): Buffer {
  return s.members.get(name) ?? fail("invalid-member");
}
function checkSnapshot(s: Snapshot, expected: string, type: "source" | "backup"): BackupManifest {
  const descriptorBytes = required(s, descriptorName);
  const cp = checkpoint(descriptorBytes, expected);
  const paths = [descriptorName, ...cp.files.map(item => item.path)];
  requireNames([...s.members.keys()], type === "backup" ? [...paths, manifestName] : paths);
  const all: BackupMember[] = [{ path: descriptorName, kind: "checkpoint", schemaVersion: 1, sha256: hash(descriptorBytes), bytes: descriptorBytes.length }];
  for (const member of cp.files) {
    const bytes = required(s, member.path);
    if (hash(bytes) !== member.sha256) return fail("checksum-mismatch");
    validateMember(bytes, member);
    all.push({ ...member, bytes: bytes.length });
  }
  all.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  const result: BackupManifest = { synthetic: true, schemaVersion: 1, checkpointId: expected, files: all };
  if (type === "backup") {
    const supplied = manifest(required(s, manifestName), expected);
    const lookup = new Map(supplied.files.map(item => [item.path, item]));
    if (lookup.size !== all.length) return fail("invalid-manifest");
    for (const row of all) {
      const entry = lookup.get(row.path);
      if (!entry || entry.kind !== row.kind) return fail("invalid-manifest");
      if (entry.sha256 !== row.sha256 || entry.bytes !== row.bytes) return fail("checksum-mismatch");
    }
  }
  return result;
}
function directorySync(directory: string): void {
  const fd = openSync(directory, "r");
  try { fsyncSync(fd); } finally { closeSync(fd); }
}
function emptyTarget(input: string, source: string, allowMissing: boolean): string {
  if (typeof input !== "string" || !input.trim()) return fail("target-not-empty");
  const target = resolve(input);
  const parent = dirname(target);
  if (target === source || target.startsWith(source + sep) || source.startsWith(target + sep) ||
      parent === target || realpathSync(parent) !== parent) return fail("target-not-empty");
  let info: BigIntStats;
  try { info = lstatSync(target, { bigint: true }); }
  catch (error) { if (allowMissing && missing(error)) return target; return fail("target-not-empty"); }
  if (!info.isDirectory() || realpathSync(target) !== target || names(target).length !== 0) return fail("target-not-empty");
  return target;
}
/** Prepare and synchronize a private sibling directory, then publish only a
 * complete set. Restore requires an existing empty target; create can also
 * accept an absent target. Rename refuses nonempty targets.
 * Operator must exclusively own both destination and its parent while running. */
function publish(s: Snapshot, input: string, additional?: BackupManifest): void {
  const manifestBytes = additional === undefined ? undefined : Buffer.from(JSON.stringify(additional, null, 2) + "\n");
  if (manifestBytes !== undefined && (manifestBytes.length > MAX_MEMBER_BYTES ||
      s.members.size + 1 > MAX_MEMBERS ||
      [...s.members.values()].reduce((total, bytes) => total + bytes.length, manifestBytes.length) > MAX_TOTAL_BYTES)) {
    return fail("invalid-member");
  }
  const target = emptyTarget(input, s.directory, additional !== undefined);
  const parent = dirname(target);
  // The temporary name contains no input-derived filename or credential.
  const stage = mkdtempSync(join(parent, ".bark-backup-"));
  try {
    for (const [path, bytes] of s.members) {
      if (path === manifestName) continue;
      writePrivate(join(stage, basename(path)), bytes);
    }
    if (manifestBytes !== undefined) writePrivate(join(stage, manifestName), manifestBytes);
    directorySync(stage);
    emptyTarget(target, s.directory, additional !== undefined);
    renameSync(stage, target);
    directorySync(parent);
  } finally {
    // Never remove the destination, even if its directory sync reports an
    // error after publish. The operator must verify that complete image again.
    rmSync(stage, { recursive: true, force: true });
  }
}
function writePrivate(path: string, bytes: Buffer): void {
  const fd = openSync(path, "wx", 0o600);
  try { writeFileSync(fd, bytes); fsyncSync(fd); }
  finally { closeSync(fd); }
}

/** Caller must stop all writers and declare all checkpoint members while
 * quiescent. The precomputed checksums bind their exact checkpoint bytes. */
export function createBackup(sourceDirectory: string, backupDirectory: string, checkpointId: string): BackupManifest {
  gate();
  return checked(() => {
    const expected = checkpointName(checkpointId);
    const source = snapshot(sourceDirectory);
    const result = checkSnapshot(source, expected, "source");
    publish(source, backupDirectory, result);
    return result;
  });
}
export function verifyBackup(backupDirectory: string, checkpointId: string): BackupManifest {
  gate();
  return checked(() => checkSnapshot(snapshot(backupDirectory), checkpointName(checkpointId), "backup"));
}
export function restoreBackup(backupDirectory: string, targetDirectory: string, checkpointId: string): BackupManifest {
  gate();
  return checked(() => {
    const expected = checkpointName(checkpointId);
    const backup = snapshot(backupDirectory);
    // Verify checked bytes in memory before opening any destination file; do
    // not reopen source members between verification and publication.
    const result = checkSnapshot(backup, expected, "backup");
    publish(backup, targetDirectory);
    return result;
  });
}

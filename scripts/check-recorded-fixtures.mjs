#!/usr/bin/env node
/** Record shape + integrity checks only. Offline; no provider or economic logic. */
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, readdirSync } from "node:fs";
import { basename, dirname, join, parse, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { decodeBase58 } from "../packages/solana/dist/src/base58.js";
import { detectSecret } from "../packages/support/dist/src/secrets.js";

const schema = JSON.parse(readFileSync(new URL("../docs/fixtures/recorded-tx.v2.schema.json", import.meta.url), "utf8"));
const corpus = fileURLToPath(new URL("../fixtures/recorded", import.meta.url));
const clusters = new Set(schema.properties.cluster.enum);
export const maxFileBytes = 8 * 1024 * 1024;
export const recordedManifestFilename = "manifest.recorded.json";
const maxDevnetCorpusBytes = 50_000_000;
const devnetBudgetMessage = "devnet corpus must be under 50 MB (50,000,000 bytes)";
const vocabulary = new Set([
  "$schema", "$id", "$defs", "$ref", "description", "type", "const", "enum",
  "required", "properties", "additionalProperties", "items", "minItems",
  "maxItems", "pattern", "minLength", "maxLength", "minimum", "maximum",
]);

function reject(path, reason) {
  // All paths/reasons are schema labels, indexes or fixed text, never input values.
  throw new Error(path + ": " + reason);
}

export function canonicalJson(value) {
  if (value === null || typeof value === "string" || typeof value === "boolean" ||
      (typeof value === "number" && Number.isFinite(value) && !Object.is(value, -0))) return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(canonicalJson).join(",") + "]";
  if (value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
    return "{" + Object.keys(value).sort().map(key => JSON.stringify(key) + ":" + canonicalJson(value[key])).join(",") + "}";
  }
  reject("$", "unsupported canonical JSON value");
}

export function sha256(bytes) {
  return "sha256:" + createHash("sha256").update(bytes).digest("hex");
}

// Hash the entire normalized record except this digest field itself. Raw
// transaction/account references cannot certify themselves without the bytes.
export function fixtureDigest(value) {
  const { fixtureSha256: _digest, ...provenance } = value.provenance;
  return sha256(canonicalJson({ ...value, provenance }));
}

function publicIdentity(value, size, lower, upper) {
  if (typeof value !== "string" || value.length < lower || value.length > upper ||
      !/^[1-9A-HJ-NP-Za-km-z]+(?![\s\S])/u.test(value)) return false;
  return decodeBase58(value).length === size;
}

export function isAddress(value) {
  return publicIdentity(value, 32, 32, 44);
}

export function isSignature(value) {
  return publicIdentity(value, 64, 64, 88);
}

// Only the vocabulary used by this schema, not a general JSON Schema engine.
// Enforce required closed objects; unrecognized schema constructs fail closed.
function check(value, rule, path, root = schema) {
  for (const keyword of Object.keys(rule)) {
    if (!vocabulary.has(keyword)) reject("$", "unsupported v2 schema keyword");
  }
  if (rule.$ref !== undefined) {
    // The only allowed cross-document schema reference is the existing
    // recorded-transaction envelope. Never resolve arbitrary URI content.
    if (Object.keys(rule).length === 1 && root !== schema &&
        rule.$ref === "recorded-tx.v2.schema.json") {
      return check(value, schema, path, schema);
    }
    const ref = /^#\/\$defs\/([A-Za-z][A-Za-z0-9]*)$/u.exec(rule.$ref);
    if (Object.keys(rule).length !== 1 || !ref || !root.$defs || !Object.hasOwn(root.$defs, ref[1])) {
      reject("$", "unsupported v2 schema reference");
    }
    return check(value, root.$defs[ref[1]], path, root);
  }
  if (Object.hasOwn(rule, "const") && canonicalJson(value) !== canonicalJson(rule.const)) reject(path, "wrong constant");
  if (rule.enum && !rule.enum.includes(value)) reject(path, "undeclared value");

  const types = Array.isArray(rule.type) ? rule.type : [rule.type];
  const actual = value === null ? "null" : Array.isArray(value) ? "array" : typeof value === "number" ? "integer" : typeof value;
  if (!types.includes(actual)) reject(path, "wrong type");

  switch (actual) {
    case "object":
      if (Object.getPrototypeOf(value) !== Object.prototype || rule.additionalProperties !== false) {
        reject(path, "expected closed plain object");
      }
      for (const key of rule.required) {
        if (!Object.hasOwn(value, key)) reject(path + "." + key, "required field");
      }
      for (const [key, entry] of Object.entries(value)) {
        if (!Object.hasOwn(rule.properties, key)) reject(path, "unexpected field");
        check(entry, rule.properties[key], path + "." + key, root);
      }
      return;
    case "array":
      if ((rule.minItems !== undefined && value.length < rule.minItems) ||
          (rule.maxItems !== undefined && value.length > rule.maxItems)) reject(path, "invalid array length");
      for (let index = 0; index < value.length; index++) {
        if (!Object.hasOwn(value, index)) reject(path, "sparse array");
        check(value[index], rule.items, path + "[" + index + "]", root);
      }
      return;
    case "string":
      if ((rule.minLength !== undefined && value.length < rule.minLength) ||
          (rule.maxLength !== undefined && value.length > rule.maxLength) ||
          (rule.pattern !== undefined && !new RegExp(rule.pattern, "u").test(value))) reject(path, "invalid string");
      return;
    case "integer":
      if (!Number.isSafeInteger(value) || Object.is(value, -0) ||
          (rule.minimum !== undefined && value < rule.minimum) ||
          (rule.maximum !== undefined && value > rule.maximum)) reject(path, "invalid integer");
      return;
    case "boolean":
    case "null":
      return;
    default:
      reject("$", "unsupported v2 schema type");
  }
}

export function validateClosedSchema(value, declaredSchema) {
  check(value, declaredSchema, "$", declaredSchema);
}

function unique(rows, key, path) {
  const seen = new Set();
  for (const row of rows) {
    if (seen.has(row[key])) reject(path, "duplicate observation");
    seen.add(row[key]);
  }
}

function requirePublicAddress(value, path) {
  if (!isAddress(value)) reject(path, "expected 32-byte public address");
}

function checkBalanceSnapshot(rows, path) {
  if (rows === null) return;
  unique(rows, "tokenAccount", path);
  for (const [index, row] of rows.entries()) {
    for (const key of ["tokenAccount", "mint", "tokenProgramId"]) requirePublicAddress(row[key], path + "[" + index + "]." + key);
  }
}

// Typed public addresses, public signatures and digests are checked on their
// own schema fields, not by bypassing the secret detector on arbitrary text.
function suspiciousText(value) {
  value = value.normalize("NFKC");
  return detectSecret(value) ||
    /(?:https?|wss?|ftp):\/\//iu.test(value) ||
    /\b(?:bearer|basic)\s+\S/iu.test(value) ||
    /(?:^|[^a-z0-9])(?:AIza|npm_|rk_live_|pk_live_)[a-z0-9_-]{12,}/iu.test(value) ||
    /\b(?:api[_ -]?key|password|secret|private[_ -]?key|authorization|access[_ -]?token|refresh[_ -]?token|client[_ -]?secret|mnemonic|seed[_ -]?phrase)["']?\s*[:=]/iu.test(value) ||
    /(?:^|[^A-Za-z0-9+/_-])[A-Za-z0-9+/_-]{48,}={0,2}(?![A-Za-z0-9+/_-])/u.test(value);
}

// A cluster label alone is not endpoint identity. Pin the standard public
// Solana host for each supported capture lane; custom providers are unavailable.
export function captureSourceHost(cluster) {
  if (cluster === "devnet") return "api.devnet.solana.com";
  if (cluster === "mainnet-beta") return "api.mainnet-beta.solana.com";
  return null;
}

export function captureProfileFor(cluster) {
  if (cluster === "devnet") return "devnet-read-only";
  if (cluster === "mainnet-beta") return "mainnet-read-only";
  return null;
}

export function isSourceHost(value, cluster) {
  return typeof value === "string" && value === captureSourceHost(cluster);
}

function checkInstructions(rows, path) {
  for (const [index, row] of rows.entries()) {
    const field = path + "[" + index + "]";
    requirePublicAddress(row.programId, field + ".programId");
    if (row.accounts !== null) {
      for (const [i, account] of row.accounts.entries()) requirePublicAddress(account, field + ".accounts[" + i + "]");
    }
    if ((row.dataSha256 === null) !== (row.accounts === null) ||
        (row.dataSha256 !== null && row.parsedType !== null)) reject(field, "inconsistent instruction projection");
    if (row.parsedType !== null && suspiciousText(row.parsedType)) reject(field + ".parsedType", "suspicious text");
  }
}

function knownRuntimeLog(value, knownPrograms) {
  // An address-shaped substring is exempt only in a standard runtime line
  // and only for an identity declared by the captured instruction metadata.
  const matched = /^Program ([1-9A-HJ-NP-Za-km-z]{32,44}) (.+)(?![\s\S])/u.exec(value);
  if (!matched || !knownPrograms.has(matched[1])) return false;
  const detail = matched[2];
  return detail === "success" ||
    /^(?:invoke \[[1-9][0-9]{0,9}\]|consumed [0-9]{1,20} of [0-9]{1,20} compute units|failed: custom program error: 0x[0-9a-fA-F]{1,8})(?![\s\S])/u.test(detail) ||
    (detail.startsWith("failed: ") && !suspiciousText(detail.slice("failed: ".length)) &&
      !/\bProgram (?:data|return):/iu.test(detail));
}

export function validateRecordedFixture(value) {
  check(value, schema, "$");
  if (!isSignature(value.signature)) reject("$.signature", "expected 64-byte public signature");
  requirePublicAddress(value.programId, "$.programId");
  for (const programId of value.programIds) requirePublicAddress(programId, "$.programIds");
  checkBalanceSnapshot(value.preTokenBalances, "$.preTokenBalances");
  checkBalanceSnapshot(value.postTokenBalances, "$.postTokenBalances");

  checkInstructions(value.outerInstructions, "$.outerInstructions");
  const programs = new Set(value.outerInstructions.map(row => row.programId));
  if (value.innerInstructions !== null) {
    unique(value.innerInstructions, "index", "$.innerInstructions");
    for (const [index, group] of value.innerInstructions.entries()) {
      if (group.index >= value.outerInstructions.length) reject("$.innerInstructions", "unknown parent instruction");
      checkInstructions(group.instructions, "$.innerInstructions[" + index + "].instructions");
      for (const row of group.instructions) programs.add(row.programId);
    }
  }
  if (value.programId !== value.outerInstructions[0].programId ||
      canonicalJson(value.programIds) !== canonicalJson([...programs])) reject("$.programIds", "inconsistent instruction program identities");

  if (value.logMessages !== null) {
    for (const log of value.logMessages) {
      // Opaque program data/return payloads are represented by digest markers
      // only. The digest covers the entire original UTF-8 line, not its text.
      if (/^Program (?:data|return): \[omitted sha256:[0-9a-f]{64}\](?![\s\S])/u.test(log)) continue;
      if (!knownRuntimeLog(log, programs) && (suspiciousText(log) || /\bProgram (?:data|return):/iu.test(log))) {
        reject("$.logMessages", "potential secret or opaque payload");
      }
    }
  }
  if (!isSourceHost(value.sourceHost, value.cluster)) reject("$.sourceHost", "invalid pinned public host or cluster");
  if (value.captureProfile !== captureProfileFor(value.cluster)) reject("$.captureProfile", "capture profile does not match cluster");
  const timestamp = new Date(value.capturedAt);
  if (!Number.isFinite(timestamp.getTime()) || timestamp.toISOString() !== value.capturedAt) reject("$.capturedAt", "invalid capture time");

  if (fixtureDigest(value) !== value.provenance.fixtureSha256) reject("$.provenance.fixtureSha256", "integrity mismatch");
}

export function recordedFixtureFilename(value) {
  return value.programId + "-" + value.signature.slice(0, 12) + ".recorded.json";
}

export function validateRecordedFixturePath(path, value) {
  path = resolve(path);
  if (basename(dirname(path)) !== value.cluster || basename(path) !== recordedFixtureFilename(value)) {
    reject("$", "fixture path must match cluster, primary program, signature prefix and recorded marker");
  }
}

// JSON.parse drops duplicate object keys. Reject them in the file before
// relying on parsed values for checks: an overwritten field is still on disk.
function parseJson(text) {
  const parsed = JSON.parse(text);
  const stack = [];
  let previous;
  for (const [token] of text.matchAll(/"(?:[^"\\]|\\.)*"|[{}\[\]:,]|[^{}\[\]:,"\s]+/gu)) {
    if (token === "{" || token === "[") {
      if (stack.length >= 16) reject("$", "excessive JSON depth");
      stack.push(token === "{" ? new Set() : null);
    } else if (token === "}" || token === "]") stack.pop();
    else if (token === ":") {
      const keys = stack.at(-1);
      const key = JSON.parse(previous);
      if (!keys || keys.has(key)) reject("$", "duplicate JSON object key");
      keys.add(key);
    }
    previous = token;
  }
  return parsed;
}

export function ordinaryEntry(path, directory) {
  const info = lstatSync(path);
  if (directory ? !info.isDirectory() : !info.isFile()) reject("$", "nonregular fixture entry");
  return info;
}

export function requireOrdinaryAncestors(path) {
  const full = resolve(path);
  const parts = dirname(full).slice(parse(full).root.length).split(sep).filter(Boolean);
  let parent = parse(full).root;
  for (const part of parts) {
    parent = join(parent, part);
    ordinaryEntry(parent, true);
  }
}

function readFixture(path) {
  try {
    requireOrdinaryAncestors(path);
    const info = ordinaryEntry(path, false);
    if (info.size > maxFileBytes) reject("$", "fixture too large");
    return new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(path));
  } catch {
    // OS error messages may contain the supplied path.
    reject("$", "unreadable or nonregular fixture file");
  }
}

export function readFixtureJson(path) {
  const raw = readFixture(resolve(path));
  try { return parseJson(raw); }
  catch { reject("$", "invalid JSON or duplicate object key"); }
}

function validateFile(path) {
  path = resolve(path);
  const value = readFixtureJson(path);
  validateRecordedFixture(value);
  validateRecordedFixturePath(path, value);
}

function corpusEntries() {
  try {
    requireOrdinaryAncestors(corpus);
    ordinaryEntry(corpus, true);
  } catch (error) {
    // Absence is valid (no captures yet), not an empty proof of parity.
    if (error?.code === "ENOENT") return [];
    reject("$", "unreadable or nonregular recorded corpus");
  }
  const files = [];
  let devnetBytes = 0;
  // Count logical file bytes, including manifest bytes and JSON whitespace,
  // before reading or parsing any records. The limit is global, not per program.
  function countDevnetFile({ size }) {
    if (!Number.isSafeInteger(size) || size < 0 || size >= maxDevnetCorpusBytes - devnetBytes) {
      reject("$", devnetBudgetMessage);
    }
    devnetBytes += size;
  }
  for (const entry of readdirSync(corpus).sort()) {
    if (!clusters.has(entry)) reject("$", "unexpected recorded corpus cluster entry");
    const directory = join(corpus, entry);
    ordinaryEntry(directory, true);
    for (const name of readdirSync(directory).sort()) {
      const path = join(directory, name);
      const info = lstatSync(path);
      if (info.isDirectory() && entry === "devnet" && isAddress(name)) {
        for (const member of readdirSync(path).sort()) {
          countDevnetFile(ordinaryEntry(join(path, member), false));
        }
        files.push({ path, programId: name });
        continue;
      }
      const fileInfo = ordinaryEntry(path, false);
      if (!name.endsWith(".recorded.json") || name.includes(".synthetic.")) reject("$", "unexpected recorded corpus file");
      if (entry === "devnet") countDevnetFile(fileInfo);
      files.push({ path });
    }
  }
  return files;
}

// Explicit nested file checks validate the whole manifest-bound program
// corpus, not just one detached record. Direct v2 files require the
// same strict recorded marker and explicit profile as current capture.
function explicitEntry(path) {
  path = resolve(path);
  const parent = dirname(path);
  if (basename(dirname(parent)) === "devnet" && isAddress(basename(parent))) {
    ordinaryEntry(path, false);
    return { path: parent, programId: basename(parent), member: basename(path) };
  }
  return { path };
}

async function main(args) {
  try {
    const entries = args.length === 0 ? corpusEntries() : args.map(explicitEntry);
    let count = 0;
    for (const [index, { path, programId, member }] of entries.entries()) {
      try {
        if (programId === undefined) {
          validateFile(path);
          count++;
        } else {
          // Lazy import preserves the standalone v2 checker (including its
          // existing isolated test root, which only has the v2 schema).
          const { readProgramCorpus, corpusRecordFilename } = await import("./recorded-corpus.mjs");
          const { records } = readProgramCorpus(path, programId);
          if (member !== undefined && member !== recordedManifestFilename &&
              !records.some(record => corpusRecordFilename(record.fixture.signature) === member)) {
            reject("$", "unexpected corpus member");
          }
          count += records.length;
        }
      } catch (error) {
        // No filenames, full paths, captured values or underlying OS errors in logs.
        console.error("recorded fixture " + (index + 1) + " rejected: " + (error.message.startsWith("$") ? error.message : "validation failed"));
        process.exitCode = 1;
      }
    }
    if (!process.exitCode) console.log("checked " + count + " recorded fixture(s) offline (shape and integrity, not parity)");
  } catch (error) {
    // Only the fixed budget diagnostic is safe to expose here; other errors
    // may carry filesystem paths or untrusted values.
    console.error(error?.message === "$: " + devnetBudgetMessage ? devnetBudgetMessage : "recorded fixture corpus rejected");
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2));

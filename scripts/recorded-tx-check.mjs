#!/usr/bin/env node
/** Offline synthetic fixture shape check; no provider, fill or reconciliation logic. */
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const schema = JSON.parse(readFileSync(new URL("../docs/fixtures/recorded-tx.schema.json", import.meta.url), "utf8"));
const example = fileURLToPath(new URL("../docs/fixtures/recorded-tx.synthetic.json", import.meta.url));

// Only the vocabulary used in this fixture schema. Reject unhandled keywords instead of
// purporting to implement a general JSON Schema validator. The schema owns required fields,
// closed records, integer/string distinctions, canonical spelling and bounds.
const supported = new Set([
  "$schema", "$id", "$defs", "$ref", "description", "type", "const", "required",
  "properties", "additionalProperties", "items", "minItems", "pattern", "minimum", "maximum",
]);

// Keywords that constrain exactly one type. On any other type they would be ignored in
// silence, so the schema is refused instead.
const typeKeywords = {
  object: ["additionalProperties", "required", "properties"],
  array: ["items", "minItems"],
  string: ["pattern"],
  integer: ["minimum", "maximum"],
  boolean: [],
};
const documentKeywords = ["$schema", "$id", "$defs"];

// Names that reach a prototype instead of data when a later reader copies or indexes a row.
const reservedNames = ["__proto__", "constructor", "prototype"];

function reject(path, message) {
  throw new Error(path + ": " + message);
}

function unsupported(message) {
  throw new Error("unsupported recorded-tx schema " + message);
}

/** A JSON object: not null, not a list, and no fields inherited from a foreign prototype. */
function isRecord(value) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === null || prototype === Object.prototype;
}

function isPattern(source) {
  if (typeof source !== "string") return false;
  try {
    new RegExp(source);
    return true;
  } catch {
    return false;
  }
}

function definition(ref) {
  const match = typeof ref === "string" ? /^#\/\$defs\/([A-Za-z][A-Za-z0-9]*)$/.exec(ref) : null;
  if (!match || !Object.hasOwn(schema.$defs, match[1])) unsupported("reference");
  return schema.$defs[match[1]];
}

function assertBound(rule, keyword, least = Number.MIN_SAFE_INTEGER) {
  if (Object.hasOwn(rule, keyword) && !(Number.isSafeInteger(rule[keyword]) && rule[keyword] >= least)) {
    unsupported("value for " + keyword);
  }
}

/** Refuses a rule this checker cannot fully enforce, even in a part no fixture value reaches. */
function assertRule(rule, trail = []) {
  if (!isRecord(rule)) unsupported("rule");
  for (const keyword of Object.keys(rule)) {
    if (!supported.has(keyword)) unsupported("keyword: " + keyword);
    // References resolve against the committed schema only, so a nested document would be ignored.
    if (rule !== schema && documentKeywords.includes(keyword)) unsupported("nested keyword: " + keyword);
  }
  if (rule === schema) {
    if (!isRecord(schema.$defs)) unsupported("value for $defs");
    for (const target of Object.values(schema.$defs)) assertRule(target, [target]);
  }
  if (Object.hasOwn(rule, "$ref")) {
    const target = definition(rule.$ref);
    if (Object.keys(rule).length !== 1 || trail.includes(target)) unsupported("reference");
    assertRule(target, [...trail, target]);
    return;
  }
  const { type } = rule;
  if (typeof type !== "string" || !Object.hasOwn(typeKeywords, type)) unsupported("type");
  for (const [owner, keywords] of Object.entries(typeKeywords)) {
    const stray = owner === type ? undefined : keywords.find(keyword => Object.hasOwn(rule, keyword));
    if (stray !== undefined) unsupported("keyword for type " + type + ": " + stray);
  }
  if (type === "object") {
    if (rule.additionalProperties !== false) throw new Error("recorded-tx records must be closed");
    if (!isRecord(rule.properties) || reservedNames.some(name => Object.hasOwn(rule.properties, name))) {
      unsupported("value for properties");
    }
    if (!Array.isArray(rule.required) ||
        !rule.required.every(name => typeof name === "string" && Object.hasOwn(rule.properties, name))) {
      unsupported("value for required");
    }
    for (const property of Object.values(rule.properties)) assertRule(property, trail);
  }
  if (type === "array") {
    assertBound(rule, "minItems", 0);
    assertRule(rule.items, trail);
  }
  if (Object.hasOwn(rule, "pattern") && !isPattern(rule.pattern)) unsupported("value for pattern");
  assertBound(rule, "minimum");
  assertBound(rule, "maximum");
}

/** Throws unless `value` matches `rule`. The whole rule is proven enforceable before any value is read. */
export function check(value, rule, path = "$") {
  assertRule(rule);
  checkValue(value, rule, path);
}

function checkValue(value, rule, path) {
  if (Object.hasOwn(rule, "$ref")) {
    checkValue(value, definition(rule.$ref), path);
    return;
  }
  if (Object.hasOwn(rule, "const") && value !== rule.const) reject(path, "wrong constant");
  switch (rule.type) {
    case "object": {
      if (!isRecord(value)) reject(path, "expected object");
      for (const name of reservedNames) {
        if (Object.hasOwn(value, name)) reject(path, "reserved field name " + name);
      }
      for (const name of rule.required) {
        if (!Object.hasOwn(value, name)) reject(path + "." + name, "required field");
      }
      // Reflect.ownKeys also sees hidden and symbol fields, which Object.keys leaves out.
      for (const name of Reflect.ownKeys(value)) {
        if (!Object.hasOwn(rule.properties, name)) reject(path, "unexpected field");
        checkValue(value[name], rule.properties[name], path + "." + name);
      }
      return;
    }
    case "array":
      if (!Array.isArray(value)) reject(path, "expected array");
      if (Object.hasOwn(rule, "minItems") && value.length < rule.minItems) reject(path, "empty list");
      // entries() visits holes, which forEach would skip without a check.
      for (const [index, entry] of value.entries()) checkValue(entry, rule.items, path + "[" + index + "]");
      return;
    case "string":
      if (typeof value !== "string" ||
          (Object.hasOwn(rule, "pattern") && !new RegExp(rule.pattern).test(value))) reject(path, "invalid string");
      return;
    case "integer":
      if (!Number.isSafeInteger(value) ||
          (Object.hasOwn(rule, "minimum") && value < rule.minimum) ||
          (Object.hasOwn(rule, "maximum") && value > rule.maximum)) reject(path, "invalid integer");
      return;
    case "boolean":
      if (typeof value !== "boolean") reject(path, "expected boolean");
      return;
    default:
      unsupported("type");
  }
}

/** Throws unless every row holds its own text under `key` and no two rows share it. */
export function unique(rows, key, path = "$") {
  if (typeof key !== "string" || key === "" || reservedNames.includes(key)) {
    throw new Error("unsupported recorded-tx row key");
  }
  if (!Array.isArray(rows)) reject(path, "expected array");
  const seen = new Set();
  for (const [index, row] of rows.entries()) {
    const at = path + "[" + index + "]";
    if (!isRecord(row)) reject(at, "expected object");
    // A missing or non-text label cannot be compared, so it never counts as distinct.
    if (!Object.hasOwn(row, key)) reject(at + "." + key, "required field");
    const label = row[key];
    if (typeof label !== "string") reject(at + "." + key, "invalid string");
    if (seen.has(label)) reject(path, "duplicate " + key);
    seen.add(label);
  }
}

/** Throws unless `path` names a valid version 1 synthetic fixture with unambiguous rows. */
export function validate(path) {
  if (typeof path !== "string" || !basename(path).includes(".synthetic.") || !path.endsWith(".json")) {
    throw new Error("fixture filename must contain .synthetic. and end in .json");
  }
  let text;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    throw new Error("missing or unreadable fixture file");
  }
  // Decoding replaces invalid bytes with U+FFFD, and that would hide a damaged label.
  if (text.includes("\ufffd")) throw new Error("fixture is not valid UTF-8 text");
  let record;
  try {
    record = JSON.parse(text);
  } catch {
    throw new Error("invalid JSON fixture");
  }
  check(record, schema, "$");
  // A snapshot must not contain two observations for the same token account or two
  // values for one named provider field. No cross-snapshot balance inference is made.
  unique(record.preTokenBalances, "tokenAccount", "$.preTokenBalances");
  unique(record.postTokenBalances, "tokenAccount", "$.postTokenBalances");
  unique(record.providerIntegers, "name", "$.providerIntegers");
}

// TODO(frontier: F2) Qualified parity against provider integers and executed balances
// needs independent evidence; passing this validator is shape validation only.
export function main(files) {
  for (const file of files.length === 0 ? [example] : files) {
    try {
      validate(file);
      console.log(basename(file) + ": valid synthetic fixture shape (not parity)");
    } catch (error) {
      console.error(basename(file) + ": " + error.message);
      process.exitCode = 1;
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2));
}

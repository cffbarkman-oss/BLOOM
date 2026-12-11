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

function reject(path, message) {
  throw new Error(path + ": " + message);
}

function check(value, rule, path) {
  for (const keyword of Object.keys(rule)) {
    if (!supported.has(keyword)) throw new Error("unsupported recorded-tx schema keyword: " + keyword);
  }
  if (rule.$ref !== undefined) {
    const match = /^#\/\$defs\/([A-Za-z][A-Za-z0-9]*)$/.exec(rule.$ref);
    if (Object.keys(rule).length !== 1 || !match || !Object.hasOwn(schema.$defs, match[1])) {
      throw new Error("unsupported recorded-tx schema reference");
    }
    return check(value, schema.$defs[match[1]], path);
  }
  if (Object.hasOwn(rule, "const") && value !== rule.const) reject(path, "wrong constant");
  switch (rule.type) {
    case "object": {
      if (typeof value !== "object" || value === null || Array.isArray(value)) reject(path, "expected object");
      if (rule.additionalProperties !== false) throw new Error("recorded-tx records must be closed");
      for (const name of rule.required) {
        if (!Object.hasOwn(value, name)) reject(path + "." + name, "required field");
      }
      for (const [name, entry] of Object.entries(value)) {
        if (!Object.hasOwn(rule.properties, name)) reject(path, "unexpected field");
        check(entry, rule.properties[name], path + "." + name);
      }
      return;
    }
    case "array":
      if (!Array.isArray(value)) reject(path, "expected array");
      if (value.length < rule.minItems) reject(path, "empty list");
      value.forEach((entry, index) => check(entry, rule.items, path + "[" + index + "]"));
      return;
    case "string":
      if (typeof value !== "string" || !new RegExp(rule.pattern).test(value)) reject(path, "invalid string");
      return;
    case "integer":
      if (!Number.isSafeInteger(value) ||
          (rule.minimum !== undefined && value < rule.minimum) ||
          (rule.maximum !== undefined && value > rule.maximum)) reject(path, "invalid integer");
      return;
    case "boolean":
      if (typeof value !== "boolean") reject(path, "expected boolean");
      return;
    default:
      throw new Error("unsupported recorded-tx schema type");
  }
}

function unique(rows, key, path) {
  const seen = new Set();
  for (const row of rows) {
    if (seen.has(row[key])) reject(path, "duplicate " + key);
    seen.add(row[key]);
  }
}

function validate(path) {
  if (!basename(path).includes(".synthetic.") || !path.endsWith(".json")) {
    throw new Error("fixture filename must contain .synthetic. and end in .json");
  }
  let record;
  try {
    record = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    throw new Error("unreadable or invalid JSON fixture");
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
function main(files) {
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

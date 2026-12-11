/** Local test validator for the deliberately small JSON Schema vocabulary
 * used by the read CLI contracts. No network resolution or runtime dependency.
 * This is not a general JSON Schema implementation. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";

interface Schema {
  readonly $schema?: string;
  readonly $defs?: Readonly<Record<string, Schema>>;
  readonly $ref?: string;
  readonly title?: string;
  readonly description?: string;
  readonly type?: "object" | "array" | "string" | "integer" | "number";
  readonly const?: unknown;
  readonly enum?: readonly unknown[];
  readonly oneOf?: readonly Schema[];
  readonly properties?: Readonly<Record<string, Schema>>;
  readonly required?: readonly string[];
  readonly additionalProperties?: false;
  readonly items?: Schema;
  readonly pattern?: string;
  readonly minimum?: number;
  readonly maximum?: number;
  readonly minItems?: number;
  readonly maxItems?: number;
  readonly minProperties?: number;
}
const keywords = new Set([
  "$schema", "$defs", "$ref", "title", "description", "type", "const", "enum", "oneOf",
  "properties", "required", "additionalProperties", "items", "pattern", "minimum",
  "maximum", "minItems", "maxItems", "minProperties",
]);
const docs = new URL("../../../../docs/cli-schemas/", import.meta.url);
const loaded = new Map<string, Schema>();

function load(filename: string): Schema {
  const existing = loaded.get(filename);
  if (existing) return existing;
  assert.match(filename, /^[a-z]+(?:-[a-z]+)?\.schema\.json$/);
  const schema = JSON.parse(readFileSync(new URL(filename, docs), "utf8")) as Schema;
  assert.equal(schema.$schema, "https://json-schema.org/draft/2020-12/schema");
  loaded.set(filename, schema);
  return schema;
}

function matches(value: unknown, schema: Schema, document: Schema): boolean {
  for (const key of Object.keys(schema)) assert.ok(keywords.has(key), "Unsupported schema keyword: " + key);
  if (schema.$ref !== undefined) {
    const ref = /^(common\.schema\.json)?#\/\$defs\/([A-Za-z]+)$/.exec(schema.$ref);
    assert.ok(ref, "Only local CLI schema definitions may be referenced");
    const target = ref[1] ? load(ref[1]) : document;
    const definition = target.$defs?.[ref[2]!];
    assert.ok(definition, "Missing CLI schema definition");
    if (!matches(value, definition, target)) return false;
  }
  if (Object.hasOwn(schema, "const") && !isDeepStrictEqual(value, schema.const)) return false;
  if (schema.enum && !schema.enum.some(item => isDeepStrictEqual(value, item))) return false;
  if (schema.oneOf && schema.oneOf.filter(branch => matches(value, branch, document)).length !== 1) return false;
  switch (schema.type) {
    case "object": {
      if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
      const record = value as Record<string, unknown>;
      if (schema.minProperties !== undefined && Object.keys(record).length < schema.minProperties) return false;
      if (schema.required?.some(key => !Object.hasOwn(record, key))) return false;
      for (const [key, item] of Object.entries(record)) {
        const property = schema.properties && Object.hasOwn(schema.properties, key) ? schema.properties[key] : undefined;
        if (property ? !matches(item, property, document) : schema.additionalProperties === false) return false;
      }
      break;
    }
    case "array":
      if (!Array.isArray(value)) return false;
      if (schema.minItems !== undefined && value.length < schema.minItems) return false;
      if (schema.maxItems !== undefined && value.length > schema.maxItems) return false;
      if (schema.items && !value.every(item => matches(item, schema.items!, document))) return false;
      break;
    case "string":
      if (typeof value !== "string") return false;
      if (schema.pattern !== undefined && !new RegExp(schema.pattern).test(value)) return false;
      break;
    case "integer":
    case "number":
      if (typeof value !== "number" || !Number.isFinite(value)) return false;
      if (schema.type === "integer" && !Number.isInteger(value)) return false;
      if (schema.minimum !== undefined && value < schema.minimum) return false;
      if (schema.maximum !== undefined && value > schema.maximum) return false;
      break;
    case undefined: break;
    default: throw new Error("Unsupported schema type");
  }
  return true;
}

export function assertReadJson(command: readonly string[], value: unknown): void {
  const filename = command.slice(0, 2).join("-") + ".schema.json";
  const schema = load(filename);
  assert.ok(matches(value, schema, schema), "CLI output does not match " + filename);
}

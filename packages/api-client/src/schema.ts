/** Minimal JSON Schema 2020-12 subset emitted by the generator. Unknown keywords
 * fail closed instead of silently accepting a schema we do not understand. */
export interface Schema {
  readonly type?: string;
  readonly $ref?: string;
  readonly properties?: Readonly<Record<string, Schema>>;
  readonly required?: readonly string[];
  readonly additionalProperties?: boolean | Schema;
  readonly minItems?: number;
  readonly maxItems?: number;
  readonly uniqueItems?: boolean;
  readonly items?: Schema;
  readonly oneOf?: readonly Schema[];
  readonly anyOf?: readonly Schema[];
  readonly enum?: readonly (string | number | boolean | null)[];
  readonly const?: string | number | boolean | null;
  readonly pattern?: string;
  readonly minLength?: number;
  readonly maxLength?: number;
  readonly minimum?: number;
  readonly maximum?: number;
  readonly description?: string;
}
const keywords = new Set(["type", "$ref", "properties", "required", "additionalProperties", "items", "minItems", "maxItems", "uniqueItems", "oneOf", "anyOf",
  "enum", "const", "pattern", "minLength", "maxLength", "minimum", "maximum", "description"]);
/** True for an object literal or null-prototype object whose own properties are all enumerable
 * string-keyed data. Reads each descriptor once and never runs a getter. */
const plain = (value: unknown): value is Record<string, unknown> => {
  if (value === null || typeof value !== "object") return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return false;
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== "string") return false;
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor?.enumerable !== true || !Object.hasOwn(descriptor, "value")) return false;
  }
  return true;
};

const refPrefix = "#/components/schemas/";
const cyclic = ": cyclic schema reference";
const malformed = ": malformed schema";
/** Bounds the linear search in `verified`. Schema objects past the bound are checked at every use. */
const maxVerified = 256;

/** Validation messages identify schema paths, never input values or unknown property names.
 * Malformed input fails closed with a problem entry instead of throwing: a `schema` or
 * `schemas` that is not a plain object, and a `$ref` chain that returns to a key it is
 * still resolving for the same value (`A -> A`, `A -> B -> A`, or through `oneOf`/`anyOf`).
 * `refs` is internal: the `$ref` keys being resolved at the current path. Callers omit it.
 * It resets to empty whenever validation descends into a property or array item, so a
 * recursive schema such as a tree node still validates nested values (bounded by their depth).
 * A cyclic or malformed schema inside an alternative is reported, never counted as a
 * non-matching branch, so a broken branch cannot make `oneOf` pass with one match.
 * `known` and `verified` are internal too, and callers omit them. They save repeated checks
 * inside one call without changing the result. `known` is `value` itself, once its plain-object
 * check has passed. Alternatives and `$ref` targets receive it. A property or array item does not.
 * `verified` lists the schema objects that passed their own checks earlier in this call.
 * A top-level call starts with an empty `verified` list, so two calls share nothing. */
export function schemaProblems(schema: Schema, value: unknown, schemas: Readonly<Record<string, Schema>>, path = "$",
  refs?: readonly string[], known?: Readonly<Record<string, unknown>>, verified: Schema[] = []): string[] {
  const problem = (message: string) => [path + ": " + message];
  if (refs === undefined && !plain(schemas as unknown)) return problem("malformed schema registry");
  if (!verified.includes(schema)) {
    if (!plain(schema as unknown)) return [path + malformed];
    if (Object.keys(schema).some(key => !keywords.has(key))) return problem("unsupported schema keyword");
    if (verified.length < maxVerified) verified.push(schema);
  }
  if (schema.$ref !== undefined) {
    if (typeof schema.$ref !== "string" || !schema.$ref.startsWith(refPrefix)) return problem("unknown schema reference");
    const key = schema.$ref.slice(refPrefix.length);
    if (!Object.hasOwn(schemas, key)) return problem("unknown schema reference");
    if (refs?.includes(key)) return [path + cyclic];
    return schemaProblems(schemas[key]!, value, schemas, path, [...refs ?? [], key], known, verified);
  }
  if (Object.hasOwn(schema, "const") && value !== schema.const) return problem("unexpected literal");
  if (schema.enum && !schema.enum.some(entry => entry === value)) return problem("not in declared enumeration");
  // Alternatives validate the same value, so they keep the active `$ref` chain too. Every branch
  // runs, even after a match or a defect, so a broken branch is always reported. Like `map`,
  // `reduce` skips holes and throws for a `oneOf` or `anyOf` that is not an array.
  const matches = (branches: readonly Schema[]): number | string[] => {
    known ??= plain(value) ? value : undefined;
    const defects: string[] = [];
    const matched = branches.reduce((count, branch) => {
      const found = schemaProblems(branch, value, schemas, path, refs ?? [], known, verified);
      for (const entry of found) if (entry.endsWith(cyclic) || entry.endsWith(malformed)) defects.push(entry);
      return found.length === 0 ? count + 1 : count;
    }, 0);
    return defects.length > 0 ? defects : matched;
  };
  if (schema.oneOf) {
    const matched = matches(schema.oneOf);
    if (typeof matched !== "number") return matched;
    if (matched !== 1) return problem("expected exactly one matching alternative");
  }
  if (schema.anyOf) {
    const matched = matches(schema.anyOf);
    if (typeof matched !== "number") return matched;
    if (matched === 0) return problem("expected a matching alternative");
  }
  switch (schema.type) {
    case "object": {
      known ??= plain(value) ? value : undefined;
      if (known === undefined) return problem("expected plain object");
      const props = schema.properties ?? {};
      for (const name of schema.required ?? []) if (!Object.hasOwn(known, name)) return problem("missing required " + name);
      const errors: string[] = [];
      for (const [key, item] of Object.entries(known)) {
        if (Object.hasOwn(props, key)) errors.push(...schemaProblems(props[key]!, item, schemas, path + "." + key, [], undefined, verified));
        else if (schema.additionalProperties === false) errors.push(...problem("unexpected property"));
        else if (typeof schema.additionalProperties === "object") {
          errors.push(...schemaProblems(schema.additionalProperties, item, schemas, path + ".*", [], undefined, verified));
        }
      }
      return errors;
    }
    case "array":
      if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) return problem("expected array");
      // Sparse arrays, accessors and custom fields are not plain JSON input arrays.
      const keys = Reflect.ownKeys(value);
      if (keys.length !== value.length + 1 || keys.at(-1) !== "length") return problem("expected dense array");
      for (let index = 0; index < value.length; index++) {
        const key = String(index);
        const descriptor = Object.getOwnPropertyDescriptor(value, key);
        if (keys[index] !== key || !descriptor?.enumerable || !Object.hasOwn(descriptor, "value"))
          return problem("expected dense array");
      }
      if (schema.minItems !== undefined && value.length < schema.minItems) return problem("array too short");
      if (schema.maxItems !== undefined && value.length > schema.maxItems) return problem("array too long");
      // The current unique-array vocabulary is limited to JSON primitive
      // values. A future structured unique-array schema fails closed until
      // structural equality is implemented, rather than comparing references.
      if (schema.uniqueItems === true) {
        if (value.some(item => item !== null && typeof item !== "string" &&
            typeof item !== "boolean" && !(typeof item === "number" && Number.isFinite(item))))
          return problem("unsupported unique array item");
        if (new Set(value).size !== value.length) return problem("array entries must be unique");
      }
      if (!schema.items) return [];
      const found: string[] = [];
      for (let index = 0; index < value.length; index++) {
        const entries = schemaProblems(schema.items, value[index], schemas, path + "[" + index + "]", [], undefined, verified);
        for (const entry of entries) found.push(entry);
      }
      return found;
    case "string":
      if (typeof value !== "string") return problem("expected string");
      if (schema.pattern !== undefined && !new RegExp(schema.pattern, "u").test(value)) return problem("string pattern mismatch");
      if (schema.minLength !== undefined && [...value].length < schema.minLength) return problem("string too short");
      if (schema.maxLength !== undefined && [...value].length > schema.maxLength) return problem("string too long");
      return [];
    case "integer":
    case "number":
      if (typeof value !== "number" || !Number.isFinite(value) || (schema.type === "integer" && !Number.isSafeInteger(value)))
        return problem("expected finite " + schema.type);
      if (schema.minimum !== undefined && value < schema.minimum) return problem("below minimum");
      if (schema.maximum !== undefined && value > schema.maximum) return problem("above maximum");
      return [];
    case "boolean": return typeof value === "boolean" ? [] : problem("expected boolean");
    case "null": return value === null ? [] : problem("expected null");
    case undefined: return [];
    default: return problem("unsupported schema type");
  }
}

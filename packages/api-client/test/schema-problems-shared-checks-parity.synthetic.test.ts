import assert from "node:assert/strict";
import { test } from "node:test";
import { schemaProblems, type Schema } from "../src/index.js";
import { contracts, schemas } from "../src/generated.js";

// `schemaProblems` checks each schema object and each value once per call. These tests hold it to
// the behaviour it had before that change, which is copied below. Synthetic values only: nothing
// here reads the network, the file system or the environment.

// --- Copy of `plain` and `schemaProblems` from main at af0a48ff. Do not improve it. ---
const keywords = new Set(["type", "$ref", "properties", "required", "additionalProperties", "items", "minItems", "maxItems", "uniqueItems", "oneOf", "anyOf",
  "enum", "const", "pattern", "minLength", "maxLength", "minimum", "maximum", "description"]);
const plain = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" &&
  (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null) &&
  Reflect.ownKeys(value).every(key => typeof key === "string" && Object.getOwnPropertyDescriptor(value, key)?.enumerable === true &&
    Object.hasOwn(Object.getOwnPropertyDescriptor(value, key)!, "value"));

const refPrefix = "#/components/schemas/";
const cyclic = ": cyclic schema reference";
const malformed = ": malformed schema";

function referenceProblems(schema: Schema, value: unknown, schemas: Readonly<Record<string, Schema>>, path = "$",
  refs?: readonly string[]): string[] {
  const problem = (message: string) => [path + ": " + message];
  if (refs === undefined && !plain(schemas as unknown)) return problem("malformed schema registry");
  if (!plain(schema as unknown)) return [path + malformed];
  if (Object.keys(schema).some(key => !keywords.has(key))) return problem("unsupported schema keyword");
  if (schema.$ref !== undefined) {
    if (typeof schema.$ref !== "string" || !schema.$ref.startsWith(refPrefix)) return problem("unknown schema reference");
    const key = schema.$ref.slice(refPrefix.length);
    if (!Object.hasOwn(schemas, key)) return problem("unknown schema reference");
    if (refs?.includes(key)) return [path + cyclic];
    return referenceProblems(schemas[key]!, value, schemas, path, [...refs ?? [], key]);
  }
  if (Object.hasOwn(schema, "const") && value !== schema.const) return problem("unexpected literal");
  if (schema.enum && !schema.enum.some(entry => entry === value)) return problem("not in declared enumeration");
  const matches = (branches: readonly Schema[]): number | string[] => {
    const results = branches.map(branch => referenceProblems(branch, value, schemas, path, refs ?? []));
    const defects = results.flat().filter(entry => entry.endsWith(cyclic) || entry.endsWith(malformed));
    return defects.length > 0 ? defects : results.filter(result => result.length === 0).length;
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
      if (!plain(value)) return problem("expected plain object");
      const props = schema.properties ?? {};
      for (const name of schema.required ?? []) if (!Object.hasOwn(value, name)) return problem("missing required " + name);
      const errors: string[] = [];
      for (const [key, item] of Object.entries(value)) {
        if (Object.hasOwn(props, key)) errors.push(...referenceProblems(props[key]!, item, schemas, path + "." + key, []));
        else if (schema.additionalProperties === false) errors.push(...problem("unexpected property"));
        else if (typeof schema.additionalProperties === "object") errors.push(...referenceProblems(schema.additionalProperties, item, schemas, path + ".*", []));
      }
      return errors;
    }
    case "array":
      if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) return problem("expected array");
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
      if (schema.uniqueItems === true) {
        if (value.some(item => item !== null && typeof item !== "string" &&
            typeof item !== "boolean" && !(typeof item === "number" && Number.isFinite(item))))
          return problem("unsupported unique array item");
        if (new Set(value).size !== value.length) return problem("array entries must be unique");
      }
      return schema.items ? value.flatMap((item, index) => referenceProblems(schema.items!, item, schemas, path + "[" + index + "]", [])) : [];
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
// --- End of the copy. ---

type Registry = Readonly<Record<string, Schema>>;
const ref = (key: string): Schema => ({ $ref: refPrefix + key });
/** Test schemas that the `Schema` type itself forbids. */
const loose = (schema: unknown) => schema as Schema;

/** Asserts the expected problems, and that the copied validator reports the same list. */
function expectProblems(schema: Schema, value: unknown, registry: Registry, expected: readonly string[], label?: string): void {
  assert.deepEqual(referenceProblems(schema, value, registry), expected, label);
  assert.deepEqual(schemaProblems(schema, value, registry), expected, label);
}

/** Counts plain-object checks. Only that check reads the prototype of an object. */
function counted<T extends object>(target: T): { readonly proxy: T; readonly checks: () => number; readonly descriptors: () => number } {
  let checks = 0, descriptors = 0;
  const proxy = new Proxy(target, {
    getPrototypeOf: inner => { checks++; return Reflect.getPrototypeOf(inner); },
    getOwnPropertyDescriptor: (inner, key) => { descriptors++; return Reflect.getOwnPropertyDescriptor(inner, key); },
  });
  return { proxy, checks: () => checks, descriptors: () => descriptors };
}

// --- Seeded generation of valid bodies, and their mutation. ---

/** Mulberry32. `pick(n)` returns an integer from 0 to n - 1. */
function generator(seed: number): (n: number) => number {
  let state = seed >>> 0;
  return n => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) % n;
  };
}

/** Matching text for every pattern that the four routes declare. A new pattern fails loudly. */
const patternText: Readonly<Record<string, readonly string[]>> = {
  "^(0|[1-9][0-9]*)$": ["0", "7", "9007199254740993123"],
  "^(0|[1-9][0-9]*)$(?![\\s\\S])": ["0", "12", "340282366920938463463"],
  "^[1-9][0-9]*$(?![\\s\\S])": ["1", "98", "18446744073709551616"],
  "^([1-9][0-9]*(\\.[0-9]+)?|0\\.[0-9]*[1-9][0-9]*)$(?![\\s\\S])": ["1", "0.05", "12.50"],
  "^[A-Za-z0-9][A-Za-z0-9:._-]{0,127}$": ["solana", "synthetic:asset-1"],
  "^[A-Za-z0-9_-]+$": ["synthetic_cursor", "p-2"],
};

function validBody(schema: Schema, pick: (n: number) => number): unknown {
  if (schema.$ref !== undefined) return validBody(schemas[schema.$ref.slice(refPrefix.length)]!, pick);
  if (Object.hasOwn(schema, "const")) return schema.const;
  if (schema.enum) return schema.enum[pick(schema.enum.length)];
  const branches = schema.oneOf ?? schema.anyOf;
  if (branches) return validBody(branches[pick(branches.length)]!, pick);
  switch (schema.type) {
    case "object": {
      const body: Record<string, unknown> = {};
      for (const [name, property] of Object.entries(schema.properties ?? {})) {
        if (schema.required?.includes(name) || pick(2) === 0) body[name] = validBody(property, pick);
      }
      return body;
    }
    case "array": {
      const length = Math.min(Math.max(schema.minItems ?? 0, pick(3) === 0 ? 3 : 1), schema.maxItems ?? 3);
      const items = Array.from({ length }, () => validBody(schema.items!, pick));
      return schema.uniqueItems === true ? [...new Set(items)] : items;
    }
    case "string": {
      if (schema.pattern === undefined) return ["synthetic", "synthetic text \u{1F436}"][pick(2)];
      const texts = patternText[schema.pattern];
      assert.ok(texts, "no sample text for pattern " + schema.pattern);
      return texts[pick(texts.length)];
    }
    case "integer": return Math.min((schema.minimum ?? 0) + pick(50), schema.maximum ?? Number.MAX_SAFE_INTEGER);
    case "number": return Math.min((schema.minimum ?? 0) + pick(50) / 4, schema.maximum ?? Number.MAX_VALUE);
    case "boolean": return pick(2) === 0;
    case "null": return null;
    default: throw new Error("no sample value for schema type " + schema.type);
  }
}

/** Every object and array below `root`. Reads descriptors, so a planted getter never runs. */
function containers(root: unknown): object[] {
  const found: object[] = [];
  const visit = (node: unknown): void => {
    if (node === null || typeof node !== "object") return;
    found.push(node);
    for (const key of Reflect.ownKeys(node)) visit(Object.getOwnPropertyDescriptor(node, key)!.value);
  };
  visit(root);
  return found;
}

/** Every schema object that can judge part of a body, starting with `root`. */
function reachable(root: Schema, registry: Registry): ReadonlySet<Schema> {
  const found = new Set<Schema>();
  const visit = (node: Schema): void => {
    if (found.has(node)) return;
    found.add(node);
    if (node.$ref !== undefined) visit(registry[node.$ref.slice(refPrefix.length)]!);
    for (const child of [...Object.values(node.properties ?? {}), ...node.oneOf ?? [], ...node.anyOf ?? []]) visit(child);
    if (node.items) visit(node.items);
  };
  visit(root);
  return found;
}

const strange = (pick: (n: number) => number): unknown => {
  const values = [null, undefined, true, false, 0, -1, 1.5, Number.NaN, Infinity, 2 ** 53, 1n, "", "0", "01", "unknown", "observed",
    [], {}, [null], { state: "unknown" }, new Date(0), Object.create({ state: "unknown" }) as unknown, () => "synthetic"];
  return values[pick(values.length)];
};
/** A near miss, often still of the declared type. */
const altered = (value: unknown): unknown => typeof value === "number" ? -1 - value
  : typeof value === "string" ? value + "!"
  : typeof value === "boolean" ? !value
  : value === null ? "synthetic" : null;
/** Plain assignment would throw on a planted accessor. */
const put = (node: object, key: string, value: unknown) =>
  Object.defineProperty(node, key, { value, enumerable: true, configurable: true, writable: true });
const throwing = { enumerable: true, configurable: true, get: () => { throw new Error("a getter must never run"); } };

/** Applies one mutation below `holder.body` and returns its name. */
function mutate(holder: { body: unknown }, pick: (n: number) => number): string {
  const nodes = containers(holder);
  const node = nodes[pick(nodes.length)]! as Record<PropertyKey, unknown>;
  const keys = Object.keys(node);
  const key = keys.length === 0 ? "0" : keys[pick(keys.length)]!;
  const inside = (node as object) === holder ? "body" : key;
  switch ((node as object) === holder ? 3 : pick(12)) {
    case 0: delete node[inside]; return "delete";
    case 1: put(node, "undeclared" + pick(3), 1); return "undeclared key";
    case 2: put(node, "__proto__", 1); return "__proto__ key";
    case 3: put(node, inside, strange(pick)); return "replace";
    case 4: put(node, inside, altered(Object.getOwnPropertyDescriptor(node, inside)?.value)); return "alter";
    case 5: Object.defineProperty(node, inside, throwing); return "accessor";
    case 6: node[Symbol.for("synthetic")] = 1; return "symbol key";
    case 7: Object.defineProperty(node, inside, { value: 1, enumerable: false, configurable: true, writable: true }); return "non-enumerable";
    // One object at two paths, or a body that contains itself.
    case 8:
      if (Array.isArray(node)) put(node, String(node.length), Object.getOwnPropertyDescriptor(node, inside)?.value);
      else put(node, inside, holder);
      return "repeat";
    case 9: Object.setPrototypeOf(node, null); return "null prototype";
    case 10: Object.setPrototypeOf(node, { inherited: true }); return "other prototype";
    default: {
      const other = nodes[pick(nodes.length)]!;
      const copy: Record<string, unknown> = {};
      for (const [name, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(other))) {
        if (Object.hasOwn(descriptor, "value") && typeof descriptor.value !== "object") copy[name] = descriptor.value;
      }
      put(node, inside, copy);
      return "transplant";
    }
  }
}

const routes = ["GET /tokens/:mint/candles", "GET /v1/market/:asset/candles", "GET /v1/views/r1/discovery", "GET /v1/views/r2/marketplace"] as const;

test("seeded mutations of valid route bodies keep every problem in order", () => {
  const messages = new Set<string>(), kinds = new Set<string>();
  let mutations = 0, refused = 0, accepted = 0, several = 0;
  for (const [index, route] of routes.entries()) {
    const output = contracts[route].output!;
    const component = schemas[output.$ref!.slice(refPrefix.length)]!;
    // A oneOf at the root hides the detail below it, so its branches are compared as well.
    const targets = [output, ...component.oneOf ?? []];
    const pick = generator(0x5eed + index);
    let valid: unknown;
    for (let round = 0; round < 450; round++) {
      const label = route + " round " + round;
      // Ten mutations start from each valid body.
      if (round % 10 === 0) {
        valid = validBody(output, pick);
        expectProblems(output, valid, schemas, [], label);
      }
      const holder = { body: structuredClone(valid) };
      const applied: string[] = [];
      for (let count = 1 + pick(3); count > 0; count--) {
        // A repeat can make the body cyclic. Schemas bound the validator, but not a second walk.
        if (applied.includes("repeat")) break;
        applied.push(mutate(holder, pick));
      }
      for (const kind of applied) kinds.add(kind);
      mutations++;
      for (const target of targets) {
        const expected = referenceProblems(target, holder.body, schemas);
        assert.deepEqual(schemaProblems(target, holder.body, schemas), expected, label + ": " + applied.join(", "));
        if (target === output) {
          if (expected.length === 0) accepted++;
          else refused++;
        }
        if (expected.length > 1) several++;
        for (const entry of expected) messages.add(entry.slice(entry.indexOf(": ") + 2).replace(/^(missing required).*/u, "$1"));
      }
    }
  }
  assert.equal(mutations, 1_800);
  // The comparison is worth little unless the mutations reach most rules.
  assert.ok(refused > 1_500, "refused " + refused);
  assert.ok(accepted > 50, "accepted " + accepted);
  assert.ok(several > 50, "several " + several);
  assert.deepEqual([...kinds].sort(), ["__proto__ key", "accessor", "alter", "delete", "non-enumerable", "null prototype", "other prototype",
    "repeat", "replace", "symbol key", "transplant", "undeclared key"]);
  for (const message of ["expected exactly one matching alternative", "expected a matching alternative", "expected plain object",
    "expected array", "expected dense array", "missing required", "unexpected property", "unexpected literal",
    "not in declared enumeration", "expected string", "string pattern mismatch", "expected finite integer", "expected finite number",
    "below minimum", "expected boolean"]) {
    assert.ok(messages.has(message), "no mutation produced: " + message);
  }
});

test("seeded breaks in a route schema keep every problem in order", () => {
  const messages = new Set<string>();
  let differing = 0;
  for (const [index, route] of routes.entries()) {
    const output = contracts[route].output!;
    const pick = generator(0xb4ea + index);
    const reached = reachable(output, schemas);
    const used = Object.fromEntries(Object.entries(schemas).filter(([, component]) => reached.has(component)));
    for (let round = 0; round < 100; round++) {
      const registry: Record<string, Schema> = { ...structuredClone(used), Loop: ref("Loop") };
      // The first entry is the shared contract itself, which must stay as generated.
      const nodes = [...reachable(output, registry)].slice(1);
      const broken = nodes[pick(nodes.length)] as Record<string, unknown>;
      switch (pick(6)) {
        case 0: broken.unsupported = true; break;
        case 1: Object.defineProperty(broken, "type", throwing); break;
        case 2: broken[Symbol.for("synthetic") as unknown as string] = true; break;
        case 3: for (const key of Object.keys(broken)) delete broken[key]; broken.$ref = refPrefix + "Loop"; break;
        case 4: for (const key of Object.keys(broken)) delete broken[key]; broken.$ref = refPrefix + "Missing"; break;
        default: Object.setPrototypeOf(broken, { inherited: true });
      }
      const body = validBody(output, pick);
      const expected = referenceProblems(output, body, registry);
      assert.deepEqual(schemaProblems(output, body, registry), expected, route + " round " + round);
      if (expected.length > 0) differing++;
      for (const entry of expected) messages.add(entry.slice(entry.indexOf(": ")));
    }
  }
  assert.ok(differing > 50, "differing " + differing);
  for (const message of [cyclic, malformed, ": unsupported schema keyword", ": unknown schema reference"]) {
    assert.ok(messages.has(message), "no break produced" + message);
  }
});

// --- Broken schemas that only a late item or branch reaches. ---

test("a broken schema first reached at a late array item is still reported", () => {
  const registry: Registry = { Loop: ref("Loop") };
  for (const [broken, message] of [
    [null, "malformed schema"], [[], "malformed schema"], [ref("Loop"), "cyclic schema reference"],
    [{ type: "string", format: "uri" }, "unsupported schema keyword"],
  ] as const) {
    const items = loose({ type: "object", properties: { ok: { type: "integer" }, late: broken }, additionalProperties: false });
    expectProblems({ type: "array", items }, [{ ok: 1 }, { ok: 2 }, { ok: 3, late: "x" }, { ok: "4" }, { late: "y" }], registry,
      ["$[2].late: " + message, "$[3].ok: expected finite integer", "$[4].late: " + message]);
  }
});

test("a broken last branch is reported even after a match", () => {
  const registry: Registry = { Loop: ref("Loop") };
  const text: Schema = { type: "string" };
  for (const keyword of ["oneOf", "anyOf"] as const) {
    for (const [broken, message] of [[null, "malformed schema"], [ref("Loop"), "cyclic schema reference"]] as const) {
      expectProblems(loose({ [keyword]: [text, { type: "null" }, broken] }), "x", registry, ["$: " + message]);
      expectProblems({ type: "array", items: loose({ [keyword]: [text, broken] }) }, ["a", "b"], registry, ["$[0]: " + message, "$[1]: " + message]);
    }
    // Defects keep branch order, whatever matched between them.
    expectProblems(loose({ [keyword]: [text, 5, text, ref("Loop"), null] }), "x", registry,
      ["$: malformed schema", "$: cyclic schema reference", "$: malformed schema"]);
    // An unsupported keyword makes its own branch a miss. It never hides the branch that matched.
    const unsupported = loose({ [keyword]: [text, { type: "string", format: "uri" }] });
    expectProblems(unsupported, "x", registry, []);
    expectProblems(unsupported, 1, registry, [keyword === "oneOf" ? "$: expected exactly one matching alternative" : "$: expected a matching alternative"]);
  }
});

test("holes and non-array alternatives behave as they did", () => {
  const sparse: Schema[] = [];
  sparse[2] = { type: "string" };
  for (const keyword of ["oneOf", "anyOf"] as const) {
    expectProblems({ [keyword]: sparse }, "x", {}, []);
    for (const list of ["ab", {}, 5, new Set([{ type: "string" }]), { length: 1, 0: { type: "string" } }]) {
      assert.throws(() => referenceProblems(loose({ [keyword]: list }), "x", {}), TypeError);
      assert.throws(() => schemaProblems(loose({ [keyword]: list }), "x", {}), TypeError);
    }
  }
});

// --- The limits of what is remembered inside one call. ---

const many = 300;
const names = Array.from({ length: many }, (_, index) => "p" + index);

test("more schema objects than the list can hold keep every problem", () => {
  const properties: Record<string, Schema> = Object.fromEntries(names.map(name => [name, { type: "integer" }]));
  properties.late = loose(null);
  const row = () => Object.fromEntries(names.map((name, index) => [name, index]));
  const schema: Schema = { type: "array", items: { type: "object", required: names, properties, additionalProperties: false } };
  expectProblems(schema, [row(), row(), row()], {}, []);
  expectProblems(schema, [row(), { ...row(), p3: "3", p299: "299" }, { ...row(), p298: null, late: 1 }], {}, [
    "$[1].p3: expected finite integer", "$[1].p299: expected finite integer", "$[2].p298: expected finite integer", "$[2].late: malformed schema",
  ]);
  // A schema past the bound that turns out to be broken is broken at every use.
  properties.p299 = loose({ type: "integer", format: "int32" });
  expectProblems(schema, [row(), row()], {}, ["$[0].p299: unsupported schema keyword", "$[1].p299: unsupported schema keyword"]);
});

test("one schema object judges each value on its own", () => {
  const leaf: Schema = { type: "object", required: ["n"], properties: { n: { type: "integer" } }, additionalProperties: false };
  const pair: Schema = { type: "object", properties: { left: leaf, right: leaf, list: { type: "array", items: leaf } } };
  expectProblems(pair, { left: { n: 1 }, right: { n: "1" } }, {}, ["$.right.n: expected finite integer"]);
  expectProblems(pair, { left: { n: "1" }, right: { n: 1 } }, {}, ["$.left.n: expected finite integer"]);
  expectProblems(pair, { left: { n: 1 }, right: new Date(0), list: [{ n: 1 }, null, { n: 1 }, {}] }, {},
    ["$.right: expected plain object", "$.list[1]: expected plain object", "$.list[3]: missing required n"]);
  const open: Schema = { type: "object", additionalProperties: leaf };
  expectProblems(open, { a: { n: 1 }, b: new Date(0), c: { n: "1" }, d: { n: 2 } }, {}, ["$.*: expected plain object", "$.*.n: expected finite integer"]);
  // The outer value passed its check; the nested value under the same schema must not inherit that.
  const registry: Registry = { Node: { oneOf: [{ type: "object", properties: { child: ref("Node") } }, { type: "null" }] } };
  expectProblems(ref("Node"), { child: { child: null } }, registry, []);
  expectProblems(ref("Node"), { child: { child: new Date(0) } }, registry, ["$: expected exactly one matching alternative"]);
  expectProblems(ref("Node"), { child: [] }, registry, ["$: expected exactly one matching alternative"]);
});

test("a oneOf refuses an accessor, symbol key or hidden property", () => {
  const branch = (kind: string): Schema => ({ type: "object", required: ["kind"], properties: { kind: { const: kind }, n: { type: "integer" } } });
  const registry: Registry = { B: branch("b") };
  const schema: Schema = { type: "object", properties: { item: { oneOf: [branch("a"), ref("B"), { type: "null" }] } } };
  const open: Schema = { type: "object", properties: { item: { anyOf: [branch("a"), {}] } } };
  const refused = ["$.item: expected exactly one matching alternative"];
  const values: readonly object[] = [
    Object.defineProperty({ kind: "a" }, "n", throwing),
    Object.defineProperty({ n: 1 }, "kind", throwing),
    { kind: "b", [Symbol.for("synthetic")]: 1 },
    Object.defineProperty({ kind: "b" }, "n", { value: 1, enumerable: false }),
    Object.assign(Object.create({ kind: "a" }) as object, { kind: "a" }),
  ];
  expectProblems(schema, { item: { kind: "a", n: 1 } }, registry, []);
  expectProblems(schema, { item: Object.assign(Object.create(null) as object, { kind: "b" }) }, registry, []);
  for (const item of values) {
    expectProblems(schema, { item }, registry, refused);
    // The untyped branch declares nothing, so it still accepts the value.
    expectProblems(open, { item }, registry, []);
  }
});

test("the second call reports a schema that broke after the first", () => {
  const leaf: Record<string, unknown> = { type: "integer" };
  const registry: Record<string, Schema> = { Leaf: leaf as Schema };
  const schema: Schema = { type: "array", items: { oneOf: [ref("Leaf"), { type: "null" }] } };
  const direct: Schema = { type: "array", items: leaf as Schema };
  for (const [step, viaBranch, viaItem] of [
    [() => {}, [], []],
    [() => { leaf.format = "int32"; }, ["$[0]: expected exactly one matching alternative"], ["$[0]: unsupported schema keyword"]],
    [() => { delete leaf.format; }, [], []],
    [() => { Object.defineProperty(leaf, "type", throwing); }, ["$[0]: malformed schema"], ["$[0]: malformed schema"]],
    [() => { Object.defineProperty(leaf, "type", { value: "integer", enumerable: true, configurable: true, writable: true }); }, [], []],
    [() => { registry.Leaf = ref("Leaf"); }, ["$[0]: cyclic schema reference"], []],
  ] as const) {
    step();
    expectProblems(schema, [1], registry, viaBranch);
    expectProblems(direct, [1], registry, viaItem);
  }
});

test("frozen schemas and values validate and stay unchanged", () => {
  const freeze = <T>(root: T): T => { for (const node of containers(root)) Object.freeze(node); return root; };
  const pick = generator(0xf0);
  const registry = freeze(structuredClone(schemas));
  const text = JSON.stringify(registry);
  for (const route of routes) {
    const output = contracts[route].output!;
    const body = freeze(validBody(output, pick));
    const before = JSON.stringify(body);
    expectProblems(freeze(structuredClone(output)), body, registry, [], route);
    expectProblems(freeze({ type: "array", items: output } satisfies Schema), freeze([body, null, body]), registry,
      referenceProblems({ type: "array", items: output }, [body, null, body], schemas), route);
    assert.equal(JSON.stringify(body), before, route);
  }
  assert.ok(JSON.stringify(registry) === text);
});

test("an item list far past the argument limit of a call is returned whole", () => {
  const found = schemaProblems({ type: "array", items: { type: "array", items: { type: "integer" } } }, [new Array(200_000).fill("x")], {});
  assert.equal(found.length, 200_000);
  assert.ok(found.every((entry, index) => entry === "$[0][" + index + "]: expected finite integer"));
});

// --- What the change is for. These counts are higher without it. ---

test("each schema object is checked once for all items and branches", () => {
  const item = counted<Schema>({ oneOf: [] });
  const shared = counted<Schema>({ type: "object", required: ["n"], properties: { n: { type: "integer" } } });
  const target = counted<Schema>({ anyOf: [shared.proxy, { type: "null" }] });
  Object.assign(item.proxy, { oneOf: [ref("Target"), { type: "string" }, { type: "boolean" }] });
  const schema: Schema = { type: "array", items: item.proxy };
  const value = Array.from({ length: 50 }, (_, index) => index % 5 === 0 ? null : { n: index });
  assert.deepEqual(schemaProblems(schema, value, { Target: target.proxy }), []);
  assert.deepEqual([item.checks(), target.checks(), shared.checks()], [1, 1, 1]);
  const extra = counted<Schema>({ type: "integer" });
  assert.deepEqual(schemaProblems({ type: "object", additionalProperties: extra.proxy }, { a: 1, b: 2, c: 3 }, {}), []);
  assert.equal(extra.checks(), 1);
  // Nothing is kept: the next call checks each of them again.
  assert.deepEqual(schemaProblems(schema, value, { Target: target.proxy }), []);
  assert.deepEqual([item.checks(), target.checks(), shared.checks()], [2, 2, 2]);
  // A schema that fails its check is not remembered as checked.
  const broken = counted(loose({ type: "integer", format: "int32" }));
  assert.equal(schemaProblems({ type: "array", items: broken.proxy }, [1, 2, 3], {}).length, 3);
  assert.equal(broken.checks(), 3);
});

test("only the first 256 schema objects of a call are remembered", () => {
  const leaves = names.map(() => counted<Schema>({ type: "integer" }));
  const properties = Object.fromEntries(names.map((name, index) => [name, leaves[index]!.proxy]));
  const row = Object.fromEntries(names.map((name, index) => [name, index]));
  assert.deepEqual(schemaProblems({ type: "array", items: { type: "object", properties } }, [row, { ...row }, { ...row }], {}), []);
  // The array and row schemas take two of the 256 places.
  assert.deepEqual(leaves.map(leaf => leaf.checks()), names.map((_, index) => index < 254 ? 1 : 3));
});

test("each value is checked once for all branches and each descriptor read once", () => {
  const nested: Schema = { type: "object", required: ["kind"], properties: { kind: { const: "c" } } };
  const registry = counted<Record<string, Schema>>({
    Kinds: { oneOf: [{ type: "object", properties: { kind: { const: "a" } } }, { anyOf: [ref("Nested"), { type: "null" }] }] }, Nested: nested, Spare: {},
  });
  const value = counted({ kind: "c" });
  assert.deepEqual(schemaProblems({ type: "object", oneOf: [ref("Kinds"), { type: "string" }], anyOf: [nested] }, value.proxy, registry.proxy), []);
  assert.equal(value.checks(), 1);
  // Without a `$ref`, only the plain-object check reads the registry.
  const spare = counted<Record<string, Schema>>({ A: {}, B: {}, C: {} });
  assert.deepEqual(schemaProblems({ type: "string" }, "x", spare.proxy), []);
  assert.deepEqual([spare.checks(), spare.descriptors()], [1, 3]);
  // A value that fails the check is refused by every branch.
  assert.deepEqual(schemaProblems(ref("Kinds"), new Date(0), registry.proxy), ["$: expected exactly one matching alternative"]);
});

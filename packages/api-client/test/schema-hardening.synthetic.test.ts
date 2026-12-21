import assert from "node:assert/strict";
import { test } from "node:test";
import { schemaProblems, type Schema } from "../src/index.js";

// Synthetic schema registries only. Nothing here reads the network, the
// file system or the environment.
const ref = (key: string): Schema => ({ $ref: "#/components/schemas/" + key });
const cyclic = (path: string) => [path + ": cyclic schema reference"];
const malformed = (path: string) => [path + ": malformed schema"];

test("self, two-step and three-step $ref cycles return a problem, not RangeError", () => {
  const registry: Record<string, Schema> = {
    Self: ref("Self"),
    A: ref("B"), B: ref("A"),
    X: ref("Y"), Y: ref("Z"), Z: ref("X"),
  };
  for (const start of ["Self", "A", "B", "X", "Y", "Z"]) {
    for (const value of [null, 0, "synthetic", {}, []]) {
      assert.deepEqual(schemaProblems(ref(start), value, registry), cyclic("$"));
      assert.deepEqual(schemaProblems(registry[start]!, value, registry), cyclic("$"));
    }
  }
});

test("cycle below a property, item or extra key names that path", () => {
  const registry: Record<string, Schema> = { Loop: ref("Loop") };
  const holder: Schema = { type: "object", properties: { inner: ref("Loop") }, additionalProperties: ref("Loop") };
  assert.deepEqual(schemaProblems(holder, { inner: 1 }, registry), cyclic("$.inner"));
  assert.deepEqual(schemaProblems(holder, { other: 1 }, registry), cyclic("$.*"));
  assert.deepEqual(schemaProblems({ type: "array", items: ref("Loop") }, [1, 2], registry), [...cyclic("$[0]"), ...cyclic("$[1]")]);
  // An empty array never resolves the item schema, so there is nothing to report.
  assert.deepEqual(schemaProblems({ type: "array", items: ref("Loop") }, [], registry), []);
});

test("a cycle through oneOf or anyOf is reported, not counted as a miss", () => {
  const registry: Record<string, Schema> = {
    One: { oneOf: [ref("One"), { type: "null" }] },
    Any: { anyOf: [ref("Any"), { type: "string" }] },
    Outer: { anyOf: [ref("Inner")] }, Inner: { oneOf: [{ type: "boolean" }, ref("Outer")] },
  };
  // Without propagation the null branch alone would match, so oneOf would pass wrongly.
  assert.deepEqual(schemaProblems(ref("One"), null, registry), cyclic("$"));
  assert.deepEqual(schemaProblems(ref("Any"), "synthetic", registry), cyclic("$"));
  assert.deepEqual(schemaProblems(ref("Outer"), true, registry), cyclic("$"));
  assert.deepEqual(schemaProblems(registry.One!, 7, registry), cyclic("$"));
});

test("a recursive tree node validates nested children of any finite depth", () => {
  const registry: Record<string, Schema> = {
    Node: {
      type: "object", required: ["value"], additionalProperties: false,
      properties: {
        value: { type: "integer" },
        child: { oneOf: [ref("Node"), { type: "null" }] },
        children: { type: "array", items: ref("Node") },
      },
    },
  };
  let chain: unknown = { value: 0, child: null };
  for (let depth = 1; depth <= 200; depth++) chain = { value: depth, child: chain };
  assert.deepEqual(schemaProblems(ref("Node"), chain, registry), []);
  const branching = { value: 1, children: [{ value: 2, children: [] }, { value: 3, child: { value: 4, children: [{ value: 5 }] } }] };
  assert.deepEqual(schemaProblems(ref("Node"), branching, registry), []);
  // Inside oneOf the deep bad leaf surfaces as the alternative mismatch.
  const bad = { value: 1, child: { value: 2, child: { value: 3, children: [{ value: "four" }] } } };
  assert.deepEqual(schemaProblems(ref("Node"), bad, registry), ["$.child: expected exactly one matching alternative"]);
  const badList = { value: 1, children: [{ value: 2 }, { value: 3, children: [{ value: 4.5 }] }] };
  assert.deepEqual(schemaProblems(ref("Node"), badList, registry), ["$.children[1].children[0].value: expected finite integer"]);
});

test("reusing one reference in sibling branches is not a cycle", () => {
  const registry: Record<string, Schema> = {
    Leaf: { type: "string", minLength: 1 },
    Pair: { type: "object", properties: { left: ref("Leaf"), right: ref("Leaf") } },
    Either: { anyOf: [ref("Leaf"), ref("Leaf")] },
    Shared: { oneOf: [ref("Leaf"), { type: "integer" }] },
    Diamond: { anyOf: [ref("Shared"), ref("Either")] },
  };
  assert.deepEqual(schemaProblems(ref("Pair"), { left: "a", right: "b" }, registry), []);
  assert.deepEqual(schemaProblems(ref("Either"), "a", registry), []);
  assert.deepEqual(schemaProblems(ref("Diamond"), "a", registry), []);
  assert.deepEqual(schemaProblems(ref("Diamond"), 3, registry), []);
  assert.deepEqual(schemaProblems(ref("Diamond"), false, registry), ["$: expected a matching alternative"]);
});

test("a long acyclic chain resolves and its closing edge is caught", () => {
  const registry: Record<string, Schema> = { Step200: { type: "string" } };
  for (let index = 0; index < 200; index++) registry["Step" + index] = ref("Step" + (index + 1));
  assert.deepEqual(schemaProblems(ref("Step0"), "synthetic", registry), []);
  assert.deepEqual(schemaProblems(ref("Step0"), 1, registry), ["$: expected string"]);
  registry.Step200 = ref("Step0");
  assert.deepEqual(schemaProblems(ref("Step0"), "synthetic", registry), cyclic("$"));
  assert.deepEqual(schemaProblems(ref("Step137"), "synthetic", registry), cyclic("$"));
});

test("a null or non-plain schema returns a problem instead of TypeError", () => {
  const getter = Object.defineProperty({}, "type", { enumerable: true, get: () => "string" });
  const symbolKeyed = { type: "string", [Symbol.for("synthetic")]: true };
  const inherited = Object.create({ type: "string" }) as unknown;
  for (const schema of [null, undefined, 0, "string", true, [], new Date(0), getter, symbolKeyed, inherited]) {
    assert.deepEqual(schemaProblems(schema as Schema, "synthetic", {}), malformed("$"));
  }
  // A plain object with a null prototype stays a valid schema.
  assert.deepEqual(schemaProblems(Object.assign(Object.create(null) as object, { type: "string" }) as Schema, "synthetic", {}), []);
});

test("a malformed nested schema is reported at its path", () => {
  const registry = { Broken: null } as unknown as Record<string, Schema>;
  assert.deepEqual(schemaProblems(ref("Broken"), 1, registry), malformed("$"));
  const props = { type: "object", properties: { inner: null } } as unknown as Schema;
  assert.deepEqual(schemaProblems(props, { inner: 1 }, {}), malformed("$.inner"));
  const extra = { type: "object", additionalProperties: null } as unknown as Schema;
  assert.deepEqual(schemaProblems(extra, { other: 1 }, {}), malformed("$.*"));
  const items = { type: "array", items: [] } as unknown as Schema;
  assert.deepEqual(schemaProblems(items, ["a"], {}), malformed("$[0]"));
  // A broken alternative cannot let the remaining branch decide alone.
  const alternative = { oneOf: [null, { type: "string" }] } as unknown as Schema;
  assert.deepEqual(schemaProblems(alternative, "synthetic", {}), malformed("$"));
  const anyAlternative = { anyOf: [{ type: "string" }, 5] } as unknown as Schema;
  assert.deepEqual(schemaProblems(anyAlternative, "synthetic", {}), malformed("$"));
});

test("a null or non-plain schema registry returns a problem", () => {
  const getter = Object.defineProperty({}, "Leaf", { enumerable: true, get: () => ({ type: "string" }) });
  for (const registry of [null, undefined, 0, "registry", [], new Date(0), getter]) {
    for (const schema of [{ type: "string" }, ref("Leaf")] as Schema[]) {
      assert.deepEqual(schemaProblems(schema, "synthetic", registry as unknown as Record<string, Schema>),
        ["$: malformed schema registry"]);
    }
  }
  assert.deepEqual(schemaProblems({ type: "string" }, "synthetic", {}), []);
});

test("a non-string or foreign $ref is an unknown reference", () => {
  const registry: Record<string, Schema> = { Leaf: { type: "string" } };
  for (const target of [5, null, true, {}, "", "#/definitions/Leaf", "#/components/schemas/Missing", "#/components/schemas/toString"]) {
    assert.deepEqual(schemaProblems({ $ref: target } as unknown as Schema, "synthetic", registry), ["$: unknown schema reference"]);
  }
  assert.deepEqual(schemaProblems(ref("Leaf"), "synthetic", registry), []);
});

import assert from "node:assert/strict";
import test from "node:test";
import { loadRetentionPolicies, parseRetentionPolicies } from "../src/retention-policy.js";

const placeholder = {
  store: "social-domain",
  fields: ["profileId", "content"],
  periodSeconds: 2_592_000,
  retain: "placeholder",
  basis: "decision-needed: Q05",
} as const;

function config(...policies: unknown[]) {
  return { synthetic: true, version: 1, policies };
}

test("retention loads the checked-in synthetic policy and preserves explicit Q05 decisions", () => {
  const loaded = loadRetentionPolicies(new URL("../../test/fixtures/retention-policy.synthetic.json", import.meta.url));
  assert.equal(loaded.synthetic, true);
  assert.equal(loaded.version, 1);
  assert.ok(loaded.policies.length > 0);
  const social = loaded.policies.find(row => row.store === "social-domain");
  assert.equal(social?.retain, "placeholder");
  assert.ok(social?.fields.includes("content"));
  assert.equal(social?.periodSeconds, 2_592_000);
  const support = loaded.policies.find(row => row.store === "support");
  assert.equal(support?.retain, "decision-needed");
  assert.equal(support?.periodSeconds, null);
  assert.ok(loaded.policies.every(row => row.basis === "decision-needed: Q05"));
});

test("retention validates and detaches immutable policy values", () => {
  const source = { ...placeholder, fields: ["profileId", "content"] };
  const held = { ...source, store: "support", retain: "decision-needed", periodSeconds: null };
  const result = parseRetentionPolicies(config(source, held));
  assert.deepEqual(result.policies, [placeholder, held]);
  source.fields[0] = "changed";
  source.fields.push("another");
  assert.deepEqual(result.policies[0].fields, ["profileId", "content"]);
  assert.ok(Object.isFrozen(result));
  assert.ok(Object.isFrozen(result.policies));
  assert.ok(result.policies.every(row => Object.isFrozen(row) && Object.isFrozen(row.fields)));
});

test("retention refuses invalid policy modes, missing periods and invented legal authority", () => {
  for (const row of [
    { ...placeholder, periodSeconds: 0 },
    { ...placeholder, periodSeconds: -1 },
    { ...placeholder, periodSeconds: 1.5 },
    { ...placeholder, periodSeconds: NaN },
    { ...placeholder, periodSeconds: Infinity },
    { ...placeholder, periodSeconds: Number.MAX_SAFE_INTEGER + 1 },
    { ...placeholder, periodSeconds: "86400" },
    { ...placeholder, periodSeconds: null },
    { ...placeholder, retain: "decision-needed" },
    { ...placeholder, retain: "permanent", periodSeconds: null },
    { ...placeholder, basis: "approved" },
    { ...placeholder, approval: true },
  ]) assert.throws(() => parseRetentionPolicies(config(row)), /invalid retention/);
});

test("retention refuses unknown shape, duplicate store or field names and unlabeled config", () => {
  for (const value of [
    null, [], {},
    { ...config(placeholder), synthetic: false },
    { ...config(placeholder), synthetic: undefined },
    { ...config(placeholder), version: 2 },
    { ...config(placeholder), unexpected: true },
    config(),
    config(placeholder, { ...placeholder }),
    config({ ...placeholder, store: " " }),
    config({ ...placeholder, store: "__proto__" }),
    config({ ...placeholder, fields: [] }),
    config({ ...placeholder, fields: "content" }),
    config({ ...placeholder, fields: ["content", "content"] }),
    config({ ...placeholder, fields: ["*"] }),
    config({ ...placeholder, fields: ["__proto__"] }),
    config({ ...placeholder, fields: Array(1) }),
  ]) assert.throws(() => parseRetentionPolicies(value), /invalid retention/);
});

test("retention refuses accessors, exotic objects and inherited config fields without evaluating them", () => {
  let called = false;
  const row = { ...placeholder, get basis() { called = true; return "decision-needed: Q05"; } };
  const array = [placeholder];
  Object.defineProperty(array, "0", { get() { called = true; return placeholder; } });
  const fields = ["content"];
  Object.defineProperty(fields, "0", { get() { called = true; return "content"; } });
  for (const input of [
    config(row),
    { ...config(placeholder), policies: array },
    config({ ...placeholder, fields }),
    Object.create(config(placeholder)),
    config(new (class { readonly basis = placeholder.basis })()),
    new Proxy(config(placeholder), { getPrototypeOf() { called = true; throw new Error("trap"); } }),
    { ...config(placeholder), policies: new Proxy([placeholder], { getPrototypeOf() { called = true; throw new Error("trap"); } }) },
  ]) assert.throws(() => parseRetentionPolicies(input), /invalid retention/);
  assert.equal(called, false);
});

test("retention loader refuses missing, malformed and duplicate-key policy files without defaults", async () => {
  const { mkdtemp, writeFile, rm } = await import("node:fs/promises");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = await mkdtemp(join(tmpdir(), "bark-retention-policy-synthetic-"));
  try {
    const file = join(dir, "retention.synthetic.json");
    assert.throws(() => Reflect.apply(loadRetentionPolicies, undefined, []), /invalid retention/);
    assert.throws(() => loadRetentionPolicies(file), /invalid retention/);
    for (const invalid of [
      "{not JSON}",
      JSON.stringify(config(placeholder)).replace('"version":1', '"version":2,"version":1'),
      JSON.stringify(config(placeholder)).replace('"retain":"placeholder"', '"retain":"decision-needed","ret\\u0061in":"placeholder"'),
    ]) {
      await writeFile(file, invalid);
      assert.throws(() => loadRetentionPolicies(file), /invalid retention/);
    }
    await writeFile(file, JSON.stringify(config(placeholder)));
    assert.deepEqual(loadRetentionPolicies(file), config(placeholder));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

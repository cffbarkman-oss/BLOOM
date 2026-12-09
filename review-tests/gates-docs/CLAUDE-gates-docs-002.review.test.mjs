// The secret scan must flag the standard Solana CLI keypair file format.
// The values are random bytes generated at run time; no key material is stored.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { renderSecretFinding, scanText, validateAllowlist } from "../../scripts/secret-scan.mjs";

const kinds = (path, text) => scanText(path, text).map(finding => finding.kind);

test("a 64-byte keypair JSON array is reported", () => {
  const text = JSON.stringify([...randomBytes(64)]) + "\n";
  assert.ok(scanText("payer.json", text).length > 0, "solana-keygen JSON array produced 0 findings");
});

test("a hex private key assignment is reported", () => {
  const text = ["PRIVATE", "KEY="].join("_") + randomBytes(32).toString("hex") + "\n";
  assert.ok(scanText("deploy.sh", text).length > 0, "hex private key assignment produced 0 findings");
});

test("multi-line and source-literal keypair bytes are reported at the opening line", () => {
  const bytes = [...randomBytes(64)];
  const pretty = "{\n  \"note\": \"synthetic\",\n  \"key\": " + JSON.stringify(bytes, null, 2) + "\n}\n";
  const findings = scanText("fixture.json", pretty).filter(finding => finding.kind === "byte-array");
  assert.equal(findings.length, 1);
  assert.equal(findings[0].line, 3);
  const literal = "const payer = Uint8Array.from([\n  " + bytes.join(", ") + ",\n]);\n";
  assert.ok(kinds("payer.ts", literal).includes("byte-array"));
});

test("hex keys in quoted, prefixed and 64-byte forms are reported", () => {
  const hex32 = randomBytes(32).toString("hex"), hex64 = randomBytes(64).toString("hex");
  for (const text of [
    `{"secret${"Key"}": "${hex64}"}`,
    `payer_${"key"}: 0x${hex32.toUpperCase()}`,
    `const signing${"Key"} = '${hex32}';`,
  ]) assert.ok(kinds("config.txt", text + "\n").includes("hex-key"), "hex key form produced no finding");
});

test("findings carry a digest and line only, never the matched value", () => {
  const bytes = JSON.stringify([...randomBytes(64)]);
  const hex = randomBytes(32).toString("hex");
  const findings = scanText("payer.json", bytes + "\n" + ["SECRET", "KEY="].join("_") + hex + "\n");
  assert.deepEqual(findings.map(finding => finding.kind).sort(), ["byte-array", "hex-key"]);
  for (const finding of findings) {
    assert.deepEqual(Object.keys(finding).sort(), ["digest", "kind", "line"]);
    const rendered = renderSecretFinding({ path: "payer.json", scope: "tree", ...finding });
    assert.ok(!rendered.includes(hex) && !rendered.includes(bytes.slice(1, 20)));
  }
});

test("non-key shapes stay quiet", () => {
  const digest = randomBytes(32).toString("hex");
  const bytes = n => JSON.stringify([...randomBytes(n)]);
  for (const text of [
    bytes(63), bytes(65), bytes(32),
    JSON.stringify([...Array(64)].map((_, i) => i * 10)),
    `sha256: ${digest}`, `"digest": "${digest}"`, `commit ${digest.slice(0, 40)}`,
    `PRIVATE_${"KEY"}=${digest.slice(0, 62)}`,
  ]) {
    const found = kinds("notes.md", text + "\n").filter(kind => kind === "byte-array" || kind === "hex-key");
    assert.deepEqual(found, [], "unexpected key finding");
  }
});

test("the allowlist accepts the new kinds for digest-scoped test vectors", () => {
  const entry = kind => ({ path: "fixtures/vector.json", kind, digest: "0".repeat(64), reason: "synthetic test vector" });
  assert.equal(validateAllowlist([entry("byte-array"), entry("hex-key")]).size, 2);
});

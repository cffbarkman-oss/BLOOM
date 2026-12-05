import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import {
  AttachmentInputError, describeAttachment, MAX_ATTACHMENT_BYTES, snapshotAttachmentMetadata,
} from "../src/attachments.js";
import { SecretInputError } from "../src/secrets.js";
import { secretCorpus } from "./fixtures/secrets.synthetic.js";

test("attachment metadata uses exact UTF-8 bytes", () => {
  const text = "Écart № 7 🧾\n";
  const bytes = Buffer.from(text);
  const result = describeAttachment({ mimeType: "text/plain", content: text });
  assert.deepEqual(result, { synthetic: true, mimeType: "text/plain", sizeBytes: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex") });
  assert.notEqual(result.sizeBytes, text.length);
  assert.equal(JSON.stringify(result).includes(text), false);
  assert.deepEqual(snapshotAttachmentMetadata(result), result);
  assert.notEqual(snapshotAttachmentMetadata(result), result);
});

test("text attachment rejection does not echo content", () => {
  for (const content of [secretCorpus.pemHeader, secretCorpus.wordRun, secretCorpus.passwordAssignment]) {
    assert.throws(() => describeAttachment({ mimeType: "text/plain", content }), error => {
      assert.ok(error instanceof SecretInputError);
      assert.equal(error.message.includes(content), false);
      assert.equal(error.cause, undefined);
      return true;
    });
  }
  // The corpus includes a marker that the lexical detector misses. This is
  // still screened by the recursive guard when present under a credential field.
  assert.throws(() => describeAttachment({
    mimeType: "application/json", content: JSON.stringify({ Password: secretCorpus.opaqueText }),
  }), SecretInputError);
});

test("JSON attachment rejects malformed and duplicate members", () => {
  const good = JSON.stringify({ code: "synthetic-note", labels: ["left", "right"] });
  assert.equal(describeAttachment({ mimeType: "application/json", content: good }).sizeBytes, Buffer.byteLength(good));
  for (const content of ["{", '{"x":"first","x":"second"}', '{"x":{"y":1,"y":2}}']) {
    assert.throws(() => describeAttachment({ mimeType: "application/json", content }), AttachmentInputError);
  }
});

test("attachment input is closed and bounded", () => {
  assert.equal(describeAttachment({ mimeType: "text/plain", content: "!".repeat(MAX_ATTACHMENT_BYTES) }).sizeBytes,
    MAX_ATTACHMENT_BYTES);
  let invoked = false;
  const getter = { mimeType: "text/plain", get content() { invoked = true; return "sample"; } };
  const proxy = new Proxy({}, { ownKeys() { invoked = true; return []; } });
  for (const input of [
    getter, proxy, null, { mimeType: "text/plain" }, { mimeType: "text/plain", content: "" },
    { mimeType: "text/plain", content: "é".repeat(MAX_ATTACHMENT_BYTES) },
    { mimeType: "text/plain", content: "\ud800" }, { mimeType: "text/plain", content: "hello\0world" },
    { mimeType: "text/plain", content: "sample", filename: "private" },
    { mimeType: "text/html", content: "sample" }, { mimeType: "text/plain", content: ["sample"] },
  ]) assert.throws(() => describeAttachment(input), AttachmentInputError);
  assert.equal(invoked, false);
});

test("binary metadata hashes decoded content and checks type signature", () => {
  // A synthetic signature fixture, not a valid image or real document.
  const fixtures = [
    { mimeType: "image/png", bytes: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]) },
    { mimeType: "image/jpeg", bytes: Buffer.from([0xff, 0xd8, 0xff, 1]) },
    { mimeType: "application/pdf", bytes: Buffer.from("%PDF-synthetic") },
  ];
  for (const { mimeType, bytes } of fixtures) {
    const content = bytes.toString("base64");
    assert.deepEqual(describeAttachment({ mimeType, content }), {
      synthetic: true, mimeType, sha256: createHash("sha256").update(bytes).digest("hex"), sizeBytes: bytes.length,
    });
    assert.throws(() => describeAttachment({ mimeType, content: content + "\n" }), AttachmentInputError);
    assert.throws(() => describeAttachment({ mimeType, content: Buffer.from("Not binary").toString("base64") }),
      AttachmentInputError);
  }
  assert.throws(() => describeAttachment({ mimeType: "image/jpeg", content: fixtures[0].bytes.toString("base64") }),
    AttachmentInputError);
  const oversized = Buffer.alloc(MAX_ATTACHMENT_BYTES + 1);
  fixtures[0].bytes.copy(oversized);
  assert.throws(() => describeAttachment({ mimeType: "image/png", content: oversized.toString("base64") }),
    AttachmentInputError);
});

test("metadata projection rejects unknown fields and invalid digests", () => {
  const row = describeAttachment({ mimeType: "text/plain", content: "Example report" });
  for (const value of [
    { ...row, content: "Example report" }, { ...row, sizeBytes: 0 }, { ...row, sizeBytes: 1.5 },
    { ...row, sizeBytes: MAX_ATTACHMENT_BYTES + 1 }, { ...row, sha256: "digest" },
    { ...row, sha256: row.sha256.toUpperCase() }, { ...row, synthetic: false },
    { ...row, mimeType: "application/octet-stream" },
  ]) assert.throws(() => snapshotAttachmentMetadata(value), AttachmentInputError);
});

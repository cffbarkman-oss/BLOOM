import assert from "node:assert/strict";
import { test } from "node:test";
import { detectTransactionVersion, isSupportedVersion } from "../src/tx-version.js";

function tx(signatures: number, messageFirstByte: number): Uint8Array {
  const bytes = new Uint8Array(1 + signatures * 64 + 4);
  bytes[0] = signatures;
  for (let i = 0; i < signatures * 64; i += 1) bytes[1 + i] = 7;
  const offset = 1 + signatures * 64;
  bytes[offset] = messageFirstByte;
  bytes[offset + 1] = 0x03;
  bytes[offset + 2] = 0x00;
  bytes[offset + 3] = 0x01;
  return bytes;
}

test("a legacy transaction has no version byte", () => {
  const result = detectTransactionVersion(tx(1, 0x01));
  assert.equal(result.version, "legacy");
  assert.equal((result as { messageOffset?: number }).messageOffset, 65);
});

test("a v0 transaction starts its message with 0x80", () => {
  const result = detectTransactionVersion(tx(2, 0x80));
  assert.equal(result.version, 0);
  assert.equal((result as { messageOffset?: number }).messageOffset, 129);
});

test("a v1 transaction begins with 0x81, not a signature count", () => {
  // v1 moves signatures to the end, so the first byte is the version byte itself
  const bytes = Uint8Array.from([0x81, 0x01, 0x00, 0x10, 0x0f, 0x00, 0x00, 0x00]);
  const result = detectTransactionVersion(bytes);
  assert.equal(result.version, 1);
  assert.equal((result as { messageOffset?: number }).messageOffset, 0);
  assert.equal(isSupportedVersion(bytes), false);
});

test("an unsupported version is unknown, not guessed", () => {
  const result = detectTransactionVersion(tx(1, 0x82));
  assert.equal(result.version, "unknown");
  assert.match((result as { reason?: string }).reason ?? "", /unsupported message version 2/);
});

test("truncated and empty buffers are unknown with a reason", () => {
  assert.equal(detectTransactionVersion(new Uint8Array([])).version, "unknown");
  const short = detectTransactionVersion(new Uint8Array([1, 2, 3]));
  assert.equal(short.version, "unknown");
  assert.match((short as { reason?: string }).reason ?? "", /ends before its message/);
});

test("a multi-byte compact-u16 signature count is parsed", () => {
  // 128 signatures needs a two-byte compact-u16: 0x80 0x01
  const bytes = new Uint8Array(2 + 128 * 64 + 2);
  bytes[0] = 0x80;
  bytes[1] = 0x01;
  bytes[2 + 128 * 64] = 0x00;
  const result = detectTransactionVersion(bytes);
  assert.equal(result.version, "legacy");
  assert.equal((result as { messageOffset?: number }).messageOffset, 2 + 128 * 64);
});

test("legacy and v0 are supported, v1 is not yet", () => {
  assert.equal(isSupportedVersion(tx(1, 0x02)), true);
  assert.equal(isSupportedVersion(tx(1, 0x80)), true);
  assert.equal(isSupportedVersion(tx(1, 0x81)), false);
});

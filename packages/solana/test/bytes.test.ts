import assert from "node:assert/strict";
import { test } from "node:test";
import { ByteReader, fromHex, toHex } from "../src/bytes.js";

test("AUD-138: ByteReader bytes and rest are independent snapshots for Uint8Array and Buffer", () => {
  for (const input of [Uint8Array.of(1, 2, 3, 4), Buffer.from([1, 2, 3, 4])]) {
    const reader = new ByteReader(input);
    const head = reader.bytes(2);
    const tail = reader.rest();
    assert.equal(Buffer.isBuffer(head), Buffer.isBuffer(input));
    assert.equal(Buffer.isBuffer(tail), Buffer.isBuffer(input));
    input.fill(9);
    assert.deepEqual([...head], [1, 2]);
    assert.deepEqual([...tail], [3, 4]);
    assert.equal(reader.remaining, 0);
    head[0] = 0;
    tail[0] = 0;
    assert.deepEqual([...input], [9, 9, 9, 9]);
  }
});

test("AUD-139: hex captures require complete hexadecimal byte pairs", () => {
  assert.deepEqual(fromHex("0xAb01"), Uint8Array.of(171, 1));
  assert.equal(toHex(fromHex("aB01")), "ab01");
  assert.deepEqual(fromHex(""), Uint8Array.of());
  assert.throws(() => fromHex("f"), /even length/);
  assert.throws(() => fromHex("1g"), /Invalid hex string/);
  assert.throws(() => fromHex("a "), /Invalid hex string/);
});

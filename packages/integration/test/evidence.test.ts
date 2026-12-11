import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

function decodesTo32Bytes(value: string): boolean {
  try {
    let n = 0n;
    for (const character of value) {
      const digit = ALPHABET.indexOf(character);
      if (digit < 0) return false;
      n = n * 58n + BigInt(digit);
    }
    const bytes = n === 0n ? new Uint8Array() : Buffer.from(n.toString(16).padStart(2 * Math.ceil(n.toString(16).length / 2), "0"), "hex");
    const leadingZeros = value.length - value.replace(/^1+/, "").length;
    return bytes.length + leadingZeros === 32;
  } catch {
    return false;
  }
}

const evidenceDir = join(process.cwd(), "docs/evidence");

test("every evidence file is valid JSON", () => {
  const files = readdirSync(evidenceDir).filter((file) => file.endsWith(".json"));
  assert.ok(files.length >= 20, "expected the evidence corpus, found " + files.length);
  for (const file of files) {
    const parsed: unknown = JSON.parse(readFileSync(join(evidenceDir, file), "utf8"));
    assert.notEqual(parsed, null, file);
  }
});

test("the Believe mint catalogue holds unique, 32-byte addresses", () => {
  const catalogue = JSON.parse(readFileSync(join(evidenceDir, "believe-coin-pages.json"), "utf8")) as {
    pages: Array<{ mint: string; snapshot: string }>;
  };
  assert.ok(catalogue.pages.length >= 900, "expected the catalogue, found " + catalogue.pages.length);
  const seen = new Set<string>();
  for (const page of catalogue.pages) {
    assert.equal(decodesTo32Bytes(page.mint), true, "not a 32-byte address: " + page.mint);
    assert.match(page.snapshot, /^[0-9]{14}$/);
    assert.equal(seen.has(page.mint), false, "duplicate mint " + page.mint);
    seen.add(page.mint);
  }
});

test("the observed records keep the fields the docs cite", () => {
  const v1 = JSON.parse(readFileSync(join(evidenceDir, "believe-record-v1.json"), "utf8")) as {
    record: { mintAddress: string; version: number; status: string; totalSupply: number };
  };
  assert.equal(decodesTo32Bytes(v1.record.mintAddress), true);
  assert.equal(v1.record.version, 1);
  assert.equal(v1.record.status, "LAUNCHED");
  assert.equal(Number.isInteger(v1.record.totalSupply), false, "the v1 supply is fractional and the docs say so");
  const versions = JSON.parse(readFileSync(join(evidenceDir, "believe-record-versions.json"), "utf8")) as {
    records: Array<{ payload: boolean; version?: number | null }>;
  };
  for (const record of versions.records.filter((entry) => entry.payload)) {
    assert.equal(record.version === undefined || record.version === null || [1, 4].includes(record.version), true);
  }
});

test("the platform-token evidence still holds thirty daily candles", () => {
  const pool = JSON.parse(readFileSync(join(evidenceDir, "believe-platform-pool.json"), "utf8")) as {
    ohlcvCandles: number[][];
  };
  assert.equal(pool.ohlcvCandles.length, 30);
  for (const candle of pool.ohlcvCandles) assert.ok(candle.length >= 6);
});

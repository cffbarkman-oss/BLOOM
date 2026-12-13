import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { encodeBase58 } from "@bark/solana";

// Offline drift check for the localnet program addresses (research-09 F7). Each address is
// written down in more than one place, and only the opt-in localnet suite used to compare
// them. Every input is a committed repository file, read only; nothing is built or run.
const root = new URL("../../../../", import.meta.url);
const source = (path: string) => readFileSync(new URL(path, root), "utf8");

// Exactly one match, so a renamed or duplicated declaration fails instead of passing.
function only(text: string, pattern: RegExp, label: string) {
  const matches = [...text.matchAll(new RegExp(pattern.source, pattern.flags + "g"))];
  assert.equal(matches.length, 1, label + ": expected exactly one declaration, found " + matches.length);
  return matches[0]![1]!;
}

// A C `static const Key name = {{...}};` initialiser, as the program reads it: 32 bytes.
function cKey(path: string, name: string) {
  const label = path + " " + name;
  const list = only(source(path), new RegExp("static const Key " + name + " = \\{\\{([^}]*)\\}\\};"), label);
  const bytes = list.split(",").map(item => item.trim());
  assert.equal(bytes.length, 32, label + ": a Key has 32 bytes");
  for (const byte of bytes) assert.match(byte, /^(?:25[0-5]|2[0-4][0-9]|1[0-9]{2}|[1-9]?[0-9])$/, label + ": decimal byte 0-255");
  return encodeBase58(Uint8Array.from(bytes, Number));
}

test("localnet program address pins agree across ELF pins, TypeScript and C", async t => {
  await t.test("receipt ELF pin is the wallet gate's localReceiptProgram", () => {
    // The harness registers the receipt program at base58(sha256(built ELF)), and the
    // receipt build refuses an ELF whose digest is not this pin.
    const pin = only(source("programs/bark-wallet-receipt/elf.localnet.sha256"),
      /^([0-9a-f]{64}) {2}receipt\.localnet\.so$/m, "receipt ELF pin");
    const declared = only(source("packages/frontier-wallet/src/transaction.ts"),
      /export const localReceiptProgram = encodeBase58\(Buffer\.from\(\s*"([0-9a-f]{64})",\s*"hex"\)\);/,
      "frontier-wallet localReceiptProgram");
    assert.equal(encodeBase58(Buffer.from(declared, "hex")), encodeBase58(Buffer.from(pin, "hex")));
  });

  await t.test("C cross-program keys are the harness settlement fixture IDs", async () => {
    // Loaded from the built test entry at run time. frontier-localnet is a declared
    // devDependency, but this package's tsconfig has no project reference to it, so a
    // typed import would make type checking depend on build order.
    const entry = "@bark/frontier-localnet/test";
    const harness = await import(entry) as { settlementFixtureId(name: "controller" | "settlement"): string };
    assert.equal(cKey("programs/bark-settlement/settlement.localnet.c", "controller_program"),
      harness.settlementFixtureId("controller"), "settlement.localnet.c controller_program");
    assert.equal(cKey("programs/bark-liquidity-controller/controller.localnet.c", "settlement_program"),
      harness.settlementFixtureId("settlement"), "controller.localnet.c settlement_program");
  });
});

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { it } from "node:test";
import { cpmm, decodeRaydiumInstruction, launchLab, inspectLaunchSwap } from "../src/instruction-data.js";
import { inspectLaunchAccount } from "../src/launchlab-layout.js";

const fixture = { synthetic: true, profile: "test", owner: launchLab };

it("packed u64 values and account envelope checks", () => {
  for (const [size, tag, field, offset] of [
    [429, "f7ede3f5d7c3de46", "supply", 21],
    [371, "95089ccaa0fcb0d9", "trade_fee_rate", 27],
    [944, "a04e8000f853e6a0", "creator_fee_rate", 720],
  ] as const) {
    const bytes = Buffer.alloc(size);
    bytes.write(tag, "hex");
    bytes.writeBigUInt64LE(2n ** 64n - 1n, offset);
    const decoded = inspectLaunchAccount(fixture.owner, bytes);
    assert.equal(decoded.status, "documented");
    assert.equal(decoded.fields[field], 2n ** 64n - 1n);
    assert.equal(decoded.verification, "unverified");
    for (const invalid of [bytes.subarray(1), Buffer.concat([bytes, Buffer.alloc(1)]), Buffer.alloc(size)]) {
      assert.equal(inspectLaunchAccount(fixture.owner, invalid).status, "unsupported");
    }
    assert.equal(inspectLaunchAccount("unknown", bytes).status, "unsupported");
  }
});

it("all four documented swaps require the fee-dependent suffix at its exact positions", () => {
  for (const [action, tag] of [
    ["buy_exact_in", "faea0d7bd59c13ec"], ["sell_exact_in", "9527de9bd37c981a"],
    ["buy_exact_out", "18d3742869039938"], ["sell_exact_out", "5fc8472208090ba6"],
  ]) {
    for (const fee of [0n, 123n]) {
      const bytes = Buffer.alloc(32);
      bytes.write(tag, "hex");
      bytes.writeBigUInt64LE(2n ** 62n, 8);
      bytes.writeBigUInt64LE(17n, 16);
      bytes.writeBigUInt64LE(fee, 24);
      const indices = Array.from({ length: fee ? 19 : 18 }, (_, i) => 70 - i);
      const trade = inspectLaunchSwap(fixture.owner, bytes, indices);
      assert.equal(trade.status, "documented");
      assert.equal(trade.action, action);
      assert.equal(trade.verification, "unverified");
      assert.deepEqual(trade.amounts, action.endsWith("_in")
        ? { amountIn: 2n ** 62n, minimumAmountOut: 17n } : { amountOut: 2n ** 62n, maximumAmountIn: 17n });
      assert.deepEqual(trade.accounts.slice(15).map(a => a.role), [
        ...(fee ? ["share_fee_receiver"] : []), "system_program", "platform_fee_vault", "creator_fee_vault",
      ]);
      assert.deepEqual(trade.accounts.map(a => a.accountIndex), indices);
      for (const bad of [indices.slice(1), [...indices, 1], [...indices.slice(1), 256]]) {
        assert.equal(inspectLaunchSwap(fixture.owner, bytes, bad).status, "unsupported");
      }
    }
  }
});

// RECORDED finalized devnet bytes from after the program deployed at slot 535460444, with the reviewed layout.
// The review is docs/frontier/devnet-launchlab-layout-review.md. Nothing here reads a network.
type FieldType = string | { array: [string, number] } | { defined: { name: string } };
interface Review {
  deployment: { programId: string };
  layout: { types: { name: string; type: { kind: string; fields?: { name: string; type: FieldType }[] } }[]; accounts: { name: string; discriminator: number[] }[] };
  recordedInstructions: { name: string; dataHex: string; accounts: { role: string; signer: boolean; writable: boolean }[] }[];
  recordedAccounts: { id: string; owner: string; dataHex: string }[];
}
const review = JSON.parse(readFileSync(join(process.cwd(),
  "packages/venues/test/fixtures/launchlab-devnet-layout-535460444.json"), "utf8")) as Review;

/** Field names and byte sizes of one account, nested structs flattened, in the reviewed IDL's order. */
function reviewedFields(name: string, prefix = ""): [string, number][] {
  const sizes: Record<string, number> = { u8: 1, u16: 2, u64: 8, pubkey: 32 };
  const found = review.layout.types.filter(row => row.name === name);
  assert.equal(found.length, 1, name);
  // The one enum here, AmmCreatorFeeOn, has no fields: Borsh stores its tag byte only.
  if (found[0].type.kind === "enum") return [[prefix.slice(0, -1), 1]];
  return (found[0].type.fields ?? []).flatMap(({ name: field, type }): [string, number][] => {
    if (typeof type === "string") return [[prefix + field, sizes[type]]];
    if ("array" in type) return [[prefix + field, sizes[type.array[0]] * type.array[1]]];
    return reviewedFields(type.defined.name, prefix + field + ".");
  });
}

it("recorded accounts of the deployment at slot 535460444 decode at the reviewed offsets", () => {
  assert.equal(review.deployment.programId, launchLab);
  for (const [id, name, kind] of [
    ["trade_pool", "PoolState", "pool_state"], ["migrated_pool", "PoolState", "pool_state"],
    ["global_config_index_0", "GlobalConfig", "global_config"], ["global_config_index_1", "GlobalConfig", "global_config"],
    ["platform_config_zero_fee", "PlatformConfig", "platform_config"],
  ]) {
    const row = review.recordedAccounts.filter(account => account.id === id)[0];
    const bytes = Buffer.from(row.dataHex, "hex");
    const decoded = inspectLaunchAccount(row.owner, bytes);
    assert.ok(decoded.status === "documented", id);
    assert.deepEqual([decoded.kind, decoded.verification], [kind, "unverified"]);
    let offset = 8;
    const expected = reviewedFields(name);
    for (const [field, size] of expected) {
      const value: number | bigint | Uint8Array = decoded.fields[field];
      const actual: string = value instanceof Uint8Array ? Buffer.from(value).toString("hex")
        : Buffer.from(value.toString(16).padStart(size * 2, "0"), "hex").reverse().toString("hex");
      assert.equal(actual, bytes.toString("hex", offset, offset + size), id + "." + field);
      offset += size;
    }
    assert.equal(offset, bytes.length, id);
    assert.deepEqual(Object.keys(decoded.fields).sort(), expected.map(([field]) => field).sort(), id);
    // Another owner, a cut account and another type's discriminator stay unsupported.
    const foreign = Buffer.from(bytes);
    foreign.set(Uint8Array.from(review.layout.accounts.filter(account => account.name !== name)[0].discriminator), 0);
    assert.equal(inspectLaunchAccount(cpmm, bytes).status, "unsupported", id);
    assert.equal(inspectLaunchAccount(row.owner, bytes.subarray(0, -1)).status, "unsupported", id);
    assert.equal(inspectLaunchAccount(row.owner, foreign).status, "unsupported", id);
  }
});

it("recorded trades of that deployment carry the reviewed roles and flags", () => {
  for (const name of ["buy_exact_in", "sell_exact_in"]) {
    const row = review.recordedInstructions.filter(instruction => instruction.name === name)[0];
    const bytes = Buffer.from(row.dataHex, "hex");
    const indices = row.accounts.map((_, index) => index);
    const trade = inspectLaunchSwap(review.deployment.programId, bytes, indices);
    assert.ok(trade.status === "documented", name);
    assert.deepEqual([trade.action, trade.shareFeeRate], [name, 0n]);
    assert.deepEqual(trade.accounts.map(account => account.role), row.accounts.map(account => account.role), name);
    const decoded = decodeRaydiumInstruction(review.deployment.programId, bytes, indices);
    assert.ok(decoded.status === "decoded", name);
    assert.deepEqual([decoded.amountIn, decoded.minimumAmountOut], [bytes.readBigUInt64LE(8), bytes.readBigUInt64LE(16)]);
    assert.equal(decoded.remainingAccounts.length, 3);
    for (const [index, account] of decoded.fixedAccounts.entries()) {
      assert.equal(account.role, row.accounts[index].role);
      // A message can grant more than this instruction needs, never less.
      assert.ok(row.accounts[index].signer || !account.signer, account.role);
      assert.ok(row.accounts[index].writable || !account.writable, account.role);
    }
    assert.equal(inspectLaunchSwap(cpmm, bytes, indices).status, "unsupported");
    assert.equal(inspectLaunchSwap(launchLab, bytes.subarray(0, 31), indices).status, "unsupported");
    assert.equal(inspectLaunchSwap(launchLab, bytes, indices.slice(0, 17)).status, "unsupported");
  }
});

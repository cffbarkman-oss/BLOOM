import assert from "node:assert/strict";
import { it } from "node:test";
import { launchLab, inspectLaunchSwap } from "../src/instruction-data.js";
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

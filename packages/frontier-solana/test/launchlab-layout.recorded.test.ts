import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import { inspectLaunchSwap, launchLab } from "../src/instruction-data.js";

const read = (file: string) => JSON.parse(readFileSync(new URL("../../test/fixtures/recorded/devnet/" + file, import.meta.url), "utf8"));

it("signature digests bind observed zero-share layouts to their devnet transactions", () => {
  const bundle = read("launchlab-layout.recorded.json");
  assert.deepEqual([bundle.recorded, bundle.synthetic, bundle.profile, bundle.cluster, bundle.commitment,
    bundle.qualification, bundle.programId], [true, false, "devnet", "devnet", "finalized", "unqualified", launchLab]);
  const bySignature = new Map([
    ["sha256:1965ae469a0d067afd68bd5702a0f1ca2633fe497ffcf62603596abebb9ea9dd", "buy"],
    ["sha256:93b2fcfbc2b82f699882d8160dd35d869cbf19caa8eb953a5a28e76bb3053efe", "sell"],
    ["sha256:47abe2e967392ea0ed29fbcc677466b85f2abca3a3b8df9697bb5f1996aa3598", "creation"],
  ]);
  assert.equal(bundle.transactions.length, bySignature.size);
  for (const observation of bundle.transactions) {
    const direction = bySignature.get(observation.signatureSha256);
    assert.ok(direction);
    bySignature.delete(observation.signatureSha256);
    const ix = observation.instruction;
    if (direction === "creation") {
      assert.deepEqual([observation.transactionSha256, observation.transactionSlot, observation.transactionIndex, ix.outerIndex],
        ["sha256:40cad4d4fe6d3e07b77ed251c127678196526694254c12a5e4c33047dd20af04", "530307172", 26, 7]);
      assert(observation.matchedFields.pool_state.includes("vesting_schedule.cliff_period"));
      assert.deepEqual(observation.matchedFields.platform_config, []);
    } else {
      const original = read("raydium-" + direction + "-exact-in.json");
      assert.deepEqual([observation.transactionSha256, observation.transactionSlot, observation.transactionIndex],
        [original.transactionSha256, original.slot, original.transactionIndex]);
      const [previous] = original.instructions;
      assert.deepEqual(ix, { outerIndex: previous.outerIndex, dataBase64: previous.dataBase64, accountIndices: previous.accountIndices });
    }
    const trade = inspectLaunchSwap(launchLab, Buffer.from(ix.dataBase64, "base64"), ix.accountIndices);
    assert.equal(trade.status, "documented");
    assert.equal(trade.action, observation.action);
    assert.equal(trade.amounts.amountIn, BigInt(observation.amountIn));
    assert.equal(trade.amounts.minimumAmountOut, BigInt(observation.minimumAmountOut));
    assert.equal(trade.shareFeeRate, BigInt(observation.shareFeeRate));
    assert(BigInt(observation.eventAmountOut) >= BigInt(observation.minimumAmountOut));
    assert.deepEqual(trade.accounts.slice(15).map(row => row.role), observation.suffix);
    assert.deepEqual(observation.feeVaultDerivation, direction === "creation" ? ["legacy", "legacy"] : ["prefixed", "prefixed"]);
    assert(BigInt(observation.accountReadSlot) > BigInt(observation.transactionSlot));
  }
});

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { decodeRaydiumInstruction } from "../src/instruction-data.js";

test("finalized devnet exact-input captures replay fixed and unlabelled account positions", () => {
  const trades = [
    { action: "buy_exact_in", amountIn: 5000000n, minimumAmountOut: 63448605407n },
    { action: "sell_exact_in", amountIn: 133699975505n, minimumAmountOut: 9169407n },
    { action: "swap_base_input", amountIn: 8376088483n, minimumAmountOut: 597628676n },
  ];
  for (const { action, amountIn, minimumAmountOut } of trades) {
    const name = "raydium-" + action.replaceAll("_", "-") + ".json";
    const record = JSON.parse(readFileSync(new URL("../../test/fixtures/recorded/devnet/" + name, import.meta.url), "utf8"));
    assert.deepEqual([record.recorded, record.synthetic, record.cluster, record.profile, record.commitment, record.status],
      [true, false, "devnet", "devnet", "finalized", "succeeded"]);
    assert.equal(record.instructions.length, 1);
    const [ix] = record.instructions;
    const parsed = decodeRaydiumInstruction(record.programId, Buffer.from(ix.dataBase64, "base64"), ix.accountIndices);
    assert.equal(parsed.status, "decoded");
    assert.equal(parsed.action, action);
    assert.equal(ix.action, parsed.action);
    assert.deepEqual([parsed.amountIn, parsed.minimumAmountOut], [amountIn, minimumAmountOut]);
    if (parsed.action !== "swap_base_input") assert.equal(parsed.shareFeeRate, 0n);
    assert.equal(parsed.fixedAccounts.length, action === "swap_base_input" ? 13 : 15);
    assert.deepEqual(parsed.remainingAccounts, ix.remainingAccounts);
    assert.deepEqual(parsed.remainingAccounts.map(row => row.position), action === "swap_base_input" ? [] : [15, 16, 17]);
    assert.deepEqual([...parsed.fixedAccounts, ...parsed.remainingAccounts].map(row => row.accountIndex), ix.accountIndices);
  }
});

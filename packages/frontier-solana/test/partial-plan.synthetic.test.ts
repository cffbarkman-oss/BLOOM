import assert from "node:assert/strict";
import test from "node:test";
import { compileMessage } from "@bark/txbuilder";
import { planLaunchLabTrade, planCpmmBaseInputSwap, decodeRaydiumInstruction, launchLab } from "../src/instruction-data.js";

const fixture = { synthetic: true, profile: "test",
  launch: { payer: 31, authority: 4, global_config: 3, platform_config: 5, pool_state: 6, user_base_token: 7,
    user_quote_token: 8, base_vault: 9, quote_vault: 10, base_token_mint: 11, quote_token_mint: 12,
    base_token_program: 13, quote_token_program: 13, event_authority: 15, program: 16 },
  cpmm: { payer: 31, authority: 4, amm_config: 3, pool_state: 5, input_token_account: 6, output_token_account: 7,
    input_vault: 8, output_vault: 9, input_token_program: 10, output_token_program: 10, input_token_mint: 12,
    output_token_mint: 13, observation_state: 14 },
};
const args = { amountIn: 1n << 61n, minimumAmountOut: 1n, shareFeeRate: 0n };

test("fixed plans preserve release order, repeated indices and refuse message compilation", () => {
  for (const action of ["buy_exact_in", "sell_exact_in", "swap_base_input"] as const) {
    const swap = action === "swap_base_input";
    const plan = swap ? planCpmmBaseInputSwap(fixture.cpmm, args) : planLaunchLabTrade(action, fixture.launch, args);
    assert.equal(plan.state, "unqualified-partial");
    assert.equal(plan.action, action);
    assert.deepEqual(plan.args, swap ? { amountIn: args.amountIn, minimumAmountOut: 1n } : args);
    assert.deepEqual(plan.missing, swap ? ["g7-binding"] : ["incomplete-account-list", "g7-binding"]);
    assert.deepEqual(plan.fixedAccounts.map(row => [row.role, row.accountIndex]), Object.entries(swap ? fixture.cpmm : fixture.launch));
    assert.deepEqual(plan.fixedAccounts.filter(row => row.signer).map(row => row.position), [0]);
    assert.deepEqual(plan.fixedAccounts.filter(row => row.writable).map(row => row.position),
      swap ? [3, 4, 5, 6, 7, 12] : [0, 4, 5, 6, 7, 8]);
    // @ts-expect-error A partial description cannot enter the transaction compiler.
    assert.throws(() => compileMessage([plan], launchLab, new Uint8Array(32)), TypeError);
  }
});

test("incomplete account lists, invalid indices and out-of-range arguments fail closed", () => {
  for (const value of [-1, 256, 1.5, NaN]) {
    assert.throws(() => planLaunchLabTrade("buy_exact_in", { ...fixture.launch, program: value }, args), RangeError);
  }
  for (const value of [-1n, 1n << 64n]) {
    assert.throws(() => planCpmmBaseInputSwap(fixture.cpmm, { ...args, amountIn: value }), RangeError);
  }
  const bytes = Buffer.alloc(32);
  bytes.write("faea0d7bd59c13ec", 0, "hex");
  for (const indices of [Array(14).fill(0), [...Array(15).fill(0), 256]]) {
    assert.deepEqual(decodeRaydiumInstruction(launchLab, bytes, indices), { status: "unsupported" });
  }
});

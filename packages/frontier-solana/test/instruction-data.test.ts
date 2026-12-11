import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { decodeRaydiumArguments } from "../src/instruction-data.js";

const fixture: { synthetic: boolean; cases: {
  program: string; data: number[]; action: string; amountIn: string; minimumAmountOut: string; shareFeeRate?: string;
}[] } = JSON.parse(readFileSync(new URL("../../test/fixtures/trade-data.synthetic.json", import.meta.url), "utf8"));

test("synthetic devnet instruction arguments preserve exact unsigned base units", () => {
  assert.equal(fixture.synthetic, true);
  for (const row of fixture.cases) {
    const bytes = Uint8Array.from([0, ...row.data]).subarray(1);
    assert.deepEqual(decodeRaydiumArguments(row.program, bytes), {
      status: "decoded", qualification: "unqualified", action: row.action,
      amountIn: BigInt(row.amountIn), minimumAmountOut: BigInt(row.minimumAmountOut),
      ...(row.shareFeeRate === undefined ? {} : { shareFeeRate: BigInt(row.shareFeeRate) }),
    });
  }
});

test("incomplete arguments, unexpected tails, changed tags and wrong programs are unsupported", () => {
  for (const row of fixture.cases) {
    const data = Uint8Array.from(row.data);
    for (let length = 0; length < data.length; length++) {
      assert.deepEqual(decodeRaydiumArguments(row.program, data.subarray(0, length)), { status: "unsupported" });
    }
    const other = fixture.cases.find(entry => entry.program !== row.program)!;
    assert.deepEqual(decodeRaydiumArguments(other.program, data), { status: "unsupported" });
    assert.deepEqual(decodeRaydiumArguments(row.program, Uint8Array.from([...data, 0])), { status: "unsupported" });
    data[0] ^= 1;
    assert.deepEqual(decodeRaydiumArguments(row.program, data), { status: "unsupported" });
  }
});

test("the public planner fails closed pending Q01 and G7", () => {
  for (const flag of ["BARK_FRONTIER_F06", "BARK_FRONTIER_F06_RAYDIUM"]) {
    const probe = spawnSync(process.execPath, ["--input-type=module", "-e", `
      import assert from "node:assert/strict";
      import { OwnerDecisionPending } from "@bark/frontier-gates/decisions";
      await assert.rejects(import("@bark/frontier-solana"), OwnerDecisionPending);
    `], { env: { BARK_FRONTIER_PROFILE: "devnet", [flag]: "devnet" }, timeout: 5000 });
    assert.equal(probe.status, 0, probe.stderr?.toString());
  }
});

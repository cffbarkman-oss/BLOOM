import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

test("AUD-010/130: discovery watchlist only ranks measured scoped pairs", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "bark-synthetic-watchlist-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const output = join(dir, "watchlist.synthetic.txt");
  const mock = `
    globalThis.fetch = async input => {
      const url = new URL(input);
      if (url.hostname !== "api.dexscreener.com") throw new Error("no live network");
      if (url.pathname === "/token-profiles/latest/v1") return Response.json(
        ["valid", "wrong-chain", "empty", "missing"].map(tokenAddress => ({ synthetic: true, chainId: "solana", tokenAddress }))
      );
      const mint = url.pathname.split("/").at(-1);
      if (mint === "empty") return Response.json({ pairs: [] });
      if (mint === "missing") return Response.json({ pairs: null });
      return Response.json({ pairs: [{
        synthetic: true, chainId: mint === "wrong-chain" ? "ethereum" : "solana", dexId: "sample",
        pairAddress: "p", baseToken: { address: mint }, quoteToken: { address: "Q" },
        liquidity: { usd: 10000 }, volume: { h24: 30000 }
      }] });
    };
    globalThis.setTimeout = callback => queueMicrotask(callback);
  `;
  const result = spawnSync(process.execPath, [
    "--import", "data:text/javascript;base64," + Buffer.from(mock).toString("base64"),
    "scripts/watchlist.mjs", "--out", output,
  ], { encoding: "utf8", timeout: 10_000, env: {} });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(output, "utf8"), "valid\n");
  assert.match(result.stderr, /skipping wrong-chain: .*mismatch/);
  assert.match(result.stderr, /skipping missing: .*malformed-response/);
});

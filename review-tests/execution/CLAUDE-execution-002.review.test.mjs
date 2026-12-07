// CLAUDE-execution-002: scripts/validator-send.mjs signs and sends to any --url without
// establishing which cluster it is. The "cluster" here is a loopback fake that reports the
// mainnet genesis hash. The payer is random throwaway bytes in a temp directory; no network
// beyond 127.0.0.1, no real key and no funds are involved.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const MAINNET_GENESIS = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
const root = fileURLToPath(new URL("../../", import.meta.url));

test("CLAUDE-execution-002: the write path refuses to send to a mainnet-identified RPC", async (t) => {
  const methods = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", () => {
      const { method } = JSON.parse(body);
      methods.push(method);
      const results = {
        getGenesisHash: MAINNET_GENESIS,
        getLatestBlockhash: { value: { blockhash: "11111111111111111111111111111112" } },
        sendTransaction: "SYNTHETIC-signature",
        // Report a failure so the script stops right after the send.
        getSignatureStatuses: { value: [{ confirmationStatus: "confirmed", err: "SYNTHETIC" }] },
      };
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ jsonrpc: "2.0", id: 1, result: results[method] ?? null }));
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const dir = mkdtempSync(join(tmpdir(), "bark-review-"));
  t.after(() => { server.closeAllConnections(); server.close(); rmSync(dir, { recursive: true, force: true }); });
  const payer = join(dir, "throwaway.synthetic.json");
  writeFileSync(payer, JSON.stringify([...randomBytes(32)]));

  const child = spawn(process.execPath, [
    "scripts/validator-send.mjs", "--url", "http://127.0.0.1:" + server.address().port, "--payer", payer,
  ], { cwd: root, stdio: "ignore", timeout: 30_000 });
  await once(child, "exit");

  assert.ok(methods.length > 0, "the script never contacted the fake RPC");
  assert.equal(methods.filter((m) => m === "sendTransaction").length, 0,
    "a signed transaction was sent to a mainnet-identified RPC; calls: " + methods.join(","));
});

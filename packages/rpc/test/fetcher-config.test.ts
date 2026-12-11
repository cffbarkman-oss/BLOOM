import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

const script = new URL("../../../../scripts/fetcher-rpc.mjs", import.meta.url).href;
const offlineImport = `
  globalThis.fetch = () => { throw new Error("unexpected network request"); };
  const fetcher = await import(process.argv[1]);
  if (typeof fetcher.fetchBatch !== "function" || typeof fetcher.decode !== "function") {
    throw new Error("incomplete fetcher interface");
  }
`;

function loadFetcher(url: string | undefined, address: string | undefined) {
  // A fresh process isolates the module import cache and never uses caller-supplied configuration.
  const env: NodeJS.ProcessEnv = {};
  if (url !== undefined) env.BARK_RPC_URL = url;
  if (address !== undefined) env.BARK_ADDRESS = address;
  const result = spawnSync(process.execPath, ["--input-type=module", "--eval", offlineImport, script], {
    env, encoding: "utf8", timeout: 10_000,
  });
  if (result.error) throw result.error;
  assert.equal(result.signal, null);
  return result;
}

test("RPC fetcher import requires both URL and address to be nonempty", () => {
  const url = "http://localhost:8899";
  const address = "11111111111111111111111111111111";
  for (const [endpoint, account] of [
    [undefined, undefined], ["", ""], [undefined, address], ["", address],
    [url, undefined], [url, ""],
  ]) {
    const result = loadFetcher(endpoint, account);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /set BARK_RPC_URL and BARK_ADDRESS to use the rpc fetcher/);
  }
  const configured = loadFetcher(url, address);
  assert.equal(configured.status, 0, configured.stderr);
});

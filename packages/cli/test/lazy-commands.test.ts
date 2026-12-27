import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

// main.ts loads a command's module only when that command runs, so a broken module no longer stops every
// start. This test loads each one, so it cannot ship broken either.
const main = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");
const lazy = [...main.matchAll(/\(await import\("(\.\/commands\/[a-z-]+\.js)"\)\)\.(command[A-Za-z]+)\(/g)]
  .map((match) => ({ file: match[1]!, name: match[2]! }));

test("every lazily loaded command module loads and exports its command", async () => {
  for (const { file, name } of lazy) {
    const module = await import(new URL("../src/" + file.slice(2), import.meta.url).href) as Record<string, unknown>;
    assert.equal(typeof module[name], "function", file + " exports " + name);
  }
});

test("main.ts covers every command module and loads none of them at start", () => {
  const helpers = ["fill-input.js", "shared.js"];
  const modules = readdirSync(new URL("../src/commands/", import.meta.url))
    .filter((file) => file.endsWith(".js") && !helpers.includes(file)).map((file) => "./commands/" + file);
  assert.deepEqual(lazy.map(({ file }) => file).sort(), modules.sort());
  assert.deepEqual(
    [...main.matchAll(/^import\s+(?:.*\s+from\s+)?"(\.\/commands\/[^"]+)";$/gm)].map((match) => match[1]),
    ["./commands/shared.js"],
  );
});

test("alerts from snapshots argv before lazy import so mutating process.argv cannot swap --rpc", async () => {
  const { commandAlerts } = await import("../src/commands/alerts.js");
  const prevArgv = process.argv;
  const prevFetch = globalThis.fetch;
  const prevExit = process.exit;
  const seenUrls: string[] = [];
  const mint = "11111111111111111111111111111111";
  const approvedRpc = "http://127.0.0.1:18899";
  const foreignRpc = "https://unapproved-mainnet.example.com";
  const snapshot = ["node", "cli", "alerts", "from", mint, "--rpc", approvedRpc, "--holders", "1"];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    seenUrls.push(String(input));
    throw new Error("stop-after-url-capture");
  }) as typeof fetch;
  process.exit = ((code?: number) => {
    throw new Error("exit:" + String(code ?? 0));
  }) as typeof process.exit;
  try {
    // Mutate process.argv to a foreign RPC before commandAlerts runs with the validated snapshot.
    process.argv = ["node", "cli", "alerts", "from", mint, "--rpc", foreignRpc, "--holders", "1"];
    await assert.rejects(
      () => commandAlerts(
        { command: "alerts", target: "from", extra: [], json: true, rpcUrl: "", taker: "", seconds: 10, watchSeconds: 0, outPath: "" },
        snapshot,
      ),
      /exit:1/,
    );
    assert.ok(seenUrls.length > 0, "fetch should have been called on the approved RPC");
    assert.ok(seenUrls.every((u) => u === approvedRpc), "unexpected RPC URL: " + seenUrls.join(", "));
  } finally {
    process.argv = prevArgv;
    globalThis.fetch = prevFetch;
    process.exit = prevExit;
  }
});

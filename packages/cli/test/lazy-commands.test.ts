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
  assert.deepEqual([...main.matchAll(/^import .* from "(\.\/commands\/[^"]+)";$/gm)].map((match) => match[1]), ["./commands/shared.js"]);
});

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { invokeCli, spawnCli } from "./cli-invoke.js";

const source = (name: string) => readFileSync(new URL("../src/" + name, import.meta.url), "utf8");
const sorted = (names: Iterable<string>) => [...new Set(names)].sort();

test("help lists exactly the commands the CLI dispatches", async () => {
  const help = await invokeCli(["--help"]);
  assert.equal(help.status, 0);
  const listed = [...help.stdout.matchAll(/^ {2}bark-recon ([a-z0-9-]+)/gm)].map((match) => match[1]!);
  const dispatched = [...source("main.js").matchAll(/args\.command === "([a-z0-9-]+)"/g),
    ...source("entry.js").matchAll(/\bcommand === "([a-z0-9-]+)"/g)]
    .map((match) => match[1]!).filter((name) => name !== "help" && !name.startsWith("-"));
  assert.ok(dispatched.length > 30);
  assert.deepEqual(sorted(listed), sorted(dispatched));
});

test("every way to ask for help prints the same text, and extra words drop the isolated sections", async () => {
  const help = await invokeCli(["--help"]);
  for (const argv of [[], ["-h"], ["help"]]) assert.deepEqual(await invokeCli(argv), help);
  const legacy = help.stdout.slice(0, help.stdout.indexOf("\nProject indexing"));
  assert.match(legacy, /^bark-recon - inspect[^]*2 usage error\n$/);
  assert.deepEqual(await invokeCli(["help", "curve"]), { ...help, stdout: legacy });
  assert.deepEqual(await invokeCli(["--json"]), { ...help, stdout: legacy });
  // A command without its target, known or not, prints the usage and exits 2.
  for (const argv of [["curve"], ["synthetic-unknown"]]) {
    assert.deepEqual(await invokeCli(argv), { ...help, status: 2, stdout: legacy });
  }
  const direct = spawnSync(process.execPath, [fileURLToPath(new URL("../src/main.js", import.meta.url)), "--help"], { encoding: "utf8" });
  assert.deepEqual([direct.status, direct.stdout, direct.stderr], [0, legacy, ""]);
});

test("an unknown flag is refused before any command runs", async () => {
  for (const argv of [["--version"], ["curve", "--help"], ["curve", "synthetic", "--bogus", "--version"]]) {
    const result = await invokeCli(argv);
    assert.equal(result.status, 2);
    assert.equal(result.stdout, "");
    const flags = argv.filter((word) => word.startsWith("--")).join(", ");
    assert.ok(result.stderr.startsWith("unknown flag(s): " + flags + "\nknown flags: --account "));
  }
});

// The point of legacy-args.ts and read-usage.ts: fixed text must not load the commands behind it.
test("help and usage errors do not load the command modules", () => {
  const hook = "data:text/javascript," + encodeURIComponent(
    'import { registerHooks } from "node:module"; import { writeSync } from "node:fs";' +
    'registerHooks({ load(url, context, next) { if (url.startsWith("file:")) writeSync(2, "loaded " + url + "\\n"); return next(url, context); } });');
  for (const argv of [[], ["--help"], ["--version"], ["curve"], ["synthetic-unknown"], ["curve", "--help"],
    ["project", "--help"], ["project", "synthetic-unknown"], ["frontier", "-h"],
    ["project-index", "--help"], ["project-status"], ["replay", "--help"], ["backup", "--help"], ["doctor", "--help"]]) {
    const { stderr } = spawnCli(argv, { execArgv: ["--import", hook] });
    const loaded = [...stderr.matchAll(/^loaded (.*)$/gm)].map((match) => match[1]!);
    assert.ok(loaded.some((url) => url.endsWith("/entry.js")), "the hook reports loaded files");
    assert.deepEqual(loaded.filter((url) => /\/(?:harness|projection|venues|runner|server)\/dist\/|\/cli\/dist\/src\/main\.js$/.test(url)), [], argv.join(" "));
    assert.ok(loaded.length < 40, argv.join(" ") + " loaded " + loaded.length + " files");
  }
});

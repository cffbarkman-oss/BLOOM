import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test, type TestContext } from "node:test";

const serve = fileURLToPath(new URL("../../../../scripts/serve.mjs", import.meta.url));

function assertUnsupported(t: TestContext, args: string[]): void {
  const parent = mkdtempSync(join(tmpdir(), "bark-serve-unsupported-"));
  t.after(() => rmSync(parent, { recursive: true, force: true }));
  const data = join(parent, "data");
  // Invoke the real launcher, but forbid random credential generation even if the
  // startup guard regresses. It must reject before opening the store or listening.
  const bootstrap = `
    import crypto from "node:crypto";
    import { syncBuiltinESMExports } from "node:module";
    import { pathToFileURL } from "node:url";
    crypto.randomBytes = () => { throw new Error("unexpected credential issuance"); };
    syncBuiltinESMExports();
    await import(pathToFileURL(process.argv[1]).href);
  `;
  const result = spawnSync(process.execPath, [
    "--input-type=module", "-e", bootstrap, serve, "--data", data, ...args,
  ], { encoding: "utf8", timeout: 10_000, env: {} });
  assert.ifError(result.error);
  assert.equal(result.signal, null);
  assert.equal(result.status, 2, result.stderr);
  assert.match(result.stderr, /venue snapshots unsupported.*page registrations/);
  assert.equal(result.stdout, "");
  assert.equal(existsSync(data), false, "unsupported flags must fail before creating the data directory");
}

test("AUD-185 serve rejects unrenderable venue snapshots before startup", t => {
  assertUnsupported(t, ["--venues", "synthetic-mint=venues.synthetic.json"]);
});

test("AUD-185 serve also rejects venue freshness configuration before startup", t => {
  assertUnsupported(t, ["--venues-max-age", "3600"]);
});

import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { resolve } from "node:path";

const entry = resolve("scripts/retention-purge.synthetic.mjs");
function invoke(args: readonly string[], profile: string | null = "test") {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  if (profile === null) delete env.BARK_FRONTIER_PROFILE;
  else env.BARK_FRONTIER_PROFILE = profile;
  return spawnSync(process.execPath, [entry, ...args], { encoding: "utf8", env });
}

test("retention CLI reports count-only dry-run and apply on its fixed synthetic fixture", () => {
  for (const mode of ["dry-run", "apply"]) {
    const result = invoke(["--" + mode]);
    assert.equal(result.status, 0, result.stderr);
    const report = JSON.parse(result.stdout);
    assert.equal(report.synthetic, true);
    assert.equal(report.mode, mode);
    const store = report.stores.find((row: {store: string}) => row.store === "social-domain");
    assert.equal(store.examined, 3);
    assert.equal(store.eligible, 1);
    assert.equal(store.purged, mode === "apply" ? 1 : 0);
    assert.equal(report.cascade.exportBundles, 1);
    assert.doesNotMatch(result.stdout, /fictional-|old-content|fresh-content|held-content/);
  }
});

test("retention CLI refuses unknown or combined options and non-test profiles", () => {
  for (const args of [[], ["--apply", "--dry-run"], ["--apply", "some-path"], ["--purge"]]) {
    const result = invoke(args);
    assert.notEqual(result.status, 0);
    assert.equal(result.stdout, "");
  }
  for (const profile of ["production", "devnet", "localnet", "", "unset"]) {
    const result = invoke(["--apply"], profile === "unset" ? null : profile);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Q05/);
    assert.equal(result.stdout, "");
  }
});

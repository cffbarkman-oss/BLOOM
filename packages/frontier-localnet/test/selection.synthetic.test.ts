import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { candidates, select, ToolchainUnavailable } from "../src/selection.js";
import { checkProgramArgs } from "../src/harness.localnet.js";

test("an explicit validator is the only candidate; otherwise cache and PATH are probed once each", async t => {
  const dir = mkdtempSync(join(tmpdir(),"bark-selection-"));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const bin = "solana-test-validator";
  const cache = join(dir,"cache");
  const cached = join(cache,"2.3.13/solana-release/bin");
  mkdirSync(cached,{recursive:true});
  const paths = [join(dir,"explicit"),join(cached,bin),join(dir,bin)];
  for (const file of paths) writeFileSync(file,"",{mode:0o700});
  const fallback = paths.slice(1);
  assert.deepEqual(candidates(undefined,cache,dir+":"+cached+":"+dir), fallback);
  const calls: string[] = [];
  const fakeSpawn = async (path: string) => {
    calls.push(path);
    if (path === paths[1]) throw new ToolchainUnavailable(["io_uring denied"]);
    return path;
  };
  assert.equal(await select(fallback,fakeSpawn),paths[2]);
  assert.deepEqual(calls, fallback);
  await assert.rejects(select(fallback,async () => { throw new ToolchainUnavailable(["seccomp"]); }),
    e => e instanceof ToolchainUnavailable && e.reasons.length === 2);
  await assert.rejects(select(fallback,async () => { throw Error("identity mismatch"); }), /identity mismatch/);
  // CLAUDE-programs-009: a named validator never falls back to the cache or PATH, whether it
  // works, fails to start, is not executable or does not exist.
  assert.deepEqual(candidates(paths[0],cache,dir+":"+cached), [paths[0]]);
  calls.length = 0;
  await assert.rejects(select(candidates(paths[0],cache,dir+":"+cached),fakeSpawnFailing(calls)),
    e => e instanceof ToolchainUnavailable && e.kind === "blocked" && e.reasons.length === 1 && e.reasons[0] === paths[0]+": seccomp");
  assert.deepEqual(calls, [paths[0]]);
  const plain = join(dir,"not-executable");
  writeFileSync(plain,"",{mode:0o600});
  assert.deepEqual(candidates(plain,cache,dir+":"+cached), [plain]);
  assert.deepEqual(candidates(join(dir,"absent"),cache,dir+":"+cached), [join(dir,"absent")]);
  // A bare name is looked up on PATH, first executable match only.
  const later = join(cached,"explicit");
  writeFileSync(later,"",{mode:0o700});
  assert.deepEqual(candidates("explicit",cache,cached+":"+dir), [later]);
  assert.deepEqual(candidates("explicit",cache,dir+":"+cached), [paths[0]]);
  assert.deepEqual(candidates("absent",cache,dir+":"+cached), [join(dir,"absent")]);
  assert.deepEqual(candidates("absent",cache,""), ["absent"]);
});
function fakeSpawnFailing(calls: string[]) {
  return async (path: string): Promise<string> => {
    calls.push(path);
    throw new ToolchainUnavailable(["seccomp"]);
  };
}

test("both program loader flags require a canonical controller build output", () => {
  for (const flag of ["--bpf-program","--upgradeable-program"]) {
    assert.throws(() => checkProgramArgs([flag,"address",import.meta.filename],import.meta.filename));
    assert.throws(() => checkProgramArgs([flag,"address","/tmp/third-party.so"]));
  }
});

test("localnet profile requires its captured genesis and denies public genesis hashes", () => {
  const code = `
    import assert from "node:assert/strict";
    import { requireCluster, ClusterNotAllowed } from "@bark/frontier-gates/cluster";
    const pin = "11111111111111111111111111111111";
    const verify = (hash, local) => requireCluster({getGenesisHash:async()=>hash},"localnet",local);
    await verify(pin,pin);
    for(const hash of ["EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG","5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d"]) {
      await assert.rejects(verify(hash,pin),ClusterNotAllowed);
      await assert.rejects(verify(hash,hash),ClusterNotAllowed);
    }
    await assert.rejects(import("@bark/frontier-localnet/test"),{name:"OwnerDecisionPending"});
  `;
  const child = spawnSync(process.execPath, ["--input-type=module","-e",code],
    {env:{BARK_FRONTIER_PROFILE:"localnet"},encoding:"utf8"});
  assert.equal(child.status,0,child.stderr);
});

import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { candidates, select, ToolchainUnavailable } from "../src/selection.js";
import { checkProgramArgs } from "../src/harness.localnet.js";

test("explicit, cache and PATH selection probes each executable once", async t => {
  const dir = mkdtempSync(join(tmpdir(),"bark-selection-"));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const bin = "solana-test-validator";
  const cache = join(dir,"cache");
  const cached = join(cache,"2.3.13/solana-release/bin");
  mkdirSync(cached,{recursive:true});
  const paths = [join(dir,"explicit"),join(cached,bin),join(dir,bin)];
  for (const file of paths) writeFileSync(file,"",{mode:0o700});
  assert.deepEqual(candidates(paths[0],cache,dir+":"+cached), paths);
  const calls: string[] = [];
  const fakeSpawn = async (path: string) => {
    calls.push(path);
    if (path === paths[0]) throw new ToolchainUnavailable(["io_uring denied"]);
    return path;
  };
  assert.equal(await select(paths,fakeSpawn),paths[1]);
  assert.deepEqual(calls, paths.slice(0,2));
  await assert.rejects(select(paths,async () => { throw new ToolchainUnavailable(["seccomp"]); }),
    e => e instanceof ToolchainUnavailable && e.reasons.length === 3);
  await assert.rejects(select(paths,async () => { throw Error("identity mismatch"); }), /identity mismatch/);
});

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

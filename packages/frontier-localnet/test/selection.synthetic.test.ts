import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmodSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { approvedValidators, candidates, select, ToolchainUnavailable, ValidatorNotApproved } from "../src/selection.js";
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
  // The fakes are empty files; this test approves that digest to check the order alone.
  const empty = [sha256("")];
  assert.deepEqual(candidates(undefined,cache,dir+":"+cached+":"+dir), fallback);
  const calls: string[] = [];
  const fakeSpawn = async (path: string) => {
    calls.push(path);
    if (path === paths[1]) throw new ToolchainUnavailable(["io_uring denied"]);
    return path;
  };
  assert.equal(await select(fallback,fakeSpawn,empty),paths[2]);
  assert.deepEqual(calls, fallback);
  await assert.rejects(select(fallback,async () => { throw new ToolchainUnavailable(["seccomp"]); },empty),
    e => e instanceof ToolchainUnavailable && e.reasons.length === 2);
  await assert.rejects(select(fallback,async () => { throw Error("identity mismatch"); },empty), /identity mismatch/);
  // CLAUDE-programs-009: a named validator never falls back to the cache or PATH, whether it
  // works, fails to start, is not executable or does not exist.
  assert.deepEqual(candidates(paths[0],cache,dir+":"+cached), [paths[0]]);
  calls.length = 0;
  await assert.rejects(select(candidates(paths[0],cache,dir+":"+cached),fakeSpawnFailing(calls),empty),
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
function sha256(text: string) {
  return createHash("sha256").update(text).digest("hex");
}
function fakeSpawnFailing(calls: string[]) {
  return async (path: string): Promise<string> => {
    calls.push(path);
    throw new ToolchainUnavailable(["seccomp"]);
  };
}

// CLAUDE-programs-009: only the approved validator binary is ever run. The synthetic fakes cannot
// hash to the real Agave 2.3.13 pin, so the accepted case approves a fake's digest next to it.
test("only an approved validator digest starts; any other is refused before its probe runs", async t => {
  // The pin is the binary every recorded localnet evidence file names.
  assert.equal(approvedValidators.length, 1);
  for (const file of ["F7-DEPLOYMENT", "F7-A64-DEPLOYMENT", "F10-SETTLEMENT"]) {
    const evidence = JSON.parse(readFileSync(new URL("../../../../docs/frontier/" + file + ".localnet.json", import.meta.url), "utf8"));
    assert.equal(evidence.validatorSha256, approvedValidators[0], file);
    assert.match(evidence.validatorVersion, /^solana-test-validator 2\.3\.13 \(src:5466f459;/, file);
  }
  assert.ok(Object.isFrozen(approvedValidators));
  const dir = mkdtempSync(join(tmpdir(),"bark-selection-"));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const good = join(dir,"good"), other = join(dir,"other");
  writeFileSync(good,"approved build",{mode:0o700});
  writeFileSync(other,"other build",{mode:0o700});
  const calls: string[] = [];
  const probe = async (binary: string) => { calls.push(binary); return binary; };
  const refusal = (binary: string, text: string) => binary + ": SHA-256 " + sha256(text) + " is not an approved validator";
  // The default list holds the pin alone: a named binary with any other digest is refused, typed,
  // as a missing toolchain (exit 2), and nothing runs it.
  for (const paths of [[other], candidates(other, join(dir,"cache"), dir)]) {
    await assert.rejects(select(paths, probe), e => e instanceof ValidatorNotApproved && e instanceof ToolchainUnavailable &&
      e.name === "ValidatorNotApproved" && e.kind === "missing" && e.reasons.length === 1 && e.reasons[0] === refusal(other, "other build"));
  }
  await assert.rejects(select([good, other], probe), e => e instanceof ValidatorNotApproved && e.reasons.length === 2);
  assert.equal(calls.length, 0);
  // An approved digest is accepted and probed.
  const approved = [...approvedValidators, sha256("approved build")];
  assert.equal(await select([good], probe, approved), good);
  assert.deepEqual(calls, [good]);
  // Among found candidates, an unapproved one is skipped and the approved one runs.
  calls.length = 0;
  assert.equal(await select([other, good], probe, approved), good);
  assert.deepEqual(calls, [good]);
  // An approved binary that is blocked here stays a blocked toolchain, with every reason kept.
  calls.length = 0;
  await assert.rejects(select([other, good], async binary => { calls.push(binary); throw new ToolchainUnavailable(["seccomp"]); }, approved),
    e => e instanceof ToolchainUnavailable && !(e instanceof ValidatorNotApproved) && e.kind === "blocked" &&
      e.reasons.length === 2 && e.reasons[0] === refusal(other, "other build") && e.reasons[1] === good + ": seccomp");
  assert.deepEqual(calls, [good]);
  // A candidate that cannot be read cannot be checked, so it never runs. Execute-only fails to read
  // unless the tests run as root, which reads it and then refuses its digest.
  calls.length = 0;
  await assert.rejects(select([join(dir,"absent")], probe, approved), e => e instanceof ToolchainUnavailable &&
    !(e instanceof ValidatorNotApproved) && e.kind === "missing" && e.reasons[0] === join(dir,"absent") + ": cannot be read (ENOENT)");
  chmodSync(other, 0o100);
  await assert.rejects(select([other], probe, approved), e => e instanceof ToolchainUnavailable && e.kind === "missing");
  assert.equal(calls.length, 0);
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

import test from "node:test";
import assert from "node:assert/strict";
import { createPublicKey, verify } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, rmSync, symlinkSync, linkSync, readdirSync, mkdirSync, cpSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { encodeBase58, decodeBase58 } from "@bark/solana";
import { parseProfile, profile as loadedProfile } from "../src/profile.js";
import { flagEnabled } from "../src/flags.js";
import { requireAssumption, requireDecision, OwnerDecisionPending } from "../src/decisions.js";
import { requireCluster, ClusterNotAllowed } from "../src/cluster.js";
import { generateTestSigner, loadDevnetSigner } from "../src/keys.js";

// Empty child environment except for explicit test inputs. No inherited signer configuration.
function child(script: string, settings: NodeJS.ProcessEnv = {}) {
  return spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    env: { PATH: "/usr/bin:/bin", ...settings }, encoding: "utf8", timeout: 5000,
  });
}
const moduleName = "@bark/frontier-gates";
test("profile allow-list and deterministic Unicode mutation property", async t => {
  // CLAUDE-wallet-authority-001: an unset variable is refused, never read as `test`.
  assert.throws(() => parseProfile(undefined), OwnerDecisionPending);
  assert.throws(() => parseProfile(undefined, false), OwnerDecisionPending);
  assert.equal(parseProfile(undefined, true), "test");
  const valid = ["test","devnet","localnet"];
  for (const p of valid) for (const worker of [false, true]) assert.equal(parseProfile(p, worker), p);
  // Only the exact boolean from the worker check stands in for an explicit `test`.
  for (const worker of ["child-v8", 1, {}] as unknown as boolean[]) assert.throws(() => parseProfile(undefined, worker));
  for (const worker of [false, true]) assert.throws(() => parseProfile("unset", worker));
  let seed = 0xa501;
  function draw() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed;
  }
  for (let i = 0; i < 10000; i++) {
    const sample = Array.from({ length: draw() % 64 }, () => String.fromCharCode(draw() >>> 16)).join("");
    if (valid.includes(sample)) assert.equal(parseProfile(sample), sample);
    else assert.throws(() => parseProfile(sample));
    const base = valid[seed % 3];
    const pos = (seed >>> 12) % (base.length + 1);
    const value = base.slice(0,pos) + String.fromCharCode(seed >>> 16) + base.slice(pos);
    assert.throws(() => parseProfile(value));
  }
  for (const bad of [null, "", "Test", "testnet", "mainnet-beta", "production", " test"]) assert.throws(() => parseProfile(bad));
  // A subtest keeps the derived top-level test count in the docs unchanged.
  await t.test("an unset profile is test only inside a node:test worker and otherwise refuses to load", () => {
    // This file runs under node:test with the variable unset, or set to test by the caller.
    assert.equal(loadedProfile, "test");
    const read = (settings: NodeJS.ProcessEnv = {}) => child(`import {profile} from "${moduleName}/profile";
      process.stdout.write(profile)`, settings);
    for (const settings of [{}, {NODE_TEST_CONTEXT:"other"}, {NODE_TEST_CONTEXT:""}, {BARK_FRONTIER_PROFILE:"unset"},
      {NODE_TEST_CONTEXT:"child-v8", BARK_FRONTIER_PROFILE:"unset"}, {NODE_TEST_CONTEXT:"child-v8", BARK_FRONTIER_PROFILE:""}]) {
      const refused = read(settings);
      assert.deepEqual([refused.status, refused.stdout], [1, ""]);
      assert.match(refused.stderr, /OwnerDecisionPending/);
    }
    assert.equal(read({NODE_TEST_CONTEXT:"child-v8"}).stdout, "test");
    assert.equal(read({NODE_TEST_CONTEXT:"child"}).stdout, "test");
    // An explicit value wins inside a worker.
    assert.equal(read({NODE_TEST_CONTEXT:"child-v8", BARK_FRONTIER_PROFILE:"devnet"}).stdout, "devnet");
    // With no profile nothing behind the gates is reachable: cluster, keys, assumptions, flags.
    const dev = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
    const net = "4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY";
    const pin = encodeBase58(new Uint8Array(32).fill(42));
    const scripts = [
      ...[[dev,"devnet",""],[net,"testnet",""],[pin,"localnet",pin]].map(([hash, target, local]) =>
        `import {requireCluster} from "${moduleName}/cluster";
         await requireCluster({getGenesisHash:async()=>"${hash}"},"${target}","${local}" || undefined)`),
      `import {generateTestSigner} from "${moduleName}/keys"; generateTestSigner()`,
      `import {requireAssumption} from "${moduleName}/decisions"; requireAssumption("DECISION-Q01-CURVE-R")`,
      `import {flagEnabled} from "${moduleName}/flags"; flagEnabled("F01")`,
    ];
    for (const script of scripts) {
      const refused = child(script);
      assert.equal(refused.status, 1);
      assert.match(refused.stderr, /OwnerDecisionPending: Frontier profile unset/);
      assert.equal(child(script, {BARK_FRONTIER_PROFILE:"test"}).status, 0);
    }
  });
});
test("profile snapshot, flag scope and owner boundary on root imports", () => {
  assert.equal(flagEnabled("F01"),false);
  assert.throws(() => flagEnabled("F00"));
  const enabled = child(`import {flagEnabled} from "${moduleName}/flags";
    process.env.BARK_FRONTIER_PROFILE = "invalid";
    if (!flagEnabled("F06")) process.exit(1);
    await import("${moduleName}").then(()=>process.exit(2), e=>{if(e.name!=="OwnerDecisionPending") process.exit(3)});`,
    { BARK_FRONTIER_PROFILE:"devnet", BARK_FRONTIER_F06:"devnet" });
  assert.equal(enabled.status,0);
  for (const settings of [{BARK_FRONTIER_F06:"1"},{BARK_FRONTIER_F06:"devnet"},{BARK_FRONTIER_PROFILE:"mainnet"}]) {
    assert.equal(child(`await import("${moduleName}")`, settings).status,1);
  }
});
test("disabled frontier roots expose only types", () => {
  const packages = readdirSync(new URL("../../../", import.meta.url)).filter(p => p.startsWith("frontier-"));
  assert.ok(packages.includes("frontier-gates"));
  const exportsNothing = (p: string) => `if(Object.keys(await import("${"@bark/"+p}")).length) process.exit(2)`;
  for (const p of packages) {
    assert.equal(child(exportsNothing(p), {BARK_FRONTIER_PROFILE:"test"}).status,0);
    // With no profile a root refuses to load, or at most still exposes only types.
    const unset = child(exportsNothing(p));
    if (unset.status !== 0) assert.match(unset.stderr, /OwnerDecisionPending/);
  }
});
test("owner decisions deny and registered assumptions carry their scope", async t => {
  assert.throws(() => requireDecision("Q01"), OwnerDecisionPending);
  await t.test("owner answers and product directions preserve every operational fence", () => {
    const approvals = [
      ["procurement", "Q09", "D-19"], ["mainnet execution", "N6", "N6"],
      ["custody", "Q02", "Q02"], ["public release", "Q02", "Q02"],
      ["payments owner and independent approver", "Q06", "Q06"], ["approved fee sheet", "Q03", "Q03"],
      ["counsel matrix", "Q05", "Q05"], ["Meteora legal", "N2", "N2"],
    ];
    const registerPath = new URL("../../../../docs/frontier/owner/decisions.json", import.meta.url);
    const answers: {item?:number; qid?:string; id:string; retainedApprovals:string[]}[] =
      JSON.parse(readFileSync(registerPath, "utf8")).decisions;
    assert.equal(new Set(answers.map(answer => answer.id)).size, 28);
    assert.deepEqual(answers.slice(0, 26).map(answer => answer.item), Array.from({length:26}, (_, i) => i+1));
    const directions = answers.slice(18, 26).map((answer, i) => {
      assert.equal(answer.id, "D-" + (19+i));
      assert.deepEqual(answer.retainedApprovals, ["procurement", "mainnet execution", "custody", "public release"]);
      return ["product direction", answer.qid, answer.id];
    });
    const report = new URL("../../../../scripts/frontier/blocking-questions.mjs", import.meta.url);
    const generation = spawnSync(process.execPath, [fileURLToPath(report)], {encoding:"utf8"});
    assert.equal(generation.status, 0, generation.stderr);
    for (const profile of ["test", "localnet", "devnet", "production", "mainnet"]) {
      const probe = child(`import assert from "node:assert/strict";
        import { requireOwnerDecision, FrontierPendingError } from "@bark/frontier";
        for (const [site, question, id] of ${JSON.stringify([...approvals, ...directions])}) {
          assert.throws(() => requireOwnerDecision(question, site, id), FrontierPendingError);
          await assert.rejects(async () => {
            const { requireDecision } = await import("@bark/frontier-gates/decisions");
            requireDecision(id);
          }, {name: "OwnerDecisionPending"});
        }`, { BARK_FRONTIER_PROFILE: profile });
      assert.equal(probe.status, 0, probe.stderr);
    }
  });
  await t.test("an unanswered owner row stays open and its assumptions keep resolving", () => {
    // rev12-w-003, rev12-w-302, rev12-w-303: run the built reader and the report generator against
    // a scratch copy of the registers, so the reviewed files are never edited by a test.
    const repo = new URL("../../../../", import.meta.url);
    const reviewed = JSON.parse(readFileSync(new URL("docs/frontier/owner/decisions.json", repo), "utf8"));
    const open = reviewed.decisions.filter((row: {status:string}) => row.status !== "answered");
    assert.deepEqual(open.map((row: {id:string; qid:string; status:string}) => [row.id, row.qid, row.status]),
      [["D-21", "Q11", "unanswered"], ["D-25", "Q16", "unanswered"]]);
    const published = readFileSync(new URL("docs/frontier/BLOCKING-QUESTIONS.md", repo), "utf8");
    const openSection = published.slice(published.indexOf("\n## Open\n"));
    for (const [id, qid] of [["D-21", "Q11"], ["D-25", "Q16"]]) {
      assert.ok(!published.includes(". " + id + "\n"), id + " must not be published as an answer");
      assert.ok(openSection.includes(id + " (" + qid + "): unanswered."), id + " must be listed as open");
    }
    const run = (edit: (q03: Record<string, unknown>) => void) => {
      const scratch = mkdtempSync(join(tmpdir(), "bark-owner-record-"));
      try {
        for (const name of ["docs/frontier/owner", "packages/frontier-gates/dist", "scripts/frontier"]) mkdirSync(join(scratch, name), { recursive: true });
        for (const name of ["decisions.json", "assumptions.json"]) cpSync(new URL("docs/frontier/" + name, repo), join(scratch, "docs/frontier", name));
        cpSync(new URL("packages/frontier-gates/dist/src", repo), join(scratch, "packages/frontier-gates/dist/src"), { recursive: true });
        cpSync(new URL("scripts/frontier/blocking-questions.mjs", repo), join(scratch, "scripts/frontier/blocking-questions.mjs"));
        const record = structuredClone(reviewed);
        edit(record.decisions.find((row: {id:string}) => row.id === "Q03"));
        writeFileSync(join(scratch, "docs/frontier/owner/decisions.json"), JSON.stringify(record));
        const reader = JSON.stringify(join(scratch, "packages/frontier-gates/dist/src/decisions.js"));
        const assumptions = child(`import { requireAssumption, requireDecision } from ${reader};
          for (const id of ["ASSUME-Q03-ZERO-FEE-PLANNING", "ASSUME-Q03-SYNTHETIC-FEE-SHEET", "DECISION-Q03-EARNED-CLAIMS"]) {
            try { if (requireAssumption(id).status !== "assumed") process.exit(4); }
            catch (error) { process.exit(error.name === "OwnerDecisionPending" ? 3 : 5); }
          }
          try { requireDecision("Q03"); process.exit(6); } catch (error) { if (error.name !== "OwnerDecisionPending") process.exit(7); }`, { BARK_FRONTIER_PROFILE: "test" });
        const report = spawnSync(process.execPath, [join(scratch, "scripts/frontier/blocking-questions.mjs"), "--write"], { encoding: "utf8" });
        const text = report.status === 0 ? readFileSync(join(scratch, "docs/frontier/BLOCKING-QUESTIONS.md"), "utf8") : "";
        return { assumptions: assumptions.status, report: report.status, text };
      } finally { rmSync(scratch, { recursive: true, force: true }); }
    };
    const answered = run(() => {});
    assert.deepEqual([answered.assumptions, answered.report], [0, 0]);
    assert.ok(answered.text.includes("\n### 5. Q03\n"));
    // Owner pick D3: Q03 unanswered with a note. Assumptions resolve, no fence opens, the report lists it as open.
    const unanswered = run(q03 => { q03.status = "unanswered"; q03.note = "Waits for an approved fee sheet."; });
    assert.deepEqual([unanswered.assumptions, unanswered.report], [0, 0]);
    assert.ok(!unanswered.text.includes("\n### 5. Q03\n"));
    assert.ok(unanswered.text.slice(unanswered.text.indexOf("\n## Open\n")).includes("- Item 5, Q03: unanswered. Waits for an approved fee sheet."));
    // Any other state refuses in the reader and stops the report.
    for (const edit of [
      (q03: Record<string, unknown>) => { q03.status = "unanswered"; },
      (q03: Record<string, unknown>) => { q03.status = "unanswered"; q03.note = " "; },
      (q03: Record<string, unknown>) => { q03.status = "pending"; q03.note = "x"; },
      (q03: Record<string, unknown>) => { q03.date = ""; },
      (q03: Record<string, unknown>) => { q03.source = "agent"; },
    ]) {
      const refused = run(edit);
      assert.equal(refused.assumptions, 3);
      assert.notEqual(refused.report, 0);
    }
  });
  const a = requireAssumption("DECISION-Q01-CURVE-R");
  assert.equal(a.status,"assumed");
  assert.equal(a.profile,"test");
  for (const profile of ["localnet","devnet"]) {
    assert.equal(child(`import {requireAssumption} from "${moduleName}/decisions";
      if(requireAssumption("ASSUME-Q08-ACID-STORE").profile !== "${profile}") process.exit(1);`,
      {BARK_FRONTIER_PROFILE:profile}).status,0);
  }
  assert.equal(child(`import {requireAssumption} from "${moduleName}/decisions"; requireAssumption("unregistered")`,
    {BARK_FRONTIER_PROFILE:"test"}).status,1);
});
test("startup reads full genesis on each check and rejects mismatched or unavailable evidence", async () => {
  const dev = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
  const net = "4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY";
  const main = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
  const pin = encodeBase58(new Uint8Array(32).fill(42));
  const rpc = (hash: string) => ({ getGenesisHash: async () => hash });
  await requireCluster(rpc(dev),"devnet");
  await requireCluster(rpc(net),"testnet");
  await requireCluster(rpc(pin),"localnet",pin);
  for (const hash of [main,net,dev,"", "x",dev.slice(0,32)]) {
    await assert.rejects(requireCluster(rpc(hash),"localnet",hash),ClusterNotAllowed);
  }
  await assert.rejects(requireCluster(rpc(pin),"localnet"),ClusterNotAllowed);
  await assert.rejects(requireCluster(rpc(pin),"devnet"),ClusterNotAllowed);
  await assert.rejects(requireCluster(rpc(net),"devnet"),ClusterNotAllowed);
  await assert.rejects(requireCluster({getGenesisHash:async () => { throw Error(); }},"devnet"),ClusterNotAllowed);
  assert.equal(child(`import {requireCluster} from "${moduleName}/cluster";
    await requireCluster({getGenesisHash:async()=>"${net}"},"testnet")`,{BARK_FRONTIER_PROFILE:"devnet"}).status,1);
  // Each profile admits its own target and the test profile's synthetic ones, nothing else.
  const admits = (profile: string, hash: string, target: string, local?: string) =>
    child(`import {requireCluster} from "${moduleName}/cluster";
      await requireCluster({getGenesisHash:async()=>"${hash}"},"${target}",${JSON.stringify(local)})`,
      {BARK_FRONTIER_PROFILE:profile}).status === 0;
  assert.deepEqual(["test","devnet","localnet"].map(p => admits(p,dev,"devnet")), [true,true,false]);
  assert.deepEqual(["test","devnet","localnet"].map(p => admits(p,net,"testnet")), [true,false,false]);
  assert.deepEqual(["test","devnet","localnet"].map(p => admits(p,pin,"localnet",pin)), [true,false,true]);
  assert.deepEqual(["test","devnet","localnet"].map(p => admits(p,main,"devnet")), [false,false,false]);
});
test("test signer is ephemeral and keeps signing material outside serialization", () => {
  const a = generateTestSigner();
  assert.notEqual(a.publicKey, generateTestSigner().publicKey);
  const key = createPublicKey({key: {kty:"OKP", crv:"Ed25519", x:Buffer.from(decodeBase58(a.publicKey)).toString("base64url")}, format:"jwk"});
  const msg = Buffer.from("synthetic challenge");
  assert.ok(verify(null,msg,key,a.sign(msg)));
  assert.deepEqual(JSON.parse(JSON.stringify(a)),{publicKey:a.publicKey});
  assert.throws(() => loadDevnetSigner("/unused"));
  assert.equal(child(`import {generateTestSigner} from "${moduleName}/keys"; generateTestSigner()`,
    {BARK_FRONTIER_PROFILE:"localnet"}).status,1);
});
test("path-only adapter confines external key access and suppresses canary diagnostics", t => {
  const dir = mkdtempSync(join(tmpdir(),"bark-gates-"));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const path = join(dir,"canary");
  const address = generateTestSigner().publicKey;
  const marker = "A01-synthetic-sensitive-canary";
  writeFileSync(path,marker,{mode:0o600});
  const run = (requested: string, script: string, configured = requested) => {
    const result = child(`import {loadDevnetSigner} from "${moduleName}/keys"; ${script}`,{
      BARK_FRONTIER_PROFILE:"devnet", BARK_DEVNET_KEYPAIR:configured, PATH:dir+":/usr/bin:/bin",
    });
    assert.ok(!(result.stdout+result.stderr).includes(marker));
    return result;
  };
  const helper = (out: string) => writeFileSync(join(dir,"solana-keygen"),
    `#!/bin/sh\n[ "$1" = pubkey ] && [ "$2" = /proc/self/fd/3 ] || exit 3\ncat "$2" >&2\necho '${out}'\n`,{mode:0o700});
  helper(address);
  const load = (p:string) => `loadDevnetSigner(${JSON.stringify(p)})`;
  writeFileSync(join(dir,"solana"),"#!/bin/sh\necho '"+"1".repeat(64)+"'\n",{mode:0o700});
  const positive = run(path,`const s=${load(path)}; if(s.signOffchainMessage("probe").length!==64)process.exit(2);
    console.log(JSON.stringify(s)); s.close(); s.close(); try{s.signOffchainMessage("probe");process.exit(3)}catch{}`);
  assert.equal(positive.status,0);
  assert.deepEqual(JSON.parse(positive.stdout),{publicKey:address});
  assert.equal(run(path,load(path),path+".missing").status,1);
  helper("11111111111111111111111111111111");
  assert.equal(run(path,load(path)).status,1);
  helper("malformed");
  assert.equal(run(path,load(path)).status,1);
  helper(address);
  const link = join(dir,"link");
  symlinkSync(path,link);
  for (const p of [link, join(process.cwd(),"package.json"), dir, path+".missing"])
    assert.equal(run(p,load(p)).status,1);
  linkSync(path, join(dir,"hardlink"));
  assert.equal(run(path,load(path)).status,1);
});

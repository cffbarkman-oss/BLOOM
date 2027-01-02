import test from "node:test";
import assert from "node:assert/strict";
import { createPublicKey, verify } from "node:crypto";
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync, rmSync, symlinkSync, linkSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { encodeBase58, decodeBase58 } from "@bark/solana";
import { parseProfile, profile as loadedProfile } from "../src/profile.js";
import { flagEnabled } from "../src/flags.js";
import { requireAssumption, requireDecision, OwnerDecisionPending } from "../src/decisions.js";
import { requireCluster, ClusterNotAllowed } from "../src/cluster.js";
import { generateTestSigner, loadDevnetSigner } from "../src/keys.js";

// Empty child environment except for explicit test inputs. No inherited signer configuration.
function child(script: string, settings: NodeJS.ProcessEnv = {}) {
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    env: { PATH: "/usr/bin:/bin", ...settings }, encoding: "utf8", timeout: 60_000, killSignal: "SIGKILL" });
  assert.equal(run.error, undefined, "child did not finish: " + run.error?.message); return run;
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
    // With no profile nothing behind the gates loads: cluster, keys, assumptions, flags, F1 engine, F3 fees (money-curve-012).
    const dev = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
    const pin = encodeBase58(new Uint8Array(32).fill(42));
    const scripts = [
      ...[[dev,"devnet",""],[pin,"localnet",pin]].map(([hash, target, local]) =>
        `import {requireCluster} from "${moduleName}/cluster";
         await requireCluster({getGenesisHash:async()=>"${hash}"},"${target}","${local}" || undefined)`),
      `import {generateTestSigner} from "${moduleName}/keys"; generateTestSigner()`,
      `import {requireAssumption} from "${moduleName}/decisions"; requireAssumption("DECISION-Q01-CURVE-R")`,
      `import {flagEnabled} from "${moduleName}/flags"; flagEnabled("F01")`,
      ...[new URL("../../../frontier-curve/dist/src/engine.js", import.meta.url), new URL("../../../frontier-fees/dist/src/waterfall.js", import.meta.url)].map(url => `await import("${url.href}")`),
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
    const generation = spawnSync(process.execPath, [fileURLToPath(report)], {encoding:"utf8", timeout: 60_000}); assert.equal(generation.error, undefined);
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
  await t.test("recording an answer keeps every fence closed and its assumptions resolving", () => {
    // rev12-w-003, rev12-w-302, rev12-w-303: run the built reader and the report generator against a scratch copy of the
    // registers (`edit` changes Q03 in the owner record, `register` in the decision register), never the reviewed files.
    const repo = new URL("../../../../", import.meta.url);
    const [reviewed, recon, catalog] = ["owner/decisions.json", "decisions.json", "assumptions.json"].map(name => JSON.parse(readFileSync(new URL("docs/frontier/" + name, repo), "utf8")));
    const open = reviewed.decisions.filter((row: {status:string}) => row.status !== "answered");
    assert.deepEqual(open.map((row: {id:string; qid:string; status:string}) => [row.id, row.qid, row.status]),
      [["D-21", "Q11", "unanswered"], ["D-25", "Q16", "unanswered"]]);
    const published = readFileSync(new URL("docs/frontier/BLOCKING-QUESTIONS.md", repo), "utf8");
    const openSection = published.slice(published.indexOf("\n## Open\n"));
    for (const [id, qid] of [["D-21", "Q11"], ["D-25", "Q16"]]) {
      assert.ok(!published.includes(". " + id + "\n"), id + " must not be published as an answer");
      assert.ok(openSection.includes(id + " (" + qid + "): unanswered."), id + " must be listed as open");
    }
    const run = (edit: (q03: Record<string, unknown>) => void, register: typeof edit = () => {}) => {
      const scratch = mkdtempSync(join(tmpdir(), "bark-owner-record-"));
      try {
        for (const name of ["docs/frontier/owner", "packages/frontier-gates/dist", "scripts/frontier"]) mkdirSync(join(scratch, name), { recursive: true });
        cpSync(new URL("packages/frontier-gates/dist/src", repo), join(scratch, "packages/frontier-gates/dist/src"), { recursive: true });
        cpSync(new URL("scripts/frontier/blocking-questions.mjs", repo), join(scratch, "scripts/frontier/blocking-questions.mjs"));
        const [record, decisions] = [structuredClone(reviewed), structuredClone(recon)];
        edit(record.decisions.find((row: {id:string}) => row.id === "Q03")); register(decisions.decisions.find((row: {question:string}) => row.question === "Q03"));
        for (const [name, value] of [["owner/decisions.json", record], ["decisions.json", decisions], ["assumptions.json", catalog]]) writeFileSync(join(scratch, "docs/frontier", name), JSON.stringify(value));
        const reader = JSON.stringify(join(scratch, "packages/frontier-gates/dist/src/decisions.js"));
        // Every registered assumption must resolve (exit 3 at the first refusal), and every question must still refuse.
        const assumptions = child(`import { requireAssumption, requireDecision } from ${reader};
          for (const id of ${JSON.stringify(catalog.map((row: {id:string}) => row.id))}) {
            try { if (requireAssumption(id).status !== "assumed") process.exit(4); }
            catch (error) { process.exit(error.name === "OwnerDecisionPending" ? 3 : 5); }
          }
          for (let i = 1; i <= 17; i++) try { requireDecision("Q" + String(i).padStart(2, "0")); process.exit(6); }
          catch (error) { if (error.name !== "OwnerDecisionPending") process.exit(7); }`, { BARK_FRONTIER_PROFILE: "test" });
        const report = spawnSync(process.execPath, [join(scratch, "scripts/frontier/blocking-questions.mjs"), "--write"], { encoding: "utf8", timeout: 60_000 }); assert.equal(report.error, undefined);
        const text = report.status === 0 ? readFileSync(join(scratch, "docs/frontier/BLOCKING-QUESTIONS.md"), "utf8") : "";
        return { assumptions: assumptions.status, report: report.status, text };
      } finally { rmSync(scratch, { recursive: true, force: true }); }
    };
    const answered = run(() => {});
    assert.deepEqual([answered.assumptions, answered.report], [0, 0]);
    assert.ok(answered.text.includes("\n### 5. Q03\n"));
    // Owner pick D2: answered or not, a register row with `fenceRelease: false` releases nothing.
    const recorded = run(() => {}, q03 => Object.assign(q03, { status: "answered", source: "Synthetic owner row", answeredOn: "2026-12-06", decisionId: "owner-2026-12-06-Q03" }));
    assert.deepEqual([recorded.assumptions, recorded.report], [0, 0]);
    // Owner pick D3: Q03 unanswered with a note. Assumptions resolve, no fence opens, the report lists it as open.
    const unanswered = run(q03 => { q03.status = "unanswered"; q03.note = "Waits for an approved fee sheet."; });
    assert.deepEqual([unanswered.assumptions, unanswered.report], [0, 0]);
    assert.ok(!unanswered.text.includes("\n### 5. Q03\n"));
    assert.ok(unanswered.text.slice(unanswered.text.indexOf("\n## Open\n")).includes("- Item 5, Q03: unanswered. Waits for an approved fee sheet."));
    // Any other owner record state refuses in the reader and stops the report.
    for (const edit of [{ status: "unanswered" }, { status: "unanswered", note: " " }, { status: "pending", note: "x" }, { date: "" }, { source: "agent" }]) {
      const refused = run(q03 => Object.assign(q03, edit));
      assert.deepEqual([refused.assumptions, refused.report !== 0], [3, true]);
    }
    // A decision register row that claims a release, lacks `fenceRelease: false` or keeps the old `date` field refuses too.
    for (const register of [{ fenceRelease: true }, { fenceRelease: undefined }, { fenceRelease: "false" }, { date: null, answeredOn: undefined },
      { status: "answered", source: " ", answeredOn: "2026-12-06", decisionId: "owner-2026-12-06-Q03" }]) assert.equal(run(() => {}, q03 => Object.assign(q03, register)).assumptions, 3);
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
  await requireCluster(rpc(dev),"devnet"); await requireCluster(rpc(pin),"localnet",pin);
  // CLAUDE-wallet-authority-011: the public testnet is no target, and its genesis hash passes under no target or local pin.
  for (const target of ["testnet","devnet","localnet"]) for (const local of [undefined,net,pin]) await assert.rejects(requireCluster(rpc(net),target as never,local),ClusterNotAllowed);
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
  for (const [target,local] of [["testnet"],["devnet"],["localnet",net]] as [string,string?][]) assert.deepEqual(["test","devnet","localnet"].map(p => admits(p,net,target,local)), [false,false,false], target);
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
  // loadDevnetSigner works in the devnet profile only: refused here (test) and in localnet, before any check.
  assert.throws(() => loadDevnetSigner("/unused"), /^Error: Devnet profile required$/);
  assert.equal(child(`import {loadDevnetSigner} from "${moduleName}/keys";
    try{loadDevnetSigner("/unused")}catch(e){process.exit(e.message==="Devnet profile required"?4:5)}`,
    {BARK_FRONTIER_PROFILE:"localnet"}).status,4);
  assert.equal(child(`import {generateTestSigner} from "${moduleName}/keys"; generateTestSigner()`,
    {BARK_FRONTIER_PROFILE:"localnet"}).status,1);
});
// The signer accepts a binary only when it and every directory above it are owned by root or this user
// and none is group- or world-writable, except a sticky directory above the binary's own one. The
// stand-ins live under a temporary root, so that root must pass the same rule. Returns the first
// directory on the way up that does not.
function untrustedAncestor(start: string): string | undefined {
  const user = process.getuid!();
  for (let at = start; ; at = dirname(at)) {
    const stat = lstatSync(at);
    if (!stat.isDirectory() || (stat.uid !== 0 && stat.uid !== user)
        || ((stat.mode & 0o022) !== 0 && (stat.mode & 0o1000) === 0)) return at;
    if (at === dirname(at)) return undefined;
  }
}
test("path-only adapter confines external key access and suppresses canary diagnostics", async t => {
  // Stand-in binaries and a synthetic canary file only: no key file is created or read. The test-profile
  // entry point runs the same checks as loadDevnetSigner with these binaries (CLAUDE-wallet-authority-010).
  // A queue lane's TMPDIR can be group-writable and not sticky; then the stand-ins go under /tmp instead.
  // When neither is trusted the subtests are skipped with the reason, except under GitHub Actions (CI),
  // where that fails instead, so CI can never skip them unnoticed.
  const root = [realpathSync(tmpdir()), "/tmp"].find(at => untrustedAncestor(at) === undefined);
  if (root === undefined) {
    const reason = `no trusted temporary root: ${untrustedAncestor(realpathSync(tmpdir()))} is writable by others and not sticky`;
    assert.ok(process.env.GITHUB_ACTIONS === undefined, reason);
    t.skip(reason);
    return;
  }
  const dir = realpathSync(mkdtempSync(join(root,"bark-gates-")));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const path = join(dir,"canary");
  const marker = "A01-synthetic-sensitive-canary";
  writeFileSync(path,marker,{mode:0o600});
  const approved = "FFJ3H7Dc1ardw88RuG9ErhQtBN5xvNmqJFuFYhjKRHpv"; // owner decision 6 Dec 2026 #3
  const standIn = generateTestSigner();
  const other = generateTestSigner().publicKey;
  const bin = join(dir,"bin");
  mkdirSync(bin,{mode:0o700});
  // A `solana` and `solana-keygen` first on PATH: they leave a marker and answer as an attacker would.
  const early = join(dir,"early");
  const executed = join(dir,"executed");
  mkdirSync(early,{mode:0o700});
  const executedBy = () => existsSync(executed);
  const sixtyFour = "1".repeat(64);
  for (const [name, out] of [["solana-keygen", approved], ["solana", sixtyFour]])
    writeFileSync(join(early,name),`#!/bin/sh\necho ${name} >> '${executed}'\necho '${out}'\n`,{mode:0o700});
  // The CLI child gets an empty environment: not even PATH, which the caller below does set, nor the
  // signer configuration.
  const inherited = '[ "$(/usr/bin/wc -c < /proc/$$/environ)" = 0 ] || exit 5\n';
  // Every stand-in outside `early` records its name before it does anything else, so a test can tell
  // which of them were started at all, and in which order.
  const ran = join(dir,"ran");
  const ranBy = () => existsSync(ran) ? readFileSync(ran,"utf8").split("\n").filter(Boolean) : [];
  const records = (name: string) => `#!/bin/sh\necho ${name} >> '${ran}'\n`;
  const keygenPrints = (out: string, at = bin) => writeFileSync(join(at,"solana-keygen"), records("solana-keygen") + inherited
    + `[ "$#" = 2 ] && [ "$1" = pubkey ] && [ "$2" = /proc/self/fd/3 ] || exit 3\n/bin/cat "$2" >&2\necho '${out}'\n`,{mode:0o700});
  const solanaPrints = (out: string, at = bin) => writeFileSync(join(at,"solana"), records("solana") + inherited
    + '[ "$#" = 7 ] && [ "$1 $2 $3 $4 $5 $6" = "--url devnet --keypair /proc/self/fd/3 sign-offchain-message --" ] || exit 3\n'
    + `/bin/cat "$4" >&2\necho '${out}'\n`,{mode:0o700});
  const run = (script: string, settings: NodeJS.ProcessEnv = {}) => {
    const result = child(`import {loadDevnetSigner, loadPathSignerForTest} from "${moduleName}/keys"; ${script}`,{
      BARK_FRONTIER_PROFILE:"test", BARK_DEVNET_KEYPAIR:path, PATH:early+":/usr/bin:/bin", ...settings,
    });
    assert.ok(!(result.stdout+result.stderr).includes(marker));
    return result;
  };
  // The exit status of `script`, followed by the stand-ins it started.
  const outcome = (script: string, settings: NodeJS.ProcessEnv = {}) => {
    const before = ranBy().length;
    return [run(script, settings).status, ...ranBy().slice(before)];
  };
  const args = (...values: unknown[]) => values.map(v => JSON.stringify(v)).join(",");
  const load = (p = path, pin: string | undefined = standIn.publicKey, at = bin) =>
    `loadPathSignerForTest(${args(p, at, pin)})`;
  // Exit 0 with the signature on stdout, 4 when signing is refused as "Signer unavailable", 1 when loading is refused.
  const signing = (message: string) => `const s=${load()}; let out; try{out=s.signOffchainMessage(${args(message)})}
    catch(e){process.exit(e.message==="Signer unavailable"?4:5)} process.stdout.write(Buffer.from(out).toString("hex"))`;
  // Independent encoding: the first vector is the serialized form in solana-offchain-message 3.0.0's own test.
  const domain = [255, 115, 111, 108, 97, 110, 97, 32, 111, 102, 102, 99, 104, 97, 105, 110];
  const vector = Uint8Array.from([...domain, 0, 0, 12, 0, 84, 101, 115, 116, 32, 77, 101, 115, 115, 97, 103, 101]);
  const encoded = (format: number, text: string) => { const b = Buffer.from(text);
    return Uint8Array.from([...domain, 0, format, b.length & 255, b.length >> 8, ...b]); };
  const signed = (bytes: Uint8Array, by = standIn) => encodeBase58(by.sign(bytes));
  // Each subtest starts from the accepted case, so a failure in one does not fail the next.
  const reset = () => { keygenPrints(standIn.publicKey); solanaPrints(signed(vector)); };

  await t.test("the stand-in approved address with a valid signature is accepted, for each message format", () => {
    reset();
    const positive = run(`const s=${load()}; if(s.signOffchainMessage("Test Message").length!==64)process.exit(2);
      console.log(JSON.stringify(s)); s.close(); s.close(); try{s.signOffchainMessage("Test Message");process.exit(3)}catch{}`);
    assert.deepEqual([positive.status, JSON.parse(positive.stdout || "null")], [0, {publicKey:standIn.publicKey}]);
    const long = "long ".repeat(243); // 1215 bytes: above the 1212-byte bound of formats 0 and 1
    for (const [message, bytes] of [["Test Message", vector], ["Тестовое сообщение", encoded(1, "Тестовое сообщение")],
      ["x".repeat(1212), encoded(0, "x".repeat(1212))], ["x".repeat(1213), encoded(2, "x".repeat(1213))],
      // Format 0 is printable ASCII 0x20-0x7e only: DEL and a control character take format 1.
      ["Test\x7f", encoded(1, "Test\x7f")], ["Test\x1f", encoded(1, "Test\x1f")],
      [long, encoded(2, long)]] as const) {
      solanaPrints(signed(bytes));
      const accepted = run(signing(message));
      assert.deepEqual([accepted.status, accepted.stdout], [0, Buffer.from(standIn.sign(bytes)).toString("hex")]);
    }
    assert.equal(executedBy(), false);
  });

  await t.test("the pinned address is the owner's, and a key file with any other valid address is refused", () => {
    reset();
    // Default pin (the reviewed constant): only the approved address loads, and nothing can sign for it here.
    keygenPrints(approved);
    const pinned = run(`const s=loadPathSignerForTest(${args(path, bin)}); console.log(JSON.stringify(s));
      try{s.signOffchainMessage("Test Message");process.exit(3)}catch(e){if(e.message!=="Signer unavailable")process.exit(2)}`);
    assert.deepEqual([pinned.status, JSON.parse(pinned.stdout || "null")], [0, {publicKey:approved}]);
    for (const printed of [standIn.publicKey, other, approved.slice(0,-1)+"w", approved.toLowerCase()]) {
      keygenPrints(printed);
      assert.equal(run(`loadPathSignerForTest(${args(path, bin)})`).status,1);
    }
    // Stand-in pin: the same rule, so the owner's address and every other one are refused too.
    for (const printed of [approved, other]) {
      keygenPrints(printed);
      assert.equal(run(load()).status,1);
    }
    // The deny-list still applies, even to a pinned address, and so does the address shape.
    keygenPrints("11111111111111111111111111111111");
    assert.equal(run(load(path,"11111111111111111111111111111111")).status,1);
    keygenPrints("malformed");
    assert.equal(run(load(path,"malformed")).status,1);
    // A key that changes after loading stops signing.
    keygenPrints(standIn.publicKey);
    const swapped = run(`import {writeFileSync} from "node:fs"; const s=${load()};
      writeFileSync(${args(join(bin,"solana-keygen"))},"#!/bin/sh\\necho '${other}'\\n");
      try{s.signOffchainMessage("Test Message");process.exit(3)}catch(e){process.exit(e.message==="Signer unavailable"?4:5)}`);
    assert.equal(swapped.status,4);
    reset();
    assert.equal(run(signing("Test Message")).status,0);
  });

  await t.test("a solana or solana-keygen earlier on PATH is never executed", () => {
    reset();
    // Test profile: PATH starts with the marker binaries, the stand-ins are named by absolute path.
    assert.equal(run(signing("Test Message")).status,0);
    // Devnet profile: only the fixed install path is used. There the stand-ins are out of reach, so the
    // synthetic canary is refused whether or not a real CLI is installed, and PATH is still not consulted.
    for (const PATH of [early+":/usr/bin:/bin", bin+":/usr/bin:/bin", early])
      assert.equal(run(`loadDevnetSigner(${args(path)})`,{BARK_FRONTIER_PROFILE:"devnet", PATH}).status,1);
    // The test entry point does not exist outside the test profile.
    for (const BARK_FRONTIER_PROFILE of ["devnet","localnet"]) assert.equal(run(load(),{BARK_FRONTIER_PROFILE}).status,1);
    // The devnet entry point takes no override. Called in the devnet profile with a stand-in directory and
    // pin that the test entry point would accept, it still looks only at the fixed install path: the load is
    // refused and no stand-in is started.
    assert.deepEqual(outcome(`loadDevnetSigner(${args(path, bin, standIn.publicKey)})`,{BARK_FRONTIER_PROFILE:"devnet"}), [1]);
    assert.equal(executedBy(), false);
  });

  await t.test("a binary that others could replace is refused before it is handed the descriptor", () => {
    reset();
    // The check comes first: a refused binary is not started, so it never holds the open descriptor.
    // Each case lists the exit status and then the stand-ins that were started.
    const loaded = ["solana-keygen","solana-keygen"]; // once to load, once more before signing
    const refusedAtLoad = () => assert.deepEqual(outcome(load()), [1]);
    for (const name of ["solana-keygen","solana"]) for (const mode of [0o770, 0o702, 0o722]) {
      chmodSync(join(bin,name), mode);
      if (name === "solana-keygen") refusedAtLoad();
      else assert.deepEqual(outcome(signing("Test Message")), [4, ...loaded]);
      chmodSync(join(bin,name), 0o700);
    }
    for (const mode of [0o770, 0o707, 0o1777]) {
      chmodSync(bin, mode);
      refusedAtLoad();
      chmodSync(bin, 0o700);
    }
    // A writable directory further up is refused too, unless it is sticky like /tmp.
    const nested = join(dir,"shared","bin");
    mkdirSync(nested,{recursive:true,mode:0o700});
    keygenPrints(standIn.publicKey, nested);
    solanaPrints(signed(vector), nested);
    const through = (at: string) => outcome(`const s=${load(path, standIn.publicKey, at)}; s.signOffchainMessage("Test Message")`);
    const accepted = [0, ...loaded, "solana"];
    assert.deepEqual(through(nested), accepted);
    chmodSync(join(dir,"shared"), 0o770);
    assert.deepEqual(through(nested), [1]);
    chmodSync(join(dir,"shared"), 0o1777);
    assert.deepEqual(through(nested), accepted);
    chmodSync(join(dir,"shared"), 0o700);
    // No symlink anywhere on the way to the binary, no relative directory, and a regular file only.
    const linked = join(dir,"linked");
    symlinkSync(bin, linked);
    assert.deepEqual(through(linked), [1]);
    const each = join(dir,"each");
    mkdirSync(each,{mode:0o700});
    for (const name of ["solana-keygen","solana"]) symlinkSync(join(bin,name), join(each,name));
    assert.deepEqual(through(each), [1]);
    assert.deepEqual(through("bin"), [1]);
    assert.deepEqual(through(bin+"/../bin"), [1]);
    assert.deepEqual(through(bin+"/"), [1]);
    assert.deepEqual(through(join(dir,"absent")), [1]);
    mkdirSync(join(dir,"folders","solana-keygen"),{recursive:true,mode:0o700});
    assert.deepEqual(through(join(dir,"folders")), [1]);
    assert.deepEqual(through(bin), accepted);
    // And nothing on PATH was run in place of a refused binary.
    assert.equal(executedBy(), false);
  });

  await t.test("a binary owned by another user is refused, and no descriptor is left open", () => {
    reset();
    // The stand-ins and their directories belong to this user, so with any other uid they are refused
    // before they are started. (Run as root, root ownership is accepted anyway, so this part needs a user.)
    if (process.getuid!() !== 0) assert.deepEqual(outcome(`process.getuid=()=>${process.getuid!() + 1}; ${load()}`), [1]);
    if (process.getuid!() !== 0) assert.deepEqual(outcome(`const s=${load()}; process.getuid=()=>${process.getuid!() + 1};
      try{s.signOffchainMessage("Test Message");process.exit(3)}catch(e){process.exit(e.message==="Signer unavailable"?4:5)}`),
      [4, "solana-keygen"]);
    // The key file descriptor is closed when loading is refused (after it was opened) and by close().
    const count = `(()=>readdirSync("/proc/self/fd").length)()`;
    const descriptors = run(`import {readdirSync} from "node:fs";
      ${load()}.close(); const before=${count};
      for (const at of [${args(bin, join(dir,"absent"))}]) for (const pin of [${args(standIn.publicKey, other)}]) {
        if (at === ${args(bin)} && pin === ${args(standIn.publicKey)}) continue;
        try{loadPathSignerForTest(${args(path)}, at, pin); process.exit(2)}catch{}
      }
      if (${count} !== before) process.exit(3);
      const s=${load()}; if (${count} !== before + 1) process.exit(4);
      s.close(); if (${count} !== before) process.exit(5);
      s.close(); if (${count} !== before) process.exit(6);`);
    assert.equal(descriptors.status, 0, descriptors.stderr);
  });

  await t.test("a signature that does not verify is refused", () => {
    reset();
    const stranger = generateTestSigner();
    const tampered = standIn.sign(vector);
    tampered[5] ^= 1;
    for (const printed of [sixtyFour, signed(vector, stranger), signed(encoded(0, "Test Messagf")),
      signed(vector.subarray(20)), signed(encoded(1, "Test Message")), encodeBase58(tampered),
      encodeBase58(standIn.sign(vector).subarray(0,63)), signed(vector)+"1", "malformed", ""]) {
      solanaPrints(printed);
      assert.equal(run(signing("Test Message")).status,4);
    }
    // Text the CLI would refuse or could not receive unchanged is refused before anything is run.
    solanaPrints(signed(vector));
    // Only the load's solana-keygen runs: signing stops before the key check and before solana.
    for (const message of ["", "nul\0byte", "lone \ud800 surrogate", "x".repeat(65516)])
      assert.deepEqual(outcome(signing(message)), [4, "solana-keygen"]);
    assert.equal(run(signing("Test Message")).status,0);
  });

  await t.test("the key file checks are unchanged", () => {
    reset();
    assert.equal(run(load()).status,0);
    assert.equal(run(load(),{BARK_DEVNET_KEYPAIR:path+".missing"}).status,1);
    assert.equal(run(load(),{BARK_DEVNET_KEYPAIR:undefined}).status,1);
    const link = join(dir,"link");
    symlinkSync(path,link);
    for (const p of [link, join(process.cwd(),"package.json"), dir, path+".missing", "canary"])
      assert.equal(run(load(p),{BARK_DEVNET_KEYPAIR:p}).status,1);
    linkSync(path, join(dir,"hardlink"));
    assert.equal(run(load()).status,1);
    assert.equal(executedBy(), false);
  });
});

import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync, writeFileSync, symlinkSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateKeyPairSync, sign as signBytes } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { checkCommitScope, parseCommitRecords, COMMIT_FORMAT, commitBoundApproval,
  buildScopeAuthorization, readExternalScopeAuthorization, parseCommitScopeAreas,
  readCommitScopeAreas, ACCEPTED_ROUND4_EXCEPTIONS, AREAS_TRUNK_BOUNDARY,
  commitsAfterAreasBoundary, AREAS_SIGNATURE_DOMAIN, AREAS_VERIFY_KEY, verifyAreasSignature,
  ACCEPTED_BASELINE_REANCHORS, checkRound2Baseline } from "./check-commit-scope.mjs";
import { WHOLE_PATHS, approvalIntroducesDigest, historicalWholeHash, wholeHash, parseApprovals, parseRegister } from "./check-protected.mjs";
import { registerFilesAt, PROTECTED_REGISTER } from "./register-self-row.mjs";
import { createSyntheticRepo } from "./register-git.synthetic.mjs";

const base = "a".repeat(40);
const one = "b".repeat(40);
const two = "c".repeat(40);
const file = "packages/example/src/module.synthetic.ts";
const initial = "// synthetic: true\nexport function pinned() { return 1; }\nexport function plain() { return 2; }\n";
const changed = initial.replace("return 1", "return 3");
const registry = {
  synthetic: true, version: 1, normalization: "CRLF-to-LF only",
  wholePaths: WHOLE_PATHS.map(path => ({ path })),
  regions: [{ id: "pinned", file, selector: { kind: "symbol", name: "pinned" } }],
};
const commit = (id, parents = [base], prompts = ["wave3-synthetic"]) => ({ id, parents, prompts });
function scenario({ commits = [commit(one)], paths = [file], sources = { [base]: initial, [one]: initial } } = {}) {
  return checkCommitScope({
    commits, registry,
    changedPaths: () => paths,
    readSource: (id, path) => {
      assert.equal(path, file);
      if (sources[id] === undefined) throw new Error("missing synthetic file");
      return sources[id];
    },
  });
}

test("commit records preserve multiple actual Prompt trailers", () => {
  const records = Buffer.from([one, base, "wave2-synthetic\x1fwave3-synthetic", two, one, ""].join("\0") + "\0");
  assert.deepEqual(parseCommitRecords(records), [
    commit(one, [base], ["wave2-synthetic", "wave3-synthetic"]),
    commit(two, [one], [""]),
  ]);
  assert.throws(() => parseCommitRecords(Buffer.from(one + "\0")), /invalid commit records/);
  assert.throws(() => parseCommitRecords(Buffer.from("bad\0" + base + "\0\0")), /invalid commit identity/);
});

test("only wave3 trailer commits are checked", () => {
  const result = scenario({
    commits: [commit(one, [base], ["wave2-synthetic"]), commit(two, [one], ["not-wave3-synthetic"])],
    paths: ["apps/example/source.synthetic.ts"],
  });
  assert.deepEqual(result, { checked: 0, errors: [] });
  assert.equal(scenario({ commits: [commit(one, [base], ["wave2-synthetic", "wave3-synthetic"])] }).checked, 1);
});

test("whole-path changes are refused", () => {
  const result = scenario({ paths: [
    "packages/frontier-example/src/index.synthetic.ts", "apps/sample/source.synthetic.ts",
    "packages/execution/src/example.synthetic.ts", "packages/orders/src/keeper.ts",
    "packages/runner/src/market.ts", "packages/frontier-example",
  ] });
  assert.equal(result.errors.length, 6);
  assert.ok(result.errors.every(error => error.endsWith("protected path changed")));
  assert.deepEqual(scenario({ paths: ["packages/frontier/src/index.ts", "apps-other/source.synthetic.ts"] }).errors, []);
});

test("adjacent code and CRLF changes retain the protected text", () => {
  const after = initial.replace("return 2", "return 4").replaceAll("\n", "\r\n");
  assert.deepEqual(scenario({ sources: { [base]: initial, [one]: after } }), { checked: 1, errors: [] });
});

test("intermediate region changes remain violations after a revert", () => {
  const result = scenario({
    commits: [commit(one), commit(two, [one])],
    sources: { [base]: initial, [one]: changed, [two]: initial },
  });
  assert.equal(result.checked, 2);
  assert.equal(result.errors.length, 2);
  assert.ok(result.errors.every(error => error.endsWith("protected region changed: pinned")));
});

test("missing and ambiguous regions fail closed", () => {
  assert.match(scenario({ sources: { [base]: initial } }).errors.join("\n"), /cannot read both/);
  for (const after of [initial.replace("pinned", "renamed"), initial + "function pinned() {}\n"]) {
    assert.match(scenario({ sources: { [base]: initial, [one]: after } }).errors.join("\n"), /missing or ambiguous protected region/);
  }
});

test("merge commits compare against every parent", () => {
  const result = scenario({
    commits: [commit(two, [base, one])],
    sources: { [base]: initial, [one]: changed, [two]: initial },
  });
  assert.equal(result.checked, 1);
  assert.equal(result.errors.length, 1);
  assert.ok(result.errors[0].includes("parent " + one));
  assert.match(scenario({ commits: [commit(one, [])] }).errors[0], /no parent/);
});

test("malformed registry scopes fail closed", () => {
  assert.throws(() => checkCommitScope({
    commits: [], registry: { ...registry, wholePaths: [] },
  }), /invalid protected whole-path scope/);
});

// Synthetic round-3 parent records use the same checker as the committed range.
const solPath = "scripts/frontier-reconcile-mutations.synthetic.mjs";
const implPath = "packages/frontier-example/src/module.synthetic.ts";
const reconPath = "packages/execution/test/module.synthetic.ts";
const policy = { synthetic: true, version: 1, allow: [
  { prompt: "wave4-84", path: solPath, reason: "synthetic reporter change" },
  { prompt: "astra-A06c", path: reconPath, auditId: "AUD-006" },
] };
const namedSolRow = { prompt: "wave4-85", path: implPath, reason: "synthetic named exception" };
const namedAstraRow = { prompt: "astra-A06c", path: file, auditId: "AUD-006" };
// A second fixture is the independent authority, not any caller's candidate
// policy. Existing positive controls retain their exact scope and digest checks.
const independent = buildScopeAuthorization({
  acceptedPolicy: { synthetic: true, version: 1, allow: [...policy.allow, namedSolRow, namedAstraRow] },
  acceptedCommits: new Map([["wave4-84", one], ["wave4-85", one], ["astra-A06c", one]]),
});
const next = (prompt, subject = prompt + "(synthetic): test") => ({
  id: one, parents: [base], prompts: [prompt], subject, round3: true,
});
function round3({ commits = [next("wave4-85")], paths = [file], allow = policy, changedPaths = () => paths,
  sources = { [base]: initial, [one]: initial }, approved = false, scopeAuthorization = independent, itemAreas } = {}) {
  return checkCommitScope({
    commits, registry, itemAreas,
    changedPaths,
    readSource: id => sources[id],
    readPolicy: () => allow,
    auditIds: () => new Set(["AUD-006"]),
    protectedApproval: () => approved,
    scopeAuthorization,
  });
}

test("named reporter exception requires independent scope authorization", () => {
  const result = round3({ commits: [next("wave4-84")], paths: [solPath],
    approved: true, scopeAuthorization: new Map() });
  assert.match(result.errors.join("\n"), /independent runner authorization/);
});

test("historical named reporter grant remains valid only on its accepted commit", () => {
  const args = { commits: [next("wave4-84")], paths: [solPath], approved: true };
  assert.deepEqual(round3(args).errors, []);
  const later = { ...next("wave4-84"), id: two, parents: [one] };
  assert.ok(round3({ ...args, commits: [later] }).errors.length);
  assert.ok(round3({ ...args, allow: { ...policy, allow: [
    { ...policy.allow[0], reason: "different synthetic reason" }, policy.allow[1],
  ] } }).errors.length);
});

test("runner grants: exact parent and prompt binding (synthetic Git)", t => {
  const repo = createSyntheticRepo(t);
  const parent = repo.commit("synthetic baseline");
  repo.write(solPath, "// synthetic: true; reporter configuration\n");
  const report = repo.commit("wave4-84(synthetic): reporter configuration", "Prompt: wave4-84");
  const candidate = parseCommitRecords(Buffer.from(repo.git("log", "-z", COMMIT_FORMAT, parent + ".." + report)), { subjects: true })[0];
  const allow = { synthetic: true, version: 1, allow: [policy.allow[0]] };
  const externallyApproved = grantingParent => buildScopeAuthorization({
    external: { synthetic: true, version: 1, allow: [{ ...policy.allow[0], parent: grantingParent }] },
  });
  const args = {
    commits: [{ ...candidate, round3: true }], allow, approved: true,
    changedPaths: (before, after) => repo.git("diff-tree", "--no-commit-id", "--name-only", "-z", "--no-renames", "-r", before, after).split("\0").filter(Boolean),
  };
  assert.deepEqual(round3({ ...args, scopeAuthorization: externallyApproved(parent) }).errors, []);
  assert.match(round3({ ...args, scopeAuthorization: new Map() }).errors.join("\n"), /independent runner authorization/);
  assert.ok(round3({ ...args, scopeAuthorization: externallyApproved(report) }).errors.length);
});

test("runner authorization manifest rejects malformed or duplicate scope grants", () => {
  const row = { ...policy.allow[0], parent: base };
  for (const invalid of [
    { version: 2, allow: [row] },
    { version: 1, allow: [row, row] },
    { version: 1, allow: [{ ...row, parent: "HEAD" }] },
    { version: 1, allow: [{ ...row, path: "scripts/*" }] },
    { version: 1, allow: [{ ...row, unrecognized: true }] },
  ]) assert.throws(() => buildScopeAuthorization({ external: invalid }));
  assert.throws(() => buildScopeAuthorization({ acceptedPolicy: policy }));
});

test("an independent named region grant still requires the exact audit and digest approval", () => {
  const allow = { ...policy, allow: [...policy.allow, namedAstraRow] };
  const authority = buildScopeAuthorization({
    acceptedPolicy: policy,
    acceptedCommits: new Map([["wave4-84", one], ["astra-A06c", one]]),
    external: { synthetic: true, version: 1, allow: [{ ...namedAstraRow, parent: base }] },
  });
  const args = { commits: [next("astra-A06c")], paths: [file], allow,
    sources: { [base]: initial, [one]: changed }, approved: true, scopeAuthorization: authority };
  assert.deepEqual(round3(args).errors, []);
  assert.ok(round3({ ...args, approved: false }).errors.length);
  assert.ok(round3({ ...args, scopeAuthorization: buildScopeAuthorization({
    acceptedPolicy: policy,
    acceptedCommits: new Map([["wave4-84", one], ["astra-A06c", one]]),
  }) }).errors.length);
  // Two-parent commits are skipped (merge exemption); grant binding is
  // still required on a single-parent commit, which the cases above cover.
  assert.deepEqual(round3({ ...args, commits: [{ ...next("astra-A06c"), parents: [base, two] }] }).errors, []);
});

test("runner manifest must be an external file, with absent input granting nothing", t => {
  const repo = createSyntheticRepo(t);
  const dir = mkdtempSync(join(tmpdir(), "bark-runner-scope.synthetic."));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const source = JSON.stringify({ synthetic: true, version: 1, allow: [] });
  repo.write("scope.synthetic.json", source);
  const manifest = join(dir, "scope.synthetic.json");
  writeFileSync(manifest, source);
  const link = join(dir, "link.synthetic.json");
  symlinkSync(join(repo.root, "scope.synthetic.json"), link);
  assert.deepEqual(readExternalScopeAuthorization(repo.root), { version: 1, allow: [] });
  assert.deepEqual(readExternalScopeAuthorization(repo.root, manifest), JSON.parse(source));
  for (const denied of ["scope.synthetic.json", join(repo.root, "scope.synthetic.json"), link, join(dir, "absent.synthetic.json"), dir]) {
    assert.throws(() => readExternalScopeAuthorization(repo.root, denied), /outside the worktree/);
  }
});

test("wave4 scope protects all frontier, program and app paths", () => {
  const paths = [implPath, "programs/new-crate/src/lib.synthetic.rs", "apps/new-app/index.synthetic.ts",
    "packages/wallet/test/module.synthetic.ts"];
  assert.equal(round3({ paths }).errors.length, paths.length);
  assert.deepEqual(round3({ paths: [file, "packages/frontier/src/interface.ts", "docs/review.md"] }).errors, []);
});

test("wave4 exceptions require the exact prompt and path", () => {
  const allow = { ...policy, allow: [...policy.allow, namedSolRow] };
  assert.deepEqual(round3({ paths: [implPath], allow, approved: true }).errors, []);
  assert.equal(round3({ commits: [next("wave4-86")], paths: [implPath], allow, approved: true }).errors.length, 1);
  assert.equal(round3({ paths: [implPath + ".other"], allow, approved: true }).errors.length, 1);
  assert.equal(round3({ paths: [implPath], allow, approved: false }).errors.length, 1);
});

test("wave4 preserves named region text", () => {
  assert.equal(round3({ sources: { [base]: initial, [one]: changed } }).errors.length, 1);
  assert.deepEqual(round3({ sources: { [base]: initial, [one]: initial.replace("return 2", "return 3") } }).errors, []);
});

test("Astra changes require scoped audit exceptions and approvals", () => {
  const commits = [next("astra-A06c")];
  assert.deepEqual(round3({ commits, paths: [implPath, reconPath, "docs/report.md", "scripts/frontier-synthetic.mjs", "package.json", ".github/workflows/ci.yml"], approved: true }).errors, []);
  assert.equal(round3({ commits, paths: [implPath], approved: false }).errors.length, 1);
  assert.equal(round3({ commits, paths: [reconPath], approved: false }).errors.length, 1);
  assert.equal(round3({ commits, paths: [reconPath + ".other"], approved: true }).errors.length, 1);
  assert.equal(round3({ commits: [next("astra-A07c")], paths: [reconPath], approved: true }).errors.length, 1);
  assert.equal(round3({ commits, paths: ["scripts/recon.synthetic.mjs"], approved: true }).errors.length, 1);
  assert.throws(() => round3({ commits, paths: [reconPath], allow: { ...policy, allow: [{ prompt: "astra-A06c", path: reconPath, auditId: "AUD-999" }] } }), /audit ID/);
});

test("Astra approval cannot be omitted for a changed named region", () => {
  const commits = [next("astra-A06c")];
  const allow = { ...policy, allow: [...policy.allow, namedAstraRow] };
  const sources = { [base]: initial, [one]: changed };
  assert.equal(round3({ commits, allow, sources }).errors.length, 1);
  assert.deepEqual(round3({ commits, allow, sources, approved: true }).errors, []);
});

test("runner commits only touch generated register paths", () => {
  for (const [family, prompt] of [["r3-runner", "r3-runner"], ["r2-rebase", "r2-status"]]) {
    const commits = [next(prompt, family + "(status): synthetic")];
    assert.deepEqual(round3({ commits, paths: ["docs/handoff/INDEX.md", "docs/frontier/STATUS.md"] }).errors, []);
    assert.equal(round3({ commits, paths: ["docs/handoff/other.md", "docs/audit/protected-changes.md", implPath] }).errors.length, 3);
  }
});

test("round3 rejects missing, duplicate or forged classification", () => {
  const valid = next("wave4-85");
  for (const forged of [
    { ...valid, prompts: ["astra-A06c"] },
    { ...valid, prompts: ["wave4-85", "astra-A06c"] },
    { ...valid, prompts: [""] },
    { ...valid, prompts: ["wave3-85"], subject: "wave3-85(synthetic): old" },
    { ...valid, subject: "ordinary commit" },
    { ...valid, subject: "r3-runner(status): synthetic" },
  ]) assert.ok(round3({ commits: [forged], paths: [implPath], approved: true }).errors.length);
});

test("round3 checks a single-parent intermediate violation and skips merge commits", () => {
  const first = next("wave4-85");
  const merge = { ...next("wave4-86"), id: two, parents: [one, base], subject: "Merge pull request #16" };
  // The merge is exempt; only the single-parent wave4-85 commit is checked.
  assert.equal(round3({ commits: [first, merge], paths: [implPath] }).errors.length, 1);
  assert.deepEqual(round3({ commits: [merge], paths: [implPath] }).errors, []);
  assert.equal(round3({ commits: [{ ...merge, prompts: [""], subject: "Merge branch 'main'" }], paths: [implPath] }).checked, 1);
});

test("round3 allows review, fix(review-...), and ci subjects without a Prompt trailer", () => {
  const allowed = [
    { subject: "review(gates-docs): Claude sonnet findings for 74c3c9a5" },
    { subject: "fix(review-commit-scope): allow review and ci subjects" },
    { subject: "ci: run workflows on the netcup self-hosted runner" },
    { subject: "ci(self-hosted): label netcup runners" },
  ];
  for (const extra of allowed) {
    const commit = { ...next("wave4-85"), prompts: [""], ...extra };
    assert.deepEqual(round3({ commits: [commit], paths: [implPath] }).errors, []);
  }
});

test("round3 still rejects loose fix or unscoped subjects", () => {
  const valid = next("wave4-85");
  for (const subject of [
    "fix(stuff): not a review fix",
    "fix: missing review scope",
    "chore(review-commit-scope): wrong type",
    "review: missing parentheses",
    "ci-optional: not a ci type",
    "ordinary commit",
  ]) {
    assert.ok(round3({ commits: [{ ...valid, prompts: [""], subject }], paths: [implPath] }).errors.length, subject);
  }
});

// Synthetic queue areas, in the runner's TSV form (owner picks I7 and A7).
const areasTsv = "#id\tareas\n" +
  "gate-synthetic\tscripts/check-synthetic.mjs,docs/synthetic/\n" +
  "research-synthetic\t-\n" +
  "broken-synthetic\tdocs/*.md\n";
const itemAreas = parseCommitScopeAreas(areasTsv);
const nonLane = subject => ({ ...next("wave4-85"), prompts: [""], subject });

test("areas: review, fix(review-...) and ci commits stay inside the named item's areas", () => {
  const inside = ["scripts/check-synthetic.mjs", "docs/synthetic/report.md"];
  for (const subject of ["fix(review-gate-synthetic): synthetic", "ci(gate-synthetic): synthetic",
    "review(gate-synthetic): synthetic"]) {
    assert.deepEqual(round3({ commits: [nonLane(subject)], paths: inside, itemAreas }).errors, [], subject);
    const outside = round3({ commits: [nonLane(subject)], paths: [...inside, "docs/synthetic.md"], itemAreas }).errors;
    assert.deepEqual(outside, [one + ": docs/synthetic.md is outside the declared areas of queue item gate-synthetic"], subject);
  }
  // A directory area does not cover a sibling that only shares its prefix.
  assert.equal(round3({ commits: [nonLane("ci(gate-synthetic): synthetic")],
    paths: ["docs/synthetic-other/report.md", "scripts/check-synthetic.mjs.other"], itemAreas }).errors.length, 2);
  // `-` declares no areas: every changed path is outside.
  assert.equal(round3({ commits: [nonLane("ci(research-synthetic): synthetic")], paths: inside, itemAreas }).errors.length, 2);
});

test("areas: unknown, missing or malformed item fails; merges and lanes are unchanged", () => {
  const paths = ["scripts/check-synthetic.mjs"];
  assert.match(round3({ commits: [nonLane("fix(review-absent-synthetic): synthetic")], paths, itemAreas }).errors.join(),
    /queue item absent-synthetic is not in the areas file/);
  assert.match(round3({ commits: [nonLane("ci: synthetic")], paths, itemAreas }).errors.join(), /names no queue item/);
  assert.match(round3({ commits: [nonLane("ci(broken-synthetic): synthetic")], paths: ["docs/a.md"], itemAreas }).errors.join(),
    /malformed areas/);
  // Merge commits stay exempt, with or without areas.
  const merge = { ...nonLane("Merge pull request #16"), parents: [base, two] };
  assert.deepEqual(round3({ commits: [merge], paths: ["docs/elsewhere.md"], itemAreas }).errors, []);
  // Lane commits keep the lane grammar and are not read against item areas.
  assert.deepEqual(round3({ paths: [file, "docs/review.md"], itemAreas }).errors, []);
  // No areas file: the same commits keep today's behaviour.
  assert.deepEqual(round3({ commits: [nonLane("ci: synthetic")], paths: ["docs/elsewhere.md"] }).errors, []);
});

test("areas file: parsed strictly and read only from outside the worktree", t => {
  assert.deepEqual([...itemAreas], [["gate-synthetic", ["scripts/check-synthetic.mjs", "docs/synthetic/"]],
    ["research-synthetic", []], ["broken-synthetic", null]]);
  // The queue.tsv column order also parses; commented rows are skipped.
  assert.deepEqual([...parseCommitScopeAreas("#id\trepo\tareas\r\n#off-synthetic\tr\tdocs/\nqueue-synthetic\tr\tdocs/a.md\n")],
    [["queue-synthetic", ["docs/a.md"]]]);
  for (const bad of ["", "#id\tpaths\n", "#id\tareas\nx-synthetic\n", "#id\tareas\nx-synthetic\ta\nx-synthetic\tb\n",
    "#id\tareas\nbad id\tdocs/\n"]) {
    assert.throws(() => parseCommitScopeAreas(bad), /commit scope areas/, JSON.stringify(bad));
  }
  const repo = createSyntheticRepo(t);
  const dir = mkdtempSync(join(tmpdir(), "bark-commit-scope-areas.synthetic."));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const external = join(dir, "areas.synthetic.tsv");
  writeFileSync(external, areasTsv);
  repo.write("areas.synthetic.tsv", areasTsv);
  const link = join(dir, "link.synthetic.tsv");
  symlinkSync(join(repo.root, "areas.synthetic.tsv"), link);
  assert.deepEqual(readCommitScopeAreas(repo.root, { file: external }).areas, itemAreas);
  for (const denied of ["areas.synthetic.tsv", join(repo.root, "areas.synthetic.tsv"), link, join(dir, "absent.synthetic.tsv"), dir, ""]) {
    assert.throws(() => readCommitScopeAreas(repo.root, { file: denied }), /outside the worktree/, denied);
  }
  // Outside CI with no file: one notice line and no areas.
  const local = readCommitScopeAreas(repo.root, {});
  assert.equal(local.areas, undefined);
  assert.match(local.notice, /^commit scope notice: item areas not checked/);
  assert.doesNotMatch(local.notice, /\n/);
  // In CI without a file the areas come from the trusted ref; a missing ref or
  // path fails, never "not checked", and a file in the worktree is never read.
  assert.throws(() => readCommitScopeAreas(repo.root, { ci: true }), /readable at refs\/remotes\/origin\/queue-areas/);
  repo.write("commit-scope-areas.tsv", areasTsv);
  repo.commit("synthetic: areas in the tree only");
  assert.throws(() => readCommitScopeAreas(repo.root, { ci: true }), /readable at refs\/remotes\/origin\/queue-areas/);
  // A synthetic publisher key; the real one never leaves the queue host.
  const pair = generateKeyPairSync("ed25519");
  const publicKey = pair.publicKey.export({ format: "der", type: "spki" }).toString("base64");
  const signAreas = text => signBytes(null, Buffer.concat([Buffer.from(AREAS_SIGNATURE_DOMAIN), Buffer.from(text)]), pair.privateKey).toString("base64") + "\n";
  // An unsigned ref fails: whoever can push the branch cannot set the areas.
  repo.git("update-ref", "refs/remotes/origin/queue-areas", "HEAD");
  assert.throws(() => readCommitScopeAreas(repo.root, { ci: true, publicKey }), /lack a valid publisher signature/);
  repo.write("commit-scope-areas.tsv.sig", signAreas(areasTsv));
  repo.commit("synthetic: signed areas");
  repo.git("update-ref", "refs/remotes/origin/queue-areas", "HEAD");
  assert.deepEqual(readCommitScopeAreas(repo.root, { ci: true, publicKey }).areas, itemAreas);
  // The pinned key is the default: a signature by any other key fails.
  assert.notEqual(publicKey, AREAS_VERIFY_KEY);
  assert.throws(() => readCommitScopeAreas(repo.root, { ci: true }), /lack a valid publisher signature/);
  // A widened file under the old signature fails, as do malformed signatures.
  const widened = "#id\tareas\ngate-synthetic\tdocs/widened-synthetic/\n";
  repo.write("commit-scope-areas.tsv", widened);
  repo.commit("synthetic: widened under the old signature");
  repo.git("update-ref", "refs/remotes/origin/queue-areas-widened", "HEAD");
  const widenedRef = { ci: true, publicKey, trustedRef: "refs/remotes/origin/queue-areas-widened" };
  assert.throws(() => readCommitScopeAreas(repo.root, widenedRef), /lack a valid publisher signature/);
  for (const bad of ["", "AAAA\n", signAreas(widened).trim() + "\n\n", signAreas(widened).replace(/^./, c => c === "A" ? "B" : "A")]) {
    repo.write("commit-scope-areas.tsv.sig", bad);
    repo.commit("synthetic: bad signature");
    repo.git("update-ref", "refs/remotes/origin/queue-areas-widened", "HEAD");
    assert.throws(() => readCommitScopeAreas(repo.root, widenedRef), /lack a valid publisher signature/, JSON.stringify(bad));
  }
  // The signature binds the exact bytes: signed, the widened file is what it says.
  repo.write("commit-scope-areas.tsv.sig", signAreas(widened));
  repo.commit("synthetic: widened and signed");
  repo.git("update-ref", "refs/remotes/origin/queue-areas-widened", "HEAD");
  assert.deepEqual([...readCommitScopeAreas(repo.root, widenedRef).areas], [["gate-synthetic", ["docs/widened-synthetic/"]]]);
  assert.equal(verifyAreasSignature(Buffer.from(widened), signAreas(widened), publicKey), true);
  assert.equal(verifyAreasSignature(Buffer.from(widened + " "), signAreas(widened), publicKey), false);
  assert.equal(verifyAreasSignature(Buffer.from(widened), null, publicKey), false);
  // The ref, not the tree, is the source: a changed tree file does not change what CI reads.
  assert.deepEqual(readCommitScopeAreas(repo.root, { ci: true, publicKey }).areas, itemAreas);
  // A file named by the variable still wins in CI (a self-hosted runner service sets it).
  assert.deepEqual(readCommitScopeAreas(repo.root, { ci: true, file: external }).areas, itemAreas);
  assert.throws(() => readCommitScopeAreas(repo.root, { ci: true, file: join(dir, "absent.synthetic.tsv") }), /outside the worktree/);
  // A ref whose file is absent or malformed fails too.
  assert.throws(() => readCommitScopeAreas(repo.root, { ci: true, trustedRef: "refs/remotes/origin/absent-synthetic" }), /readable at/);
  repo.git("update-ref", "refs/remotes/origin/queue-areas-bad", "HEAD");
  repo.write("commit-scope-areas.tsv", "#id\tpaths\n");
  repo.commit("synthetic: malformed");
  repo.git("update-ref", "refs/remotes/origin/queue-areas-bad", "HEAD");
  assert.throws(() => readCommitScopeAreas(repo.root, { ci: true, trustedRef: "refs/remotes/origin/queue-areas-bad" }), /commit scope areas/);
});

test("owner pick P3: commits at or before the trunk boundary skip only the areas check", () => {
  const outside = ["scripts/check-synthetic.mjs", "docs/elsewhere.md"];
  for (const subject of ["ci(gate-synthetic): synthetic", "fix(review-gate-synthetic): synthetic",
    "review(gate-synthetic): synthetic", "ci: synthetic", "ci(absent-synthetic): synthetic"]) {
    const before = { ...nonLane(subject), beforeAreasBoundary: true };
    assert.deepEqual(round3({ commits: [before], paths: outside, itemAreas }).errors, [], subject);
    // The same shape after the boundary fails, as before P3.
    assert.ok(round3({ commits: [nonLane(subject)], paths: outside, itemAreas }).errors.length, subject);
    assert.ok(round3({ commits: [{ ...before, beforeAreasBoundary: false }], paths: outside, itemAreas }).errors.length, subject);
    // Only the literal `true` exempts; any other value is checked.
    assert.ok(round3({ commits: [{ ...before, beforeAreasBoundary: "true" }], paths: outside, itemAreas }).errors.length, subject);
  }
  // Lane and unclassified commits before the boundary keep every other check.
  assert.equal(round3({ commits: [{ ...next("wave4-85"), beforeAreasBoundary: true }], paths: [implPath], itemAreas }).errors.length, 1);
  assert.ok(round3({ commits: [{ ...nonLane("ordinary commit"), beforeAreasBoundary: true }], paths: outside, itemAreas }).errors.length);
});

test("owner pick P3: the boundary is a pinned commit, and a missing boundary fails closed (synthetic Git)", t => {
  assert.match(AREAS_TRUNK_BOUNDARY, /^[0-9a-f]{40}$/);
  assert.equal(AREAS_TRUNK_BOUNDARY, "4965d034b4962757ecf31c0f18ccea4a72919fbf");
  const repo = createSyntheticRepo(t);
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));
  const runGit = args => execFileSync("git", args, { cwd: repo.root, env, stdio: ["ignore", "pipe", "pipe"] });
  const start = repo.commit("synthetic baseline");
  repo.write("docs/elsewhere.md", "synthetic: true; one\n");
  const early = repo.commit("ci(gate-synthetic): out-of-area change at the boundary");
  repo.write("docs/elsewhere.md", "synthetic: true; two\n");
  const late = repo.commit("ci(gate-synthetic): the same change after the boundary");
  const after = commitsAfterAreasBoundary({ head: late, boundary: early, runGit });
  assert.deepEqual(after, [late]);
  const records = parseCommitRecords(Buffer.from(repo.git("log", "-z", COMMIT_FORMAT, start + "..HEAD")), { subjects: true })
    .map(c => ({ ...c, round3: true, beforeAreasBoundary: !after.includes(c.id) }));
  const changedPaths = (parent, id) => repo.git("diff-tree", "--no-commit-id", "--name-only", "-z", "--no-renames", "-r", parent, id).split("\0").filter(Boolean);
  assert.deepEqual(round3({ commits: records, changedPaths, itemAreas }).errors,
    [late + ": docs/elsewhere.md is outside the declared areas of queue item gate-synthetic"]);
  // A boundary off head's history exempts only the history the two share.
  repo.git("checkout", "--quiet", "-b", "side-synthetic", start);
  const side = repo.commit("ci(gate-synthetic): unrelated side commit");
  assert.deepEqual(commitsAfterAreasBoundary({ head: late, boundary: side, runGit }), [late, early]);
  // A boundary object missing from the repository (a shallow clone in CI, or
  // a repository without the trunk) fails closed; it never exempts or skips.
  for (const missing of ["d".repeat(40), AREAS_TRUNK_BOUNDARY]) {
    assert.throws(() => commitsAfterAreasBoundary({ head: late, boundary: missing, runGit }), /areas trunk boundary commit is missing/);
  }
  const blob = repo.git("rev-parse", late + ":docs/elsewhere.md");
  assert.throws(() => commitsAfterAreasBoundary({ head: late, boundary: blob, runGit }), /areas trunk boundary commit is missing/);
  for (const invalid of ["HEAD", early.slice(0, 12), ""]) {
    assert.throws(() => commitsAfterAreasBoundary({ head: late, boundary: invalid, runGit }), /invalid areas trunk boundary/);
  }
  // No flag moves the boundary: the command line takes only --base and --head.
  const cli = spawnSync(process.execPath, [fileURLToPath(new URL("./check-commit-scope.mjs", import.meta.url)), "--boundary", early],
    { cwd: repo.root, encoding: "utf8" });
  assert.equal(cli.status, 1);
  assert.match(cli.stderr, /usage: check-commit-scope\.mjs \[--base <ref>\] \[--head <ref>\]/);
});

test("owner pick A3: exactly the nine round-4 exceptions, each only on its own commit", () => {
  const rows = ACCEPTED_ROUND4_EXCEPTIONS;
  assert.equal(rows.length, 9);
  assert.deepEqual([...new Set(rows.map(row => row.lane))].sort(), ["astra-A65", "astra-A66", "astra-A68"]);
  assert.equal(new Set(rows.map(row => row.commit)).size, 3);
  for (const row of rows) {
    assert.match(row.commit, /^[0-9a-f]{40}$/);
    assert.ok(row.subject.startsWith(row.lane + "("), row.subject);
    assert.equal(row.reason, "owner pick A3, 8 Dec 2026 23:10: reviewed by rev-12a/b/c and fold-12; accepted by hash");
    assert.ok(Object.isFrozen(row));
  }
  assert.ok(Object.isFrozen(rows));
  const authorization = buildScopeAuthorization({ acceptedRows: rows });
  const policyRow = ({ lane, path, auditId }) => ({ prompt: lane, path, auditId });
  const accepted = { version: 1, allow: rows.map(policyRow) };
  const run = (commit, paths, allow = accepted) => checkCommitScope({
    commits: [{ ...commit, prompts: [commit.lane], subject: commit.lane + "(synthetic): test", round3: true }],
    registry, changedPaths: () => paths, readSource: () => initial, readPolicy: () => allow,
    auditIds: () => new Set(rows.map(row => row.auditId)), protectedApproval: () => true,
    scopeAuthorization: authorization,
  }).errors;
  for (const lane of ["astra-A65", "astra-A66", "astra-A68"]) {
    const own = rows.filter(row => row.lane === lane);
    const commit = { id: own[0].commit, parents: [base], lane };
    assert.deepEqual(run(commit, own.map(row => row.path)), [], lane);
    // A tenth commit in the same lane, editing the same out-of-scope file, still fails.
    assert.match(run({ ...commit, id: two }, [own[0].path]).join(), /not bound to the independently authorized commit/, lane);
  }
  // A tenth row, even on an accepted commit, has no authorization.
  const tenth = { prompt: "astra-A66", path: "packages/launch/src/other.synthetic.ts", auditId: "AUD-050" };
  assert.match(run({ id: rows[0].commit, parents: [base], lane: "astra-A66" }, [rows[0].path],
    { version: 1, allow: [...accepted.allow, tenth] }).join(), /lacks independent runner authorization/);
  // An accepted path under another lane is not accepted.
  const moved = { ...policyRow(rows[0]), prompt: "astra-A65" };
  assert.match(run({ id: rows[3].commit, parents: [base], lane: "astra-A65" }, [rows[0].path],
    { version: 1, allow: [...accepted.allow, moved] }).join(), /lacks independent runner authorization/);
  assert.throws(() => buildScopeAuthorization({ acceptedRows: [...rows, rows[0]] }), /duplicate accepted scope exception/);
  assert.throws(() => buildScopeAuthorization({ acceptedRows: [{ ...rows[0], commit: "9ae671c2" }] }), /no independent commit binding/);
});

test("Git trailer parser rejects a forged body or conflicting trailer", t => {
  const repo = createSyntheticRepo(t);
  const start = repo.commit("synthetic baseline");
  repo.write(implPath, "// synthetic: true\n");
  const mismatch = repo.commit("wave4-85(synthetic): test", "Prompt: astra-A06c");
  const bodyOnly = repo.commit("wave4-85(synthetic): body", "Prompt: wave4-85\n\nOrdinary synthetic body prose.");
  const duplicate = repo.commit("wave4-85(synthetic): duplicate", "Prompt: wave4-85\nPrompt: astra-A06c");
  const records = parseCommitRecords(Buffer.from(repo.git("log", "-z", COMMIT_FORMAT, start + "..HEAD")), { subjects: true });
  assert.deepEqual(records.find(c => c.id === mismatch).prompts, ["astra-A06c"]);
  assert.deepEqual(records.find(c => c.id === bodyOnly).prompts, [""]);
  assert.deepEqual(records.find(c => c.id === duplicate).prompts, ["wave4-85", "astra-A06c"]);
  const result = round3({
    commits: records.map(c => ({ ...c, round3: true })),
    changedPaths: (parent, id) => repo.git("diff-tree", "--no-commit-id", "--name-only", "-z", "--no-renames", "-r", parent, id).split("\0").filter(Boolean),
  });
  assert.equal(result.errors.length, 3);
  assert.ok(result.errors.every(error => /classification/.test(error)));
});

test("commit-bound approval checks the exact introduction", t => {
  const repo = createSyntheticRepo(t);
  const scope = "packages/frontier-example/";
  const entry = { id: "whole:" + scope, path: scope };
  const table = "| Region | New SHA-256 | Commit | Reason | Frontier review |\n| --- | --- | --- | --- | --- |\n";
  const approvalPath = "docs/audit/protected-changes.md";
  repo.write(approvalPath, table);
  const start = repo.commit("synthetic baseline");
  repo.write(implPath, "// synthetic: true; one\n");
  const change = repo.commit("astra-A06c(synthetic): change", "Prompt: astra-A06c");
  const digest = historicalWholeHash(repo.root, scope, change);
  const row = "| " + entry.id + " | " + digest + " | self | Synthetic change | frontier review: pending |\n";
  repo.write(approvalPath, table + row);
  const late = repo.commit("astra-A06c(synthetic): late record", "Prompt: astra-A06c");
  const registryAt = () => ({ wholePaths: [entry] });
  const approvalsAt = id => parseApprovals(repo.git("show", id + ":" + approvalPath));
  const introducesDigest = args => approvalIntroducesDigest({ root: repo.root, ...args });
  const check = (id, parent) => commitBoundApproval({ commit: { id, parents: [parent] }, entry, registryAt, approvalsAt, introducesDigest });
  assert.equal(check(change, start), false);
  assert.equal(check(late, change), false);
  repo.write(implPath, "// synthetic: true; two\n");
  repo.write(approvalPath, table + row);
  const newDigest = wholeHash(repo.root, scope, [implPath]);
  repo.write(approvalPath, table + row + row.replace(digest, newDigest));
  const actual = repo.commit("astra-A06c(synthetic): exact record", "Prompt: astra-A06c");
  assert.equal(check(actual, late), true);
  const unchanged = repo.commit("astra-A06c(synthetic): unrelated doc", "Prompt: astra-A06c");
  assert.equal(check(unchanged, actual), false);
});

test("runner skip commit authorizes only the one added matching record with exact trailers", () => {
  const path = "docs/frontier/skips/A02c.md";
  const valid = { ...next("astra-A02c", "r3-runner(skip): astra-A02c synthetic check failure"), results: ["skipped"] };
  const check = (candidate = valid, paths = [path], skipValidation = () => {}) =>
    checkCommitScope({
      commits: [candidate], registry, changedPaths: () => paths,
      readPolicy: () => policy, auditIds: () => new Set(["AUD-006"]),
      validateRunnerSkip: skipValidation,
    });
  assert.deepEqual(check(), { checked: 1, errors: [] });
  for (const paths of [[], [path, implPath], ["docs/frontier/skips/A06c.md"], [path, "docs/frontier/STATUS.md"]]) {
    assert.ok(check(valid, paths).errors.length);
  }
  for (const candidate of [
    { ...valid, subject: "r3-runner(status): synthetic" },
    { ...valid, subject: "r3-runner(skip): astra-A06c mismatched" },
    { ...valid, prompts: ["r3-runner"] },
    { ...valid, results: ["pass"] },
    { ...valid, results: ["skipped", "skipped"] },
    { ...valid, results: [""] },
    { ...valid, subject: "astra-A02c(synthetic): forged skip" },
  ]) assert.ok(check(candidate).errors.length);
  // Two-parent commits are skipped even when the subject looks like a runner skip.
  assert.deepEqual(check({ ...valid, parents: [base, two] }).errors, []);
  assert.ok(check(valid, [path], () => { throw new Error("synthetic record was not added"); }).errors.length);
});

test("runner skip Result is parsed as a real trailer, not inferred from its subject", () => {
  const raw = Buffer.from([one, base, "astra-A02c", "r3-runner(skip): astra-A02c synthetic", "skipped"].join("\0") + "\0");
  assert.deepEqual(parseCommitRecords(raw, { subjects: true })[0].results, ["skipped"]);
});

test("a commit-bound approval may come from a fragment row, and a fragment follows the shared file's scope rules", t => {
  const repo = createSyntheticRepo(t);
  const scope = "packages/frontier-example/";
  const entry = { id: "whole:" + scope, path: scope };
  const table = "| Region | New SHA-256 | Commit | Reason | Frontier review |\n| --- | --- | --- | --- | --- |\n";
  const shared = "docs/audit/protected-changes.md";
  const fragment = name => "docs/audit/protected-changes.d/" + name + ".md";
  const row = digest => "| " + entry.id + " | " + digest + " | self | Synthetic change | frontier review: pending |\n";
  repo.write(shared, table);
  const start = repo.commit("synthetic baseline");
  const registryAt = () => ({ wholePaths: [entry] });
  // The approvals location: the shared file plus every fragment.
  const approvalsAt = id => parseRegister(registerFilesAt(repo.root, id, PROTECTED_REGISTER));
  const introducesDigest = args => approvalIntroducesDigest({ root: repo.root, ...args });
  const check = (id, parent) => commitBoundApproval({ commit: { id, parents: [parent] }, entry, registryAt, approvalsAt, introducesDigest });

  repo.write(implPath, "// synthetic: true; one\n");
  const firstDigest = wholeHash(repo.root, scope, [implPath]);
  repo.write(fragment("item-a"), table + row(firstDigest));
  const change = repo.commit("astra-A06c(synthetic): change with its fragment row", "Prompt: astra-A06c");
  assert.equal(check(change, start), true);
  const unchanged = repo.commit("astra-A06c(synthetic): unrelated", "Prompt: astra-A06c");
  assert.equal(check(unchanged, change), false);

  // A late fragment row approves nothing, as a late shared-file row does.
  repo.write(implPath, "// synthetic: true; two\n");
  const edit = repo.commit("astra-A06c(synthetic): edit without a row", "Prompt: astra-A06c");
  repo.write(fragment("item-b"), table + row(wholeHash(repo.root, scope, [implPath])));
  const late = repo.commit("astra-A06c(synthetic): late fragment row", "Prompt: astra-A06c");
  assert.equal(check(edit, unchanged), false);
  assert.equal(check(late, edit), false);

  // The same row in the shared file and a fragment is a duplicate: no approval.
  repo.write(implPath, "// synthetic: true; three\n");
  const three = wholeHash(repo.root, scope, [implPath]);
  repo.write(shared, table + row(three));
  repo.write(fragment("item-c"), table + row(three));
  const duplicate = repo.commit("astra-A06c(synthetic): duplicated row", "Prompt: astra-A06c");
  assert.throws(() => approvalsAt(duplicate), /duplicate protected change approval/);
  assert.equal(check(duplicate, late), false);
  // The shared-file row alone still approves the same edit.
  repo.git("rm", "--quiet", fragment("item-c"));
  repo.git("commit", "--quiet", "--amend", "--no-edit");
  assert.equal(check(repo.git("rev-parse", "HEAD"), late), true);

  // Changing a fragment counts as changing the approvals under the same scope
  // rules as the shared file: allowed for lane commits, never a runner register.
  for (const path of [shared, fragment("item-a")]) {
    assert.deepEqual(round3({ commits: [next("astra-A06c")], paths: [path] }).errors, []);
    assert.deepEqual(round3({ commits: [next("wave4-85")], paths: [path] }).errors, []);
    assert.equal(round3({ commits: [next("r3-runner", "r3-runner(status): synthetic")], paths: [path] }).errors.length, 1);
    assert.equal(round3({ commits: [{ ...next("wave4-85"), prompts: [""], subject: "ci(item-a): synthetic" }], paths: [path],
      itemAreas: new Map([["item-a", ["scripts/"]]]) }).errors.length, 1);
  }
});

// The round-2 baseline and its dated AUD-126 re-anchor exception.
const ROUND2_TIP = "d7704ce676d9fd72c921025260ffd8d06cc6ff7c";
const REGIONS = "docs/audit/protected-regions.json";
const clone = value => JSON.parse(JSON.stringify(value));
const unrelated = { id: "packages/example/src/module.synthetic.ts#pinned", file,
  selector: { kind: "symbol", name: "pinned" }, auditIds: ["AUD-001"], sha256: "0".repeat(64) };
const baseline = () => ({ regions: [clone(unrelated), ...ACCEPTED_BASELINE_REANCHORS.map(row => clone(row.from))] });
const reanchored = () => ({ regions: [clone(unrelated), ...ACCEPTED_BASELINE_REANCHORS.map(row => clone(row.to))] });
const [display, issuance] = ACCEPTED_BASELINE_REANCHORS;
const altered = id => ["missing or altered baseline protected region: " + id];

test("AUD-126 re-anchor rows are dated, exact and frozen", () => {
  assert.deepEqual(ACCEPTED_BASELINE_REANCHORS.map(row => [row.date, row.auditId, row.from.id, row.to.id]), [
    ["2026-12-19", "AUD-126", "scripts/serve.mjs#development credential display", "scripts/serve.mjs#development credential display"],
    ["2026-12-19", "AUD-126", "scripts/serve.mjs#development credential issuance", "scripts/serve.mjs#development credential issuance"],
  ]);
  for (const row of ACCEPTED_BASELINE_REANCHORS) {
    assert.match(row.to.sha256, /^[0-9a-f]{64}$/);
    assert.notEqual(row.to.sha256, row.from.sha256);
    assert.equal(Object.isFrozen(row) && Object.isFrozen(row.to) && Object.isFrozen(row.to.selector), true);
    assert.throws(() => { row.to.sha256 = row.from.sha256; }, TypeError);
  }
  assert.throws(() => ACCEPTED_BASELINE_REANCHORS.push(display), TypeError);
});

test("AUD-126 rows match the round-2 and current registry bytes", () => {
  const atRound2 = JSON.parse(execFileSync("git", ["show", ROUND2_TIP + ":" + REGIONS], { encoding: "utf8" }));
  const current = JSON.parse(readFileSync(new URL("../" + REGIONS, import.meta.url), "utf8"));
  for (const row of ACCEPTED_BASELINE_REANCHORS) {
    assert.equal(atRound2.regions.filter(entry => JSON.stringify(entry) === JSON.stringify(row.from)).length, 1);
    assert.equal(current.regions.filter(entry => JSON.stringify(entry) === JSON.stringify(row.to)).length, 1);
  }
  assert.deepEqual(checkRound2Baseline({ original: atRound2, registry: current }), []);
  // Without the dated rows the current registry fails on exactly these two ids.
  assert.deepEqual(checkRound2Baseline({ original: atRound2, registry: current, reanchors: [] }),
    [...altered(display.from.id), ...altered(issuance.from.id)]);
});

test("the baseline accepts unchanged entries and the exact AUD-126 re-anchors", () => {
  assert.deepEqual(checkRound2Baseline({ original: baseline(), registry: baseline() }), []);
  assert.deepEqual(checkRound2Baseline({ original: baseline(), registry: reanchored() }), []);
  // One re-anchored and one untouched is also fine.
  const mixed = { regions: [clone(unrelated), clone(display.to), clone(issuance.from)] };
  assert.deepEqual(checkRound2Baseline({ original: baseline(), registry: mixed }), []);
});

test("unrelated round-2 entries stay fail-closed beside the exception", () => {
  const changedDigest = reanchored();
  changedDigest.regions[0].sha256 = "1".repeat(64);
  assert.deepEqual(checkRound2Baseline({ original: baseline(), registry: changedDigest }), altered(unrelated.id));
  const deleted = reanchored();
  deleted.regions.shift();
  assert.deepEqual(checkRound2Baseline({ original: baseline(), registry: deleted }), altered(unrelated.id));
  // A range re-anchor of another id gains nothing.
  const moved = reanchored();
  moved.regions[0] = { ...clone(unrelated), selector: { kind: "range", name: "pinned", start: "a", end: "b" } };
  assert.deepEqual(checkRound2Baseline({ original: baseline(), registry: moved }), altered(unrelated.id));
});

test("any drift from the pinned AUD-126 replacement is refused", () => {
  const drift = [
    entry => { entry.sha256 = "2".repeat(64); },
    entry => { entry.selector.start = "const keys = new KeyStore([devKey.record]);"; },
    entry => { entry.selector.end += " "; },
    entry => { entry.auditIds.push("AUD-127"); },
    entry => { entry.auditIds = []; },
    entry => { entry.file = "scripts/serve-other.mjs"; },
    entry => { entry.extra = true; },
    entry => { const { file: path } = entry; delete entry.file; entry.file = path; },
  ];
  for (const [index, row] of ACCEPTED_BASELINE_REANCHORS.entries()) {
    for (const mutate of drift) {
      const registry = reanchored();
      mutate(registry.regions[index + 1]);
      assert.deepEqual(checkRound2Baseline({ original: baseline(), registry }), altered(row.from.id));
    }
    // A second entry with the same id (old or new bytes) is refused, as is deletion.
    const twice = reanchored();
    twice.regions.push({ ...clone(row.to), sha256: "3".repeat(64) });
    assert.deepEqual(checkRound2Baseline({ original: baseline(), registry: twice }), altered(row.from.id));
    const gone = reanchored();
    gone.regions.splice(index + 1, 1);
    assert.deepEqual(checkRound2Baseline({ original: baseline(), registry: gone }), altered(row.from.id));
  }
});

test("the exception applies only to the exact round-2 bytes it names", () => {
  // A round-2 entry with the same id but other bytes is not pinned.
  const otherBaseline = baseline();
  otherBaseline.regions[1].sha256 = "4".repeat(64);
  assert.deepEqual(checkRound2Baseline({ original: otherBaseline, registry: reanchored() }), altered(display.from.id));
  // Swapping the two replacements does not satisfy either id.
  const swapped = { regions: [clone(unrelated), clone(issuance.to), clone(display.to)].map((entry, i) =>
    i === 0 ? entry : { ...entry, id: i === 1 ? display.from.id : issuance.from.id }) };
  assert.deepEqual(checkRound2Baseline({ original: baseline(), registry: swapped }),
    [...altered(display.from.id), ...altered(issuance.from.id)]);
});

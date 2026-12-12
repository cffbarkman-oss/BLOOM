/** S127 synthetic, disposable mutations for the initial gate manifest entries. */
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const read = (root, path) => JSON.parse(readFileSync(join(root, path), "utf8"));
function write(root, path, value) {
  const target = join(root, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, value);
}
function editJson(root, path, change) {
  const value = read(root, path);
  change(value);
  write(root, path, JSON.stringify(value, null, 2) + "\n");
}
const stale = path => root => appendFileSync(join(root, path), "\n<!-- synthetic mutation -->\n");
const caseFor = (gate, description, mutate, expect) => ({ gate, description, mutate, expect });

// A selftest gate claims that its enumerated node:test entry points propagate
// failing assertions. Exercise that wiring by injecting only a failing test in
// its isolated copy, never by replacing a gate with a nonzero exit command.
function selftest(gate, file) {
  return caseFor(gate, "propagates a planted assertion failure in " + file,
    root => appendFileSync(join(root, file), `\nimport { test as mutationTest } from "node:test";\nimport { strictEqual as mutationAssert } from "node:assert";\nmutationTest("synthetic gate mutation assertion", () => mutationAssert(true, false));\n`),
    /not ok \d+ - synthetic gate mutation assertion/);
}

export const CASES = [
  caseFor("test-reporter-pinned", "rejects a literal Node invocation without a reporter",
    root => editJson(root, "package.json", value => {
      value.scripts.syntheticMutation = value.scripts["test:system"].replace(" --test-reporter=tap", "");
    }), /package\.json: scripts\.syntheticMutation needs an explicit test reporter/),
  selftest("test-reporter-pinned selftests", "scripts/test-reporter-pinned.test.mjs"),
  caseFor("lockfile integrity", "rejects lockfile and manifest identity mismatch",
    root => editJson(root, "package-lock.json", value => { value.version = "9.9.9"; }),
    /package-lock\.json: root identity mismatch/),
  caseFor("frontier-boundary", "rejects a recon-to-frontier implementation import (source only)",
    root => write(root, "packages/solana/src/gate-mutation.synthetic.ts",
      '// synthetic: true; never compiled or executed.\nimport "@bark/frontier-gates";\n'),
    /gate-mutation\.synthetic\.ts.*recon cannot import frontier implementations or apps/),
  caseFor("frontier gates", "rejects a duplicate assumption in the registry",
    root => editJson(root, "docs/frontier/assumptions.json", value => { value.push(value[0]); }),
    /Invalid assumption register/),
  caseFor("recon-decisions", "rejects stale packaged owner-decision bytes",
    root => appendFileSync(join(root, "packages/frontier/dist/src/decisions.json"), "\n"),
    /Packaged owner decision register is stale/),
  caseFor("recon-fence-sites", "rejects a stale fence-site register",
    stale("docs/frontier/recon-fences.md"), /docs\/frontier\/recon-fences\.md is stale/),
  selftest("recon-fence-sites selftests", "scripts/recon-fence-sites.synthetic.test.mjs"),
  caseFor("compliance-sites", "rejects a stale compliance-site register",
    stale("docs/compliance-hook-sites.md"), /docs\/compliance-hook-sites\.md is stale/),
  selftest("compliance-sites selftests", "scripts/compliance-sites.synthetic.test.mjs"),
  caseFor("commit scope", "rejects a prospective scope exception lacking independent authorization",
    root => editJson(root, "docs/audit/commit-scope.json", value => {
      value.allow.push({ prompt: "wave4-127", path: "packages/frontier-gates/gate-mutation.synthetic.ts", reason: "Synthetic unauthorized exception negative control." });
    }), /prospective scope exception lacks independent runner authorization/),
  selftest("frontier boundary selftests", "scripts/check-frontier-boundary.synthetic.test.mjs"),
  caseFor("runtime dependencies", "rejects a recon runtime dependency despite matching lock metadata",
    root => {
      const dep = { typescript: read(root, "package.json").devDependencies.typescript };
      editJson(root, "packages/solana/package.json", value => { value.dependencies = dep; });
      editJson(root, "package-lock.json", value => { value.packages["packages/solana"].dependencies = dep; });
    }, /packages\/solana: external runtime dependency in dependencies: typescript/),
  caseFor("licences and notices", "rejects a disallowed root licence even when manifest agrees with lockfile",
    root => {
      editJson(root, "package.json", value => { value.license = "GPL-3.0-only"; });
      editJson(root, "package-lock.json", value => { value.packages[""].license = "GPL-3.0-only"; });
    }, /root: missing or disallowed licence/),
  caseFor("SBOM", "rejects a dangling dependency edge after lock shape checks",
    root => {
      const dependency = { "synthetic-mutation-absent": "1.0.0" };
      editJson(root, "packages/solana/package.json", value => { value.dependencies = dependency; });
      editJson(root, "package-lock.json", value => { value.packages["packages/solana"].dependencies = dependency; });
    }, /unresolved dependencies dependency synthetic-mutation-absent from packages\/solana/),
  caseFor("secret scan", "rejects a repeated zero-symbol lexical marker; no key material",
    root => write(root, "gate-mutation.synthetic.json", JSON.stringify({ synthetic: true, marker: "1".repeat(88) }) + "\n"),
    /secret-scan: tree "gate-mutation\.synthetic\.json":1 \[base58\]/),
  caseFor("forbidden sources", "rejects a synthetic provenance marker without any forbidden source content",
    root => write(root, "gate-mutation.synthetic.json", JSON.stringify({ synthetic: true, provenance: "raydium-" + "sdk-V2" }) + "\n"),
    /forbidden-source: "gate-mutation\.synthetic\.json":1 \[raydium-sdk\]/),
  selftest("supply chain selftests", "scripts/supply-chain.test.mjs"),
  caseFor("recorded fixtures", "rejects a synthetic-only file placed in a recorded corpus",
    root => write(root, "fixtures/recorded/devnet/gate-mutation.synthetic.json", JSON.stringify({ synthetic: true }) + "\n"),
    /recorded fixture corpus rejected/),
  selftest("recorded fixture selftests", "scripts/capture-tx.synthetic.test.mjs"),
  selftest("observability SLO selftests", "scripts/slo.synthetic.test.mjs"),
  selftest("program drift selftests", "scripts/program-drift.synthetic.test.mjs"),
  selftest("perf-budgets selftests", "scripts/perf-budgets.synthetic.test.mjs"),
  caseFor("perf-budgets", "rejects a synthetic budget missing a required measurement-size row",
    root => editJson(root, "docs/perf-budgets.json", value => { value.sizes.pop(); }),
    /perf-budgets: budget: missing or extra rows/),
  caseFor("claims", "rejects a built claim citing a nonexistent registered test",
    root => editJson(root, "docs/claims.json", value => {
      value.items.find(item => item.status === "built").tests = ["synthetic mutation nonexistent test"];
    }), /cited test not found in its packages: synthetic mutation nonexistent test/),
];

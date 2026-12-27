// S127 synthetic negative controls. All writes are performed in the runner's disposable tree.
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

const MAP = "docs/research/bark-map.md";
function append(root, path, text) {
  appendFileSync(join(root, path), text, "utf8");
}
function edit(root, path, transform) {
  const file = join(root, path);
  const before = readFileSync(file, "utf8");
  const after = transform(before);
  if (after === before) throw new Error("synthetic mutation anchor missing: " + path);
  writeFileSync(file, after, "utf8");
}
function replace(root, path, anchor, text) {
  edit(root, path, source => source.replace(anchor, text));
}
function json(root, path, transform) {
  edit(root, path, source => {
    const value = JSON.parse(source);
    transform(value);
    return JSON.stringify(value, null, 2) + "\n";
  });
}
function failSuite(root, path) {
  // A failed test assertion is a negative control of the gate's exit propagation,
  // not evidence that every behavioural assertion in the existing suite is complete.
  append(root, path,
    '\n;(await import("node:test")).test("synthetic gate mutation control", () => {\n' +
    '  throw new Error("synthetic planted assertion failure");\n' +
    '});\n');
}
function stale(root, path) {
  append(root, path, "\nSynthetic mutation: stale generated artifact.\n");
}

export const CASES = [
  {
    gate: "map", description: "Cite an absent repository path in the research map.",
    mutate: root => append(root, MAP, "\nSynthetic mutation citation: docs/synthetic-gate-mutation-does-not-exist.md\n"),
    expect: /missing path: docs\/synthetic-gate-mutation-does-not-exist\.md/,
  },
  {
    gate: "calibration", description: "Change a frozen calibration golden threshold.",
    mutate: root => json(root, "docs/calibration-golden.json", value => { value.ruleA.threshold = -123; }),
    expect: /calibration numbers changed/,
  },
  {
    gate: "held-out evaluation", description: "Drift the frozen split artifact without changing its underlying observations.",
    mutate: root => append(root, "data/eval/split-ids.json", "\n"),
    expect: /frozen artifact mismatch: data\/eval\/split-ids\.json/,
  },
  {
    gate: "AstraSol model cards", description: "Remove required disclosure of a synthetic model card.",
    mutate: root => replace(root, "packages/evidence/dist/src/astrasol-modelcard.js",
      "calibrationReference: null,", "calibrationReference: undefined,"),
    expect: /AstraSol model-card registry does not satisfy the synthetic v1 contract/,
  },
  {
    gate: "system tests", description: "Plant a failing assertion in the compiled integration suite.",
    mutate: root => failSuite(root, "packages/integration/dist/test/evidence.test.js"),
    expect: /not ok [0-9]+ - synthetic gate mutation control/,
  },
  {
    gate: "e2e dry run", description: "Remove one named step from the frozen offline harness manifest.",
    mutate: root => json(root, "docs/e2e-golden.json", value => { value.steps.pop(); }),
    expect: /e2e step list changed/,
  },
  {
    gate: "unit tests", description: "Plant a failing assertion in a compiled unit suite.",
    mutate: root => failSuite(root, "packages/solana/dist/test/base58.test.js"),
    expect: /not ok [0-9]+ - synthetic gate mutation control/,
  },
  {
    gate: "serve doc", description: "Remove a documented serve flag from the metadata.",
    mutate: root => json(root, "docs/serve-flags.json", value => { value.flags.shift(); }),
    expect: /serve parses a flag with no description/,
  },
  {
    gate: "serve self test", description: "Make an offline localhost health response report unavailable status.",
    mutate: root => replace(root, "packages/server/dist/src/health.js",
      'status: degraded ? "degraded" : unobserved ? "unknown" : "ok",', 'status: "unknown",'),
    expect: /serve self-test failed/,
  },
  {
    gate: "cli", description: "Make the compiled CLI help omit the expected usage heading.",
    mutate: root => replace(root, "packages/cli/dist/src/legacy-args.js", '"Usage:"', '"Synthetic heading:"'),
    expect: /FAIL help prints usage - missing text: Usage:/,
  },
  {
    gate: "commands doc", description: "Drift the generated command reference.",
    mutate: root => stale(root, "docs/commands.md"),
    expect: /docs\/commands\.md is stale/,
  },
  {
    gate: "review attack surface", description: "Drift the generated review-surface inventory.",
    mutate: root => stale(root, "docs/review/attack-surface.md"),
    expect: /docs\/review\/attack-surface\.md is stale or missing/,
  },
  {
    gate: "routes doc", description: "Drift the generated route reference.",
    mutate: root => stale(root, "docs/routes.md"),
    expect: /docs\/routes\.md is stale/,
  },
  {
    // The drift the gate catches: the compiled table changed, the doc was not regenerated.
    gate: "lifecycle doc", description: "Rename one compiled transition guard without regenerating the lifecycle reference.",
    mutate: root => replace(root, "packages/lifecycle/dist/src/table.js", 'guard: "validateDraft",', 'guard: "syntheticUnregeneratedGuard",'),
    expect: /docs\/lifecycle\.md is stale; run node scripts\/lifecycle-doc\.mjs after build/,
  },
  {
    gate: "OpenAPI contract", description: "Add an unreviewed required query parameter to the read-only health contract and regenerate both artifacts.",
    mutate: (root, settings) => {
      replace(root, "packages/api/dist/src/wire-legacy.js",
        '"/health": { response: ref("LegacyHealth") },',
        '"/health": { response: ref("LegacyHealth"), query: { syntheticControl: { required: true, schema: str } } },');
      // Regenerate in the disposable tree, so mere artifact drift cannot satisfy the test.
      const generated = spawnSync(process.execPath, ["scripts/openapi.mjs", "--write"], {
        cwd: root, env: settings, encoding: "utf8", timeout: 60_000,
      });
      if (generated.status !== 0) throw new Error("synthetic OpenAPI regeneration failed");
    },
    expect: /GET \/health: required parameter added: query:syntheticControl/,
  },
  {
    gate: "api-client-drift", description: "Drift the generated client artifact.",
    mutate: root => append(root, "packages/api-client/src/generated.ts", "\n// Synthetic stale client control.\n"),
    expect: /packages\/api-client\/src\/generated\.ts is stale/,
  },
  {
    gate: "api-client-drift selftests", description: "Plant a failing assertion in the client generator selftest suite.",
    mutate: root => failSuite(root, "scripts/gen-api-client.synthetic.test.mjs"),
    expect: /not ok [0-9]+ - synthetic gate mutation control/,
  },
  {
    gate: "api-docs", description: "Drift the generated API reference.",
    mutate: root => stale(root, "docs/api-reference.md"),
    expect: /API reference stale/,
  },
  {
    gate: "api-changelog", description: "Edit text within an autogenerated contract comparison.",
    mutate: root => replace(root, "docs/api-changelog.md",
      /^(## Automated comparison .*)$/m, "$1 (synthetic drift)"),
    expect: /(?:historical autogenerated changelog entry is corrupt|docs\/api-changelog\.md is stale)/,
  },
  {
    gate: "api-docs selftests", description: "Plant a failing assertion in the API-docs generator selftest suite.",
    mutate: root => failSuite(root, "scripts/gen-api-docs.synthetic.test.mjs"),
    expect: /not ok [0-9]+ - synthetic gate mutation control/,
  },
  {
    gate: "plan", description: "Add a done item without an evidence path.",
    mutate: root => append(root, MAP, "\n- [done] Synthetic gate mutation without evidence.\n"),
    expect: /a done item cites no path: - \[done\] Synthetic gate mutation/,
  },
  {
    gate: "blockers", description: "Remove one unverified claim's matching blocker entry.",
    mutate: root => json(root, "docs/blockers.json", value => { value.claims.shift(); }),
    expect: /unverified claim with no blocker entry:/,
  },
  {
    gate: "sources", description: "Duplicate a source appendix row (offline only).",
    mutate: root => edit(root, MAP, source => {
      const index = source.indexOf("## Appendix B: source index");
      if (index < 0) throw new Error("synthetic source appendix anchor missing");
      return source.slice(0, index) + source.slice(index).replace(/^\| \S+ \| <[^>]+> \| \d{4}-\d{2}-\d{2} \|$/m, "$&\n$&");
    }),
    expect: /appendix repeats a URL 2 times:/,
  },
  {
    gate: "urls", description: "Introduce an unallowlisted documentation host (reserved invalid domain).",
    mutate: root => append(root, "docs/gate-mutation.synthetic.md",
      "\nSynthetic documentation citation: https://gate-mutation-unlisted.invalid/\n"),
    expect: /gate-mutation-unlisted\.invalid is named.*neither a bibliography host nor an allowlisted exception/,
  },
  {
    gate: "findings refs", description: "Cite a finding number not present in the research map.",
    mutate: root => append(root, "docs/gate-mutation.synthetic.md", "\nSynthetic unknown finding reference: F999.\n"),
    expect: /cites F999, which the map does not have/,
  },
  {
    gate: "ranks", description: "Give a ranked row a duplicate position.",
    mutate: root => edit(root, MAP, source => {
      const index = source.indexOf("## Final synthesis: top 25, re-derived against the ledger");
      if (index < 0) throw new Error("synthetic final synthesis anchor missing");
      return source.slice(0, index) + source.slice(index).replace(/^\| 2 \|/m, "| 1 |");
    }),
    expect: /final ranking repeats a rank/,
  },
  {
    gate: "ledger refs", description: "Change one final ranking row to refer to an absent ledger item.",
    mutate: root => edit(root, MAP, source => {
      const index = source.indexOf("## Final synthesis: top 25, re-derived against the ledger");
      if (index < 0) throw new Error("synthetic final synthesis anchor missing");
      return source.slice(0, index) + source.slice(index).replace(/^(\| 1 \| [^|]+ \| )#\d+ \|/m, "$1#999 |");
    }),
    expect: /row 1 cites #999, which is not a ledger item/,
  },
  {
    gate: "matrix", description: "Change the claimed capability-matrix cell count.",
    mutate: root => replace(root, MAP, /^(Across \d+ competitors and \d+ capabilities: )\d+ cells/m, "$19999 cells"),
    expect: /matrix distribution is stale/,
  },
  {
    gate: "verification index", description: "Drift the generated verification index.",
    mutate: root => stale(root, "docs/verification.md"),
    expect: /docs\/verification\.md is stale/,
  },
  {
    gate: "validator", description: "Hide the validator toolchain with an empty synthetic home and PATH.",
    mutate: () => {},
    env: root => ({ HOME: root, PATH: root }),
    expectedStatus: 0,
    advisory: true,
    evidence: "The preflight intentionally exits zero when unavailable; an explicit SKIPPED warning, not failure, is the advertised behavior.",
    expect: /SKIPPED - missing toolchain/,
  },
  {
    gate: "unverified", description: "Remove one unverified claim's blocker text.",
    mutate: root => json(root, "docs/unverified.json", value => { value.claims[0].blocker = ""; }),
    expect: /missing or empty blocker/,
  },
];

#!/usr/bin/env node
/**
 * Do the guards actually guard?
 *
 * scripts/claims.mjs and scripts/index.mjs both compare a generated artifact to the repository. A
 * checker that has never failed is a checker nobody knows works, so this deliberately corrupts each
 * artifact, runs the real checker, and requires it to fail - then restores the file.
 *
 * Mutations are applied in place because the scripts read process.cwd(). Every mutation is inside a
 * try/finally that restores the original bytes. Frontier registry controls use an isolated
 * temporary tree so malformed markers never need to be written into the real sources.
 *
 * Usage: node scripts/selftest.mjs
 */

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrationProblems, referenceSchemaProblems, repositoryProblems } from "./migrations-check.mjs";
import { packageFrontiers } from "./package-sections.mjs";
import { GATES, LIGHT_GATES, spawnInWorker } from "./check-all.mjs";
import { HEAVY_GATE_DOCS, HEAVY_READ_DOCS, classify, lightEligible } from "./ci-tier.mjs";

const ROOT = process.cwd();
const results = [];

function read(relative) {
  return readFileSync(join(ROOT, relative), "utf8");
}

function write(relative, content) {
  writeFileSync(join(ROOT, relative), content, "utf8");
}

/** The checker's path and arguments: `--check` unless the script names arguments of its own. */
function checkerArgs(script) {
  const [file, ...args] = script.split(/\s+/);
  const path = join(ROOT, "scripts", file);
  if (!existsSync(path)) throw new Error("checker does not exist: " + path);
  return [path, ...(args.length === 0 ? ["--check"] : args)];
}

/**
 * The environment of the mutation runs. On a CI push to main, scripts/counts.mjs
 * (registersDriftNoticeOnly) turns package-derived aggregate drift into a notice, so a planted
 * README count or package row would pass and the case would prove nothing. The mutations run
 * without GITHUB_EVENT_NAME and GITHUB_REF, so they always meet the strict gates. The real-tree
 * runs below keep the CI environment, as check-all's own index and counts gates do.
 */
const MUTATION_ENV = Object.fromEntries(Object.entries(process.env)
  .filter(([name]) => name !== "GITHUB_EVENT_NAME" && name !== "GITHUB_REF"));

/** Runs a checker and returns its exit code. */
function run(script, env = process.env) {
  const args = checkerArgs(script);
  try {
    execFileSync(process.execPath, args, { cwd: ROOT, stdio: "pipe", env });
    return 0;
  } catch (error) {
    if (typeof error.status !== "number") throw error;
    return error.status;
  }
}

/**
 * ci-24: run(script) on a worker thread. It resolves to the same exit code.
 * spawnInWorker (check-all.mjs) makes the spawnSync call that execFileSync makes in run().
 * Same command, arguments and options, so the same child.
 * execFileSync throws unless the child exits 0, and run() returns that thrown numeric status.
 * So a numeric status is the answer here. A signal or a failed start throws, as in run().
 */
function runInBackground(script) {
  const args = checkerArgs(script);
  return spawnInWorker(process.execPath, args, { cwd: ROOT, stdio: "pipe" }).then(result => {
    if (typeof result.status === "number") return result.status;
    throw result.error ?? new Error("Command failed: " + [process.execPath, ...args].join(" ") + " (" + result.signal + ")");
  });
}

function mutation(name, mutate, restore, script, expect) {
  const original = read(mutate.file);
  const changed = mutate.to(original);
  if (changed === original) {
    results.push({ name, script, passed: false, expect: expect + "; mutation did not change the input" });
    return;
  }
  let exitCode = 0;
  let unchanged;
  try {
    write(mutate.file, changed);
    exitCode = run(script, MUTATION_ENV);
    unchanged = read(mutate.file) === changed;
  } finally {
    write(mutate.file, original);
  }
  const passed = exitCode !== 0 && unchanged;
  results.push({ name, script, passed, expect });
}

// 1. the package index must notice a package that does not exist
mutation(
  "package index rejects an invented package",
  {
    file: "docs/package-index.md",
    to: (original) => original + "\n| fake-package | 99 | item 99 |\n",
  },
  null,
  "index.mjs",
  "index check fails",
);

// 2. the claim ledger must notice a package that does not exist
const ledgerPath = "docs/claims.json";
mutation(
  "claim ledger rejects a package that does not exist",
  {
    file: ledgerPath,
    to: (original) => {
      const ledger = JSON.parse(original);
      ledger.items[0].packages = ["package-that-does-not-exist"];
      return JSON.stringify(ledger, null, 2) + "\n";
    },
  },
  null,
  "claims.mjs",
  "claims check fails",
);

// 3. the claim ledger must notice a cited path that does not exist
mutation(
  "claim ledger rejects a dangling evidence path",
  {
    file: ledgerPath,
    to: (original) => {
      const ledger = JSON.parse(original);
      ledger.items[0].evidence = "documented in docs/this-file-was-renamed.md and nowhere else";
      return JSON.stringify(ledger, null, 2) + "\n";
    },
  },
  null,
  "claims.mjs",
  "claims check fails",
);

// 3b. the claims check only reads (ci-19). Its verdict comes from docs/claims.json and the test
// sources, so --check must leave docs/claims.md byte for byte as it found it: on the real tree, on a
// corrupted ledger that still fails, and on a stale document. The corrupted ledger also renames its
// item, so a check that wrote the file again could not leave it unchanged.
{
  const generated = "docs/claims.md";
  const before = read(generated);
  const record = (name, passed, expect) => results.push({ name, script: "claims.mjs", passed, expect });
  try {
    record("claim ledger check leaves docs/claims.md unchanged", run("claims.mjs") === 0 && read(generated) === before,
      "the real tree passes and --check does not write docs/claims.md");
    const ledger = read(ledgerPath);
    const corrupted = JSON.parse(ledger);
    corrupted.items[0].title = "synthetic renamed item";
    corrupted.items[0].packages = ["package-that-does-not-exist"];
    let failing = 0;
    try {
      write(ledgerPath, JSON.stringify(corrupted, null, 2) + "\n");
      failing = run("claims.mjs");
    } finally {
      write(ledgerPath, ledger);
    }
    record("claim ledger check fails a corrupted ledger without writing", failing !== 0 && read(generated) === before,
      "claims check fails and docs/claims.md is not rewritten");
    const stale = before + "synthetic stale line\n";
    write(generated, stale);
    run("claims.mjs");
    record("claim ledger check never heals docs/claims.md", read(generated) === stale,
      "check mode leaves a stale docs/claims.md as it is; only the generator writes it");
  } finally {
    write(generated, before);
  }
}

// 3. the map must notice a path that does not exist
mutation(
  "map references reject a missing document",
  {
    file: "docs/research/bark-map.md",
    to: (original) => original + "\nSee docs/this-document-does-not-exist.md for details.\n",
  },
  null,
  "map-check.mjs",
  "map check fails",
);

// 5. a stale status in the map's ranked table must fail map-check
mutation(
  "map ranked status drift",
  {
    file: "docs/research/bark-map.md",
    to: (original) =>
      original.replace(
        "| 1 | Indexer emitting @bark/stream envelopes | #24 | partial-code |",
        "| 1 | Indexer emitting @bark/stream envelopes | #24 | built |",
      ),
  },
  null,
  "map-check.mjs",
  "ranked status mismatch fails",
);
// 6. a stale test count in the map's prose must fail map-check
mutation(
  "map prose test count drift",
  {
    file: "docs/research/bark-map.md",
    to: (original) => {
      const match = original.match(/\*\*(\d+) unit tests\*\*/);
      return match === null ? original : original.replace(match[0], "**" + (Number(match[1]) + 7) + " unit tests**");
    },
  },
  null,
  "map-check.mjs",
  "stale test count fails",
);

// 7. a matrix cell outside the vocabulary must fail map-check
mutation(
  "matrix cell vocabulary drift",
  {
    file: "docs/research/bark-map.md",
    to: (original) => original.replace("| Token discovery | V |", "| Token discovery | XYZ |"),
  },
  null,
  "map-check.mjs",
  "unknown matrix symbol fails",
);

// 8. an audit row citing a finding that does not exist must fail map-check
mutation(
  "audit citation drift",
  {
    file: "docs/research/bark-map.md",
    to: (original) => original.replace("| BonkBot | Deep - 1% fee, 13 cashback tiers, 3-level referral | F28, F29, F30 |", "| BonkBot | Deep - 1% fee, 13 cashback tiers, 3-level referral | F28, F29, F99 |"),
  },
  null,
  "map-check.mjs",
  "unknown finding citation fails",
);

// 9. an open-question row citing a finding that does not exist must fail map-check
mutation(
  "open question citation drift",
  {
    file: "docs/research/bark-map.md",
    to: (original) => original.replace("with effective rates per million calls (F45, F49)", "with effective rates per million calls (F45, F99)"),
  },
  null,
  "map-check.mjs",
  "unknown question citation fails",
);

// 10. a gap with no finding behind it must fail map-check
mutation(
  "gap without evidence",
  {
    file: "docs/research/bark-map.md",
    to: (original) => original.replace("and a large trust win (F64).", "and a large trust win."),
  },
  null,
  "map-check.mjs",
  "uncited gap fails",
);

// 8. the CLI harness must fail when one of its expectations is wrong
mutation(
  "cli check catches a wrong expectation",
  {
    file: "scripts/cli-check.mjs",
    to: (original) => original.replace('contains: "no delivery was attempted"', 'contains: "a string that never appears"'),
  },
  null,
  "cli-check.mjs",
  "cli check reports a failure",
);

// 8b. a renamed JSON key must fail, so the key assertions are not decoration
mutation(
  "cli json key renamed",
  {
    file: "scripts/cli-check.mjs",
    to: (original) => original.replace('jsonKeys: ["symbol", "mode", "resolution", "capturedAt", "source"]', 'jsonKeys: ["symbol", "mode", "resolutionx", "capturedAt", "source"]'),
  },
  null,
  "cli-check.mjs",
  "json key assertion fails",
);

// 9. the verification index must notice a gate it no longer describes
mutation(
  "verification index drift",
  {
    file: "docs/verification.json",
    to: (original) => original.replace('"command": "npm ci"', '"command": "npm ci --frozen"'),
  },
  null,
  "verify-index.mjs",
  "undescribed or stale gate fails",
);

// 10. a command reference that disagrees with the CLI must fail
mutation(
  "command reference drift",
  {
    file: "docs/commands.json",
    to: (original) => original.replace('"name": "resolve"', '"name": "resolve-old"'),
  },
  null,
  "commands-doc.mjs",
  "undescribed or stale command fails",
);

// 11. a command claiming a checked JSON shape without a case must fail
mutation(
  "json coverage claim without a case",
  {
    file: "docs/commands.json",
    to: (original) => {
      const parsed = JSON.parse(original);
      for (const command of parsed.commands) {
        if (command.name === "capture") command.json = { covered: true };
      }
      return JSON.stringify(parsed, null, 2) + String.fromCharCode(10);
    },
  },
  null,
  "commands-doc.mjs",
  "check json coverage rule fails",
);

// A top-level JSON case does not cover its sibling read subcommands.
mutation(
  "read subcommand JSON coverage cannot be inferred from another subcommand",
  {
    file: "scripts/cli-check.mjs",
    to: (original) => original.replace(
      'name: "creator evidence JSON", args: ["evidence", "creator", seedDeveloper, "--data-dir", seedDir, "--json"], code: 0, jsonKeys:',
      'name: "creator evidence JSON", args: ["evidence", "creator", seedDeveloper, "--data-dir", seedDir, "--json"], code: 0, ignoredKeys:',
    ),
  },
  null,
  "commands-doc.mjs",
  "missing read subcommand JSON shape fails",
);

mutation(
  "read parser strict allowlist drift",
  {
    file: "packages/cli/src/read-cmd.ts",
    to: (original) => original.replace("strict: true, allowPositionals: true", "strict: false, allowPositionals: true"),
  },
  null,
  "commands-doc.mjs",
  "non-strict parser fails",
);

mutation("read CLI schema metadata drift", {
  file: "docs/cli-schemas/project-list.schema.json",
  to: (original) => original.replace("draft/2020-12/schema", "draft/2019-09/schema"),
}, null, "commands-doc.mjs --check", "changed output schema draft fails");

// 12. a route reference that drifts from the table must fail
mutation(
  "route reference drift",
  {
    file: "docs/routes.md",
    to: (original) => original.replace("| GET | /health |", "| GET | /healthz |"),
  },
  null,
  "routes-doc.mjs",
  "stale route reference fails",
);

// 13. a done item citing a missing path must fail
mutation(
  "plan done-item citation",
  {
    file: "docs/research/bark-map.md",
    to: (original) => original + String.fromCharCode(10) + "- [done] invented item (docs/does-not-exist.md)" + String.fromCharCode(10),
  },
  null,
  "plan-check.mjs",
  "done item with a missing path fails",
);

// 14. an unverified claim without a blocker entry must fail
mutation(
  "blocker register gap",
  {
    file: "docs/blockers.json",
    to: (original) => {
      const parsed = JSON.parse(original);
      parsed.claims = parsed.claims.filter((entry) => entry.id !== "latency");
      return JSON.stringify(parsed, null, 2) + String.fromCharCode(10);
    },
  },
  null,
  "blockers-check.mjs",
  "claim without a blocker fails",
);

// 15. an appendix row no finding cites must fail the offline source check
mutation(
  "uncited appendix row",
  {
    file: "docs/research/bark-map.md",
    to: (original) => original
      .replace(/(Every URL cited in this report\. )(\d+)( unique sources, last-checked dates in the table: )(\d+)( resolve)/,
        (_, start, total, label, resolved, suffix) => start + (Number(total) + 1) + label + (Number(resolved) + 1) + suffix)
      .replace("| Status | Source | Last checked |\n| --- | --- | --- |", "| Status | Source | Last checked |\n| --- | --- | --- |\n| 200 | <https://not-cited.invalid/> | 2026-12-04 |"),
  },
  null,
  "sources-check.mjs --offline",
  "uncited appendix row fails",
);

mutation("invalid source last-checked date", {
  file: "docs/research/bark-map.md",
  to: (original) => original.replace(/\| (\S+) \| <([^>]+)> \| \d{4}-\d{2}-\d{2} \|/, "| $1 | <$2> | 2026-02-31 |"),
}, null, "sources-check.mjs --offline", "invalid source observation date fails offline");

// 16. a docs URL with no bibliography host and no exception must fail
mutation(
  "unlisted docs host",
  {
    file: "docs/serve.md",
    to: (original) => original + String.fromCharCode(10) + "See https://unlisted.invalid/x for details." + String.fromCharCode(10),
  },
  null,
  "urls-check.mjs",
  "unlisted host fails",
);

// 17. an exception whose namedIn document does not contain the host must fail
mutation(
  "allowlist namedIn mismatch",
  {
    file: "docs/url-allowlist.json",
    to: (original) => {
      const parsed = JSON.parse(original);
      for (const entry of parsed.entries) {
        if (entry.host === "bark.example") entry.namedIn = "docs/serve.md";
      }
      return JSON.stringify(parsed, null, 2) + String.fromCharCode(10);
    },
  },
  null,
  "urls-check.mjs",
  "namedIn document without the host fails",
);

// 18. a reference to a finding that does not exist must fail
mutation(
  "unknown finding reference",
  {
    file: "docs/serve.md",
    to: (original) => original + String.fromCharCode(10) + "See F999 for details." + String.fromCharCode(10),
  },
  null,
  "findings-refs-check.mjs",
  "reference to a missing finding fails",
);

// 19. a finding citing a finding that does not exist must fail
mutation(
  "unknown finding reference in the map",
  {
    file: "docs/research/bark-map.md",
    to: (original) => original + String.fromCharCode(10) + "See F999 for the missing case." + String.fromCharCode(10),
  },
  null,
  "findings-refs-check.mjs",
  "self-reference to a missing finding fails",
);

// 20. a duplicated rank in a top-25 list must fail
mutation(
  "duplicate rank",
  {
    file: "docs/research/bark-map.md",
    to: (original) => original.replace("| 5 | Order entry surface", "| 4 | Order entry surface"),
  },
  null,
  "ranks-check.mjs",
  "duplicate rank fails",
);

// 21. a ranking status that disagrees with the ledger must fail
mutation(
  "ranking status disagrees with the ledger",
  {
    file: "docs/research/bark-map.md",
    to: (original) => original.replace("| 1 | Indexer emitting @bark/stream envelopes | #24 | partial-code |", "| 1 | Indexer emitting @bark/stream envelopes | #24 | partial-deploy |"),
  },
  null,
  "ledger-refs-check.mjs",
  "status drift from the ledger fails",
);

// 22. a matrix cell edited without its distribution must fail
mutation(
  "matrix distribution drift",
  {
    file: "docs/research/bark-map.md",
    to: (original) => original.replace("| Token discovery | V |", "| Token discovery | ? |"),
  },
  null,
  "matrix-check.mjs",
  "edited cell without the sentence fails",
);

// 23. a duplicated index row must fail, not be collapsed by a Set
mutation(
  "duplicate findings index row",
  {
    file: "docs/research/bark-map.md",
    to: (original) => original.replace(/^\| F01 \|.*$/m, (row) => row + "\n" + row),
  },
  null,
  "map-check.mjs",
  "duplicate index row fails",
);

// 24. two blocker entries for one claim must fail
mutation(
  "duplicate blocker entry",
  {
    file: "docs/blockers.json",
    to: (original) => {
      const parsed = JSON.parse(original);
      parsed.claims.push({ ...parsed.claims[1] });
      return JSON.stringify(parsed, null, 2) + String.fromCharCode(10);
    },
  },
  null,
  "blockers-check.mjs",
  "duplicate claim entry fails",
);

// 25. a command described twice must fail
mutation(
  "duplicate command entry",
  {
    file: "docs/commands.json",
    to: (original) => {
      const parsed = JSON.parse(original);
      parsed.commands.push({ ...parsed.commands[0] });
      return JSON.stringify(parsed, null, 2) + String.fromCharCode(10);
    },
  },
  null,
  "commands-doc.mjs --check",
  "duplicate command fails",
);

// 26. a CI step pasted twice must fail, not run twice quietly
mutation(
  "duplicate ci step",
  {
    file: ".github/workflows/ci.yml",
    to: (original) => original + "      - run: node scripts/gate-shards.mjs merge dist/gate-shards" + String.fromCharCode(10),
  },
  null,
  "verify-index.mjs --check",
  "duplicate CI step fails",
);

// 27. a timed gate that is not a described command must fail
mutation(
  "undescribed timed gate",
  {
    file: "scripts/gate-timings.mjs",
    to: (original) => original.replace("const gates = [", "const gates = [" + String.fromCharCode(10) + '  ["bogus", ["scripts/bogus.mjs"]],'),
  },
  null,
  "verify-index.mjs --check",
  "undescribed timed gate fails",
);

// 28. a serve flag that is parsed but undescribed must fail
mutation(
  "undescribed serve flag",
  {
    file: "scripts/serve.mjs",
    to: (original) => original + String.fromCharCode(10) + 'const debugFlag = arg("debug", null);' + String.fromCharCode(10),
  },
  null,
  "serve-doc.mjs --check",
  "undescribed serve flag fails",
);

// 29. a flag a CLI source uses but the guard does not know must fail
mutation(
  "cli guard drift",
  {
    file: "packages/cli/src/basis.ts",
    to: (original) => original + String.fromCharCode(10) + 'const unusedFlag = "--bogus";' + String.fromCharCode(10),
  },
  null,
  "commands-doc.mjs --check",
  "guard list drift fails",
);

// 30. a stale findings count in the index sentence must fail
mutation(
  "findings index count drift",
  {
    file: "docs/research/bark-map.md",
    to: (original) => original.replace("All 75 findings with the chapter", "All 51 findings with the chapter"),
  },
  null,
  "map-check.mjs",
  "stale findings count fails",
);

// 31. a stale test count in the README must fail the same check as the map
mutation(
  "readme test count drift",
  {
    file: "README.md",
    to: (original) => original.replace(/All \d+ tests run offline/, "All 800 tests run offline"),
  },
  null,
  "index.mjs --check",
  "stale README count fails",
);

// 32. a stale findings count in the newcomer file must fail
mutation(
  "state findings count drift",
  {
    file: "docs/state-of-the-project.md",
    to: (original) => original.replace("**75 findings", "**67 findings"),
  },
  null,
  "index.mjs --check",
  "stale newcomer count fails",
);

// 33. a hand-edited README package row must fail the same check
mutation(
  "readme package table drift",
  {
    file: "README.md",
    to: (original) => original.replace("| [@bark/solana](packages/solana) |", "| [@bark/solana](packages/solana) | hand-edited | "),
  },
  null,
  "index.mjs --check",
  "stale README table fails",
);

// The generator must reject stale numbers without healing the file in check mode.
for (const [file, pattern, replacement] of [
  ["README.md", /All (\d+) tests run offline/, (_, count) => "All " + (Number(count) + 1) + " tests run offline"],
  ["docs/state-of-the-project.md", /\*\*(\d+) findings/, (_, count) => "**" + (Number(count) + 1) + " findings"],
  ["docs/research/bark-map.md", /(\d+)-step e2e/, (_, count) => (Number(count) + 1) + "-step e2e"],
]) {
  mutation("generated count drift in " + file, { file, to: (original) => original.replace(pattern, replacement) }, null,
    "counts.mjs --check", "stale generated count fails without changing the input");
}

mutation("map and package-index totals disagree", {
  file: "docs/package-index.md",
  to: (original) => original.replace(/\*\*Totals:\*\* (\d+) packages, (\d+) tests/,
    (_, packages, tests) => "**Totals:** " + packages + " packages, " + (Number(tests) + 1) + " tests"),
}, null, "map-check.mjs", "standalone map check rejects stale index totals");

// ci-05 gives every automatic step an `if:` line (owner pick Q3, 9 Dec 2026; CPU
// plan B, 10 Dec 2026). Remove a whole step, its first line and every more
// indented line, so the schema mismatch, not a dangling key, fails the check.
function withoutCiStep(original, firstLine) {
  const match = firstLine.exec(original);
  if (match === null) return original;
  const rest = original.slice(match.index + match[0].length);
  return original.slice(0, match.index) + rest.slice(/^(?: {8,}\S.*\n)*/.exec(rest)[0].length);
}
const ciRunStep = command => new RegExp("^ {6}- run: " + command.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\n", "m");

// CI must use the complete aggregate unchanged, not resume from a later gate or a stale copy.
mutation("CI replaces the shards with a later start of the local gates", {
  file: ".github/workflows/ci.yml",
  to: (original) => original.replace("- run: node scripts/gate-shards.mjs run ${{ matrix.shard }}", "- run: npm run check -- --from map"),
}, null, "verify-index.mjs --check", "CI/local gate mismatch fails");
// ci-30: the matrix must hold the whole shard plan, and only the merged results may decide.
mutation("CI drops a gate shard", {
  file: ".github/workflows/ci.yml",
  to: (original) => original.replaceAll('"unit-3", ', ""),
}, null, "verify-index.mjs --check", "every shard of the plan runs");
mutation("CI gates ignore the shard results", {
  file: ".github/workflows/ci.yml",
  to: (original) => original.replace("run: node scripts/gate-shards.mjs merge dist/gate-shards", "run: node scripts/gate-shards.mjs merge dist/gate-shards || true"),
}, null, "verify-index.mjs --check", "a failed gate fails the gates leg");
// ci-32: the build job must compile from nothing, or its digest proves nothing about the shards' cached output.
mutation("CI build job starts from the build cache", {
  file: ".github/workflows/ci.yml",
  to: (original) => original.replace("      - run: npm run build\n", "      - uses: actions/cache/restore@v4\n        with:\n          path: packages/*/dist\n          key: any\n      - run: npm run build\n"),
}, null, "verify-index.mjs --check", "the digest comes from a build that used no cache");
mutation("a gate in no CI shard", {
  file: "scripts/gate-shards.mjs",
  to: (original) => original.replace('?? "pool"', '?? "none"'),
}, null, "verify-index.mjs --check", "every gate of the manifest is in a shard");
mutation("CI commit-scope event range missing", {
  file: ".github/workflows/ci.yml",
  to: (original) => original.replace(/^ *BARK_COMMIT_SCOPE_BASE:.*\n/m, ""),
}, null, "verify-index.mjs --check", "missing CI commit-scope base fails");
mutation("CI advisory performance measurement missing", {
  file: ".github/workflows/ci.yml",
  to: (original) => original.replace(/^ *BARK_PERF_RUN:.*\n/m, ""),
}, null, "verify-index.mjs --check", "CI must explicitly opt in to advisory measurement");
mutation("CI enforces timing noise", {
  file: ".github/workflows/ci.yml",
  to: (original) => original.replace("BARK_PERF_RUN:", "BARK_PERF_ENFORCE:"),
}, null, "verify-index.mjs --check", "CI must keep timing comparison advisory");
mutation("CI synthetic report upload path broadened", {
  file: ".github/workflows/ci.yml",
  to: (original) => original.replace("path: dist/perf-budgets-report.synthetic.json", "path: dist/"),
}, null, "verify-index.mjs --check", "CI must upload only the exact allowlisted report paths");
mutation("local gate missing from CI verification index", {
  file: "scripts/check-all.mjs",
  to: (original) => original.replace('  ["map", ["node", "scripts/map-check.mjs"]],\n', ""),
}, null, "verify-index.mjs --check", "a local gate removed without regenerating the CI index fails");
mutation("CI typecheck missing", {
  file: ".github/workflows/ci.yml",
  to: (original) => withoutCiStep(original, ciRunStep("npm run typecheck")),
}, null, "verify-index.mjs --check", "a missing CI typecheck fails");
mutation("CI lockfile preflight missing", {
  file: ".github/workflows/ci.yml",
  to: (original) => withoutCiStep(original, ciRunStep("node scripts/lockfile-check.mjs")),
}, null, "verify-index.mjs --check", "a missing pre-install lockfile check fails");
mutation("CI shallow checkout", {
  file: ".github/workflows/ci.yml",
  to: (original) => original.replace("fetch-depth: 0", "fetch-depth: 1"),
}, null, "verify-index.mjs --check", "a shallow checkout fails");
mutation("CI base ref preflight missing", {
  file: ".github/workflows/ci.yml",
  to: (original) => withoutCiStep(original, /^ {6}- run: test .*git rev-parse.*\n/m),
}, null, "verify-index.mjs --check", "a missing base ref check fails");
mutation("CI checkout credentials persisted", {
  file: ".github/workflows/ci.yml",
  to: (original) => original.replace("persist-credentials: false", "persist-credentials: true"),
}, null, "verify-index.mjs --check", "checkout credentials must not persist");
mutation("CI Node matrix loses a supported leg", {
  file: ".github/workflows/ci.yml",
  to: (original) => original.replace("node: [22, 24]", "node: [22]"),
}, null, "verify-index.mjs --check", "both Node 22 and Node 24 must run the job");
mutation("CI setup-node ignores the matrix", {
  file: ".github/workflows/ci.yml",
  to: (original) => original.replace("node-version: ${{ matrix.node }}", "node-version: 22"),
}, null, "verify-index.mjs --check", "both legs must actually use their matrix Node version");
mutation("CI main fetch missing", {
  file: ".github/workflows/ci.yml",
  to: (original) => original.replace(/^ {6}- uses: actions\/checkout@v4\n(?: {8}if: .*\n)? {8}with:\n {10}ref: refs\/heads\/main\n {10}fetch-depth: 0\n {10}persist-credentials: false\n/m, ""),
}, null, "verify-index.mjs --check", "explicit authenticated main fetch must precede verification of the event commit");
mutation("CI event checkout credentials persisted", {
  file: ".github/workflows/ci.yml",
  to: (original) => original.replace(/(ref: \$\{\{ github\.sha \}\}\n {10}fetch-depth: 0\n {10}persist-credentials: )false/, "$1true"),
}, null, "verify-index.mjs --check", "neither checkout may persist credentials");
// Intentional overlap (ci-05, narrowed by ci-07/T3 t296): the direct unit job and
// system's test:system step run on the nightly schedule and on a dispatch, next to
// the aggregate; system's e2e script runs on every full run. On every other run the
// aggregate in the shards is the only run of the workspace, system and offline
// e2e dry-run suites, so it must keep each of them.
for (const command of ["npm test", "npm run test:system", "node scripts/e2e.mjs"]) {
  mutation("CI direct suite missing: " + command, {
    file: ".github/workflows/ci.yml",
    to: (original) => withoutCiStep(original, ciRunStep(command)),
  }, null, "verify-index.mjs --check", "nightly runs keep every direct suite on both Node versions");
}
for (const [gate, command] of [["unit tests", '["npm", "test"]'], ["system tests", '["npm", "run", "test:system"]'], ["e2e dry run", '["node", "scripts/e2e.mjs", "--dry-run", "--check"]']]) {
  mutation("CI aggregate loses its " + gate + " gate", {
    file: "scripts/check-all.mjs",
    to: (original) => original.replace('  ["' + gate + '", ' + command + '],\n', ""),
  }, null, "verify-index.mjs --check", "on other pull requests, the Node 22 shards are the only run of this suite");
}
const heavyOrFull = "needs.changes.outputs.tier == 'full' || (needs.changes.outputs.tier == 'heavy' && matrix.node == 22)";
mutation("CI pull requests skip the aggregate", {
  file: ".github/workflows/ci.yml",
  to: (original) => original.replace("      - name: Run npm run check\n        if: " + heavyOrFull + "\n", "      - name: Run npm run check\n        if: needs.changes.outputs.tier == 'full'\n"),
}, null, "verify-index.mjs --check", "gates (22) judges every gate on every pull request that is not light");
mutation("CI measures perf on every pull request", {
  file: ".github/workflows/ci.yml",
  to: (original) => original.replace("BARK_PERF_RUN: ${{ env.BARK_CI_TRUNK }}", 'BARK_PERF_RUN: "1"'),
}, null, "verify-index.mjs --check", "only trunk runs take the perf measurement");
mutation("CI full runs lose the Node 24 system leg", {
  file: ".github/workflows/ci.yml",
  to: (original) => original.replaceAll("        if: needs.changes.outputs.tier == 'full'\n", "        if: needs.changes.outputs.tier == 'full' && matrix.node == 22\n"),
}, null, "verify-index.mjs --check", "full runs keep Node 24");
mutation("CI duplicate aggregate workspace suite", {
  file: "scripts/check-all.mjs",
  to: (original) => original.replace('  ["unit tests", ["npm", "test"]],\n', '  ["unit tests", ["npm", "test"]],\n  ["unit tests again", ["npm", "test"]],\n'),
}, null, "verify-index.mjs --check", "intentional overlap does not permit a second run in one phase");
// ci-07 (T3 t296, 13 Dec 2026): the two tiers. The schema pins the light job's
// condition, the tier output, the CI result aggregate and the runner's marker.
mutation("CI light subset outside the light tier", {
  file: ".github/workflows/ci.yml",
  to: (original) => original.replace("      - run: node scripts/check-all.mjs --tier light\n        if: needs.changes.outputs.tier == 'light'\n", "      - run: node scripts/check-all.mjs --tier light\n"),
}, null, "verify-index.mjs --check", "the light subset runs only on the light tier");
mutation("CI pull requests always light", {
  file: ".github/workflows/ci.yml",
  to: (original) => original.replace("&& 'full' || steps.classify.outputs.tier", "&& 'full' || 'light'"),
}, null, "verify-index.mjs --check", "a pull request takes the light tier only from the classifier");
mutation("CI result skipped after a failure", {
  file: ".github/workflows/ci.yml",
  to: (original) => original.replace("if: ${{ always() }}", "if: ${{ success() }}"),
}, null, "verify-index.mjs --check", "CI result runs after a failed or cancelled job and fails");
mutation("CI two-tier marker missing", {
  file: ".github/workflows/ci.yml",
  to: (original) => original.replace("# bark-ci-tiers: v1\n", ""),
}, null, "verify-index.mjs --check", "the runner's two-tier marker stays");
mutation("CI unit suite back on every full run", {
  file: ".github/workflows/ci.yml",
  to: (original) => original.replaceAll("        if: needs.changes.outputs.tier == 'full' && (github.event_name == 'schedule' || github.event_name == 'workflow_dispatch')\n", "        if: needs.changes.outputs.tier == 'full'\n"),
}, null, "verify-index.mjs --check", "the duplicate direct suites run only on the schedule and a dispatch");
// The light gate subset and the light-eligible rule, pinned directly.
results.push({ name: "light tier keeps the tree-wide gates", script: "ci-tier.mjs",
  passed: ["secret scan", "protected-regions", "commit scope", "licences and notices", "forbidden sources", "SBOM", "urls", "findings refs",
    "index", "counts", "claims"].every(name => LIGHT_GATES.includes(name)) && LIGHT_GATES.every(name => GATES.some(([gate]) => gate === name)),
  expect: "docs-only pull requests still run the secret, protected-region, scope, licence, URL and count gates" });
results.push({ name: "every gate is classified for the light tier", script: "ci-tier.mjs",
  passed: GATES.every(([name]) => LIGHT_GATES.includes(name) !== Object.hasOwn(HEAVY_GATE_DOCS, name)),
  expect: "a gate outside LIGHT_GATES names the docs it reads" });
results.push({ name: "heavy-read docs never take the light tier", script: "ci-tier.mjs",
  passed: HEAVY_READ_DOCS.length > 0 && HEAVY_READ_DOCS.every(entry => !lightEligible(entry.endsWith("/") ? entry + "x.md" : entry)) &&
    classify(["docs/x.md", "scripts/x.mjs"]).tier === "heavy" && classify([]).tier === "heavy" && classify(["docs/audit/x.md"]).tier === "heavy",
  expect: "a doc a heavy-only gate reads, a mixed list or an empty list is heavy" });

mutation("network source probe in local gates", {
  file: "scripts/check-all.mjs",
  to: (original) => original.replace('"scripts/sources-check.mjs", "--offline"', '"scripts/sources-check.mjs"'),
}, null, "verify-index.mjs --check", "the manual network probe cannot be a gate");

mutation("route scope drift", {
  file: "docs/surfaces.json",
  to: (original) => {
    const doc = JSON.parse(original);
    doc.routes["/launchpad/projects"].scope = "launchpad:read";
    return JSON.stringify(doc, null, 2) + "\n";
  },
}, null, "routes-doc.mjs --check", "documented launchpad scope disagrees with route table");

mutation("route idempotency drift", {
  file: "docs/surfaces.json",
  to: (original) => {
    const doc = JSON.parse(original);
    doc.routes["/launchpad/projects"].idempotencyRequired = false;
    return JSON.stringify(doc, null, 2) + "\n";
  },
}, null, "routes-doc.mjs --check", "documented idempotency disagrees with route table");
mutation("route frontier status drift", {
  file: "docs/surfaces.json",
  to: (original) => {
    const doc = JSON.parse(original);
    doc.routes["/launchpad/projects/:projectId/consent"].status = "scaffold";
    return JSON.stringify(doc, null, 2) + "\n";
  },
}, null, "routes-doc.mjs --check", "frontier-pending route cannot be documented as an active scaffold");

// ci-24: the clean CLI check is the longest run here. It starts one process per CLI case.
// From here on nothing writes to the repository tree. Every mutation above has been restored, the frontier
// fixture works in its own temporary directory, the SQL cases run in memory and the real-tree checks only read.
// So the CLI check starts now on a worker thread and runs beside all of that. Its exit code joins the others
// below, unchanged. The finally waits for it on every path, an error included, so no checker outlives the script.
const cleanCliRun = runInBackground("cli-check.mjs");
try {
  // Exercise the actual scanner and comparator independently in a disposable fixture tree.
  // Assemble marker examples rather than adding intentional malformed literals to this source.
  const frontierFixture = mkdtempSync(join(tmpdir(), "bark-frontier-selftest-"));
  try {
    const source = "packages/example/registry.synthetic.json";
    const artifact = "docs/frontier-todos.md";
    const prefix = "TODO" + "(frontier";
    const marker = item => `${prefix}: ${item})`;
    const example = markers => JSON.stringify({ synthetic: true, markers }, null, 2) + "\n";
    const good = example([marker("F1"), `${marker("F3")} ${marker("F17")}`]);
    const put = (file, contents) => writeFileSync(join(frontierFixture, file), contents);
    const get = file => readFileSync(join(frontierFixture, file), "utf8");
    for (const dir of ["packages/example/dist", "packages/example/src", "scripts", "docs"]) mkdirSync(join(frontierFixture, dir), { recursive: true });
    put(source, good);
    put("packages/example/dist/ignored.synthetic.json", example([prefix + ")"]));
    const invoke = arg => spawnSync(process.execPath, [join(ROOT, "scripts/frontier-todos.mjs"), arg], {
      cwd: frontierFixture, encoding: "utf8", stdio: "pipe",
    });
    const record = (name, passed, expect) => results.push({ name, script: "frontier-todos.mjs", passed, expect });
    const built = invoke("--write");
    if (built.status !== 0) throw new Error("frontier registry could not generate a valid fixture: " + built.stderr);
    const rendered = get(artifact);
    const rows = rendered.split("\n").filter(line => line.startsWith("| ["));
    const sourceCell = `| [${source}](../${source}) | `;
    record("frontier registry lists every marker", invoke("--check").status === 0 && rows.length === 3 &&
      rendered.includes(sourceCell + "markers[0] | [F1: ") && rendered.includes(sourceCell + "markers[1] #1 | [F3: ") &&
      rendered.includes(sourceCell + "markers[1] #2 | [F17: Disposition") && rendered.includes("Q01, Q03") &&
      rendered.includes("unassigned"),
    "every literal occurrence is listed by file and symbol, questions follow the item, and build output is ignored");
    // Owner G3 (design B): no line numbers, #L links or totals anywhere in the register.
    record("frontier registry pins no line numbers or totals", !/:\d+\]|#L\d+|\*\*\d+ markers\*\*/.test(rendered) &&
      rows.every(row => /^\| \[[^\]:]+\]\(\.\.\/[^)#]+\) \| /.test(row)),
    "rows are keyed by file and symbol; a line shift alone cannot change the document");
    // Code sources: enclosing symbols, a comment above a declaration belongs to it,
    // and RegExp.prototype.test is not a test title.
    const code = "packages/example/src/client.synthetic.ts";
    const codeSource = shift => "// synthetic: true\n" + shift + [
      "export class Client {", "  request() {", `    // ${marker("F2")} synthetic`, "  }", "}",
      `// ${marker("F4")} synthetic`, "export function standalone() {}",
      `test("named", () => { /* ${marker("F6")} synthetic */ });`,
      `const re = /x/.test("${marker("F7")}");`, "",
    ].join("\n");
    const moved = codeSource("").replace("export function standalone() {}", "export function other() {}");
    put(code, codeSource(""));
    invoke("--write");
    const withCode = get(artifact);
    const codeCell = `| [${code}](../${code}) | `;
    record("frontier registry keys code markers by enclosing symbol", ["Client &gt; request | [F2: ", "standalone | [F4: ",
      "test(named) | [F6: ", "(module) | [F7: "].every(text => withCode.includes(codeCell + text)),
    "classes, members, functions and node:test titles name the row; other code is (module)");
    put(code, codeSource("// unrelated\n\n// lines above\n"));
    put(source, "\n\n" + good.replace("{", '{\n  "note": "unrelated line",'));
    const shifted = invoke("--check");
    record("frontier registry ignores unrelated line shifts", shifted.status === 0 && get(artifact) === withCode,
      "inserting lines above markers leaves the register byte for byte unchanged");
    // Rows sort by symbol, not position: reordering declarations changes nothing.
    const reordered = codeSource("").replace(`// ${marker("F4")} synthetic\nexport function standalone() {}\n`, "");
    put(code, `// ${marker("F4")} synthetic\nexport function standalone() {}\n` + reordered);
    const reorderedCheck = invoke("--check");
    record("frontier registry ignores reordered declarations", reorderedCheck.status === 0 && get(artifact) === withCode &&
      ["(module) | [F7: ", "Client &gt; request | [F2: ", "standalone | [F4: ", "test(named) | [F6: "]
        .map(text => withCode.indexOf(codeCell + text)).every((at, index, all) => at > 0 && (index === 0 || all[index - 1] < at)),
    "rows within a file are sorted by symbol, so moving whole declarations leaves the register unchanged");
    put(code, moved);
    const movedCheck = invoke("--check");
    record("frontier registry rejects a marker moved to another function", movedCheck.status === 1 &&
      movedCheck.stderr.includes("stale") && get(artifact) === withCode,
    "moving a marker to another symbol changes its row, so the stale register fails");
    put(code, codeSource("") + `// ${marker("F5")} synthetic\nexport function added() {}\n`);
    const addedCheck = invoke("--check");
    record("frontier registry rejects an added marker", addedCheck.status === 1 && addedCheck.stderr.includes("stale"),
      "a new marker changes the register even without any line number or total");
    // The README generator reads the same rows (per-package F-item counts, titles and designs).
    let parsed;
    try { parsed = packageFrontiers(withCode).get("example"); } catch { parsed = undefined; }
    record("frontier registry rows parse for package READMEs", parsed?.get("F1")?.count === 1 &&
      parsed?.get("F2")?.count === 1 && parsed?.get("F7")?.count === 1 && parsed?.size === 7 &&
      (() => { try { packageFrontiers(withCode.replace(`(../${code})`, "(../packages/other/x.ts)")); return false; } catch { return true; } })(),
    "package-sections.mjs reads the symbol-keyed rows and refuses a mismatched link");
    // An end-of-line comment belongs to the code it ends, not to the next declaration.
    const trailing = "packages/example/src/trailing.synthetic.ts";
    put(trailing, ["// synthetic: true", "export const guards = {",
      `  first: () => 1, // ${marker("F8")} synthetic`, `  second: () => 2, // ${marker("F9")} synthetic`, "};",
      `const lead = () => 1; // ${marker("F10")} synthetic`, "export function after() {}", ""].join("\n"));
    invoke("--write");
    const withTrailing = get(artifact);
    put(trailing, "// synthetic: true\n");
    const trailingCell = `| [${trailing}](../${trailing}) | `;
    record("frontier registry keys end-of-line markers by the code they end", ["first | [F8: ", "second | [F9: ", "lead | [F10: "]
      .every(text => withTrailing.includes(trailingCell + text)) && !withTrailing.includes(trailingCell + "after"),
    "a trailing comment after a property or statement names that symbol, never the next one or (module)");
    put(code, "// synthetic: true\n");
    put(source, good);
    invoke("--write");
    for (const [name, invalid, diagnostic] of [
      ["missing item", prefix + ")", "missing or malformed F-item"],
      ["unknown item", marker("F18"), "unknown F-item F18"],
      ["malformed item", prefix + ": F1, F2)", "missing or malformed F-item"],
    ]) {
      put(source, example([invalid]));
      const checked = invoke("--check");
      const generated = invoke("--write");
      record(`frontier registry rejects ${name}`, checked.status === 1 && checked.stderr.includes(diagnostic) &&
        generated.status === 1 && generated.stderr.includes(diagnostic) && get(artifact) === rendered,
      "invalid marker fails check and generation, not merely the stale-document comparison");
    }
    put(source, example([marker("F1"), marker("F2")]));
    const stale = invoke("--check");
    record("frontier registry rejects stale inventory", stale.status === 1 && stale.stderr.includes("stale") &&
      get(artifact) === rendered, "changed sources require regeneration; check mode never heals the document");
    put(source, good);
    put(artifact, rendered + "stale manual edit\n");
    const altered = invoke("--check");
    record("frontier registry rejects a hand-edited inventory", altered.status === 1 && altered.stderr.includes("stale") &&
      get(artifact) === rendered + "stale manual edit\n", "stale document fails without modifying the input");
  } finally {
    rmSync(frontierFixture, { recursive: true, force: true });
  }

  // In-memory synthetic manifests exercise the real parser without editing migrations.
  {
    const fixture = (name, sql) => ({ name, sql, synthetic: true });
    const one = fixture("001_records.sql", `-- DROP UPDATE FLOAT in a comment
    CREATE TABLE journal (id TEXT PRIMARY KEY, amount NUMERIC(30, 0), base_units TEXT, recorded_at timestamptz,
      CHECK (base_units <> 'update'));
    COMMENT ON TABLE journal IS 'Append-only';`);
    const two = fixture("002_append_only.sql", `CREATE TRIGGER no_mutation
    BEFORE UPDATE OR DELETE ON journal FOR EACH ROW EXECUTE FUNCTION deny_mutation();
    REVOKE UPDATE, DELETE, TRUNCATE ON journal FROM PUBLIC;`);
    const cases = [
      ["accepts ordered exact records and protective clauses", [two, one], undefined],
      ["rejects duplicate migration number", [one, { ...two, name: "001_append_only.sql" }], "expected migration number"],
      ["rejects sequence gap", [one, { ...two, name: "003_append_only.sql" }], "expected migration number"],
      ["rejects reused slug", [one, { ...two, name: "002_records.sql" }], "repeated migration slug"],
      ["rejects malformed filename", [{ ...one, name: "1_Records.sql" }], "expected NNN_lowercase_slug.sql"],
      ["rejects UPDATE statement", [one, fixture(two.name, "UPDATE journal SET amount = 0;")], "must not contain UPDATE"],
      ["rejects DROP statement", [one, fixture(two.name, "DROP TABLE journal;")], "must not contain DROP"],
      ["rejects DELETE statement", [one, fixture(two.name, "DELETE FROM journal;")], "must not contain DELETE"],
      ["rejects TRUNCATE statement", [one, fixture(two.name, "TRUNCATE TABLE journal;")], "must not contain TRUNCATE"],
      ["rejects FLOAT type", [{ ...one, sql: "CREATE TABLE journal (amount FLOAT);" }], "floating-point SQL types"],
      ["rejects REAL type", [{ ...one, sql: "CREATE TABLE journal (amount REAL);" }], "floating-point SQL types"],
      ["rejects DOUBLE PRECISION type", [{ ...one, sql: "CREATE TABLE journal (amount DOUBLE PRECISION);" }], "floating-point SQL types"],
      ["rejects missing primary key", [{ ...one, sql: "CREATE TABLE journal (id TEXT, amount TEXT);" }], "PRIMARY KEY"],
      ["rejects fractional numeric encoding", [{ ...one, sql: "CREATE TABLE journal (id TEXT PRIMARY KEY, amount NUMERIC(78,2));" }], "integer precision"],
      ["rejects nonexact base-unit encoding", [{ ...one, sql: "CREATE TABLE journal (id TEXT, amount BIGINT);" }], "column amount must use NUMERIC or TEXT"],
      ["rejects column type drift", [one, fixture(two.name, "ALTER TABLE journal ALTER COLUMN base_units TYPE bigint;")], "column base_units must use NUMERIC or TEXT"],
    ];
    for (const [name, files, expected] of cases) {
      const problems = migrationProblems(files);
      const passed = expected === undefined ? problems.length === 0 : problems.some(problem => problem.includes(expected));
      results.push({ name: "SQL migrations " + name, script: "migrations-check.mjs", passed,
        expect: expected ?? "no migration problems" });
    }
  }

  // New parity references use explicit table policies; test both kinds and
  // ensure application SQL literals cannot mutate the append-only table.
  {
    const file = {
      synthetic: true,
      name: "0001_parity.sql",
      sql: `-- append-only: journal
CREATE TABLE journal (id TEXT PRIMARY KEY, amount NUMERIC(78,0));
CREATE FUNCTION deny_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'append-only';
END;
$$;
CREATE TRIGGER no_change BEFORE UPDATE OR DELETE ON journal FOR EACH ROW EXECUTE FUNCTION deny_change();
CREATE TRIGGER no_truncate BEFORE TRUNCATE ON journal FOR EACH STATEMENT EXECUTE FUNCTION deny_change();
REVOKE UPDATE, DELETE, TRUNCATE ON journal FROM PUBLIC;
-- mutable: checkpoint
CREATE TABLE checkpoint (scope TEXT, position BIGINT, PRIMARY KEY (scope));`,
    };
    const cases = [
      ["accepts both declared policies", file, undefined],
      ["rejects missing policy", { ...file, sql: file.sql.replace("-- mutable: checkpoint", "") }, "missing table policy"],
      ["rejects orphan policy", { ...file, sql: file.sql + "\n-- mutable: missing" }, "nonexistent table"],
      ["rejects missing revoke", { ...file, sql: file.sql.replace("REVOKE UPDATE, DELETE, TRUNCATE ON journal FROM PUBLIC;", "") }, "missing append-only REVOKE"],
      ["rejects missing truncate trigger", { ...file, sql: file.sql.replace("CREATE TRIGGER no_truncate BEFORE TRUNCATE ON journal FOR EACH STATEMENT EXECUTE FUNCTION deny_change();", "") }, "missing append-only mutation triggers"],
      ["rejects pass-through trigger", { ...file, sql: file.sql.replace("RAISE EXCEPTION 'append-only';", "RETURN NEW;") }, "missing append-only mutation triggers"],
      ["rejects wrong numeric precision", { ...file, sql: file.sql.replace("NUMERIC(78,0)", "NUMERIC(20,0)") }, "integer precision"],
      ["rejects no primary key", { ...file, sql: file.sql.replace(", PRIMARY KEY (scope)", "") }, "PRIMARY KEY"],
      ["rejects legacy number width", { ...file, name: "001_parity.sql" }, "expected NNNN_lowercase_slug.sql"],
    ];
    for (const [name, fixture, expected] of cases) {
      const { problems } = referenceSchemaProblems([fixture]);
      results.push({ name: "SQL parity " + name, script: "migrations-check.mjs",
        passed: expected === undefined ? problems.length === 0 : problems.some(problem => problem.includes(expected)),
        expect: expected ?? "no reference problems" });
    }
    const { appendOnly } = referenceSchemaProblems([file]);
    const codeCases = [
      ["allows append", 'const sql = "INSERT INTO journal (id) VALUES ($1)";', false],
      ["allows mutable snapshot update", 'const sql = "UPDATE checkpoint SET position = $1";', false],
      ["ignores source comments", '// const sql = "UPDATE journal SET amount = 1";', false],
      ["rejects direct update", 'const sql = "UPDATE journal SET amount = $1";', true],
      ["rejects schema qualified quoted update", 'const sql = `UPDATE "data"."journal" SET amount = $1`;', true],
      ["rejects upsert update", 'const sql = "INSERT INTO journal VALUES ($1) ON CONFLICT (id) DO UPDATE SET amount = $2";', true],
      ["rejects deletion", 'const sql = "DELETE FROM journal WHERE id = $1";', true],
      ["rejects truncate", 'const sql = "TRUNCATE TABLE checkpoint, journal";', true],
      ["rejects SQL comment separating tokens", 'const sql = "UPDATE /* note */ journal SET amount = $1";', true],
      ["rejects merge mutation", 'const sql = "MERGE INTO journal USING source ON journal.id = source.id WHEN MATCHED THEN UPDATE SET amount = 1";', true],
      ["rejects constant concatenation", 'const sql = "UP" + "DATE " + "journal SET amount = $1";', true],
    ];
    for (const [name, source, reject] of codeCases) {
      const problems = repositoryProblems("synthetic-repository.ts", source, appendOnly);
      results.push({ name: "SQL repository " + name, script: "migrations-check.mjs",
        passed: (problems.length > 0) === reject, expect: reject ? "append-only mutation rejected" : "no repository problems" });
    }
  }

  // The checkers must pass on the real tree, or the mutations above prove nothing.
  const cleanIndex = run("index.mjs");
  const cleanClaims = run("claims.mjs");
  const cleanMap = run("map-check.mjs");
  const cleanVerify = run("verify-index.mjs");
  const cleanCounts = run("counts.mjs");
  const cleanRoutes = run("routes-doc.mjs");
  const cleanSources = run("sources-check.mjs --offline");
  const cleanUrls = run("urls-check.mjs");
  const cleanFrontier = run("frontier-todos.mjs --check");
  const cleanMigrations = run("migrations-check.mjs");
  const cleanCli = await cleanCliRun;

  let failed = 0;
  for (const result of results) {
    const mark = result.passed ? "ok  " : "FAIL";
    if (!result.passed) failed += 1;
    console.log("  " + mark + " " + result.name + " (" + result.expect + ")");
  }
  if (cleanIndex !== 0 || cleanClaims !== 0 || cleanMap !== 0 || cleanCli !== 0 || cleanVerify !== 0 || cleanCounts !== 0 || cleanRoutes !== 0 || cleanSources !== 0 || cleanUrls !== 0 || cleanFrontier !== 0 || cleanMigrations !== 0) {
    console.log(
      "  FAIL the real tree does not pass: index=" + cleanIndex + " claims=" + cleanClaims + " map=" + cleanMap + " cli=" + cleanCli + " verify=" + cleanVerify + " counts=" + cleanCounts + " routes=" + cleanRoutes + " sources=" + cleanSources + " urls=" + cleanUrls + " frontier=" + cleanFrontier + " migrations=" + cleanMigrations,
    );
    failed += 1;
  } else {
    console.log("  ok   the real tree still passes all eleven checks");
  }

  if (failed > 0) {
    console.log("selftest failed: " + failed + " check(s)");
    process.exit(1);
  }
  console.log("selftest ok: " + results.length + " mutations caught, real tree clean");
} finally {
  // After an error above, the script still ends only once the background CLI check has ended.
  await cleanCliRun.catch(() => {});
}

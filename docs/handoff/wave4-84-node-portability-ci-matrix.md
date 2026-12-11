# Wave 4 prompt 84 — Node portability and CI matrix

Date: 2026-12-05

Disposition: pass-with-limitations — reporter pinning and the Node 22/24 CI configuration are implemented; the complete Node 22 local check passed, but Node 24 was not locally available.

## Steps and regression evidence

| Step | Implementation / files | Failing-first and regression evidence |
| --- | --- | --- |
| 1. Reconciliation harness | `scripts/frontier-reconcile-mutations.synthetic.mjs`: add only the explicit TAP reporter to the existing child argument list. | The runner's supplied Node 24.22.1 reproduction failed the existing test “all fourteen mandatory mutation traces fail their safety assertion and pass after restoration” (`packages/frontier-reconcile/test`); the unchanged assertion requires a TAP pass summary, whereas the spec reporter emits the info-glyph pass summary. Locally, explicit spec and TAP reporters on the new six-case checker suite produced different summary formats. The new checker also rejected the original harness source read from HEAD. After the fix the targeted reconciliation runtime suite passed 23/23, including that regression. |
| 2. Inventory and pin | `scripts/check-all.mjs` eight direct Node child commands; root `package.json` two npm test entry points invoked by the aggregate. All now specify TAP, with corresponding verification metadata. See inventory below. | The new reporter checker rejects all eight original aggregate child argument lists and both original npm scripts read from HEAD; after pinning, it accepts the current tree. No assertions or mutations changed. |
| 3. Offline reporter gate | `scripts/test-reporter-pinned.mjs`, `scripts/test-reporter-pinned.test.mjs`, `scripts/check-all.mjs`, `docs/verification.json`. New `test-reporter-pinned` gate and reporter selftests run in `npm run check`. | No such policy gate existed before; the new check rejected the 11 pre-change invocations (step 1 plus step 2). A disposable inert prospective source with an unpinned literal argument list produced exit 1 and a path/line diagnostic; removal restored exit 0. Five new synthetic source-lint tests cover negative and positive controls; test names below. |
| 4. Supported runtime metadata | Root `package.json` engines: `>=22.12 <25` (specified supported range); `.nvmrc`: `22.23.5`; lockfile refreshed via npm install package-lock-only (no dependency versions changed). `README.md`, `docs/launchpad-harness.md` and verification-local docs describe the new range. | “root runtime metadata specifies the supported Node range and runner pin” failed before the update (old range >=20.11; no .nvmrc), then passed. Node 23 is permitted by the stated range but not a required matrix leg. |
| 5. CI full check | `.github/workflows/ci.yml`, `scripts/verify-index.mjs`, `scripts/selftest.mjs`, `docs/verification.json`, generated `docs/verification.md`, `docs/verification-local.md`. Node 22 and 24 run each full command in sequence. | Updated verification index rejected the original workflow with exit 1: wrong matrix, absent explicit main/event checkout sequence, and missing direct suite commands. After updating/regenerating, index check exited 0 (68 command checks per leg: 8 prerequisite/direct plus 60 aggregate). Nine new CI drift controls exercise both matrix legs, setup-node using the matrix, main fetch, second checkout credential nonpersistence, all three direct suite commands, and retention/uniqueness of the aggregate workspace suite. Existing workflow tests are unchanged. |
| 6. Full local check | Runner has Node v22.23.5 / npm 10.9.9. Follow the complete command below with base ref pre-fetched by runner. | Verification-only step (no implementation to fail first). Full local command exited 0; the other matrix leg requires Node 24 or a hosted CI execution record; see limitation. |

## Test reporter inventory

The tracked-source search covered literal Node test commands, argument arrays, child-process call sites, and test summary parsers. The only reporter-dependent output parser is the existing TAP summary assertion in the reconciliation mutation harness (step 1). Its error and success assertions and all fourteen existing mutations remain unchanged.

- `scripts/frontier-reconcile-mutations.synthetic.mjs` — the child Node test call (the sole output parser).
- `scripts/check-all.mjs` — frontier boundary selftests, supply chain selftests, recorded fixture selftests, program drift selftests, frontier status selftests, audit regression selftests, documentation selftests, privacy map selftests.
- `package.json` — `test` and `test:system`, both child-invoked by the aggregate.
- `scripts/check-all.mjs` — also pins the new reporter selftest command when registering it.
- The app's manual opt-in `apps/web/package.json` `test:browser` entry point has no scripted caller or output parsing; it is not an aggregate child harness, and is outside S84's allowed app-edit scope. Manual commands in READMEs are not child spawns.

The checker is a static lint, not a shell interpreter or dynamic program analysis. It reviews tracked and prospective nonignored JS/TS source, shell scripts, and root npm entry points. It recognizes literal argv lists (including reusable lists and gate manifests), common shell command strings and templates, both reporter option forms, and distinguishes an actual reporter from a destination-only or empty option. Arbitrarily computed commands remain outside this literal check. Synthetic test snippets are inert, not executed, and no runtime dependencies are added.

New reporter tests in `scripts/test-reporter-pinned.test.mjs`:

- literal test argv needs a reporter (direct or aliased calls)
- both explicit reporter forms and multiline argument arrays pass
- destination, empty, missing and post-terminator reporter flags do not pin a reporter
- string commands and root npm scripts require a reporter on each invocation
- test-name patterns, ordinary Node programs and commented commands are not test invocations
- root runtime metadata specifies the supported Node range and runner pin

The nine added `scripts/selftest.mjs` negative controls (verification-index gate) are:

- CI Node matrix loses a supported leg
- CI setup-node ignores the matrix
- CI main fetch missing
- CI event checkout credentials persisted
- CI direct suite missing: npm test
- CI direct suite missing: npm run test:system
- CI direct suite missing: node scripts/e2e.mjs
- CI direct workspace suite cannot replace its aggregate gate
- CI duplicate aggregate workspace suite

## CI history and safety

CI explicitly fetches main using a full-depth checkout of `refs/heads/main` and then checks out the triggering commit using a second full-depth checkout. The private repository's checkout action manages its ordinary ephemeral authentication; neither action persists credentials. The existing non-shallow/base-ref preflight and event commit-scope base are retained. No new credential, secret, deployment step, or network test was added. The full direct sequence deliberately repeats workspace and system tests already present in the unchanged aggregate; the verification index permits exactly that across-phase overlap and rejects any other duplicate or missing command.

## Limitations and scope

blocked: Node 24 matrix leg not run locally — no installed or cached Node 24 executable found; supply a Node 24 runner and an exit-0 full check log (or successful hosted Node 24 matrix job). Hosted CI configuration is present but its execution is not claimed.

No owner question was invoked or answered. No AUD, F or G ID closed or changed; every prior pending decision and fail-closed profile remains in place. This is process/test portability work only; no production-readiness or independent qualification claim. No devnet, localnet validator, mainnet, signing, sending, funded activity or key material involved. The privacy-map candidate for the new source-only lint is reviewed as nonstore; no runtime storage or retention policy changed. Generated verification, review-surface, handoff and frontier status registers are regenerated by their scripts; existing source counts/frontier TODOs are unchanged.

## Verification

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 3860 / 3725 / 135 / 0 | 3860 / 3725 / 135 / 0 |
| System (included in workspace) | 76 / 76 / 0 / 0 | 76 / 76 / 0 / 0 |
| Reporter gate selftests (separate script suite) | 0 / 0 / 0 / 0 | 6 / 6 / 0 / 0 |

Workspace and system baseline counts are from [S83](wave4-83-self-referencing-registers.md); no workspace test registration or expectation changed. The first full local command observed the workspace and system counts above (no skips or cancellations) and all 19 E2E steps passed; it stopped at the secret-scan gate on a benign twelve-word new test title. Shortened the new test title without changing any assertions or the secret scanner. The second full local command passed. The reporter script suite separately passed its six cases with both reporters; only TAP is used in aggregate CI. All nine added verification-index controls passed as part of the existing offline selftest gate.

Check command (base reference already fetched by runner):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

Final full verification on Node v22.23.5 / npm 10.9.9 exited 0: clean install,
build, typecheck, workspace runtime 3,860 registered / 3,725 pass /
135 TODO / 0 fail (no skips or cancellations), system 76/76, offline E2E
19/19, and **all 60 aggregate gates passed** (58 existing, two new).
The new reporter script suite passed 6/6 and the CI mutation controls
passed in `selftest`. No existing assertion, mutation or test expectation
changed. Node 24 and hosted CI execution remain unavailable as stated above.

Runner owns the real commit and independent postcommit rerun.

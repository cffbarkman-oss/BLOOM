# Wave 2 — 36: Offline supply-chain and CI security

Branch: `build/wave2-2026-12`, starting commit `dad63b2`.
Worktree clean on entry. This prompt adds development/CI gates only.

## Steps completed

1. **Licences and notices.** `node scripts/licence-check.mjs --check`
   validates the installed npm hierarchy, including scoped and nested
   packages and workspace links, against the manifests and lockfile.
   Only exact allowlisted SPDX IDs are accepted. The generated
   [licence inventory](../licences.md) records all package and vendored
   artifact declarations. Per-artifact NOTICE records for the existing
   [Meteora SDK IDLs](../../packages/bags/idl/NOTICE) and
   [Raydium official archive IDLs](../../packages/venues/idl/NOTICE)
   restate the pinned source, version and MIT licence from their existing
   provenance records. No IDL or upstream implementation was copied or changed.
2. **Runtime dependency closure.** `node scripts/dependency-check.mjs --check`
   rejects external runtime dependencies, including optional/peer/bundled
   dependencies, and requires the local workspace version for internal
   dependencies. The [dev inventory](../dev-dependencies.md) documents
   the three existing direct tools and their two transitive dependencies.
3. **Lockfile integrity.** `node scripts/lockfile-check.mjs --check`
   checks npm v3 metadata and manifest/link consistency. Registry packages
   require the canonical npm registry HTTPS tarball URL for their declared
   identity/version and canonical SHA-512 integrity. Local links are limited
   to workspace members. Explicit non-registry specs and unexpected lock
   paths fail. CI also runs the same check before `npm ci`; the install
   verifies archive bytes against the lock integrity. The offline check itself
   does not download packages or authenticate their publishers.
4. **SBOM.** `node scripts/sbom.mjs` writes deterministic CycloneDX 1.5
   JSON to ignored `dist/sbom.cdx.json`: 56 components (root, 50 workspaces,
   five registry packages) and 56 dependency records. It represents locked
   versions, workspace aliases, dependency relationships, licence declarations
   and lockfile hashes. See [SBOM usage and limits](../sbom.md). CI uploads
   nothing.
5. **Secret shapes.** `node scripts/secret-scan.mjs --check` scans the
   tracked tree and nonignored prospective files, the origin/main triple-dot
   HEAD diff, and intermediate changed blobs on the branch. It reuses the
   compiled support detector for its supported shape classes, checks common
   API prefixes and PEM, mnemonic-sized isolated word runs (including
   credential-labelled assignments), base58 key-sized runs and prohibited
   environment files. Only empty assignments are permitted in the example
   environment file. Reports contain location and rule only, not matched text;
   credential-shaped filenames are redacted. The 164 exact path/kind/digest
   approvals have recorded reasons (public transaction signatures, ordinary
   prose, synthetic detector literals and the existing binary chart image).
   Unsupported binaries fail unless an exact digest is approved. The scan
   does not validate credentials or use a mnemonic dictionary, and its
   narrow word-run detection and branch-history scope are not proof of absence.
6. **Excluded sources.** `node scripts/forbidden-source-check.mjs --check`
   checks paths and file contents for the excluded provider repository markers.
   The 48 exact-line approvals permit existing documentary citations and
   gate marker definitions, not whole source directories. This is a marker check,
   not an independent licence or provenance determination.
7. **CI and tests.** Registered seven additional aggregate gates (six checks
   and one script-test suite). CI retains full history, stops retaining
   checkout credentials, and validates the lockfile before install. The
   verification index now includes the preflight, and a new selftest-harness
   mutation verifies its removal fails. All new security selftests are
   offline, including synthetic success/failure controls.

## Files changed

- `.github/workflows/ci.yml`; `scripts/check-all.mjs`,
  `scripts/verify-index.mjs`, `scripts/gate-timings.mjs`,
  `scripts/selftest.mjs`; generated `docs/verification.md` and its metadata.
- `scripts/supply-chain-inventory.mjs`, `scripts/licence-check.mjs`,
  `scripts/dependency-check.mjs`, `scripts/lockfile-check.mjs`,
  `scripts/supply-chain.test.mjs`; `docs/licences.md`,
  `docs/dev-dependencies.md`; `packages/{bags,venues}/idl/NOTICE`.
- `scripts/sbom.mjs`, `scripts/sbom.test.mjs`, `docs/sbom.md`.
- `scripts/security-scan-io.mjs`, `scripts/secret-scan.mjs`,
  `scripts/forbidden-source-check.mjs`,
  `scripts/security-scan.synthetic.test.mjs`;
  `config/secret-scan-allowlist.json`, `config/forbidden-source-allowlist.json`.
- This handoff.

No dependency or lockfile changes, no existing test weakened, deleted or
skipped, and no change to any money-moving code. The source-count generator
was run; workspace source declarations are unchanged because script
selftests are outside the compiled workspace test suite.

## Frontier and audit disposition

No audit ID was assigned to this prompt or remediated; all individual
finding dispositions in [FIX-STATUS](../audit/FIX-STATUS.md) remain unchanged.
The prior audit explicitly excluded SBOM and comprehensive supply-chain
assessment; this inventory does not close that audit scope gap or imply
independent review. F17 remains kept per prompt 14; the keeper-facing market
file is untouched.

No new frontier stub was needed; the existing
[frontier TODO registry](../frontier-todos.md) remains open, including
[independent security review](../frontier/README.md#f13-independent-security-review)
and the separate provider and licence-closure qualification requirements.
A passing metadata or marker gate does not authorize provider integration,
deployment or funded use. Code written and tests passing are distinct from
independent review and production readiness.

## Verification

Baseline: the exact successful verification recorded in
[prompt 35](wave2-35-frontier-test-harnesses.md), Node v22.23.5 / npm 10.9.9.
The exact runner command is:

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

**Exit 0.** The locked install, build, typecheck, full workspace and system
tests, all 19 offline E2E steps, and all 36 aggregate gates passed. The
aggregate reran the workspace/system suites and offline E2E check. The
verification index describes 40 effective CI commands, including the
pre-install lockfile check, install, build and typecheck.

The focused script tests add 18 licence/dependency/lockfile cases, 10 SBOM
cases and 12 repository-scanning cases. They pin invalid licence and
provenance metadata, missing and unexpected installs, dependency/specifier
and lock-integrity drift, malformed SBOM inputs, graph relationships and
deterministic output, prohibited secret shapes, environment files and
source markers, exact approvals, binary handling, history parsing and
failure diagnostics. The existing checker harness additionally pins removal
of the CI lockfile preflight. No existing test expectation was changed.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 2,554 / 2,467 / 87 / 0 | 2,554 / 2,467 / 87 / 0 |
| System (included in workspace) | 44 / 44 / 0 / 0 | 44 / 44 / 0 / 0 |
| Supply-chain script tests (new, separate) | 0 / 0 / 0 / 0 | 40 / 40 / 0 / 0 |
| Offline E2E | 19/19 steps | 19/19 steps |
| Aggregate | 29/29 gates | 36/36 gates |

No unexpected failures, skips or cancellations. Source test declaration count
remains 2,542; the script regression tests do not change the workspace
declaration counter. All gates and the new tests use local inputs only;
the install is the standard lock-based npm install. SBOM remains ignored.

No STOP condition encountered. Initial scanner development identified
expected collisions with pre-existing public/synthetic references and
allowlist fingerprint metadata; the final checks pass with narrowly scoped
approvals and metadata handling. No Git writes were attempted.
The changed-path set has no intersection with the audit's money-moving
paths or the runner exclusions. `git diff --check` passed.

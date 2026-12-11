# S128 — workspace supply-chain SBOM and integrity

Date: 2026-12-07 (Stockholm). Starting HEAD `7b2a4c0`, clean on entry.
Runner owns the commit and push.

Disposition: pass — complete npm lockfile SBOM and workspace attribution, allow-list recheck, dependency-register and integrity gates implemented and regression-tested; qualification remains unchanged.

## Steps and evidence

1. **SBOM.** Extended the zero-dependency `scripts/sbom.mjs` generator,
   which atomically emits the ignored `dist/sbom.cdx.json`. The CycloneDX
   1.5 graph retains all local and external components, physical paths,
   package names, locked versions, licence expressions and registry hashes.
   It now preserves exact npm SRI; consumer attribution distinguishes
   root containment from dependency declarations
   and not propagating another workspace's dev-only declarations. Local
   source integrity is explicitly not applicable; an unreferenced component
   is labelled not-reached. New `scripts/sbom.test.mjs` cases:
   - "SBOM attributes direct/transitive consumers by workspace and lock path"
   - "SBOM attribution terminates in dependency cycles and prefers direct consumers over transitive ones"
   - "SBOM retains exact registry SRI and marks local source integrity as not applicable"

   The first run with these tests against the old generator was 13 registered,
   10 pass, 3 fail. All 13 pass after implementation. The real generator
   produces 85 components (root, 70 workspaces, 14 registry packages) and 85
   dependency records. Every registry package has consumer evidence.

2. **Licence recheck.** The original strict installed-manifest, lockfile
   and vendored NOTICE checks remain intact. `scripts/licence-check.mjs`
   adds a deterministic independent collection of all package licence
   findings, including mismatched or unavailable declarations, instead of
   stopping the evidence report at the first offending package. Licence
   metadata that is not a bounded declaration is described without dumping
   it. The dependency generator records those findings as needs-review in
   [DEPENDENCIES.md](../frontier/DEPENDENCIES.md) and exits nonzero; check
   mode never writes and still rejects. Structural inventory errors fail
   rather than imply a clean report. New cases in
   `scripts/licence-s128.synthetic.test.mjs`:
   - "licence needs-review report lists all offending UI and frontier lock/installed declarations"
   - "licence needs-review report retains mismatched workspace licence without counting its link twice"
   - "licence needs-review report identifies unavailable evidence and bounds malformed declarations"

   All three failed before the collector existed and pass after implementation.
   The unchanged strict gate checks 85 packages (82 MIT, 3 Apache-2.0) and six
   retained MIT vendored notices; there are zero current needs-review npm
   licence findings. The exact existing allow-list is preserved, including
   ISC and the allowed BSD variants.

3. **Dependency boundary.** ADR 0001 explicitly means no external runtime
   dependencies in recon, not removal of pinned internal workspace edges.
   The existing runtime, optional, peer, bundle, reverse frontier/app,
   local-version and recon development restrictions remain. The
   `scripts/dependency-check.mjs --check` command verifies the generated
   current register byte-for-byte, covering all direct implementation/app
   declarations and the external runtime/development closure by physical
   lock path, version and licence. The historical purpose notes are retained
   as history, not the current inventory. A previously tolerated unreachable
   occurrence of a familiar recon development package is now rejected.
   New `scripts/supply-chain.test.mjs` cases:
   - "dependency register gates frontier/app declarations and locked transitive closure"
   - "dependency register lists licence findings but does not authorize them"
   - "a familiar dev package at an unreachable lock path is not an approved dependency"

   Failing-first run: 3 registered, 0 pass, 3 fail (no generated rows,
   successful exit despite unsupported licence, no rejection of orphan).
   All three pass after implementation. The live checked register records
   the app's external dependencies; the frontier implementation workspaces
   have no external runtime dependencies. No dependency specification,
   lockfile, or existing allowed development justification was changed.

4. **Lockfile.** `scripts/lockfile-check.mjs` retains canonical registry
   HTTPS resolution and SHA-512 validation for every fetched entry,
   including nested packages. A normal npm registry entry's canonical
   tarball resolution is required by npm; direct tarball, git, path, alias
   and arbitrary URL specifications are refused. Root/workspace records
   are not fetched entries and links are exact local aliases: no fabricated
   integrity is supplied. Additional checks reject a second legacy
   dependency tree and lock-only overrides/bundle metadata. Tests in
   `scripts/lockfile-s128.synthetic.test.mjs`:
   - "lockfile v3 rejects a second legacy dependency tree"
   - "lockfile rejects lock-only bundled and override metadata in local entries"
   - "lockfile accepts registry integrity only for fetched entries, not for local workspaces or links"
   - "lockfile applies canonical registry URL and integrity checks to every app/frontier registry location"
   - "lockfile refuses direct URL and local-file dependency specs in every declaration field and workspace class"

   Failing-first run: 5 registered, 3 pass, 2 fail (legacy tree and lock-only
   metadata assertions). All five pass after implementation. The preinstall
   lockfile CLI checks 155 entries, including all 14 fetched registry
   records. The metadata gate is offline; npm ci verifies archive bytes.

5. **Documentation.** [Supply-chain verification](../supply-chain.md),
   [SBOM](../sbom.md), [licence inventory](../licences.md) and
   [development inventory](../dev-dependencies.md) describe commands,
   counts, update process and limitations. The descriptive guide itself has
   no executable failing-first behavior; step 3's register-drift and
   licence-report tests exercise its documented gate/update contract.
   Refreshed verification metadata and generated verification/gate guide,
   review-surface and handoff/frontier registers. The privacy map's two
   changed nonstore footprints are reviewed local lock/document tooling;
   no personal-data store is introduced.

All new tests are offline, deterministic synthetic controls and run in the
existing supply-chain selftest gate of `npm run check`. No existing test
expectation has changed. The existing SBOM generator gate remains offline.
No packages, apps, programs or protected regions were changed, no new
dependencies installed, no audit or frontier IDs closed or reopened, and
no owner decisions or independent qualification status changed.

## Verification

The prior measured baseline is the S127 handoff at the checked-out parent.
The new tests run in separate script selftests, not the workspace runtime
test list.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 4413 / 4266 / 147 / 0 | 4413 / 4266 / 147 / 0 |
| System (included in workspace) | 90 / 90 / 0 / 0 | 90 / 90 / 0 / 0 |
| Supply-chain selftests | 54 / 54 / 0 / 0 | 68 / 68 / 0 / 0 |
| Offline E2E | 19/19 | 19/19 |
| Aggregate checks | 80/80 | 80/80 |

Focused script selftests: exit 0, all 68 passed, no TODOs, skips or
cancellations. Direct dependency, licence, lockfile and SBOM commands pass.
Exact runner check (fetch omitted per runner override):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

The first full run passed install, build, typecheck, both test suites and
E2E, then the secret-shape gate reported false positives on ordinary prose
and two new test labels. Concise labels and prose resolve the collisions;
no gate policy or test assertion changed.

**Full rerun: exit 0.** Node 22.23.5 / npm 10.9.9. Install, build,
typecheck, workspace and system suites passed. E2E passed 19/19; all 80
aggregate commands exited zero. Both test suites had zero failures,
skips and cancellations. The runner owns post-commit verification.

No localnet or devnet run is required for these offline inventory checks.
No synthetic evidence is qualification evidence. The source of truth is the
installed npm declaration and lock metadata, not independent legal or
source authenticity review, a vulnerability assessment or a production
release attestation.

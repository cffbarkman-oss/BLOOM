# Offline software bill of materials

Run `node scripts/sbom.mjs` after the lockfile and licence checks. The command
validates the root/workspace manifests against the npm v3 lockfile and writes
CycloneDX 1.5 JSON to `dist/sbom.cdx.json` (ignored by Git). The aggregate
check runs this generator locally and in CI.

CI keeps the generated file as an artifact of the CI run. As of
`.github/workflows/ci.yml` at commit `93ef3b74`, the `gates` job runs
`npm run check` (`ci.yml:172`) and then an `actions/upload-artifact@v4` step
(`ci.yml:186-192`) stores `dist/sbom.cdx.json` as `sbom-node-<n>`, where `<n>`
is the Node major of the job, for 7 days (`retention-days: 7`). That step runs
even when an earlier step fails (`always()`), but only in jobs that do work
(`ci.yml:187`). On every run that is the Node 22 job. The Node 24 job counts
only on trunk runs (`BARK_CI_TRUNK`, `ci.yml:24`): a push to `main`, a manual
dispatch, or the pull request whose head is `frontier/round3b-2026-12`. If the
file is missing, the step only warns. The artifact stays in the repository's
GitHub Actions storage, so who can download it follows the repository's
visibility: only people with access to the repository if it is private, but
any signed-in GitHub user if it is public. The visibility was **unverified**
when this was written (12 Dec 2026): the check `gh repo view --json
visibility` was refused in the agent sandbox. No CI step sends the inventory
to any other service. The operator decides whether and where an inventory
should be shared beyond that.

The inventory describes the locked npm workspace and the rest of the combined
tree (owner pick O7, 9 Dec 2026), not a specific deployed service or runtime
subset. It contains the root application, each workspace member and all locked
npm packages, including development-only packages.

It also contains every nested npm root the licence gate finds outside the root
workspaces (for example BLOOM's `phase-a` and `engineering/ae-pilot` after the
import) and every exact Python requirement pin. A nested root is an
`application` component whose lock entries are listed under its directory
(`npm:phase-a/node_modules/typescript`), each with the property
`bark:npm:nested-root`; nested roots are consumer sources like workspaces.
Python pins are `library` components with a `pkg:pypi` purl, the licence from
the file's `<file>.licences.json`, the `--hash` digests as CycloneDX hashes,
and the properties `bark:pypi:requirements-file` and
`bark:pypi:licence-source`. The root application depends on every nested root
and Python pin. Discovery, the retained-not-shipped register and the licence
data rules are those of `scripts/licence-check.mjs` (see the
[licence inventory](licences.md)); a nested root or pin without licence data,
or an invalid register (including an entry that covers an installable lock or
requirement file), makes generation fail. Material listed in
`docs/licences-retained.json` is retained, not shipped, and is not in the
inventory; neither are installed copies of nested roots (lock metadata only).
Workspace symlinks resolve to the workspace component instead of duplicating
it. Physical lockfile locations identify components, so multiple installed
versions of the same package remain distinct. The dependency graph includes
runtime, optional, peer and development relationships and connects the root to
all workspace members.

Component properties include repeatable `bark:npm:direct-consumer` and
`bark:npm:transitive-consumer` values, with the actual consuming workspace's
lock path (such as `apps/web`) or `.` for the root manifest. Attribution
uses declared dependencies, optional dependencies, peer dependencies and
development dependencies from each manifest. Beyond the first edge, only
runtime, optional and peer dependencies are followed: a workspace importing
another workspace does not install that dependency's development tools.
The synthetic root-to-workspace membership edges are excluded from this
attribution. The direct relationship takes precedence if both exist, and
cycles never attribute a package to itself. A component with no declared
consumer reachable this way (for example, a standalone workspace) is
explicitly marked `bark:npm:consumer-status` = `not-reached`, not assigned
an invented consumer.

Licences are SPDX expressions, except npm's `UNLICENSED`: Bark's own code is all
rights reserved and its private manifests say `UNLICENSED` (owner pick Q26 A),
which is not an SPDX identifier, so such a component carries a named licence
(`{ "license": { "name": "UNLICENSED" } }`) instead of an expression.

Lockfile development-only flags are retained as properties. Registry integrity
digests are represented as CycloneDX hashes and as the original npm SRI string
in `bark:npm:integrity`. Local root and workspace source records have no npm
archive integrity field; their `bark:npm:integrity-status` is
`not-applicable-local-source`. These values describe the lock metadata, not a
new independent verification of package contents. `npm ci` checks downloaded
package integrity during installation. Vendored non-npm files are accounted
for separately by the licence notices.

The output is reproducible for the same lock inventory; no timestamps, random
serial numbers, network lookups or SBOM package dependency are needed. If an
entry or its dependency references are incomplete, generation fails. A previous
successful output may remain on disk after failure; do not treat it as current
unless the latest generator invocation succeeds. This is an inventory, not a
vulnerability assessment or a production release attestation.

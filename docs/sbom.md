# Offline software bill of materials

Run `node scripts/sbom.mjs` after the lockfile and licence checks. The command
validates the root/workspace manifests against the npm v3 lockfile and writes
CycloneDX 1.5 JSON to `dist/sbom.cdx.json` (ignored by Git). The aggregate
check runs this generator locally and in CI. Nothing is uploaded; the operator
decides whether and where an inventory should be shared.

The inventory describes the locked npm workspace, not a specific deployed
service or runtime subset. It contains the root application, each workspace
member and all locked npm packages, including development-only packages.
Workspace symlinks resolve to the workspace component instead of duplicating
it. Physical lockfile locations identify components, so multiple installed
versions of the same package remain distinct. The dependency graph includes
runtime, optional, peer and development relationships and connects the root to
all workspace members. Lockfile development-only flags are retained as
properties. Registry integrity digests are represented as CycloneDX hashes;
these describe the lock metadata, not a new independent verification of package
contents. `npm ci` checks downloaded package integrity during installation.
Vendored non-npm files are accounted for separately by the licence notices.

The output is reproducible for the same lock inventory; no timestamps, random
serial numbers, network lookups or SBOM package dependency are needed. If an
entry or its dependency references are incomplete, generation fails. A previous
successful output may remain on disk after failure; do not treat it as current
unless the latest generator invocation succeeds. This is an inventory, not a
vulnerability assessment or a production release attestation.

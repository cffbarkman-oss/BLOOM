# Workspace supply-chain verification

The offline gates cover the complete npm v3 lockfile for the private
workspace, including `packages/frontier-*` and `apps/web`. They describe the
locked install, not a deployed service or approval for funded operation.
There are no new npm dependencies in S128.

## Reproduce and check

Use the supported Node and npm toolchain:

```sh
node scripts/lockfile-check.mjs --check
npm ci
node scripts/dependency-check.mjs --check
node scripts/licence-check.mjs --check
node scripts/sbom.mjs
node --test --test-reporter=tap scripts/supply-chain.test.mjs scripts/sbom.test.mjs scripts/security-scan.synthetic.test.mjs
```

CI also checks the lockfile before installation. These offline commands
are part of `npm run check`; npm's locked installation may use the registry
and checks fetched archive bytes. The other commands use only local files,
built-in Node APIs and the existing test runner. CI keeps the generated SBOM
as a 7-day artifact of the CI run, `sbom-node-<n>`
(`.github/workflows/ci.yml:186-192` at commit `93ef3b74`). It is kept on the
Node 22 job of every run and on the Node 24 job of trunk runs. It is not sent
to any other service. Who can download it follows the repository's
visibility, which is **unverified** here (12 Dec 2026); see the
[SBOM page](sbom.md). The operator decides about any other sharing.

- **SBOM:** [CycloneDX inventory](sbom.md), generated to the ignored
  `dist/sbom.cdx.json`. All direct and transitive consumers are explicitly
  attributed by workspace and exact lock path, including the root's own
  development tooling. Registry components retain the SHA-512 SRI and
  decoded digest; root/workspace metadata does not have a registry digest.
- **Licence policy:** [licence inventory](licences.md) checks every root,
  workspace and locked/installed npm package, including scoped and nested
  installations, and existing vendored artifact notices. The exact
  allow-list is MIT, Apache-2.0, ISC, BSD-2-Clause, BSD-3-Clause and 0BSD.
  Unknown, missing, mismatched and non-allowlisted declarations fail
  closed. On a structurally readable installed npm inventory, the
  [dependency register](frontier/DEPENDENCIES.md#current-licence-findings)
  lists all package declaration findings as needs-review. A malformed
  inventory fails rather than being interpreted as a clean report.
- **Runtime boundary:** [ADR 0001](adr/0001-zero-runtime-dependencies.md)
  means zero *third-party* runtime npm dependencies for the root and recon
  workspaces, including optional and peer dependencies; internal pinned
  recon-to-recon workspace imports remain permitted. Recon may not depend
  on implementation workspaces or apps, including in development.
  Bundled dependencies and overrides are prohibited. Root and recon
  dev tools retain the [reviewed justifications](dev-dependencies.md).
  The [frontier/app register](frontier/DEPENDENCIES.md#current-locked-dependency-inventory)
  includes each direct declaration (including development, peer and
  optional), its specifier, physical locked resolution, version and licence,
  and each implementation/app's external runtime and development closure.
  CI refuses drift; generating the table does not approve new dependencies.
- **Lockfile integrity:** each fetched registry entry must have exactly the
  canonical npm HTTPS resolution for its name and locked version, and
  canonical, correctly encoded SHA-512 integrity. Direct git, arbitrary
  tarball, URL, local-file and alias dependency specifications are refused.
  Canonical npm registry tarball URLs in the lock's resolution metadata are
  necessary for ordinary registry installs; they are not direct tarball
  dependency specifications. Root and workspace records are local source
  manifests and link records are exact workspace aliases, so the lock gate
  requires those records to have no registry integrity or arbitrary
  resolution. It rejects contradictory legacy dependency trees and
  unapproved bundle/override metadata.

After an intentional, reviewed dependency change, regenerate the inventories
with `node scripts/dependency-check.mjs`, `node scripts/licence-check.mjs` and
`node scripts/sbom.mjs`. Review their diff and rerun the checks. If a licence
finding is present, the dependency generator writes all findings into the
register and exits nonzero; check mode never updates the file. Neither
refreshing a needs-review report nor agreeing declarations make an
unapproved licence acceptable. Resolve the finding by removing the
dependency or providing permitted licence evidence through the reviewed
dependency/provenance process; never waive the gate as a routine update.

## Node type declarations

`@types/node` deliberately follows the lowest supported Node major, 22
(`engines` `>=22.12 <25` and `.nvmrc`), so that the type check rejects APIs
that exist only in Node 24. The root specifier is `^22.10.2`; the locked
version is in the [dev-tool register](dev-dependencies.md). `undici-types`
comes in through `@types/node` and follows it. Node 24 runtime behaviour is
covered by the Node 24 CI jobs (`build`, `unit`, `system` and `gates`). Under
the current `ci.yml` they do work only on trunk runs (`BARK_CI_TRUNK`,
`ci.yml:24`): a push to `main`, a manual dispatch, or the pull request whose
head is `frontier/round3b-2026-12`. On any other pull request they skip every
step and report success, so Node 24 is not tested before merge. Moving the
types to a higher major is a reviewed dependency change: regenerate and check
the inventories with `node scripts/dependency-check.mjs` as described above.

## S128 inventory snapshot

| Evidence | Count/result |
| --- | --- |
| Lock entries | 155: root, 70 workspace records, 70 workspace links, 14 registry entries |
| SBOM components / dependency records | 85 / 85 (including root) |
| Allowed package declarations | 82 MIT, 3 Apache-2.0 |
| Needs-review npm licence findings | None |
| Retained vendored notices verified | 6 MIT artifacts |
| Recon external development closure | 5 packages |
| Recon external runtime closure | None |
| Frontier implementation external runtime closure | None |
| App runtime closure | React, React DOM, Scheduler (MIT) |
| App development closure | 8 registry packages, including shared fast-check and pure-rand |

No dependency versions or licence allow-list entries changed in this work.
The evidence is metadata comparison, installed-manifest inspection and
synthetic offline regression testing, not independent legal advice or a
source audit. Registry hashes do not establish publisher authenticity, and an
SBOM does not establish absence of vulnerabilities. Non-npm assets and
external Rust/Solana/validator/browser toolchains are not represented by the
npm lock; review their separate notices and toolchain evidence. The
[toolchain binaries inventory](frontier/DEPENDENCIES.md#toolchain-binaries)
records observed SHA-256 digests, versions and path patterns for the
operator-installed Solana CLI, Agave test validator and platform-tools
binaries on host netcup; the offline npm gates do not verify those files.
No owner decision, frontier gate, independent review or qualification status
changes.

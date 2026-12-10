# Licence / dependency gate failure

This procedure concerns the existing repository checks, not legal
advice, new licence approval or vendor qualification. Use the
[licence inventory](../licences.md),
[development dependency inventory](../dev-dependencies.md),
[frontier boundary](../frontier-boundary.md) and the design index's
[licence constraints](../frontier/README.md).

## Check the locked installation

Use the runner's locked install (or a clean, authorized development
install). With the workspace installed and built, from the repository root:

```sh
node scripts/lockfile-check.mjs --check
node scripts/dependency-check.mjs --check
node scripts/licence-check.mjs --check
node scripts/forbidden-source-check.mjs --check
```

Each command must exit 0. The licence check verifies the manifest and
lockfile declarations, the installed hierarchy and every retained artifact
under vendor/IDL roots, then checks the generated document. The current
exact identifier allowlist is MIT, ISC, BSD-2-Clause, BSD-3-Clause,
Apache-2.0 and 0BSD. Compound, unknown or absent declarations fail.
This generic gate list does not relax the frontier MIT-only SDK policy.
Recon cannot add an external runtime dependency; existing development
tools and isolated frontier/app dependencies have separate constraints.

## Classify the failure

| Diagnostic | Response |
| --- | --- |
| Missing installation or lock/manifest mismatch | Check the authorized manifest/lock diff, workspace resolution and installed closure. Re-run the standard `npm ci` in the authorized install environment if needed. Do not patch installed package declarations or hand-edit integrity values. |
| External runtime or unreviewed dev dependency | Remove an unauthorized prospective dependency or return to existing reviewed interfaces; do not move a forbidden dependency to a different declaration type. |
| Missing/disallowed licence | Identify the exact package or bundled artifact and pinned version through the restricted review workflow. Do not infer permission from a package name, a related project's licence, or an upstream web page. Missing or incompatible licence remains a blocker. |
| Missing/invalid NOTICE or provenance record | Review each retained artifact and approved original source/version/licence and required notices/licence text. If provenance cannot be established, leave admission blocked. Do not invent a version, source or licence. |
| Excluded-source finding | Stop integration and obtain provenance review. Do not copy, vendor or disguise excluded implementations; examples in another project are not permission to reuse its code. |
| Stale generated licence inventory | Only after the desired, reviewed installed closure passes the content checks, regenerate the inventory with `node scripts/licence-check.mjs`. Review its diff; rerun with `--check`. |

The existing notice format is a per-file JSON inventory of retained
artifacts, each with path, pinned version, licence, and HTTPS provenance.
The reviewed IDLs and notices do not authorize importing entire SDKs.
Do not weaken the allowlist, alter a third-party manifest or
edit generated tables by hand to pass the gate. No protected or frontier
implementation path may change in wave 3.

## Reverify

```sh
node --test scripts/supply-chain.test.mjs scripts/sbom.test.mjs \
  scripts/security-scan.synthetic.test.mjs
node scripts/licence-check.mjs --check
npm run check
```

Use the required full verification command for delivery; these are
local triage checks, not substitutes. The tests use synthetic metadata,
not live vendor lookups. Record unresolved review blockers using the
[incident template](incident-template.md). A passing declaration check
and a generated SBOM are distinct from provenance review, legal
approval, SDK/runtime qualification and release readiness.

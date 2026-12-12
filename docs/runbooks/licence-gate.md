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
under vendor/IDL roots. It then reads the whole tree (every Git-tracked
file and every untracked file Git does not ignore) and fails closed on
anything it cannot account for; see "Combined tree" below. Last it checks
the generated document. The current
exact identifier allowlist is MIT, ISC, BSD-2-Clause, BSD-3-Clause,
Apache-2.0 and 0BSD. Compound, unknown or absent declarations fail.
This generic gate list does not relax the frontier MIT-only SDK policy.
Recon cannot add an external runtime dependency; existing development
tools and isolated frontier/app dependencies have separate constraints.
`node scripts/sbom.mjs` reads the same combined tree and fails on the
same dependency and register issues (not on notice issues).

## Combined tree

The gate covers the whole tree, not only the root npm workspace (owner
pick O7). The full rule list is in the generated
[licence inventory](../licences.md), section "Combined tree". In short,
each of these fails unless it is accounted for:

- a `package.json` outside the root workspaces (a nested npm root);
- a Python requirement or constraint file;
- any other package manifest or lock file (Cargo, Go, Ruby, Composer,
  Yarn, pnpm, pyproject, Pipfile, conda), which fails as unsupported;
- a file that carries a licence text, licence header or notice, by its
  name or by its content, including a licence declared in a copied
  package manifest;
- an archive container (zip, jar, whl, gzip, tgz, bzip2, xz, 7z, rar,
  zstd or tar), recognised by file name or by magic bytes.

The gate reports every remaining issue at once, one per line, after
`licence gate (combined tree):`. Each worked example below names the
diagnostic and the accepted way to clear it. Never clear a diagnostic by
renaming, re-encoding or splitting a file: that hides it from the gate,
it does not account for it.

### Register entry: retained, not-shipped material

Diagnostic: `<path>: licence text or notice outside a shipped dependency
and not in docs/licences-retained.json`.

Third-party material kept for research or attribution, and not shipped
as a dependency, is listed in `docs/licences-retained.json`. Only
Charlie's merge changes that register. Listing is not a licence
clearance. Each entry has exactly `path`, `licence`, `source` and
`reason`. A directory entry ends with `/` and covers everything below
it, so register the whole excerpt directory, not only the flagged file:

```json
{
  "path": "research/sources/example-sdk/",
  "licence": "GPL-3.0-only",
  "source": "<https link to the pinned upstream commit>",
  "reason": "Retained research excerpt of the example SDK; not shipped and not imported by any workspace."
}
```

The path must exist, the licence must be named (unknown fails), the
source must be https and the reason must not be empty. Entries must not
overlap. An entry fails if it covers a root workspace manifest, the
register itself, an installable lock file or a Python requirement file:
those pin dependencies whose licences the gate must read.

### Python requirement file: `<file>.licences.json`

Diagnostic: `requirements-tools.txt: example-lib==1.2.3 has no licence
data (requirements-tools.licences.json)`.

A requirement file is read as exact `name==version` pins, each with
optional `--hash=sha256:<hex>` options; other lines fail as
unsupported. Licence data lives next to the file, with the `.txt`
suffix replaced by `.licences.json`, one row per pin:

```json
{
  "packages": [
    {
      "name": "example-lib",
      "version": "1.2.3",
      "licence": "BSD-3-Clause",
      "source": "<https link to the licence file of that release>"
    }
  ]
}
```

A pin without a row, a row without a pin, a licence outside the
allowlist or a non-https source fails. Take the licence from the pinned
release's own licence file, never from the package name.

### Nested npm root: a matching lock file

Diagnostic: `tools/report: nested npm root without a readable
package-lock.json`, or `tools/report: manifest/lock mismatch in
devDependencies`.

A nested `package.json` that declares any dependency field
(`dependencies`, `devDependencies`, `optionalDependencies`,
`peerDependencies`, `bundleDependencies`), even an empty one, needs an
npm v3 `package-lock.json` next to it. The lock must match the manifest
in name, version, licence and every dependency field, and every locked
package needs an allow-listed licence. For example, `tools/report`
declares a development tool:

```json
{ "name": "example-report", "private": true, "version": "0.0.1", "license": "MIT", "devDependencies": { "example-tool": "5.0.0" } }
```

Create its lock in the authorized install environment (in that
directory, `npm install --package-lock-only`), review the diff, and check
the lock declarations in the generated inventory. Nested workspaces and
linked packages are not supported. A nested `package.json` with no lock
and no dependency field at all, such as the staged first-party
`docs/oracles/staged/package.json`, has nothing to lock: it needs only
an allow-listed licence, and the SBOM marks it
`bark:npm:lock-status` `no-lock-no-dependencies`.

### Manifest copy: a licence declared in copied research material

Diagnostic: `<path>: licence declaration in a copied package manifest
outside a shipped dependency and not in docs/licences-retained.json`.

A file named like a manifest with an added suffix (`package.json.txt`,
`Cargo.toml.txt`, `setup.py.orig`), or any file under a directory named
like a manifest (the excerpt form `package.json/1-20.txt`), is research
material, not a dependency. If it declares a licence (a `license` key,
table, classifier or element) it is a licence notice even without any
licence text. For example
`research/sources/example-demo/package.json.txt` holds
`"license": "GPL-3.0"`. Register the whole `research/sources/example-demo/`
directory as in the register example above. Do not edit the copy.

### Archive: contents not inspected

Diagnostic: `<path>: archive: contents not inspected (it can hide
licence texts; list it in docs/licences-retained.json with a reason)`.

The gate extracts nothing, so an archive could hide licence texts or
whole third-party sources. Archives are recognised by name (`.zip`,
`.jar`, `.whl`, `.gz`, `.tgz`, `.bz2`, `.xz`, `.7z`, `.rar`, `.zst`,
`.tar` and similar) and by magic bytes, so a renamed archive such as
`research/bundle.bin` holding a zip fails too. This applies inside a
vendored NOTICE directory as well. Prefer to remove the archive or to
replace it with the reviewed unpacked files, which the normal rules then
read. If it must stay, register it with a reason, for example:

```json
{
  "path": "research/sources/example-sdk-1.0.0.tgz",
  "licence": "GPL-3.0-only",
  "source": "<https link to the published release archive>",
  "reason": "Release archive kept to reproduce the research note; contents reviewed by hand, not shipped."
}
```

A registered archive passes on its register entry alone: the gate never
reads its member names or contents, so the reason must say who reviewed
them.

## Classify the failure

| Diagnostic | Response |
| --- | --- |
| Missing installation or lock/manifest mismatch | Check the authorized manifest/lock diff, workspace resolution and installed closure. Re-run the standard `npm ci` in the authorized install environment if needed. Do not patch installed package declarations or hand-edit integrity values. |
| External runtime or unreviewed dev dependency | Remove an unauthorized prospective dependency or return to existing reviewed interfaces; do not move a forbidden dependency to a different declaration type. |
| Missing/disallowed licence | Identify the exact package or bundled artifact and pinned version through the restricted review workflow. Do not infer permission from a package name, a related project's licence, or an upstream web page. Missing or incompatible licence remains a blocker. |
| Missing/invalid NOTICE or provenance record | Review each retained artifact and approved original source/version/licence and required notices/licence text. If provenance cannot be established, leave admission blocked. Do not invent a version, source or licence. |
| Excluded-source finding | Stop integration and obtain provenance review. Do not copy, vendor or disguise excluded implementations; examples in another project are not permission to reuse its code. |
| Combined tree issue (`licence gate (combined tree):`) | Use the matching worked example above. Do not add a register entry for an installable lock, a requirement file or a root workspace manifest, and do not rename or re-encode a flagged file. A register change needs Charlie's merge. |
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
  scripts/security-scan.synthetic.test.mjs \
  scripts/licence-s128.synthetic.test.mjs
node scripts/licence-check.mjs --check
npm run check
```

Use the required full verification command for delivery; these are
local triage checks, not substitutes. The tests use synthetic metadata,
not live vendor lookups. Record unresolved review blockers using the
[incident template](incident-template.md). A passing declaration check
and a generated SBOM are distinct from provenance review, legal
approval, SDK/runtime qualification and release readiness.

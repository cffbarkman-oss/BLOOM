# TypeScript 7 native compiler canary

Opt-in comparison of the repository's compiler (`typescript` 5.9.3, JavaScript) with the native
TypeScript 7 compiler ("tsgo"). It is a measurement, not a cutover: `npm run build`,
`npm run typecheck`, every gate and every CI job still use the root `typescript`.

```sh
npm ci --prefix scripts/tsgo-canary --ignore-scripts   # once; the only step that uses the network
npm run build:tsgo                                     # one cold build each
npm run build:tsgo -- --runs 3 --json                  # medians of three, as JSON
```

The exit code is 0 for parity, 1 for drift and 2 when nothing was measured (for example, compiler not
installed). The working tree is copied to a temporary directory and built there, so `dist/` is untouched.
Files that Git ignores, such as `.env`, are not copied. Allow about 400 MB of temporary space.

## Why a nested npm root

Checked against the npm registry and the repository gates on 23 December 2026:

| Option | Result |
| --- | --- |
| `typescript@7.1.2` with `@typescript/typescript6@6.0.2` in the root | Rejected by `lockfile-check.mjs`. `typescript6` itself depends on `"@typescript/old": "npm:typescript@^6"`, an npm alias. |
| `typescript@7.1.2` alone in the root | Its main entry exports only `version` and `versionMajorMinor`, so every script that uses the compiler API breaks. |
| `@typescript/native-preview` beside `typescript` 5 in the root | Passes `lockfile-check.mjs`, but `licence-check.mjs` and `dependency-check.mjs` fail: npm installs one of its seven platform binaries and those gates require an installed manifest for every locked package. The last preview is from 7 July 2026; releases now ship as `typescript`. |
| `typescript@7.1.2` in this nested npm root | Chosen. The licence gate and the SBOM read this lockfile, as they do for `phase-a` and `engineering/ae-pilot`; the directory is one new entry in `OWN_NESTED_ROOTS`. |

`lockfile-check.mjs` reads only the root lockfile, so `checkCanaryLock` in `scripts/tsgo-canary.mjs` holds
this one to the same rules (exact pin, no alias, canonical registry tarball, SHA-512). The unit tests run it.

## Result on 23 December 2026

Commit `121bf7c2` plus this canary, Node v22.24.0, 4 CPUs, 71 projects, median of three cold builds in alternating order.

| | `typescript` 5.9.3 | `typescript` 7.1.2 |
| --- | --- | --- |
| Wall-clock | 46.81 s | 36.69 s |
| CPU | 75.20 CPU-s | 49.98 CPU-s |
| Exit code | 0 | 0 |
| Diagnostics | 0 | 0 |
| Seeded control (8 deliberate errors) | 8 reported, exit 1 | the same 8 at the same positions, exit 2 |

| Emitted files | Total | Byte-identical | Same except order | Different |
| --- | --- | --- | --- | --- |
| `.js` | 1964 | 1946 | 18 | 0 |
| `.d.ts` | 1964 | 1896 | 67 | 1 |
| `.js.map` | 1964 | 0 | 1213 | 751 |
| `.d.ts.map` | 1964 | 0 | 1627 | 337 |
| Other (JSON) | 3 | 3 | 0 | 0 |

- `.js`: the 18 files differ only in import declarations: the order of the `react/jsx-runtime` helpers, and
  `import test, {} from` becoming `import test from`.
- `.d.ts`: 67 files differ only in the order of union members, properties or re-exports. The one other file is
  `packages/frontier-compliance/dist/src/publication.d.ts`: 7.1.2 keeps the source's
  `...args: Parameters<…>`, 5.9.3 expands it. A one-off check with 5.9.3 found the two forms assignable in both
  directions. The canary still reports it as drift, so **it currently exits 1**.
- Maps: 7.1.2 omits the empty `sourceRoot`; for maps, "same except order" means equal apart from that. The rest
  have different mapping segments. Maps do not affect the verdict.
- `.tsbuildinfo` is a private format of each compiler, so switching compilers forces one full rebuild.

## What blocks a cutover

1. **The compiler API.** 18 files besides the canary import `typescript`. With the canary they use 84 members of
   its API; 83 are missing from the main entry of 7.1.2. 7.1.2 has a different API under
   `typescript/sync` and `typescript/async`. The root needs the JavaScript `typescript` until they are ported.
2. **Source maps for very long lines.** 7.1.2 spends about 35 s of its 36.7 s on one project. The native JavaScript
   source-map writer takes quadratic time in line length, and `packages/api-client/src/generated.ts` has a line
   of 697,497 characters. Emit for that project takes 34.5 s, and 0.12 s with `--sourceMap false`; 5.9.3 needs
   about 1 s. The nightly 7.2.0-dev.20261217.1 behaves the same.

   In a scratch copy with that file's JSON literals written over several lines, single cold builds took
   4.4 s / 15.5 CPU-s with 7.1.2 and 45.0 s / 74.0 CPU-s with 5.9.3. So changing the generator
   (`scripts/gen-api-client.mjs`) would turn a 1.3x gain into about 10x.
3. **Failure exit code.** A failed `tsc -b` exits 2 instead of 1. Callers must test for non-zero.

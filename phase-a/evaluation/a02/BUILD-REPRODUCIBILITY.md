# Cross-worktree build reproducibility correction

25 October 2026. This corrects a material reproducibility defect found when the coordinator reran the grid candidate in a different worktree. Runtime assertions passed, but the emitted JS hash differed. The bundle hash was correctly retained as a failure; it was not ignored or excluded to obtain a pass.

## Cause and correction

The previous build used the fixture's absolute worktree as its working directory, resolved dependencies through an external `NODE_PATH`, and aliased an external kernel path. Esbuild included location-dependent source labels and CommonJS wrapper names. Equal source/package bytes therefore produced different unminified bundle bytes across worktrees. The old path also changed executable permission on the supplied build-package binary.

[grid-build.mjs](grid-build.mjs) now copies hash-checked inputs into a fresh private staging tree with stable relative names: `src/`, `node_modules/`, `tools/` and `out/`. The entry, alias, output and metadata paths are relative to that tree, and ambient `NODE_PATH` is cleared. Reviewed runtime package members are checked against their recorded hashes before copy, and copied bytes are rechecked. The pinned native binary is copied into private `tools/esbuild` and only that copy receives executable permission. Supplied sources/package files remain untouched. No npm lifecycle or postinstall script runs.

## Proof before refreshing runtime evidence

[test-build-determinism.mjs](test-build-determinism.mjs) builds identical content three times:

1. The actual worker source worktree with the coordinator's external kernel source.
2. Independently copied sources and kernel in a fresh temporary prefix, using an independently copied package tree with read-only input files.
3. Another source/kernel copy under a different, longer absolute prefix and deeper path.

All three bundles, generated legal files, esbuild metadata and staged-input hash maps are byte-identical. The test checks source/package hashes, permissions and modification times before/after each build and asserts they are unchanged. [BUILD-DETERMINISM.json](BUILD-DETERMINISM.json) records the observed cases and hashes. The correction initially produced common bundle SHA-256 `dea9eb901f0521d5766ff6ebc5c93f0cb599e6168aeea58173fabc0e261d813d`. Later intentional fixture-source extensions are re-proved and their current hashes are in BUILD-DETERMINISM.json; the initial fix hash is retained here as historical evidence.

The proof was run with intentional `--write`, then independently rerun with `--verify`. Only after the cross-root proof passed was the grid runtime evidence deliberately refreshed for the corrected build path. The full browser probe again passed all 18 synthetic assertions and a separate `--verify`; the grid report now also pins the build helper, staged-input map and generated legal text. Coordinator/independent reviewer cross-worktree reruns remain part of acceptance; this is not a claim that the worker reviewed itself independently.

Reproduce using verified package inputs and the same kernel bytes:

```sh
node phase-a/evaluation/a02/test-build-determinism.mjs /path/to/verified-grid-packages phase-a/src/kernel.ts --verify
node phase-a/evaluation/a02/grid-runtime.mjs /path/to/verified-grid-packages /path/to/verified-chart-packages phase-a/src/kernel.ts --verify
```

`--verify` checks recorded hashes without overwriting evidence. Changes in actual source, package or helper bytes must still fail and be reviewed before `--write`; absolute-root drift no longer changes the bundle. All proof/build/browser directories, listeners and profiles are temporary and cleaned up. No committed runtime binaries, new dependency, source-policy change, original art modification, infrastructure or spending was required.

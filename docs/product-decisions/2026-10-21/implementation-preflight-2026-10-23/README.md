# Bloom implementation preflight

23 October 2026. The owner approved the first-build package as the planning baseline and requested preflight. The architecture/device baseline is accepted in principle; this does not authorize installation, coding, spending or unpausing another task.

## Result

The planning and repository investigation is complete. The environment is not ready for the full first checkpoint. Four practical prerequisites remain: preserve the newer local plans in GitHub; establish an authenticated isolated Git checkout; install and validate the native-mobile/database tools under a separate setup authorization; and explicitly assign/authorize the implementation worker.

| Area | Observed status | Consequence |
| --- | --- | --- |
| Authoritative repository | Private cffbarkman-oss/BLOOM, main a1eb2d0; GitHub connector accessible | Repository identity verified |
| Preserved documentation | PR #5 and #6 open, draft and unmerged; #6 depends on #5 | Retain both; no merge required to prepare a dependent documentation branch |
| Best observed documentation baseline | bc5b78ff3dfe05310fe07b6fa82f98e83c4e1d07 | Contains main and other observed branch histories; 39 files, no application package manifest |
| Newer product decisions | Current local planning tree has no corresponding product-decisions directory in the inspected remote tree | Not remotely preserved on this verified baseline; synchronize before implementation |
| Existing worker | Bloom - WORKING is idle under an explicit owner hold | Do not resume or message it through implication |
| Local checkout | Existing Bloom folder is not a Git checkout | Keep it intact; prepare a separate authenticated checkout later |
| Git access | Connector works; native Git ls-remote returned HTTP 403 | A clone/push from this Mac is not yet qualified; resolve approved Git authentication without exposing keys |
| JavaScript | Node 24.18.1, npm 11.16.0 and Git available | Basic prerequisites present; package install/build untested |
| Mobile | No usable full Xcode/simctl; Android Studio/SDK and Java runtime absent at checked locations | Both native build paths blocked pending setup |
| Database | PostgreSQL/client and container runtime not found on PATH | Need an isolated local database installation; do not silently substitute a different persistence model |
| Package manager | App-bundled pnpm shim exists; version probe timed out | Not validated; avoid depending on an app-private shim for reproducibility |

Read [repository and ownership](01_REPOSITORY_AND_OWNERSHIP.md), [toolchain and setup](02_TOOLCHAIN_AND_SETUP.md), and [exact staged authorization](03_AUTHORIZATION.md). The raw compact evidence is in [EVIDENCE.json](EVIDENCE.json).

## Recommendation

Take one bounded preparation step next: authorize documentation synchronization and creation of an isolated checkout, with no application coding or merge. Resolve Git authentication through the normal approved account flow. Then authorize the listed local toolchain setup; user-controlled Apple login/licensing steps may require direct user action. These are prerequisites, not new product-policy decisions.

The [approved first-build scope](../first-build-package-2026-10-23/README.md) and complete alpha remain unchanged. Web/shared-domain work could begin before mobile setup only under a later explicit implementation authorization; that would be an internal sequence, not completion of Checkpoint 1 or a mobile scope reduction.

All prior planning packs are preserved. This preflight is mirrored locally and archived with verified contents. No remote write, branch creation, PR creation, merge, dependency installation, app code, service startup, transaction or AstraSol/CONTROL inspection occurred.

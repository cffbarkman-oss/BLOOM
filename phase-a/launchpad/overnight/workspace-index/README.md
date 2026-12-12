# Local companion navigation

N29 is optional orchestration of existing private loopback studies. It adds a read-only list of actual started handles, not a shared account, scheduler, proxy, application backend or production service. All targets are fixed known harness kinds and literal loopback origins. No user-supplied external URL, token, directory or financial state enters an index link.

`startWorkspace({directory,includeCompanions:true})` starts creator/orders plus community, notifications, supplied progression, wallet boundaries, unfunded boost, supplied cash statements and **prewritten fixture creation assistance**. The optional index starts last. `includePreviews:true` adds the existing beneficiary/studio views; studio remains stateless in the launcher. Charts still require the existing explicit caller-supplied exact reviewed bundle. Omitted views are absent from the index. The default launch command and preview flag retain their previous meanings.

Each original harness keeps its own routes, temporary token where applicable, origin and state. Six journals have separate data directories. The index has only GET routes and no state-changing endpoint, cross-origin proxy, embedded frame or shared authority. Its navigation omits referrers. All started handles close through one cached cleanup promise on repeated close, later startup failure and CLI signals. Journals are retained. The CLI now installs its stop handlers before announcing ready, closing an observed immediate-signal startup race.

Validation:

`index.test.mjs` reads pinned historical commits (for example `git show 8719151e…:…RUNTIME-ASSEMBLY-CP-C03-CLOCK.json`) that exist only in the offline history pack, so a plain local run fails with missing-object errors. Restore the objects first, then point Git at them (CI does the same in `.github/workflows/bark-workflow-v2.yml`):

```sh
DEST="$(mktemp -d)/bark-source-history.git"   # must NOT exist yet
python3 scripts/restore_bark_source_objects.py --destination "$DEST"
GIT_ALTERNATE_OBJECT_DIRECTORIES="$DEST/objects" GIT_NO_REPLACE_OBJECTS=1 \
  node --test phase-a/launchpad/overnight/launcher.test.mjs phase-a/launchpad/overnight/workspace-index/index.test.mjs
node phase-a/launchpad/overnight/workspace-index/browser-check.mjs
```

- `--destination` is required; running the script without it exits with an argparse usage error.
- The destination must be a new path. If it already exists or is a symlink, the script fails with `New destination required`. Use a fresh temporary path (as above) and do not pre-create the directory. To re-run, choose a new destination; never delete or reuse an existing one implicitly.
- The restore is offline and creates a bare lookup store with no refs, checkout or hooks.
- `GIT_ALTERNATE_OBJECT_DIRECTORIES` must point at `<destination>/objects`; `GIT_NO_REPLACE_OBJECTS=1` matches CI.
- Two `launcher.test.mjs` checks ("explicit companion mode retains the exact admitted renderer gate" and "project readers receive exact started loopback destinations…") also need the reviewed Lightweight Charts bundle at the fixed path in that test. Where the bundle is absent (for example on netcup) they fail with `REVIEWED_BUNDLE_UNAVAILABLE_NO_AUTO_DOWNLOAD`; this is independent of the history restore, and nothing is downloaded automatically. CI runs only `index.test.mjs`.

Fifteen Node checks cover previous behavior, independent tokens, durable isolation/restart, exact chart admission, late failure, signal cleanup, strict index projection, routes and source receipt integrity/corruption controls. Browser checks visit every actual link by keyboard, inspect accessible names, verify 320/390px reflow and neutral pixels, and confirm that navigation leaves every log/manifest unchanged. The browser test reuses the exact existing local chart cache; it does not download a renderer. Its CDP helper permits only this run's started origins. An existing inline SVG calendar image has no network transport; it is recorded separately from loopback requests. New captures/results are in this directory; historical evidence is unchanged.

[Reuse receipt](REUSE-RECORD.json) binds original planning/pattern bytes at the recorded Git base and active imported server bytes. [Browser results](BROWSER-RESULTS.json) retain actual limits. This is implementer evidence pending independent N29 review. N28's changed appearance integration remains subject to its separate compatibility acceptance; old study acceptance is not extended by this index. Physical devices, participants, production integration, funding, release and publication are not tested or authorized.

## N27 runtime assembly addendum

The original N29 `REUSE-RECORD.json`, `NODE-RESULTS.txt`, `BROWSER-RESULTS.json` and captures are retained byte-for-byte. A later admitted N27 creator-server change correctly failed the original active-runtime check; it is not a pattern-only exception.

`RUNTIME-ASSEMBLY-N27.json` explicitly binds the active creator server to candidate `b25d310223b5d8ab3ca21bbd33d4d5c653a317fa` and SHA-256 `d3d2f2b82306592d579a85b91ecb2bf1acf453f837d64da2b87fe5e8bcf7f6d5`. `source-check.mjs` checks the original receipt at the original N29 candidate, every original source at the recorded base, exact active server membership, declared Git source bytes and every actual server file against the new manifest. Injected changes to the N27 server or unchanged order server fail. Future admitted runtime changes require another explicit versioned assembly receipt; there is no exemption or automatic hash refresh.

The current combined suite has **16 passing Node checks**. `node phase-a/launchpad/overnight/workspace-index/browser-check.mjs --assembly-n27` writes fresh integration evidence only under `assembly-n27/`, and all seven browser groups passed against this assembly. The original browser run/captures are not rewritten. Run `node phase-a/launchpad/overnight/workspace-index/source-check.mjs` for integrity verification. N27, N28 and current assembly independent acceptance remain separate and pending; integrity is not security or production acceptance. Launcher and product runtime bytes are unchanged by this addendum.

## Current N24/N32 runtime assembly

`RUNTIME-ASSEMBLY-CURRENT.json` is an explicit V2 receipt for the twelve imported server entrypoints. It preserves the original N29 receipt and N27 V1 manifest byte-for-byte, binds the current creator server to N32 `a346a9d` and the studio admission server to N24 `619a2e4`, and retains the original source versions for unchanged entrypoints. It is a source-integrity record, not an authorization or independent acceptance gate.

The verifier now requires exact changed-entry membership, matching source commit and hash, and an unchanged previous manifest. Corruption controls reject altered changed/unchanged entrypoints, missing/duplicate/substituted change records and modified original/previous receipts. Seventeen launcher/index Node checks and seven browser groups passed. Current browser artifacts are separate in `assembly-current/`; original and `assembly-n27/` captures/results are not rewritten.

Run `node phase-a/launchpad/overnight/workspace-index/source-check.mjs`, the Node commands above, then `node phase-a/launchpad/overnight/workspace-index/browser-check.mjs --assembly-current`. The old `--assembly-n27` flag now verifies that exact runtime before recording its historical scenario; it will refuse changed current entrypoints. Use a disposable copy for repeated visual runs to preserve committed captures. This receipt covers launcher wiring, loopback navigation and cleanup; each component's exact independent review remains separate. N32 and this current integration still await their independent verdicts.


## Response consistency assembly successor

`RUNTIME-ASSEMBLY-RESPONSE.json` preserves six predecessor manifests and pins the N46 wallet/N47 notification server successors plus nine selected response client/supporting files. The verifier's default is this explicitly named assembly. Run `node phase-a/launchpad/overnight/workspace-index/source-check.mjs` for read-only integrity verification. Eighteen launcher/index Node checks and seven browser groups are recorded separately under `assembly-response/`; the browser flag is `--assembly-response`. Use a disposable checkout for repetitions so committed captures/results are preserved. This enumerated source/navigation scope is separate from component reviews and production qualification. Exact current independent verdicts are in the canonical window register; historical pending prose above remains the status at those earlier freezes.

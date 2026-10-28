# Bark migration preservation — 28 October 2026

PRESERVATION ONLY. No feature work, task replay, V2/CONTROL activation or authority transfer. Existing WORKING integration authority, task IDs and lease epochs are retained. Use FREEZE-PREPARATION.json before any separately authorized cutover.

## Contents and limits

The history bundle covers all 199 locally available refs and all 1,275 locally available commits, including otherwise unreachable commits. Thirteen additional orphan Git objects are preserved separately. The original clone is SHALLOW: its exact shallow boundary is required for restoration. A plain mirror clone failed without that metadata; explicit restore succeeded. Do not claim full upstream history.

The state archive contains complete manifests for all 112 registered worktrees: 294,615 tracked file observations, 15 untracked and 836 ignored file observations. Unchanged tracked bytes come from the bundle; 685 deduplicated CAS objects retain other bytes. Original absolute paths, per-worktree heads/branches, file/directory modes, symlink targets (never followed), sizes, hashes and modification times are recorded. Tracked binary/index/working patches, instruction files, all historical/current task registers and guard sidecars, the unpublished d01a4aa metadata delta, untracked scheduling assessment and ego skill receipts are included. All 27 I11 review artifacts still match; no product tests ran.

Two SQLite backup-API snapshots were taken from immutable read-only quiescent source connections with empty WAL, without importing Bark code or opening its Store. Original database and backup bytes are also in the CAS. SQLite logical readbacks match. The original 53,248-byte transfer backup remains SHA25677d8a2708cb5b307c062167784d3b9459e7d38245e0d37bc4096bdcc925e0fc0.

96 remote branch heads were pinned through the existing GitHub connector. Nine remote-only commits are absent from the original local shallow object store: their 205 changed text files are exported with exact content/Git blob hashes, not fabricated Git commit objects or full remote trees. Remote-only original modes were not returned and remain unknown. Original remote refs/main remain untouched and available in the same private repository. Full upstream ancestry is a remaining retrieval dependency; do not mistake text overlays for a full-history bundle.

Mac-only CP-C03 correction and CP-R01 result, and the destination's actual generation4 SQLite database/live process tree, are NOT accessible on this host and are not claimed exported. EXTERNAL-RETRIEVAL.json identifies paths/provenance and required collection. Exact destination ownership/restore/failed-attempt/outbox evidence is included. No acknowledged operation is made resendable.

Credentials, private keys, auth stores, raw environment/managed configuration, cookies/profiles and unrelated projects are excluded. All locally stored Git blobs and captured source extras were scanned, including supported archives. No flagged credential patterns were found; this is not a universal secret-detection guarantee. No global config, login or network change was made. All copying is byte preservation, not permission to execute cached dependencies.

## Retrieve every artifact through the existing private channel

This branch is private cffbarkman-oss/BLOOM. No public share/release link is created. Fetch README.md, TRANSPORT.json and the three RESTORE/REASSEMBLE Python helpers from the immutable preservation commit. Fetch every textual `.b64` path listed in TRANSPORT.json using the existing authenticated GitHub connector and save its complete UTF-8 content at the same relative path under a new local preservation folder. Do not print base64 to chat or use capped terminal/read_thread output as transport. The connector consumer must write full returned content directly to local files and verify each stated size/hash. If normal authorized Git access works on the owner machine, checking out just this preservation branch also retrieves all parts; existing Git403 is not claimed repaired.

No credentials need to be copied to fetch or decode. No packages are required beyond existing Python3 and Git. The manifest pins whole binary SHA256, part bytes/hash and exact text bytes/hash.

```sh
python3 REASSEMBLE.py --manifest TRANSPORT.json --parts-root . --output ./recovered
python3 RESTORE-HISTORY.py --payload ./recovered/state/payload --bundle ./recovered/bark-all-local-history.bundle --destination ./backup-history.git
```

Both destinations must be NEW. REASSEMBLE verifies every chunk, binary and payload file and extracts regular preservation files only. RESTORE-HISTORY restores only a new bare backup, including the shallow sidecar/orphan objects/refs. It does not check out code, run hooks, launch tasks or operate a controller. Do not use a generic clone that omits shallow metadata.

Optional source materialization, only into a new backup directory:

```sh
python3 RESTORE-SOURCE.py --payload ./recovered/state/payload --history ./backup-history.git --snapshot BARK-phase-a-2026-10-25 --destination ./source-backup
```

Choose any snapshot ID in SNAPSHOT-INDEX.json. Original paths are metadata; helpers never overwrite `/workspace` or Mac author workspaces. Symlinks are recreated as links and never traversed while writing. No queues are replayed. All old operating instructions remain historical inputs subject to the present pause and future explicit V2 contract.

## Verification and rollback

BUNDLE-VERIFY.txt, RESTORE-VERIFICATION.json, CONSISTENCY.json and SQL metadata document export readback only. They are not new product/browser tests or independent feature acceptance. A separately authorized migration must preserve these archives, verify external writers, pin V2 contract/version/hash, explicitly fence old admission/integration, receive exclusive successor acknowledgement and preserve all task/operation identities. Rollback must quiesce any V2 writer and reconcile effects first; it never resets old worktrees or restarts a queue.

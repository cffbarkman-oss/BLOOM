# p4-m2-c3-gate-rehearsal-replay-cli: read a saved rehearsal recording

`replay.ts` already read its snapshot files with one bounded, stable read. That read is now the exported function
`readStableFile`. The caller gives the size limit, and the limit for snapshots does not change.

`bark-recon replay m2-rehearsal` uses it to read one recording that the operator names. The limit is 256 KiB. A
recording holds a run id, public addresses, transaction signatures, amounts and times of a devnet or localnet rehearsal.

Nothing new is stored. The recording stays in process memory until the command ends, and the command writes no file.
It prints the run id, a file digest, and the time and verdict of each step. It never prints an address, a
signature or the path.

The `replay-scratch` group already covers files that an operator holds for the offline replay. It still fits.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `replay-scratch` | `packages/cli/src/replay.ts` | `eea2f5901d5978cb-6d349186c75dd30d-f401d975ad64ddaa-d1ce3ebcf9260b81` |

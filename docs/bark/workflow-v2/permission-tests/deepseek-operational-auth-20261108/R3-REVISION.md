# R3 finite owned-home storage and closure evidence

Root authorized this source-only repair after finding that ephemeral config alone
cannot establish actual key-storage absence. No actual key file was found and no
actual native-home scan ran in this preparation. The complete34-file R2 and exact
manifestf931a36cfebb41e6c84e3573a80dd31c6eaf1ce4223c546490e83483da7fbe75
are preserved under superseded-r2-storage-observation-gap.

storage_observation.py reuses the held-descriptor, no-follow and inode pattern to
inspect only the exact operation-owned native home after join. Regular files and
entry names are checked for the literal key in bounded chunks; sensitive bytes,
paths and key hashes never enter evidence. Symlink/FIFO/socket/device/hardlink
content is never opened. Identity/mode/size/time races, resource limits and I/O
faults produce UNKNOWN; a known match dominates later uncertainty. Uncertain
descriptor close is consumed once, with no risky close retry.

Factory.close retains the owned home identity, requires join before observation,
records a protected CLOSURE.json before clearing its key, and returns the raw
receipt hash and safe storage status. Repeat close returns the same cached result.
The entry point and reviewed driver require joined, cleanup_complete,
key_storage_verified and durable_closure_recorded true before completion/unlock.
Known failure, missing durable receipt or unknown evidence stays reconciliation.

All prior53 offline cases are retained. New fake-only tests cover absence, every
key chunk boundary, literal names, nonregular/hardlink refusal, wrong inode,
postopen/read/named-inode/close faults, bounded scans, failure dominance, join-before-
scan-before-clear order, cached durable receipt and false/unknown closure gates.
No real file tree, key, provider, model, native client, permission or task ran.

Two concrete composed-interface repairs are also included: a returned false or
unbound driver.prepare result cannot authorize key/billing; original role-profile
and actual rendered effective-profile hashes are separate. The no-tool receipt
records both, and Factory constructor/start compare its actual profile bytes to
the externally admitted effective hash. The frozen pure R3 keeps its baseline
profile dimension; the actual driver checks the added effective dimension.
All67 final offline methods pass. Public gate placement/composed driver tests
remain the separate driver author's reviewed component; no read/write grant was
added here.

This is a finite exact-literal owned-home observation, not universal proof about
the host, encoded/encrypted forms, other stores, process memory or swap. Required
real qualification, source/CI/human review and manual owner dispatch remain.

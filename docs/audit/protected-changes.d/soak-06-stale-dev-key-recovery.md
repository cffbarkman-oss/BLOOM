# Protected source changes: soak-06-stale-dev-key-recovery

A killed `scripts/serve.mjs` left its `<data>/dev-key` file behind.
That file then blocked every later start until someone deleted it.
The next start now replaces the file when its serve is proven gone.
It is a local API bearer key, not a wallet key.

## What changed

- Each serve first creates an empty record beside the key file.
- Its name is `dev-key.owner-<pid>-<scope>-<fingerprint>`.
- `scope` hashes the boot id and the PID namespace.
- `fingerprint` is the 16 hex digits that the banner already prints.
- The exclusive create of `dev-key` still comes first, as before.
- Only its EEXIST branch is new.

## When a file is replaced

All of these must hold:

- It is a regular file, and a record matches the hash of its bytes.
- That record has this process's scope.
- `kill(pid, 0)` gives ESRCH, or the PID is this process's own.
- No other record of this scope names a process that may live.

Every other result refuses with exit 2 and leaves the file as it was.
The new key goes to a new 0600 file, which is then renamed over the old one.

## Why two starters cannot both replace it

- Each creates its record before it lists the others.
- So of two living starters, at least one sees the other and refuses.
- The PID checks come before the read of the key file.
- A stopping serve can therefore not free the path after that read.
- A crash at any step leaves files that the next start can judge.

## Limits

- After a reboot, or from another container or host, a person must delete the file.
- The same goes for a system without Linux `/proc`, and for a reused PID.
- Two starters over one stale file may both refuse.
- A person who deletes the file in the instant before the rename can still cause a clash.
- That needs a third start in the same instant.
- Scopes, key format, banner and `packages/auth/**` are unchanged.
- The display region keeps its digest.

## Protected changes

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| scripts/serve.mjs#development credential issuance | 4b64c7e0759183748df283af6eaf34791e8ca201abdad7050c3663c6e2d833b8 | self | soak-06: replace a dev key file whose serve is proven gone; refuse everything else | frontier review: pending |
| scripts/serve.mjs#development credential issuance | 887345a599057cc8556816d0afff918d2cbd43f9891fdfc8c48c4f10543a2355 | self | soak-06: spell out the exclusive open flags at both calls, no behaviour change | frontier review: pending |

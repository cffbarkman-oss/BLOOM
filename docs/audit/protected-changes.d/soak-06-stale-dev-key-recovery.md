# Protected source changes: soak-06-stale-dev-key-recovery

A killed `scripts/serve.mjs` left its `<data>/dev-key` file behind.
That file then blocked every later start until someone deleted it.
The next start now replaces the file when its serve is proven gone.
It is a local API bearer key, not a wallet key.

## What changed

- Every name below ends in `<pid>-<scope>-<fingerprint>` of one serve.
- `scope` hashes the boot id and the PID namespace.
- A system without Linux `/proc` has no scope, and the name shows zeros.
- `fingerprint` is the 16 hex digits that the banner already prints.
- Each serve first creates an empty `dev-key.owner-*` record.
- It writes its key to a 0600 `dev-key.new-*` file and checks mode and bytes.
- It stops at a `dev-key.replace-*` mark of a serve that is not proven gone.
- It then hard-links the new file to `dev-key`.
- That link replaces the exclusive create of `dev-key`.
- Like that create, it fails if anything is at the path.
- Unlike that create, it never shows an empty or partial key.

## When a file is replaced

The start first creates its own empty `dev-key.replace-*` mark.
All of these must then hold:

- Every other owner record has this process's scope.
- For each, `kill(pid, 0)` gives ESRCH, or the PID is this process's own.
- `dev-key` is a regular file of a key's size.
- Exactly one record matches the hash of its bytes.

Every other result refuses with exit 2 and leaves the file as it was.
A record from another scope refuses too, even beside a matching gone one.
The old file is then removed, and the new one is linked as above.

## Why no running serve loses its key

- A serve makes its record, then looks for marks, then links.
- A recovery makes its record and mark, then looks for records, then removes.
- So at least one of them sees the other and refuses.
- This also holds when a person deletes the old file just in between.
- Two recoveries see each other's records in the same way.
- The PID checks come before the read of the key file.
- So a stopping serve cannot free the path after that read.
- The link cannot overwrite a file, whoever put it there.

## After a kill

- A kill at any step leaves a whole key at `dev-key`, or none.
- The next start in the same scope then publishes its key.
- The tests kill a first start and a recovery before each file call.

## Limits

- "Gone" needs the same boot and PID namespace, Linux `/proc` and a PID that is not reused.
- Without that proof, a person must delete any leftover key or mark by hand.
- A leftover record from another scope blocks later replacements, not a first key.
- The data directory must support hard links.
- Starts that meet over one stale file may all refuse.
- A serve from before this change makes no record and looks for no mark.
- A recovery could remove its key if a person clears the old file at that instant.
- It could not overwrite that key.
- On exit, a serve checks its key file and then unlinks it, as before.
- If a person deletes that file under a running serve, those calls can hit a new one.
- Scopes, key format, banner and `packages/auth/**` are unchanged.
- The display region keeps its digest.

## Protected changes

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| scripts/serve.mjs#development credential issuance | 4b64c7e0759183748df283af6eaf34791e8ca201abdad7050c3663c6e2d833b8 | self | soak-06: replace a dev key file whose serve is proven gone; refuse everything else | frontier review: pending |
| scripts/serve.mjs#development credential issuance | 887345a599057cc8556816d0afff918d2cbd43f9891fdfc8c48c4f10543a2355 | self | soak-06: spell out the exclusive open flags at both calls, no behaviour change | frontier review: pending |
| scripts/serve.mjs#development credential issuance | 3de34635ac9f310a6fe10780e5cbcf4158d0bfc531d6ce51e1d6bb6cdb22991e | self | soak-06 fix1: publish by exclusive hard link; recovery under a mark; any unknown owner refuses | frontier review: pending |

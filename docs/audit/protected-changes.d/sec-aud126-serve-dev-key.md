# Protected source changes: sec-aud126-serve-dev-key

AUD-126: `node scripts/serve.mjs` printed its full dev API key on stdout.
That key holds the read, trade and admin scopes.
It is a local API bearer key, not a wallet key.

## What changed

- The key is written once to `<data>/dev-key`.
- The open uses `O_CREAT | O_EXCL | O_NOFOLLOW`, then `fchmod` sets mode 0600.
- Any umask still yields 0600.
- An existing file or symlink there is refused (exit 2).
- It is never overwritten.
- The banner prints the file path and a short fingerprint.
- The fingerprint is the first 16 hex digits of the file's SHA-256.
- The file has no trailing newline, so `sha256sum` shows the same digits.
- An exit handler removes the file when the process exits.
- It removes only a regular file with the same device, inode and bytes.
- A file left by a killed serve blocks the next start until removed.
- `--self-test` writes no key file and prints no key.
- The key is now issued in whole Unix seconds, the server's clock.
- The old millisecond `createdAt` made keyed routes answer "key expired".
- Scopes stay read, trade and admin.
- The key format and `packages/auth/**` are unchanged.
- `/metrics` needs admin, and POST routes default to trade.
- A scope cut is a later decision.

## Moved anchors

These are the two regions in `docs/audit/protected-regions.json`.
Both keep their ids and names.
Both now cover more lines than before.
Each new anchor line exists once at the baseline commit `245cc88`.
Each stored digest is the digest of that baseline range.
`origin/main` still matches both stored digests.
The full old anchors are in this commit's JSON diff.

```text
development credential issuance
  old start: // One dev key, printed once. It is not persisted, ... (line cut here)
  old end:   const keys = new KeyStore([devKey.record]);
  new start: mkdirSync(dataDir, { recursive: true });
  new end:   const keys = new KeyStore([devKey.record]);

development credential display
  old start: console.log("  dev key   : " + devKey.key);
  old end:   console.log("  not persisted; ... outside localhost."); (line cut here)
  new start: console.log("  url       : http://127.0.0.1:" + bound);
  new end:   console.log("  GET /health  /metrics  /trades  /tokens/search  /launches");
```

The issuance region now also holds the data directory setup.
It also holds the key file write and its exit cleanup.
The display region now runs from the url line to the route list.
Both old display lines sat inside that span.

## Gate 11 exception (19 Dec 2026)

Gate 11 keeps every round-2 entry (`d7704ce6`) byte for byte.
The two moves above broke that rule for these two ids.
`ACCEPTED_BASELINE_REANCHORS` in `scripts/check-commit-scope.mjs` now accepts them.
Each row pins the old entry and its one replacement, digests included and exact.
Any other change to these two entries still fails.
Every other round-2 entry is checked exactly as before.
`scripts/check-commit-scope.mjs` is not a protected path.
So the exception needs no row in the table below.
Tests: the AUD-126 cases in `scripts/check-commit-scope.synthetic.test.mjs`.

## Not done here

- No scope cut, no persisted key store, no new flag.
- `docs/serve.md` and `docs/tree-hygiene.md` do not name the `dev-key` file yet.
- `scripts/runner-preflight.mjs` does not list it either.
- Those files are outside this item's areas.
- AUD-126 stays open in `docs/audit/OPEN.md` for now.
- A status item closes it after the merge.

## Protected changes

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| scripts/serve.mjs#development credential issuance | 710c4424a02d81ac9b15caedd3d021f21b935888959c9b288805cddad2eeb0a8 | self | AUD-126: key to a 0600 exclusive file, removed on exit; seconds clock | frontier review: pending |
| scripts/serve.mjs#development credential display | 45f4993d21f7fe9074bbe66844c3b803368b61b826b661a4c45dddcd5c217b3b | self | AUD-126: banner shows the file path and fingerprint only | frontier review: pending |

# soak-06-stale-dev-key-recovery: owner records beside the local dev key

`scripts/serve.mjs` now replaces a dev key file left by a killed serve. For
that, each serve keeps an empty owner record beside the key file while it runs.
The record's name holds a PID, a hash of the boot id and PID namespace, and the
first 16 hex digits of the key's SHA-256. The launcher already prints those
digits. The record holds no key, no user data and no wallet data. A
replacement key goes through a second 0600 file for the length of one rename.
A clean exit removes all of these files.

The groups still fit. The key file and its record belong to `auth-keys`: a
local host-held key and its display metadata. The journal stays in
`runner-events`. The new signals are the owner record's create, the read of a
leftover key file for its fingerprint, and the replacement's rename.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `runner-events, auth-keys` | `scripts/serve.mjs` | `57ba9974c016baf0-8cdeaba5258cb239-ecdfa02322a4129f-c800176282e6576f` |

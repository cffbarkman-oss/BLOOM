# soak-06-stale-dev-key-recovery: owner records beside the local dev key

`scripts/serve.mjs` now replaces a dev key file left by a killed serve. For
that, each serve keeps an empty owner record beside the key file while it runs.
A serve that replaces a file also keeps an empty mark until it finishes.
Each name holds a PID, a hash of the boot id and PID namespace, and a fingerprint
of the key. That is the first 16 hex digits of the key's SHA-256, which the
launcher already prints. Neither file holds a key, user data or wallet data.

Each new key is first written to a second 0600 file, which is then hard-linked
to `dev-key`. The second name goes right after that. A clean exit removes all
of these files. A killed serve leaves its files, including the 0600 key. The
next start clears them if it can prove that their serve is gone. Otherwise
they stay until a person deletes them. That key opens nothing once its process
has ended.

The groups still fit. The key file, its record and its mark belong to
`auth-keys`: a local host-held key and its display metadata. The journal stays
in `runner-events`. The new signals are the create of a record or mark, and the
read of a key file to check its fingerprint.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `runner-events, auth-keys` | `scripts/serve.mjs` | `012b0cdf5cb7cdb5-8efeedb83c14460a-60182df2bf6f4bd5-3954c6e88860a4e2` |

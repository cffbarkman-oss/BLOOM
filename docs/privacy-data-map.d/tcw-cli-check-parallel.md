# tcw-cli-check-parallel: the CLI gate runs independent cases concurrently

This gate script stores no user data, and it still does not. The CLI gate
runs independent cases concurrently and gives its child processes a V8
compile cache inside the run's own temporary fixture directory, which holds
compiled code only. The `nonstore` group still fits it.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `nonstore` | `scripts/cli-check.mjs` | `b8ce799f0f8008d8-48ba440c64208e5d-d1f9555bb2654868-f6649848ec72dcaa` |

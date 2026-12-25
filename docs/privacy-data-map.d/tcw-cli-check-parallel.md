# tcw-cli-check-parallel: the CLI gate runs independent cases concurrently

This gate script stores no user data, and it still does not. The CLI gate
runs independent cases concurrently and gives its child processes a V8
compile cache inside the run's own temporary fixture directory, which holds
compiled code only. The `nonstore` group still fits it.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `nonstore` | `scripts/cli-check.mjs` | `6e6607be324bfe8a-86470852b11c91b2-c550bf2ea0c39c23-be3d2fad7c199dfe` |

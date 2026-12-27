# 10wh-cli-help: print CLI help without loading the commands

No new state, subject, field or file. The legacy argument parser, usage text and flag guard moved unchanged
from `main.ts` to `legacy-args.ts`, so the base row moved with them. `read-cmd.ts` now loads the harness when
a command needs it; it reads the same journal and data directory as before. `commands-doc.mjs` reads the
usage text from the two new files.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `cli-cache` | `packages/cli/src/read-cmd.ts` | `43029ea357faac6d-558494e333935f41-91aa81f84fd869ae-a61daa0d96e92459` |
| `nonstore` | `scripts/commands-doc.mjs` | `48d252acca5f71e5-4e2b1396bf9b7c80-487da3d2c5afa84e-3743987c750d6512` |

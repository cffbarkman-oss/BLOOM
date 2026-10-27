# CP-C03 — UTC/local chart display

Reserved second local coding slot, not a model execution claim. CP-C02 continues on its original creator files; P16 continues on notifications. CP-C03 alone owns the named chart display files. I09 is accepted and its chart implementation lease is released.

Manual preparation (same existing working launcher/sandbox pattern; no new installation):

1. Retrieve SOURCE.json, EXTRACT.py, TASK.json and INITIALIZATION.txt from this immutable publication. Check SOURCE.json SHA256 `d65ef51e0263c1ba057866787f50ee95bc74e8457c4481ce2bf637a96a79193b`.
2. Run `python3 EXTRACT.py SOURCE.json /absolute/new/CP-C03/workspace`. Destination must not exist. This creates44 verified source/renderer files and a fresh local snapshot with no remote. It is not upstream Git history. Do not reuse CP-C02's workspace.
3. Stage TASK.json and INITIALIZATION.txt as read-only coordinator inputs. Configure the already working owner-managed native sandbox launcher for this NEW task root and TASK.json's exclusive write paths plus `.claude-results`. Retain Read/Edit/Write/Glob/Grep/Bash, existing login, no MCP/plugins/external hosts or unsandboxed fallback. Do not expose host config; use `GIT_CONFIG_GLOBAL=/dev/null` for task Git commands. No repeat setup campaign is required; actual launch metadata and any real boundary failure must be recorded.
4. Open a second terminal with that task-local launcher and paste INITIALIZATION.txt once. No cloud-to-local bridge or owner-selected feature is needed. If required task-root confinement cannot be expressed by the existing launcher, hold this slot and report the exact limitation.
5. Return its frozen patch, local baseline/commit/session, hashes and `.claude-results` tests/report through the existing manual handoff. WORKING tests and independently reviews the exact candidate before integration.

Review is serialized behind current CP-C02 findings/corrections as appropriate. A local candidate may wait frozen; no independent acceptance, optimal concurrency or speedup is claimed. No new dependencies, services, network/global permissions or live financial/release authority.

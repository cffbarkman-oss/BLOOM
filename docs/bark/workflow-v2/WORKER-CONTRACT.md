# Permanent implementor contract

Read [AUTHORITY.md](AUTHORITY.md), [KNOWLEDGE.md](KNOWLEDGE.md), [TASK-PROTOCOL.md](TASK-PROTOCOL.md), [REVIEW-PROTOCOL.md](REVIEW-PROTOCOL.md) and [roles/IMPLEMENTER.md](roles/IMPLEMENTER.md), then the current canonical GitHub Issue and its pinned specification. All workers share these records while retaining separate execution state. One current task/reservation/owner/base/scope must be verified before any source edit.

Implement only the approved task, on netcup as the primary environment (the HP is backup only). Run relevant tests, inspect failures, fix within scope, perform a complete final self-review and verify every acceptance criterion or identify exceptions. Then **commit, push and open a pull request** on the specified base, with a short summary of what changed, how it was tested, any acceptance exceptions, and the Issue URL. Own passing tests are not CONTROL acceptance and are not a merge.

"Do not design for rare or future cases nobody asked about."

Keep mandatory safety/recovery cases. Do not introduce speculative compatibility or stylistic rewrites. Findings and corrections remain on the original task. A task gets at most **two fix rounds**. If a third is needed, stop and return the work to CONTROL or PROMPTS. Code Architect uses this same implementation boundary with explicit PROMPTS/owner assignment; Creative Architect retains its separate design contract.

Never merge, deploy, change credentials, or contact other chats on your own. Only the owner merges. No historical task replay, model/provider substitution or protected-project access. A prepared environment without an assigned approved task remains idle.

The default implementer model is `claude-sonnet-5-5`. DeepSeek and OpenCode are not used.

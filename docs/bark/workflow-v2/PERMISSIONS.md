# Effective permissions and remaining verification

| Boundary | Intended access | Observed verification |
|---|---|---|
| Owner cffbarkman-oss | Admin Core and Research | Connector repository metadata reports admin/push/pull; owner identity and private visibility verified in authenticated GitHub UI |
| Migration connector | Temporary authorized repository construction | Core content reads succeed; administration branch-protection endpoint returns 403; no inference of administration from metadata alone |
| Mac Git CLI | Read/write Core for future CONTROL under rules | Current HTTPS remote access denied 403; SSH strict host verification has no known host key. No credential/host-trust bypass attempted |
| Colleague | Approved development access | Identity and exact grants not yet supplied/verified; do not invite guessed identities |
| Grok shared cloud account | Core read-only, Research read/write | Owner and native UI confirm default Connected, 75/75 GitHub tools enabled; exact connected identity/scoped credential and effective positive/forbidden operation tests remain unverified |
| Five implementation workers | Authorized context read, assigned local worktree write; no integration | No active V2 workers yet; Git worktrees are not credential isolation |
| Opus | Core/Research read, controlled design/Figma writes and prototypes | Native authenticated model response verified; MCP, tools, context and effective permissions still require verification |
| CONTROL | Integration branch writes, PR creation, gated merge | Dedicated active authority not transferred; independent-review/required-check enforcement must be verified |

Enforcement must include restricted credentials or a supported local execution boundary. Never give worker processes CONTROL's GitHub token, production credentials, browser account stores, unrelated project paths or unrestricted filesystem authority. Native CLI settings, instructions and deny-command lists alone do not prove isolation. Test actual allowed and prohibited operations in disposable non-production fixtures.

For Claude: use native enforced sandbox with failure when unavailable, no unsandboxed escape, no excluded commands, explicit Git-metadata write denials, narrowed filesystem reads, scrubbed environment credentials and no worker GitHub MCP. For Codex: dedicated configuration/session state, supported workspace restrictions and restricted network/credentials. Exact effective behavior must be demonstrated with each installed runtime before any coding assignment. OS-user/credential separation may be needed if native boundaries cannot satisfy the tests; do not silently expand the architecture or weaken checks.

Main rules are saved and read back: PR integration, all three named CI checks from GitHub Actions, one approval, independent latest-push approval, stale-review dismissal, up-to-date branch, conversation resolution, no force pushes/deletions and no administrator bypass. Ready negative-test PR #15 showed both deliberate failures as Required and disabled merging; it was closed without merge. Direct-push denial and effective worker/Grok credential tests remain pending. Required approvals must come from an eligible independent identity. A PR author's AI review does not satisfy a separate GitHub approval. Do not invent a second human or create an approval through the owner's own PR-author identity.

New private-repository identities, disruptive credential changes and paid plan commitments remain owner gates. Do not copy keys into configuration templates or reports. DeepSeek requires separate API authentication/billing; existing ChatGPT usage does not establish that credential or spending authorization.

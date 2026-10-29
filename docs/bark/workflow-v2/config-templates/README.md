# Environment preparation and provider provenance

Templates are dormant; no worktree/session/credential integration is certified by their presence. Render actual absolute paths only after preservation/freeze prerequisites. Use separate `CODEX_HOME` for WORKING 2, with restricted directory permissions and separate config/catalog/session/auth state. Never run a provider setup script against WORKING 1's global configuration.

DeepSeek's official guide confirms that API model alias `deepseek-flash` is served by **DeepSeek-V4.1-Flash-1017**. Its supported Codex route uses the Responses protocol at `https://api.deepseek.com/`. Its official custom model catalog is preserved alongside this template when retrieved. OpenAI documents `env_key` for providers and `CODEX_HOME` separation. Keep the key outside Git and child-shell environments. No authenticated DeepSeek request or billing approval is inferred from these docs.

Sources checked 28 October 2026:

- [DeepSeek Codex integration](https://api-docs.deepseek.com/quick_start/agent_integrations/codex/)
- [DeepSeek model alias/version](https://api-docs.deepseek.com/quick_start/agent_integrations/)
- [Codex custom providers and config locations](https://learn.chatgpt.com/docs/config-file/config-advanced)
- [Claude model configuration](https://code.claude.com/docs/en/model-config)
- [Claude native sandbox boundaries](https://code.claude.com/docs/en/sandboxing)

Native Sonnet 5.5 probe succeeds through the existing claude.ai account. Installed global Claude Code 2.1.220 cannot run Opus 5.5 (minimum 2.1.280). Global update failed due installation permissions. A separate project-local official npm installation of Claude Code 2.1.312 was constructed and its Opus 5.5 probe succeeds. No global CLI link or WORKING configuration was replaced. Probe receipts establish authenticated model responses only; repository/Figma/tools/permissions/design quality remain separate tests.

Do not silently substitute models or use API fallback. Future worker launchers must fail closed if authority is inactive, task ownership is absent, source/spec pins differ, required local restrictions are unavailable, or credentials/provider/model do not match. Templates alone do not supply those enforcement checks.

The prepared catalog retains official deepseek-flash metadata; its two model-instruction strings are replaced with the approved scoped Bark worker contract. The model slug, protocol, modalities, context and tool-format metadata are unchanged. This adaptation is explicit and has not been claimed runtime-verified.

Actual Codex 0.164.0-alpha.11.1 strict validation rejected the older guide's preferred_auth_method field. That unsupported field was removed. The isolated config now parses and starts with model deepseek-flash, provider deepseek, high effort, read-only probe restrictions, and file-based isolated auth state; it then stops because DEEPSEEK_API_KEY is absent. No authenticated provider/tool pilot or billing claim follows from this check. The initial failure and revised probe are preserved.

29October current amendment: the named permission templates now match the rendered dormant preparation profiles, with apps/plugins/multi_agent disabled and no network. The reusable generator prepares13implementors, CONTROL andtwoOpus roles without overwriting original checkouts. It sanitizes every Git operation, disables hooks/fsmonitor/replacement refs and external config, and preserves the original index. Current model/tool proofs and actual DeepSeek Codex9/9fixture result supersede the older setup observations above. These profiles still need a qualified launch/task/handoff contract and owner-dispatched assignment; network-disabled preparation is not a configured live provider session. The reviewer template grants read access only and has no integration credentials.

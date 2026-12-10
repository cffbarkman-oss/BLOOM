# R3-RECON-004 · Direct capture accepts credential-bearing URL paths

Offline review specification. Profile `test`, evidence marker `{"synthetic": true}`.

The existing two-view binding test asserts the transport received the same non-root URL configured in its stub. Use only its synthetic path and call log as evidence.

Capture rejects userinfo, query and fragment, but forwards the complete path to transport. Providers can carry authentication in that path. Discovery separately requires the root path. Omitting credentials from HTTP options does not strip URL paths.

**Acceptance criterion.** Apply the public-root restriction to the shared capture endpoint validation. An invented non-root provider path must produce zero calls, while a permitted devnet root retains the existing two-view behavior.

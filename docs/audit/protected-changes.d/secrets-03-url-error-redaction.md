# Protected source changes: secrets-03-url-error-redaction

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| packages/solana/src/ws.ts#LogsSubscriber.open | 57f6bcba84200b52452e37a53fa097992a49745c452500038ffc33c373bab3b0 | self | secrets-03 (research-08 F4, related AUD-113, CLAUDE-decoders-016): a socket constructor that refuses the endpoint is still thrown, now as a host-only error with no cause, so a refusal that names the URL (credentials, path or query) cannot leave the subscriber; no change to connect, reconnect or backoff | frontier review: pending |
| packages/venues/src/http.ts#JsonHttpClient | b76e07043c43041ae9388c6ee5383854836d6264380f2f4ce8afb9cbee6c5605 | self | secrets-03 (research-08 F4, AUD-113): a non-HTTP failure (fetch refusal, timeout, non-JSON body, non-Error throw) is rethrown as a host-only error (transport failure, timeout or non-JSON response) with no cause, never the request URL or provider text; HttpError passes through unchanged; same retries, backoff and timeouts | frontier review: pending |

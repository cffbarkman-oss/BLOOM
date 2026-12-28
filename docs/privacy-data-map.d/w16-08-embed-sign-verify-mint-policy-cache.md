# w16-08-embed-sign-verify-mint-policy-cache: remember verdicts on frozen policies

`settledVerdicts` in `embed.ts` is a private WeakMap. It maps a policy object to one boolean: whether that policy is valid.
An entry is made only when every object the check read is frozen, so the verdict can never go stale.
The key is a weak reference to the operator's own configuration object, and nothing is copied out of it.
No request, partner page, user identifier or signature is kept.
The map is in memory only. An entry goes away with its policy object.
The source therefore stays `nonstore`.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `nonstore` | `packages/embed/src/embed.ts` | `1dcd50ea36998a43-1817ca5da0103f92-9e28cd95b371ef60-f2207636cd061b58` |

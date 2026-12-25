# 10wh-wallet-read: group one wallet's fills by mint in one pass

The wallet route builds a map from mint to that wallet's fills. It lives for one request,
holds the same fields the route already read, and is dropped with the response. Nothing new is
stored or retained, so the groups, fields and retention keys of this source do not change.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `telemetry, api-quota` | `packages/server/src/server.ts` | `11b9edfd0f110963-0a4b7e304dfa4725-a3ecbac9016f0e34-96dc597743180597` |

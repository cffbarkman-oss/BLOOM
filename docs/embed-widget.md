# The Bark widget: distribution as a product

DexTools distributes through embeddable iframes (F51) - a chart that lives on other people's token
pages. That is cheaper than acquisition and it compounds, which is why it should ship before a
mobile app.

The cost is abuse: an embeddable frame is a widget that can be dropped on a phishing page next to a
token it does not belong to. packages/embed contains the server-side parameter verifier; it does
not implement an HTTP endpoint or establish which site can frame a document.

---

## The URL contract

~~~text
https://bark.example/embed?partner=token-page&mint=<mint>&theme=dark&exp=<unix>&sig=<hmac>
~~~

The partner ID, mint, theme and expiry are covered by the signature. An observed framing
origin is not a signed parameter. There is no unsigned mode, and there is no "preview"
parameter that skips verification - previews are issued as short-lived signed URLs like everything
else.

canonicalPayload() signs a JSON array rather than a joined string, because a separator that appears
inside a field makes two different requests sign identically. A test caught exactly that with
partnerId "a|b" and a mint beginning "b|".

---

## Parameter controls, and the failure each prevents

| Control | Prevents | Failure it returns |
| --- | --- | --- |
| Signature over the canonical payload | changing the signed mint, partner, theme or expiry | bad-signature |
| Partner allowlist | serving a widget for an unknown partner ID | unknown-partner |
| Per-partner enabled flag | a partner turning malicious without a deploy | partner-disabled |
| Expiry | a leaked signed URL working forever | expired |
| Exact origin match | accepting an inconsistent observed framing origin | origin-not-allowed |
| Runtime input and policy schema | interpreting unknown or coerced configuration or parameters as valid | invalid-request, invalid-mint, missing-mint, invalid-policy |
| Exact clock and expiry validation | interpreting an indeterminate time as valid | invalid-clock, invalid-expiry |

The kill switch is deliberately independent of the signature: switching a partner off invalidates
every URL already issued to them on the next verification, because the flag is checked before the
signature is compared. This is not a promise to instantly revoke a frame already loaded in a
browser. The future integration must respect the current policy on each request and define how
loaded documents expire.

Signature comparison is constant-time. A cheap check that leaks timing is not a check.

---

## Threat model

- **Phishing placement.** The server's partner policy and the browser's ancestor restrictions
  must both hold. The server's parameter verifier alone does not enforce placement.
- **Brand impersonation.** A screenshot of a real Bark widget on a fake page is not preventable by
  any technology; the mitigation is the attribution line and the "open on Bark" link that carries a
  signed referral, so a user who cares can verify where they are.
- **Data exfiltration.** The widget renders public chain data only. It never receives a wallet, a
  session, or a signing capability, and it must never be extended to.
- **Clickjacking inside the frame.** The frame is read-only by design: no trade button, no wallet
  connect. If Bark later adds a trade action to an embed, it needs a separate, stricter contract.

---

## What the widget shows

The chart is the reason a partner embeds it. The differentiators are what surround it:

1. **Total cost** - signature, priority, rent and platform fee, not just the swap amount.
2. **The launch schedule** - fee decay and reserved-supply release, computable and displayed.
3. **Late-buyer net cash flow** - the fairness metric from F46, which no competitor shows.

Those three are the reason a token page would choose Bark's widget over a generic chart, and they
are exactly what this report spent 24 rounds establishing.

---

## Rollout

1. **Internal only** - Bark's own token pages, signature verification on, allowlist of one.
2. **Design partners** - 3-5 launchpads, each with their own partner id and origins.
3. **Public allowlist** - self-serve application, manual review, per-partner rate limits.
4. **Never** - a version without verification, however convenient the demo.

---

## Server-only verification and browser framing (future integration)

The module uses node:crypto for server-side HMAC-SHA256 issuance and verification. Keep the
signing/verification material exclusively in the approved server service; do not ship it to a
partner, browser bundle, client-side verifier or frame. The browser receives only a short-lived
signed URL (a scoped, read-only bearer token), never the HMAC secret. Protect that URL in transit
and exclude it from analytics, logs and outbound referrers. It must convey neither a wallet
session nor permission to execute an action.

Before serving any widget data, the future host must independently validate the mint identity,
decode the request schema, check the current partner policy, verify the signature, and check
the exclusive expiry against a trusted server clock. The helper requires exact nonnegative
safe-integer Unix seconds for both observed time and expiry; at expiry the URL is no longer valid.
Invalid or unknown inputs must not render arbitrary data: serve a fixed unavailable/error state
without reflecting parameters, configuration or detailed verifier reasons. The pure
`embedRenderState` contract maps every failed verification to the same unavailable state;
it does not render UI or authorize document framing.

Configure exact serialized HTTP(S) origins, with HTTPS required in production. An origin is
scheme, normalized hostname and any nondefault port, with no path, query, fragment, credentials,
wildcard or trailing slash. The helper compares a supplied observed origin exactly against the
configured origins; an omitted observation does not establish a permitted framing origin. Do not
trust an origin claimed by a URL parameter. The future approved host must enforce the origin
contract independently, refusing unknown origin rather than treating it as permission.

On the intended embed document response the server must set a restrictive
`Content-Security-Policy: frame-ancestors` header using only the validated partner origins, with
`frame-ancestors 'none'` for errors, unknown policy and non-embed documents unless separately
approved. The browser enforces this for all frame ancestors; an application-level origin
comparison or a referrer check is not a substitute. The document remains read-only. Do not serve
the chart when a verified partner has no approved framing origins.

Use `Cache-Control: no-store` for signed requests' responses, including failures. Recheck current
policy and expiry on each request; do not cache authorization across policy changes, and design
loaded-frame expiry and revocation behavior as part of the future host approval. No embed HTTP
route or browser framing implementation exists yet. Before shipping one, integration tests must
confirm allowed placements, denied and nested placements, restrictive default/error headers,
expiry and policy revocation, and the absence of signing material in client artifacts.

---

## Tests

Twenty offline tests cover: a valid request, tampered mint, changed theme, exclusive expiry, unknown partner, disabled
partner (the kill switch working on an already-signed URL), origin mismatch, malformed and empty
mints, missing versus malformed signatures, canonical-payload ambiguity, and URL generation round-
tripping through verification. Added inert runtime-schema tests cover invalid request and policy
records, missing and non-string mints, exact origin syntax, and clock and expiry value domains
without signing. These are local verifier tests, not evidence of deployed placement controls.

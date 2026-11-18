# The Bark widget: distribution as a product

DexTools distributes through embeddable iframes (F51) - a chart that lives on other people's token
pages. That is cheaper than acquisition and it compounds, which is why it should ship before a
mobile app.

The cost is abuse: an embeddable frame is a widget that can be dropped on a phishing page next to a
token it does not belong to. packages/embed is the contract that makes the distribution safe.

---

## The URL contract

~~~text
https://bark.example/embed?partner=token-page&mint=<mint>&theme=dark&exp=<unix>&sig=<hmac>
~~~

Every parameter is covered by the signature. There is no unsigned mode, and there is no "preview"
parameter that skips verification - previews are issued as short-lived signed URLs like everything
else.

canonicalPayload() signs a JSON array rather than a joined string, because a separator that appears
inside a field makes two different requests sign identically. A test caught exactly that with
partnerId "a|b" and a mint beginning "b|".

---

## Four controls, and the failure each prevents

| Control | Prevents | Failure it returns |
| --- | --- | --- |
| Signature over every parameter | editing the mint in the URL bar to point at a copycat token | bad-signature |
| Partner allowlist | an unknown site rendering Bark's brand | unknown-partner |
| Per-partner enabled flag | a partner turning malicious without a deploy | partner-disabled |
| Expiry | a leaked signed URL working forever | expired |
| Exact origin match | framing from any other domain | origin-not-allowed |

The kill switch is deliberately independent of the signature: switching a partner off **immediately
invalidates every URL already issued to them**, because the check happens before the signature is
even compared. A control that requires re-issuing credentials is a control that will not be used in
an incident.

Signature comparison is constant-time. A cheap check that leaks timing is not a check.

---

## Threat model

- **Phishing placement.** The allowlist bounds this to partners Bark has approved; the kill switch
  bounds the damage to the time it takes to flip a flag.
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

## Client-side verification

The module uses node:crypto for the reference implementation. A browser verifier can reimplement it
with WebCrypto HMAC-SHA256 over the same canonical string, and should - the iframe must not trust
its own query parameters, only its parent's origin and its own signature check.

---

## Tests

Eleven tests cover: a valid request, tampered mint, changed theme, expiry, unknown partner, disabled
partner (the kill switch working on an already-signed URL), origin mismatch, malformed and empty
mints, missing versus malformed signatures, canonical-payload ambiguity, and URL generation round-
tripping through verification.

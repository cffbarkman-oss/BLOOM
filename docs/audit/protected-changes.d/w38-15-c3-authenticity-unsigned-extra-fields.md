# w38-15-c3-authenticity-unsigned-extra-fields: a claim holds only fields its creator signed

`verifyClaim` used to accept a claim with any extra field, such as a telegram link, because it never looked at other names.
It now refuses such a claim with the new reason `unsigned-field`.
The check comes last, so a claim that was already refused keeps its reason.
The signed bytes, the checks for points of small order and the comparison of the mint do not change.

`signClaim` is not a protected region. For such a claim it now throws a `TypeError`, and it signs nothing.

## Protected changes

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| packages/authenticity/src/claims.ts#verifyClaim | 581b315271fba35b77c7d19b5f5703bf9638aa9bba738070d63a09bae87395fc | self | A claim with a field outside the seven signed ones and the signature is refused as "unsigned-field". Own fields of every kind count, also symbols and hidden ones. Enumerable fields on the prototype count too, because Object.assign of parsed JSON can put one there. The check is the last one, so every older reason and its order stay. The message, the small-order list and the mint rule are unchanged. | frontier review: pending |

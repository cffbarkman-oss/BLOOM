# Protected source changes: w25-11-auth-wallet-proof-invariants

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| packages/auth/src/wallet-proof.ts#createBindingChallenge | 14a689d9e225cc6102578396d0ce0b79588b96bdf2a15e772b54f84ce86296a6 | self | A nonce that is not a primitive string is refused at issue instead of being coerced to text | frontier review: pending |
| packages/auth/src/wallet-proof.ts#verifyBindingProof | cb9fe10def92fb367ac1b54b1e866c7ed1629a1381abbd34523a206d3498373e | self | Non-string wallet, nonce or signature is refused with its own code; the signature must be canonical base64, as in verifyClaim | frontier review: pending |
| whole:packages/auth/ | e0a1eab77877082fc4e069c57a5d9cbb8e78f670f63bb4f621580cd16fbc45be | self | Fail-closed runtime types in wallet-proof.ts plus generated wallet, window, message and signature invariant tests | frontier review: pending |
| whole:packages/auth/ | 245d1dd5e1ae5b68ec0835c0a6dfed0c99242169e7c1c5c51095dd34f0840c26 | self | Clarify Node 22/24 small-order forgery probe comment and record updated packages/auth digest | frontier review: pending |

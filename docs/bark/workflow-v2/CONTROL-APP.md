# CONTROL GitHub identity

The owner approved the exact [Core-only App setup](requests/CONTROL-GITHUB-IDENTITY-DECISION.txt); [V2-26](DECISION-REGISTER.json) preserves the original answer and proposal hash. This creates a dedicated integration identity for CONTROL. It creates no additional planning or integration authority.

The App is not yet registered. The initial `scripts/bark_control_app.py` interface supports only encrypted key import and fixed authentication/read qualification. It rejects publication, task mutation, merges, reviews, approvals, review dismissal, releases and deployments before credentials are loaded. A typed, independently reviewed integration extension remains required before CONTROL can publish through this identity.

## Approved scope

Install on `cffbarkman-oss/BLOOM` only, repository ID `1400582760`. Contents, Pull requests and Issues may read/write; Actions, Checks and automatic Metadata may read. No Administration, Workflows, Secrets, Deployments, user/account/organization permissions or unrelated repository access. No webhook, public endpoint or OAuth user session is required.

GitHub does not separate all review/merge/release capabilities at this grant level. The protected interface must prohibit every review submission, approval, review dismissal, release and deployment. Existing protections, independent technical review and human approval remain mandatory. No merge or activation is authorized by the App setup approval.

## Qualified initial credential handling

The [actual synthetic store test](evidence/CONTROL-APP-ENCRYPTED-STORE-OBSERVATION.json) and [independent review](evidence/CONTROL-APP-SETUP-POSTEXECUTION-REVIEW.json) qualify only the reviewed helper and tested profiles. Seven Codex implementor profiles, three read-only reviewer profiles and one native Sonnet process were denied read/write-mode opens of both protected paths. Positive controls passed and both dummy files were removed. The shared generated settings of all six Sonnet and both Opus roles were compared; that comparison does not qualify their untested ordinary sessions.

Twelve key-free tests exercise actual encryption/signatures, fixed API routes, scope validation, secret-free output, protected file handling and qualification gates. The earlier plain login-Keychain probe remains inconclusive and is not used as proof.

The owner imports the newly downloaded App PEM through hidden Terminal entry. The helper encrypts it using pinned `cryptography==50.0.2`, validated RSA and encrypted PKCS8. The passphrase is not stored. No key, passphrase, JWT or installation token belongs in chat, source, arguments, environment, logs or worker configuration. The owner may explicitly remove the verified plaintext download after encrypted readback. Do not open it through agent tools.

Before real entry, the helper requires protected qualification receipts that pin its exact reviewed bytes and completed probe. Missing, stale or changed records stop entry. Public App identifiers belong in protected `app.json`; actual IDs must be obtained after registration. Do not invent them. Installation-wide sole-repository scope also requires the actual settings-page evidence: a narrowed installation token alone does not prove the installation has no other selected repository.

## Remaining acceptance

Complete GitHub identity verification, register/install the precise App, verify displayed scope and safely import its key. Then qualify actual App identity, selected installation, narrowly minted token and Core read through the fixed helper.

Publishing still requires a reviewed typed interface, real accepted changes, a genuine App-authored/pushed replacement PR, exact readback and CI. Preserve PR13 and link any replacement before superseding it. Verify that the human owner is actually eligible to review; do not manufacture attribution or a meaningless commit to change the latest pusher. Human approval and merge authorization remain separate gates.

References: [GitHub App permissions](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/choosing-permissions-for-a-github-app), [installation tokens](https://docs.github.com/en/rest/apps/apps#create-an-installation-access-token-for-an-app), [protected branches](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches).

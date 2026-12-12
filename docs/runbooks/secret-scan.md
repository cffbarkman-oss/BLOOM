# Secret-scan failure

Treat a failed shape check as an unresolved finding. The gate is not a
credential validator; never test whether suspicious material works.
[Verification limits](../verification-local.md#supply-chain-gate-limits)
describe the actual scan scope.

## Reproduce without disclosing values

From the workspace root, after building the support package with the
locked install:

```sh
git rev-parse --is-shallow-repository
git rev-parse --verify 'refs/remotes/origin/main^{commit}'
node scripts/secret-scan.mjs --check
```

Expect a non-shallow repository and the approved, fresh base commit.
During wave 3 the runner supplies the refreshed base; do not fetch or
change Git state in the read-only worktree. In CI the preflight checks
the base ref and history depth. If unavailable, stop verification and
use the authorized checkout/runner recovery procedure. Never switch to
a convenient base to narrow the scan.

The scanner's exit 0 means its tree and branch-history shape checks
passed. Exit 1 indicates findings or an inability to finish the check;
exit 2 is command usage failure. A diagnostic identifies scope (tree
or history), location and rule, not the matching content. A sensitive
filename may be redacted. The scan covers tracked and nonignored
prospective files, changed HEAD blobs and intermediate changed history
against the configured base. It is offline, and does not check external
stores, all refs, ignored untracked files or unreachable history.

On a push run (`BARK_SECRET_SCAN_EVENT=push`) the history range is the
pushed commits, from `BARK_SECRET_SCAN_BEFORE` (the event's before SHA) to
`HEAD`, because `origin/main..HEAD` is empty on a push to `main`. If that
revision is missing, all zeros (a new branch), not in the clone or not an
ancestor of `HEAD`, the scan reads the whole branch from its merge base
with the base ref, or every commit from the root when there is none. If
neither range resolves, or that branch range is empty, the scan fails with
`push range unresolved` instead of scanning nothing. A push run prints the
range it read. Pull requests, manual dispatches and local runs keep the
base-ref range. To repeat a push run, set both variables:

```sh
BARK_SECRET_SCAN_EVENT=push BARK_SECRET_SCAN_BEFORE=<before SHA> node scripts/secret-scan.mjs --check
```

## Covered shapes and residual limits

The scanner recognizes the repository's `bk_` API-key shape (32 base64url
characters), PEM markers and established prefixes, long base58 runs, 32-44
character base58 values in key/secret/seed assignments, key-like 64/128
hex-character assignments, and 32/64-byte decimal array literals. A 32-byte
array must have an adjacent key-like assignment, including a plain `key`,
`secret` or `seed` name, or be passed straight into a call whose name ends in
seed, secret key or private key (`Keypair.fromSeed(`,
`createKeyPairFromPrivateKeyBytes(`), bare or wrapped once (`new Uint8Array(`,
`Uint8Array.from(`, `Buffer.from(`). The assignment may carry a type
annotation of up to 64 characters without `=`, `:`, `,`, parentheses or braces
(`const seed: Uint8Array = Uint8Array.from([...])`,
`const seed: number[] = [...]`, Rust `const SECRET_KEY: [u8; 32] = [...]` and
`let seed: [u8; 32] = [...]`). A 64-byte array is reported wherever it
appears. Consequently, an unlabelled nested or standalone 32-byte public key or
account-data array is not reported, and neither are other array lengths,
non-decimal bytes or out-of-range integers. A 32-byte array is also not
reported when the name ends in `pubkey` or `publickey` (also with `_`, `-` or
a space before `key`), as in `{ pubkey: [...] }` or the type in
`const mint: PublicKey = ...`, or when the wrapper is named after a public key
(`ownerKey = new PublicKey([...])`,
`createWithSeed(new PublicKey([...]))`); a secret stored under such a name or
wrapper is therefore missed. A 32-byte seed is also missed when
it is first stored under a name without key, secret or seed in it and then
passed by name (`fromSeed(bytes)`), when it is wrapped twice, when its type
annotation is longer or contains one of the excluded characters, when its
key-like name is longer than 64 characters, or when
the call or assignment starts more than 256 characters before the array.

Short base58 values outside those assignment contexts are deliberately not
reported. Program IDs, mints, `pubkey`/`publicKey` and `ammKey` fields therefore
stay quiet, but another public address assigned to a key-like name can still
collide. Hex values without a recognized private-key/secret/seed assignment
also stay quiet, including unlabelled private keys and ordinary digests.

Credential-assignment checks cover simple, single-line literal values for
password, private/API-key, client-secret, access/auth-token and
authorization-style names. A credential term can follow an underscore, hyphen
or camelCase boundary, as in `HELIUS_API_KEY` and `dbPassword`. Empty values,
obvious inert fixture placeholders, environment/template expressions, variable
references and concatenated source expressions are not literal credentials and
are skipped.

An unquoted value (a header line, `curl -H "..."`, shell `export`, `.env` or
YAML) ends at the first space, `&`, comma, semicolon, quote, opening
parenthesis, bracket or brace, or closing bracket or brace, and it cannot start
with a parenthesis, bracket or brace. An unquoted value that runs into an
opening parenthesis, bracket or brace is read as a call or index expression
(`password = load_password(cfg)`, `password = os.environ["X"]`) and is not
checked. Form bodies (`curl -d "user=...&password=..."`,
`grant_type=...&client_secret=...`), objects (`o={apiKey:"..."}`,
`x={"apiKey":"..."}`), YAML flow mappings (`auth: {password: "..."}`) and calls
(`client = Client(api_key="...")`, `psycopg2.connect(password="...")`,
`createClient({apiKey:"..."})`, `dict(Authorization="Bearer ...")`) are
therefore each checked at the later name. An earlier value still hides a later
name on the same line when it reaches it through other characters, such as a
colon or a closing parenthesis (`a=b:password="..."`), and a quoted value hides
any assignment written inside it (`data="user=...&password=..."`; the `curl -d`
form above has no name before its quote and is checked). A closing parenthesis
stays in an unquoted value, so a keyword argument passed by name
(`connect(password=db_password)`) is not reported. In turn, an
unquoted value is cut at its first `&`, so an unquoted password containing `&`
is checked only up to it, and a credential in a URL query after `&` is reported
both as a credential URL and as a credential assignment. Names are read up to
64 characters: a longer name is missed unless a hyphen leaves a tail of at most
64 characters. Only a leading `Bearer ` scheme word is kept, so
`Authorization: Bearer <token>` is covered but other schemes such as `Basic`
are not. An unquoted value is reported only if it is a JWT (three base64url
segments, the first starting `eyJ`), or if it has at least 8 characters,
including one that is neither a letter nor a digit, and no dot, parenthesis,
bracket or brace. These unquoted values are therefore missed: values shorter
than 8 characters; letter/digit-only values, such as a bare alphanumeric or hex
API key in a `.env` line (hex is reported only at 64 or 128 characters under
the private/signing/wallet-key, secret and seed names of the hex-key rule, not
under API-key names); values containing a dot or bracket that are not JWTs,
such as `DB_PASSWORD=Hunt3r.Z!q...`; and everything after the first space of a
value.
This avoids treating source code and documented placeholders as leaks, but means data flow is not
followed and a real credential deliberately written in placeholder form can be
missed. Scope-labelled `bk_` test fixtures receive the same placeholder
exclusion; randomly shaped issued keys do not.

URL checks require an explicit scheme, covering nonempty password userinfo and
`api-key`, `api_key`, `apikey`, `token`, `access_token`, `refresh_token` and
`auth_token` query values. Empty, placeholder and template values are skipped
on any host; there is no host exemption. The well-known default words
`secret`, `password`, `passwd`, `pass` and `changeme` (any case) count as
placeholders only when they are the whole value, in URLs and in credential
assignments alike, so `operator:secret@` is skipped while `secret-` followed by
other text is not. A live credential that is exactly one of those words is
therefore missed. The fixture words `synthetic`, `fake`, `fixture`,
`invented`, `fictional`, `fabricated`, `placeholder`, `example`, `test`,
`demo`, `sample`, `marker`, `dummy`, `redacted` and `omitted` (any case) make a
placeholder alone, or followed by further words joined by `-`, `_` or a space
where each word is at most 16 letters or at most 4 digits, such as
`fixture-read-only-key-2`. A word that mixes letters and digits or is longer
is not a placeholder word, so `test_` or `demo-` followed by random hex or
base64url is reported. A credential written as a fixture word followed only by
such short letter or digit words is missed. `abc`, `null`, `undefined`, `none`
and `...` are placeholders only as the whole value. Username-only userinfo,
URL schemes longer than 32 characters, scheme-less URLs, URLs split across
lines and unusual encodings can be missed. A user name ends at its first colon
and the rest up to `@` is checked as the password.

Name and URL-scheme runs have fixed upper lengths and a user name stops at its
first colon, so no rule rereads the rest of a long line from every hyphen, dot
or colon. A synthetic
test bounds the scan time for long base64url, hyphenated, dotted and
colon-heavy lines and for thousands of unlabelled 32-byte arrays.

These are lexical checks only: the scanner does not
decode key material, measure entropy, validate a credential or establish that
an unmatched value is safe.

The synthetic tests generate every positive credential shape at runtime and
include negative controls for malformed shapes, placeholders, dynamic source
expressions, public program IDs/mints and public-key fields. Generated values
are never printed, persisted or tested against a service.

## Respond

1. Stop publishing artifacts, opening reviews or distributing output
   from the affected work. Record only sanitized scope/rule/location,
   time and affected environment in a restricted incident record.
   Do not copy suspicious strings, private filenames or matching lines.
2. Determine through authorized restricted review whether the finding
   represents a true exposure, public non-sensitive metadata, or unknown
   content. Uncertain material remains suspected exposure. Prohibited
   environment files/values and unreviewed binary material are blockers.
3. For suspected or confirmed exposure use the authorized credential
   owner's incident process to revoke/rotate the affected credential
   outside the repository and assess related access or artifacts. Do
   not log into any service with the discovered material. Remove
   accidental confidential content from prospective repository files
   using the permitted workflow; keep actual secret values out of source,
   reports, fixtures and documentation. If the finding is in committed
   history, changing the current file cannot clear historical exposure.
   Stop and escalate for an authorized history-response decision rather
   than rewriting history or attempting to push.
4. If restricted review establishes a genuine inert false positive,
   correct misleading documentation or non-sensitive content where
   appropriate. The existing scoped exception mechanism is for independently
   reviewed non-secret material only (see the
   [allowlist](../../config/secret-scan-allowlist.json)); no new exception
   is authorized by this runbook. Never loosen the scanner, mark a real
   credential as synthetic or hide a finding.
5. For read errors or invalid policy metadata, repair the environment
   through the authorized workflow. Rerun the same checker against
   the same approved base, then the full verification pipeline. The
   [synthetic gate tests](../../scripts/security-scan.synthetic.test.mjs)
   cover failure paths without real credentials.

A passing scan is not proof of absence, nor does it close an incident
or authorize release. Track unresolved findings in the
[incident template](incident-template.md); incident ownership is
TODO(Q06), independent F13 review and Q05 privacy obligations remain
open.

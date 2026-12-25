#!/usr/bin/env node
// Shape-only offline scan. Never validate, derive, or display a credential.
import { basename } from "node:path";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { crc32 } from "node:zlib";
import { detectSecret } from "../packages/support/dist/src/secrets.js";
import { bloomOwnedTree } from "./forbidden-source-check.mjs";
import { HistoryRangeError, digest, trackedPaths, readTreePath, historyEntries, historyBlobs, resolveHistoryRange, utf8 } from "./security-scan-io.mjs";
import { BaseRefNotFoundError } from "./base-ref.mjs";

const allowlistFile = new URL("../config/secret-scan-allowlist.json", import.meta.url);
const shapes = [
  ["base58", /(?<![0-9A-Za-z])[1-9A-HJ-NP-Za-km-z]{64,88}(?![0-9A-Za-z])/gu, true],
  ["pem", /-----BEGIN [A-Z0-9][A-Z0-9 ]{0,80}-----/gi, true],
  ["api-prefix", /(?<![a-z0-9])(?:sk[-_]|gh[pousr]_|github_pat_|xox[baprs]-|AKIA|ASIA)[a-z0-9_-]+/gi, true],
  ["api-prefix", /(?<![a-z0-9])(?:AIza|npm_|rk_live_|pk_live_)[a-z0-9_-]{12,}/gi, false],
  // Bark issues bk_ plus 24 random bytes encoded as 32 base64url characters.
  ["api-prefix", /(?<![a-z0-9])bk_[a-z0-9_-]{32}(?![a-z0-9_-])/gi, false],
];
// A prose-length word run is too broad for scanning an entire repository.
// Apply the support detector only to isolated words in a complete quoted value
// or an otherwise bare line, with a mnemonic-sized word count. Not a BIP list
// or a guarantee that unflagged material is safe.
const wordRun = /^[\p{L}\p{M}]{2,16}(?:\s+[\p{L}\p{M}]{2,16}){11,23}$/u;
const mnemonicCounts = new Set([12, 15, 18, 21, 24]);
// A seed or Solana CLI keypair file (and the same bytes pasted into source)
// is one bracketed list of exactly 32 or 64 integers 0-255, on one line or
// across lines. Other array lengths and out-of-range integers do not match.
const byteValue = String.raw`(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)`;
const byteArray = new RegExp(String.raw`\[\s*(?:(?:${byteValue}\s*,\s*){31}|(?:${byteValue}\s*,\s*){63})${byteValue}\s*,?\s*\]`, "gu");
// A 32- or 64-byte hex value assigned to a key-like name (PRIVATE_KEY=...,
// "secretKey": "...", payer_key: 0x...). Plain digests elsewhere are not keys.
const hexKey = /(?:^|[^\p{L}\p{N}])(?:(?:private|secret|signing|signer|payer|wallet|deployer|authority)[\s_-]*key|priv[_-]?key|secret|seed|keypair)["'`]?\s*[:=]\s*["'`]?(?:0x)?(?:[0-9a-f]{128}|[0-9a-f]{64})(?![0-9a-z])/giu;
// Capture simple environment/source/JSON assignments without evaluating code.
// A quoted value is a literal; an unquoted value must not look like a variable,
// property access or call. An unquoted value ends at the first space, `&`,
// opening parenthesis, bracket or brace, or closing bracket or brace, except
// that a leading `Bearer ` scheme word is kept (`Authorization: Bearer <jwt>`).
// So a form body (`user=a&password=...`), an object (`o={apiKey:"..."}`) or a
// call (`c = Client(api_key="...")`) still reaches the later name. The caller
// skips an unquoted value that runs into an opener, as that is a call or index
// expression. A closing parenthesis stays in the value, so a keyword argument
// `f(password=db_password)` is not a literal. Names are read up to 64
// characters, so long hyphenated or
// base64url lines cost linear time. The caller applies the credential-name and
// value rules separately for generic credentials and short base58 key material.
const assignment = /(?:^|[^\p{L}\p{N}_$])(["'`]?)([\p{L}_$][\p{L}\p{N}_$-]{0,63})\1\s*[:=]\s*(?:(["'`])([^"'`\r\n]+)\3(?!\s*(?:\+|\.))|((?:Bearer\s+)?[^\s,;(){}[\]"'`&][^\s,;({}[\]"'`&]*))/giu;
const codeOpener = /^[([{]$/u;
const credentialName = /(?:^|[_-])(?:password|passphrase|passcode|mnemonic|seed[\s_-]*phrase|private[\s_-]*key|secret[\s_-]*key|api[\s_-]*key|client[\s_-]*secret|access[\s_-]*token|refresh[\s_-]*token|auth[\s_-]*token|bearer[\s_-]*token|authorization)$/iu;
const camelBoundary = /([\p{Ll}\p{N}])(?=\p{Lu})/gu;
const base58Name = /key|secret|seed/iu;
const publicBase58Name = /^(?:pub[\s_-]*key|public[\s_-]*key|amm[\s_-]*key)$/iu;
const base58Short = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/u;
// These are deliberately inert fixture/documentation words, not a host- or
// path-based exemption. A credential remains suspicious on an example host.
// Well-known default password words count only as the whole value, so
// `operator:secret@` is inert while `secret-` plus random text is not. After a
// fixture word, each further word is at most 16 letters or 4 digits, so
// `test_` plus random hex or base64url is not a placeholder either.
const placeholder = /^(?:(?:synthetic|fake|fixture|invented|fictional|fabricated|placeholder|example|test|demo|sample|marker|dummy|redacted|omitted)(?:[-_ ](?:[a-z]{1,16}|\d{1,4}))*|secret|password|passwd|pass|changeme|abc|null|undefined|none|\.\.\.|…)$/iu;
const barkFixture = /^(?:synthetic|test|fixture|fake|demo|example|read|write|admin|trade)[-_][a-z0-9_-]+$/iu;
const dynamicValue = /\$\{|\{\{|<[^>]+>|\$\(/u;
// A scheme is read up to 32 characters and a user name stops at its first
// colon, so long dotted lines and colon-heavy hosts cost linear time.
const urlShape = /\b[a-z][a-z0-9+.-]{0,31}:\/\/[^\s<>"'`]+/giu;
const userinfo = /^[a-z][a-z0-9+.-]{0,31}:\/\/[^/@?#\s:]+:([^/@?#\s]*)@/iu;
const credentialQuery = /[?&](?:api[-_]?key|apikey|token|access_token|refresh_token|auth_token)=([^&#\s]*)/giu;
// A JWT/JWS: three base64url segments, the header being base64url JSON (`eyJ`).
// Long dotted property chains have no such header, so they stay quiet.
const jwtShape = /^eyJ[A-Za-z0-9_-]{7,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}$/u;

function literalCredential(value, quoted) {
  const candidate = value.trim().replace(/^Bearer\s+/iu, "");
  if (!candidate || !/[\p{L}\p{N}]/u.test(candidate) || placeholder.test(candidate) || dynamicValue.test(candidate)) return false;
  // Quoted literals include arbitrary passwords. Bare values need punctuation
  // so ordinary identifiers, property reads, calls and type annotations stay
  // quiet; fixed hex/base58 shapes have their own rules. A bare JWT is
  // checked before the dot exclusion that keeps property reads quiet.
  return quoted || jwtShape.test(candidate) || (candidate.length >= 8 &&
    /[^\p{L}\p{N}]/u.test(candidate) && !/[().[\]{}]/u.test(candidate));
}

// A seed/secret/private-key callee such as `Keypair.fromSeed(` or
// `createKeyPairFromPrivateKeyBytes(`, optionally wrapping the array once
// (`new Uint8Array(`, `Uint8Array.from(`, `Buffer.from(`). A wrapper named
// after a public key (`createWithSeed(new PublicKey([...]))`) does not count.
const seedCall = /(?:seed|secret[\s_-]*key|private[\s_-]*key)(?:[\s_-]*bytes)?\s*\(\s*(?:(?:new\s+)?(?![\p{L}\p{N}_$.]*pub(?:lic)?[\s_-]*key\s*\()[\p{L}_$][\p{L}\p{N}_$.]*\s*\(\s*)?$/iu;
// A key-like name, optionally with a type annotation (`const seed: Uint8Array
// =`, `const seed: number[] =`, Rust `const SECRET_KEY: [u8; 32] =`), assigned
// the array bare or wrapped once. A name ending in a public-key word
// (`pubkey:`, `PublicKey =`) or a public-key wrapper (`new PublicKey(`) does
// not count.
const seedAssignment = /(?:^|[^\p{L}\p{N}_$])["'`]?(?:(?:[\p{L}_$][\p{L}\p{N}_$-]{0,63})?(?:key|secret|seed)(?<!pub(?:lic)?[\s_-]*key)|keypair)["'`]?(?:\s*:\s*[^=:,(){}\n]{1,64}?\s*=|\s*[:=])\s*(?:(?:new\s+)?(?![\p{L}\p{N}_$.]*pub(?:lic)?[\s_-]*key\s*\()[\p{L}_$][\p{L}\p{N}_$.]*\s*\(\s*)?$/iu;

function seedArrayContext(text, match) {
  // Nested or standalone 32-byte arrays are common account/public-key data,
  // so require an adjacent key-like assignment or seed/private-key call. Only
  // a bounded window before the array is read, so the cost stays linear.
  const prefix = text.slice(Math.max(0, match.index - 256), match.index);
  return seedAssignment.test(prefix) || seedCall.test(prefix);
}

// Combined BLOOM + bark-recon tree (combined-gate-scope.md under
// docs/bark/recon-import). Every BLOOM-owned file is still read and scanned
// with every rule above; no path is skipped. On a BLOOM-owned path (exact
// pinned path list, rule CG-0) four content rules apply, each decided by the
// bytes in front of the scanner, never by the path alone:
// CG-S1  A run of exactly 64 lowercase hex characters is a SHA-256 digest. The
//        base58 band only ever saw the one digest in 62 that has no zero digit;
//        a hex value under a key-like name is still reported by `hex-key`.
// CG-S2  A PNG image (signature, known chunk types, checksums, nothing after
//        the end chunk, at most 1 MiB) is image data; its text chunks are
//        scanned as text. Any other binary still fails closed.
// CG-S3  A word run of plain ASCII letters that holds a two-letter word is
//        prose: the BIP-39 lists in Latin letters hold only words of 3 to 9
//        letters. A long word alone proves nothing; other scripts are reported.
// CG-S4  An armoured block labelled exactly `PGP SIGNATURE` is public
//        verification data and holds no key. Every other label is reported.
// What is left is matched one by one: CG-S5 lists reviewed findings on
// BLOOM-owned paths by kind and content digest, CG-S6 lists three findings in
// old bark-recon history by path, blob, kind and content digest. Keys are the
// first 128 bits of SHA-256; the reasons are in combined-gate-scope.md.
const digestRun = /^[0-9a-f]{64}$/u;
const signatureLabel = /^-{5}BEGIN PGP SIGNATURE-{5}$/u;
const proseRun = (candidate) => /^[A-Za-z\s]+$/u.test(candidate) &&
  candidate.split(/\s+/u).some((word) => word.length < 3);
const imageChunks = new Set(["IHDR", "PLTE", "IDAT", "IEND", "tRNS", "gAMA", "cHRM", "sRGB", "pHYs", "bKGD", "sBIT", "tEXt"]);
const imageLimit = 1024 * 1024;

function plainImage(bytes) {
  if (bytes.length > imageLimit || bytes.toString("hex", 0, 8) !== "89504e470d0a1a0a") return false;
  let offset = 8;
  let type = "";
  while (type !== "IEND" && offset + 12 <= bytes.length) {
    const end = offset + 12 + bytes.readUInt32BE(offset);
    type = bytes.toString("latin1", offset + 4, offset + 8);
    if (end > bytes.length || !imageChunks.has(type) || (offset === 8) !== (type === "IHDR") ||
        crc32(bytes.subarray(offset + 4, end - 4)) !== bytes.readUInt32BE(end - 4)) return false;
    // Keyword and text are Latin-1 by definition; scan them with the ordinary rules.
    if (type === "tEXt" && scanText("path.txt", bytes.toString("latin1", offset + 8, end - 4).replaceAll("\0", ": ")).length) return false;
    offset = end;
  }
  return type === "IEND" && offset === bytes.length;
}

export const exactKey = (finding) => digest(`${finding.kind}\0${finding.digest}`).slice(0, 32);
export const historyKey = (path, oid, finding) => digest(`${path}\0${oid}\0${finding.kind}\0${finding.digest}`).slice(0, 32);
export const BLOOM_EXACT = Object.freeze(`
018193215dd3b29141210450fc8d9452 0449a62c9e86ecf628a2adc28d8dc376 060cead0ebf98245ff2542c22aa08558
0978bb567b01bfc89f6d30acbd863b08 09c249cbeab9962656240fa16a18845b 116f8a08febd1043acdfa5bea0c43218
134622c91db7ca31502ecd253e70c73a 138da6e1eae0131ada430a9fa7b5b8bb 17de190c9638bb64ddb7f601dfa64316
19e6b47c2e7a4cd897f8b59743e09781 1a35309bfc72f407ee8ed83f00b0c178 1ca7ac45a6fbc18fa43ae8bd8302c5bd
1cdc8b9c8c18750adec16a1f01a90d71 20394fbc707992228b222814b7d1b659 2497218d5a30ae7939a2caabcbe749d8
24aff9279c386681872a64cfd6b598fb 27a14ba171abe6c747864614175f5319 2926182c89f77e2059ae8a32c5f50f50
2a3a81929aaa2b2904b44c439d3d6cca 2aeee3df78e4e0e9f4c6f02f8cf0ea92 2df0a0395ea000f1afda8732024a0789
2ea23fdb1724d908db2a550206589105 2f19093dfd373b2cf58f7dcc3b20632d 37364c5f5238084f02332ab653f7aacd
3a21756ee1580ea9c23fffaace675776 3b8748866e0c64b43e9f5fb77352ad15 3ba651ddaaa45f98599d0e5d3ddda211
42597a352e2729b8addabb3ca1e7451d 431b57d415353284a66171e1b3267ad5 4710afc032180bd6edcd9e4329d23525
48490ccd350da3d74330008fb40859fa 4a70cba6b850766643475f4caae25f04 4b95ce2588a609ad23ef3100e83e552f
4cb8be0203faefb16fae08f3584c861e 4d8418b0d14c39549e6266c60539ada5 4dcbcb3d94a927fbf5fba1acbb572802
50e82240ef198f610a415e73d63c8405 519994ed6d77a7791d5e7747d161bfc9 5332f885bc2cdb4295713b29cc9af6bb
5551ceaa9e30480952f6bd92b0610958 5796a7a015663208abb04e86513f0c49 58245fea9a25a6c9a08c7d2645c94870
5ba323161b6d25a4047112b6c7ad6b30 5efb69d0032b9872f538de77ab21af51 60cdb40193b6ce61980e49bcbee3a1ad
6304df8543e5bb252fc0e5913a180197 6540f449ec9f3d57c407971310163bfe 68a70046d9a61ce58be246b1d2456e98
6dad7d3af2bec3cb40ba50d8a8521dee 6e12ac491fac08b2a3f5e4d66d5e2840 6ef2af36953bfde9997f035d7298eb59
706c02cb1baf01a28bd3e4853803c63b 7297f9d30ffba53ec379a93e21df3c91 767709eae9c4f83e14d791991b9fe19f
7960e74ac78ec9ce61b346255f36e667 7c2b64ea6d661948a7db625cc58ff6d1 7d44ac1742a896f8808c5434490e7a73
7e1676e69e4d7247e16a01b15942bfd3 7e2a5d93844d75c5f1ac5dca3045091f 7f3df8ca044536ba7b8f71686f60c993
8160e4708f54c28a85313a778e4fa244 8419b81f36a0cf0d029fdd2e979ae6b1 84324040660e425786715a32df0e4027
85ec08698333cc2ec0c5b5c7c4b186f9 86dfccad7f40e1ce0f8283925353956b 89e1f80e57b145b462d2c871bf6d234a
8a0735c9b33b3770e7fb6cc7630a39c2 8e0498c2071965bdd998379de3f104c0 90d3f13423a35a471ce972cbffc37c6c
92e600b578d755d83d26c61e63dbc3f7 97bd5ca92494a71a94a32b7e9333847a 97fc9a187241b754a76b5e9650be97dd
9a000ad403471801416180574adcdae6 9b6e8c7d3e91dd5e56ba7d561c6d9ccf 9b95d28ff0a28520449423ccf949dd9c
9bf5eb58a57d8fa21b5f650b885a538e 9ce5687c9f248681ac1f4cca32e1fa1a 9d27924038e4baef0534903f59efd08e
9e0607af5248a5b7adef6e2be3a00ffd a0fc00c0882c0cb0c44434f0168237e8 a662f85c4f69c48d879db0c315c6ce1f
a736988e79314d39bbf4be13f4fc1c3c a8072631826fbfdf870e8f295d573f0c aa43da964bc7d2dc96b7b48bb7f73494
aaaa14bacb94742ccbd0d6009cf2a0bf abe7dae5a9e385f0927e168810533579 af05c064ace5f9e747dbee805cfee613
afc2ba460e0d154dbdfef42e83b6d561 b067364465a70b0fda52e0dc9ce1667d b0c0e15b90edc4110b6c3830c2ca75a5
b0c448e3e73880f0c4908c1a80885a5f b12a33d2802cd72c6bd6ac36af98f4bb b29a61c9feba9425f4659c2deada2a88
b44a23e2b844815b1536965ad86b1d27 b577b83a7e90f19016f9d768a7617933 b787efc3b29f783d78683fb4ddf7cb8a
b82dbe3d80cd48c5db4880e58de2bc0d b92833cbb07bce732c43a70a368a2a11 b9a4994c8a930ff8f6365d3b05baf5f4
b9e318ab2daab2cb1795028c1fe17311 bc4efe6e73d157d05762f240cc5fd3be c0d39a0e7de5315dae0f38444d19dbb3
c1039ea77af2ffbc07a71711ddd7eaf0 c2e49e0e0f5c5fe82de4d5120919da0b c3a4238f71b850752d9199d259263aa2
c3ebd69b3e8b90ba54a1cc3e04b6923c cff2cc62e18a83d54425202b9ba747d7 d1a8fc0021e3982ddcc65e5ee497ff54
d347fc54a68fb8ce6c4becb46381e427 d36cf88228594bc52524e0610bc31c9c d403b63d8f39eb84ea26510c405747fc
dca710cdabc371ad007bd5f0f611e017 ded31b1f5a1702963fdf2dcb3a12813d df016e74be80d69da366cbea26860a43
e373177aaba0dce51af368c2f067c701 e39b61bca1a05d0361a405ebd2795049 ec7b099a632bf2c4a143d83433c7ce08
f4a2868303e472d812566ad23ba6a00b f4ace003db4b5cdcba4255084eb3b76c f51563b167335df36b2540d622002e8e
f5953bd12c7b6ce074b4fd7923ab5ed6 f5ddbd436d22747dab26fd0ce3b94fab f5deb1f458614c93a69b515160ca8177
f672b662e562807c71804df89cb702bb f70a51a22101790ffa3198cd3a9efa4d f773e7052d27be396a8232374b29edb2
fab91935d6a6c626b431b12a26226207 fb96864cac9d2b2ecfe8c5cb2929f2d5
`.split(/\s+/u).filter(Boolean));
export const HISTORY_EXACT = Object.freeze(`
a018dc43bdd0f6d6a7edaa93d259cde4 f38c7737451b382aa6db8c2545d7fc9a fbd541d5dcda661ecac5a053e907868d
`.split(/\s+/u).filter(Boolean));
const bloomExact = new Set(BLOOM_EXACT);
const historyExact = new Set(HISTORY_EXACT);

// Probes (tcw-script-gates). Each probe is a condition that every match, finding and waiver of
// its loop in scanText already requires, so input that fails it is skipped with no change to the
// findings, the waivers or their order; only the cost of running the patterns where they cannot
// match goes away. selftests: scripts/security-scan.synthetic.test.mjs.
//
// A file probe reads the file's NFKC lines joined by "\n". None of the per-line patterns it
// stands for has a ^ or $ anchor or can match "\n", and their look-arounds and \b treat "\n" as
// they treat a line edge, so a match on a line is also a match in the joined text.
// A run probe counts consecutive characters of a pattern's class. No character outside ASCII is
// in these classes, also with the iu flags (checked over every code point).
const asciiClass = (pattern) => Uint8Array.from({ length: 128 }, (_, code) => (pattern.test(String.fromCharCode(code)) ? 1 : 0));
const base58Class = asciiClass(/^[1-9A-HJ-NP-Za-km-z]$/u);
const hexClass = asciiClass(/^[0-9a-f]$/iu);
function hasRun(text, members, length) {
  let run = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 128 && members[code] === 1) {
      if (++run >= length) return true;
    } else run = 0;
  }
  return false;
}
// A shape's line probe is a non-global copy of its own pattern (test() matches exactly when
// matchAll() yields a first match), behind what the pattern needs: 64 base58 characters in a row
// (base58), the literal "-----" of "-----BEGIN" (pem). The file probe is that run, that literal,
// or the same non-global copy on the joined lines (api-prefix).
const shapeProbes = shapes.map(([kind, pattern]) => {
  const once = new RegExp(pattern.source, pattern.flags.replace("g", ""));
  if (kind === "base58") return { file: (joined) => hasRun(joined, base58Class, 64), line: (line) => line.length >= 64 && once.test(line) };
  if (kind === "pem") return { file: (joined) => joined.includes("-----"), line: (line) => line.includes("-----") && once.test(line) };
  return { file: (joined) => once.test(joined), line: (line) => once.test(line) };
});
// The assignment loop reports only when base58Name (key, secret, seed) or credentialName matches
// the name, which is part of the line. Every credentialName ending holds one of these words
// (pass-word, seed phrase, private key, client secret, access token, authorization, ...), and the
// camelCase underscore is only put in front of an upper-case letter that follows a lower-case
// letter or digit, so it never splits one of them. Same flags as those two patterns.
const assignmentWords = /key|secret|seed|pass|mnemonic|token|authorization/iu;
// A credential URL needs "://" (urlShape) and a user-info "@" or a query "=" (credentialQuery).
const mayHoldCredentialUrl = (line) => line.includes("://") && (line.includes("@") || line.includes("="));
// A seed-words candidate must match wordRun: 12 to 24 words of letters and marks, so at least 35
// code units with nothing but letters, marks and whitespace. Each candidate is the trimmed line,
// the value of a mnemonic or seed phrase assignment, or the text between two quotes.
const wordRunMinLength = 35;
const wordyQuote = /["'`][\p{L}\p{M}\s]{35}/u;
const mnemonicWord = /mnemonic|seed/iu;
// hexKey needs a key-like word (each of its names holds key, secret or seed) and 64 hex digits.
const hexKeyWords = /key|secret|seed/iu;

export function scanText(path, text, owned = false, tally = new Map()) {
  const findings = [];
  const waive = (rule) => Boolean(tally.set(rule, (tally.get(rule) ?? 0) + 1));
  // Retain exact line bytes for scoped approvals; matching uses NFKC like support.
  const lines = text.split(/\r?\n/u);
  const report = (kind, line, value) => findings.push({ kind, line, digest: digest(value) });
  const name = basename(path);
  if (name === ".env" || name.startsWith(".env.")) {
    if (name !== ".env.example") report("env-file", 1, path);
    else {
      for (let i = 0; i < lines.length; i++) {
        if (!/^\s*(?:#.*|[A-Za-z_][A-Za-z0-9_]*\s*=\s*)?$/u.test(lines[i])) {
          report("env-value", i + 1, lines[i]);
        }
      }
    }
  }
  const normalizedLines = lines.map((line) => line.normalize("NFKC"));
  const joined = normalizedLines.join("\n");
  const fileShapes = shapeProbes.map((probe) => probe.file(joined));
  const fileAssignment = assignmentWords.test(joined);
  const fileUrl = mayHoldCredentialUrl(joined);
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    const normalized = normalizedLines[index];
    for (let shape = 0; shape < shapes.length; shape++) {
      if (!fileShapes[shape] || !shapeProbes[shape].line(normalized)) continue;
      const [kind, pattern, useSupport] = shapes[shape];
      for (const match of normalized.matchAll(pattern)) {
        const candidate = match[0];
        // A validated SHA-256 fingerprint field is metadata, not a base58 key.
        // Limit this exception to the exact declared digest value in each of
        // the two gate allowlists; still scan other fields on the same line.
        if (kind === "base58" && /^[a-f0-9]{64}$/u.test(candidate) &&
            ["config/secret-scan-allowlist.json", "config/forbidden-source-allowlist.json"].includes(path) &&
            /"digest"\s*:\s*"$/u.test(normalized.slice(0, match.index)) &&
            normalized[match.index + candidate.length] === '"') continue;
        if (kind === "api-prefix" && /^bk_/iu.test(candidate) && barkFixture.test(candidate.slice(3))) continue;
        if (owned && ((kind === "base58" && digestRun.test(candidate) && waive("CG-S1")) ||
            (kind === "pem" && signatureLabel.test(candidate) && waive("CG-S4")))) continue;
        if (!useSupport || detectSecret(candidate)) report(kind, index + 1, line);
      }
    }
    if (fileAssignment && assignmentWords.test(normalized)) for (const match of normalized.matchAll(assignment)) {
      const name = match[2];
      // `x = load_key(...)` or `x = secrets[name]`: the unquoted value stops
      // at the opener, and a callee or indexed name is not a literal.
      if (match[5] !== undefined && codeOpener.test(normalized.charAt(match.index + match[0].length))) continue;
      const value = match[4] ?? match[5] ?? "";
      if (base58Name.test(name) && !publicBase58Name.test(name) && base58Short.test(value)) report("base58-key", index + 1, line);
      if (credentialName.test(name.replace(camelBoundary, "$1_")) && literalCredential(value, match[4] !== undefined)) {
        report("credential-assignment", index + 1, line);
      }
    }
    if (fileUrl && mayHoldCredentialUrl(normalized)) for (const match of normalized.matchAll(urlShape)) {
      const candidate = match[0];
      const user = userinfo.exec(candidate);
      const values = [
        ...(user ? [user[1]] : []),
        ...Array.from(candidate.matchAll(credentialQuery), (query) => query[1]),
      ];
      if (values.some((value) => value && !placeholder.test(value) && !dynamicValue.test(value))) {
        report("credential-url", index + 1, line);
      }
    }
    if (normalized.length < wordRunMinLength || !(wordyQuote.test(normalized) || mnemonicWord.test(normalized) ||
        wordRun.test(normalized.trim()))) continue;
    const mnemonicAssignment = /(?:^|[^\p{L}\p{N}])(?:mnemonic|seed[\s_-]*phrase)\s*[:=]\s*(.+)$/iu.exec(normalized);
    const candidates = [normalized.trim(), ...(mnemonicAssignment ? [mnemonicAssignment[1].trim()] : []), ...Array.from(normalized.matchAll(/"([^"]+)"|'([^']+)'|`([^`]+)`/gu), (match) => match[1] ?? match[2] ?? match[3])];
    for (const candidate of candidates) {
      if (wordRun.test(candidate) && mnemonicCounts.has(candidate.split(/\s+/u).length) && detectSecret(candidate)) {
        if (owned && proseRun(candidate)) waive("CG-S3");
        else report("seed-words", index + 1, line);
      }
    }
  }
  const normalizedText = text.normalize("NFKC");
  // Also detect bare word runs in multiline backtick/quoted text.
  if (wordyQuote.test(normalizedText)) for (const match of normalizedText.matchAll(/"([^"]+)"|'([^']+)'|`([^`]+)`/gu)) {
    const candidate = match[1] ?? match[2] ?? match[3];
    if (!candidate.includes("\n") || !wordRun.test(candidate) ||
        !mnemonicCounts.has(candidate.split(/\s+/u).length) || !detectSecret(candidate)) continue;
    const offset = match.index;
    const line = normalizedText.slice(0, offset).split("\n").length;
    if (owned && proseRun(candidate)) waive("CG-S3");
    else report("seed-words", line, match[0]);
  }
  // Key material shapes that span lines or need an assignment context. Only
  // the line number and a digest are kept; the value itself is never shown.
  for (const match of normalizedText.matchAll(byteArray)) {
    const length = (match[0].match(/\d+/g) ?? []).length;
    if (length === 32 && !seedArrayContext(normalizedText, match)) continue;
    report("byte-array", normalizedText.slice(0, match.index).split("\n").length, match[0]);
  }
  if (hexKeyWords.test(normalizedText) && hasRun(normalizedText, hexClass, 64)) for (const match of normalizedText.matchAll(hexKey)) {
    report("hex-key", normalizedText.slice(0, match.index).split("\n").length, match[0]);
  }
  return findings;
}

export function validateAllowlist(entries) {
  if (!Array.isArray(entries)) throw new Error("Invalid secret-scan allowlist");
  const keys = new Set();
  for (const entry of entries) {
    if (typeof entry !== "object" || entry === null ||
        Object.keys(entry).sort().join(",") !== "digest,kind,path,reason" ||
        typeof entry.path !== "string" || !entry.path || entry.path.includes("\\") || entry.path.startsWith("/") ||
        entry.path.split("/").some((part) => part === "" || part === "." || part === "..") ||
        !["base58", "base58-key", "pem", "api-prefix", "seed-words", "binary", "byte-array", "hex-key", "credential-assignment", "credential-url"].includes(entry.kind) ||
        typeof entry.reason !== "string" || entry.reason.trim().length < 12 ||
        typeof entry.digest !== "string" || !/^[0-9a-f]{64}$/u.test(entry.digest)) {
      throw new Error("Invalid secret-scan allowlist entry");
    }
    const key = approvalKey(entry.path, entry);
    if (keys.has(key)) throw new Error("Duplicate secret-scan allowlist entry");
    keys.add(key);
  }
  return keys;
}

const approvalKey = (path, finding) => `${path}\0${finding.kind}\0${finding.digest}`;
function shapedFilename(path, owned = false) {
  return scanText("path.txt", path, owned).some(({ kind }) =>
    ["base58", "base58-key", "pem", "api-prefix", "seed-words", "byte-array", "hex-key", "credential-assignment", "credential-url"].includes(kind));
}

// `owned`: the path is BLOOM-owned. `oid`: the blob id of history bytes, which
// the repository scan passes on only where the pin is present (CG-S6). `tally`: set-aside counts.
export function scanBytes(path, bytes, approvals, { owned = false, oid, tally = new Map(), exact = bloomExact, history = historyExact } = {}) {
  const waive = (rule) => Boolean(tally.set(rule, (tally.get(rule) ?? 0) + 1));
  const text = utf8(bytes);
  const findings = text === undefined
    ? [{ kind: "binary", line: 1, digest: digest(bytes) }, ...(basename(path) === ".env" || basename(path).startsWith(".env.")
      ? [{ kind: "env-file", line: 1, digest: digest(path) }] : [])]
    : scanText(path, text, owned, tally);
  if (shapedFilename(path, owned)) findings.push({ kind: "filename", line: 0, digest: digest(path) });
  return findings.filter((finding) => !approvals.has(approvalKey(path, finding)) &&
    !(owned && finding.kind === "binary" && plainImage(bytes) && waive("CG-S2")) &&
    !(owned && exact.has(exactKey(finding)) && waive("CG-S5")) &&
    !(oid !== undefined && history.has(historyKey(path, oid, finding)) && waive("CG-S6")));
}

function repositoryInputs(base = resolveHistoryRange()) {
  return { trackedPaths, readTreePath, historyEntries: () => historyEntries(undefined, base), historyBlobs, bloomOwned: bloomOwnedTree };
}

// Name the history a push run reads, so a green push run says what it covered.
export function describeHistoryRange({ mode, name, commit }) {
  if (mode === "push") return "secret-scan: push run, history " + commit + "..HEAD (the pushed commits)";
  if (mode === "branch") return "secret-scan: push run, before revision not usable, history " + commit +
    "..HEAD (the branch from its merge base with " + name + ")";
  if (mode === "root") return "secret-scan: push run, before revision not usable, history from the root (no merge base with " + name + ")";
  return undefined;
}

export function scanRepository(approvals, inputs = repositoryInputs(), tally = new Map()) {
  const result = [];
  const seen = new Set();
  const reported = new Set();
  const owned = inputs.bloomOwned?.() ?? new Map();
  const scan = (path, bytes, scope, oid) => {
    const key = `${path}\0${digest(bytes)}`;
    if (seen.has(key)) return;
    seen.add(key);
    for (const finding of scanBytes(path, bytes, approvals, { owned: owned.has(path), oid, tally, history: inputs.historyExact })) {
      const id = approvalKey(path, finding);
      if (reported.has(id)) continue;
      reported.add(id);
      result.push({ path, scope, ...finding });
    }
  };
  for (const path of inputs.trackedPaths()) scan(path, inputs.readTreePath(path), "tree");
  const entries = inputs.historyEntries();
  const blobs = inputs.historyBlobs(entries);
  for (const { path, oid } of entries) scan(path, blobs.get(oid), "history", owned.size ? oid : undefined);
  if (owned.size) tally.set("CG-0", owned.size);
  return result;
}

export function renderSecretFinding({ path, scope, line, kind }) {
  // Paths are diagnostic, not trusted: a credential-shaped filename would
  // itself be sensitive. Preserve the useful env-file path diagnostics.
  const sensitiveName = shapedFilename(path);
  return `secret-scan: ${scope} ${JSON.stringify(sensitiveName ? "[REDACTED path]" : path)}:${line} [${kind}]`;
}

export function checkSecretScan(approvals, inputs, write = (line) => process.stderr.write(line), tally = new Map()) {
  const findings = scanRepository(approvals, inputs, tally);
  for (const finding of findings) write(renderSecretFinding(finding) + "\n");
  return findings.length ? 1 : 0;
}

function main() {
  if (process.argv.slice(2).join(" ") !== "--check") {
    process.stderr.write("Usage: node scripts/secret-scan.mjs --check\n");
    process.exitCode = 2;
    return;
  }
  try {
    const approvals = validateAllowlist(JSON.parse(readFileSync(allowlistFile, "utf8")));
    const tally = new Map();
    const range = resolveHistoryRange();
    const rangeText = describeHistoryRange(range);
    if (rangeText) process.stdout.write(rangeText + "\n");
    process.exitCode = checkSecretScan(approvals, repositoryInputs(range), undefined, tally);
    // Say what the combined-tree rules set aside, so a green run is not read as "nothing was found".
    if (tally.size) {
      process.stdout.write("secret-scan: combined-tree rules set aside " + [...tally].filter(([rule]) => rule !== "CG-0")
        .sort().map(([rule, count]) => `${rule} ${count}`).join(", ") + ` (BLOOM-owned paths in the pin: ${tally.get("CG-0") ?? 0})\n`);
    }
    if (process.exitCode === 0) process.stdout.write("secret-scan: tree and history shape checks passed (not a completeness guarantee)\n");
  } catch (error) {
    process.stderr.write("secret-scan: " + (error instanceof BaseRefNotFoundError || error instanceof HistoryRangeError
      ? error.message : "could not complete repository or allowlist read") + "\n");
    process.exitCode = 1;
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();

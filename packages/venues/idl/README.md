# Raydium read-only identity layout provenance

The migration and CPMM excerpts retain only the address/version, instruction
names, discriminators, ordered account names/fixed addresses and argument type
declarations needed to recognize observed migration and pool-initialization
instructions. The initialize excerpt keeps the LaunchLab `initialize_v2` (launch)
layout: discriminator, the 18 ordered accounts with their signer/writable flags,
fixed addresses and PDA seeds, the four arguments, and the type declarations
they and the `GlobalConfig` and `PlatformConfig` accounts use (field names and
types, with the account discriminators). `docs` prose is removed from every entry;
nothing else is changed. No excerpt contains SDK, instruction-builder or program code.

The source is Raydium's **official**
[IDL archive](https://github.com/raydium-io/raydium-docs-v1/tree/2d040c47b2a5c8117c030102798c9ed9660b7f22/public/idl),
at immutable repository commit `2d040c47b2a5c8117c030102798c9ed9660b7f22`
(2026-12-04). Before copying the excerpts, the repository's
[LICENSE](https://github.com/raydium-io/raydium-docs-v1/blob/2d040c47b2a5c8117c030102798c9ed9660b7f22/LICENSE)
was checked: **MIT**. Its unchanged notice is included in
[LICENSE.raydium-docs-v1](LICENSE.raydium-docs-v1). Documentation prose and
examples are separately described as CC-BY-4.0; no prose or examples are copied.
The [archive's provenance notes](https://github.com/raydium-io/raydium-docs-v1/blob/2d040c47b2a5c8117c030102798c9ed9660b7f22/reference/idl/index.mdx)
say these releases were generated from their respective program sources using
Anchor's IDL build, not copied from the GPL SDK or fetched from the on-chain IDL
account.

| Excerpt | Official release and full IDL SHA-256 |
| --- | --- |
| `raydium-launchlab-migration.json` | [LaunchLab 2026-09-09](https://github.com/raydium-io/raydium-docs-v1/blob/2d040c47b2a5c8117c030102798c9ed9660b7f22/public/idl/launchlab/2026-09-09/raydium_launchpad.json); `94f2405a89d172ef6cf632682076455dba927f9c103ed32178d0b237c643b3bb` |
| `raydium-cpmm-initialize.json` | [CPMM 2026-10-30](https://github.com/raydium-io/raydium-docs-v1/blob/2d040c47b2a5c8117c030102798c9ed9660b7f22/public/idl/cpmm/2026-10-30/raydium_cp_swap.json); `e970d765469559c62089c0cf0bdceb6524c36eb9fd1ae7244d1ef85dd3afcaac` |
| `raydium-launchlab-initialize.json` | [LaunchLab 2026-09-09](https://github.com/raydium-io/raydium-docs-v1/blob/2d040c47b2a5c8117c030102798c9ed9660b7f22/public/idl/launchlab/2026-09-09/raydium_launchpad.json); `94f2405a89d172ef6cf632682076455dba927f9c103ed32178d0b237c643b3bb` |

The checksums were computed from downloaded official JSON and matched the
archive's release records. The initialize excerpt was cut on 2026-12-19 from a
fresh download of the same LaunchLab file, whose SHA-256 matched the row above;
the LICENSE file and `resources/license.mdx` at the same commit matched the
recorded hashes again. The archive's 2026-12-07 LaunchLab release holds the same
`initialize_v2` entry and the same excerpted types and account discriminators;
it is not the source of any excerpt. The archive's
[LaunchLab release record](https://github.com/raydium-io/raydium-docs-v1/blob/2d040c47b2a5c8117c030102798c9ed9660b7f22/reference/idl/launchlab.mdx)
identifies its source commit as `d80268d`; no LaunchLab program code used.
The [CPMM release record](https://github.com/raydium-io/raydium-docs-v1/blob/2d040c47b2a5c8117c030102798c9ed9660b7f22/reference/idl/cpmm.mdx)
identifies source commit `3d69122`;
[raydium-cp-swap at that commit](https://github.com/raydium-io/raydium-cp-swap/tree/3d69122790e97cd6aff24e8ba95940793773f58c)
is Apache-2.0, consistent with its checked
[LICENSE](https://github.com/raydium-io/raydium-cp-swap/blob/3d69122790e97cd6aff24e8ba95940793773f58c/LICENSE).
The public repository `raydium-io/raydium-idl` had no licence at the inspected
commit `e7e0c96fe77bcf6a020b84a44c47a722aac8e359`; no content from it was
used. No access, import, or vendoring of `raydium-sdk-V2` (GPL-3.0).
The historical 2026-12-07 LaunchLab archive is not used: that release was
not live as of the prompt's 2026-12-04 date.

The `layoutVersion` labels represent the pinned release plus discriminator
variant. CPMM returns its token_0/token_1 order; only an explicitly matching
migration can establish economic base/quote orientation for a project. All
identity results are observations of an instruction, not proof of transaction
success, finality, balances, migration completion or authority. The prefix of
the accounts list is decoded and validated, never any remaining-account data;
unknown instruction argument extensions, discriminators and malformed/truncated
known prefixes are typed unsupported results. The decoder does not parse
amounts or fee values. No network access in tests or runtime dependency on
these JSON excerpts; tests pin runtime assumptions to their layouts.

The initialize excerpt pins `packages/venues/src/launchlab-launch-ix.ts`, an
unsigned devnet-only builder of `initialize_v2` for the rehearsal step D5. Its test
decodes the built argument bytes, account flags, fixed addresses and PDAs with
this excerpt, and computes config-account field offsets from it. The builder
is original Bark code, not derived from Raydium SDK or program source.

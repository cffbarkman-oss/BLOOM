# Meteora IDL provenance

These are layout-only JSON excerpts from the published MIT-licensed SDK packages;
the accompanying [LICENSE](LICENSE) is the unchanged notice from both tarballs.
Only the address, metadata, relevant discriminators, positional account roles
and recursively referenced struct definitions are retained. No SDK
implementation, instruction builder, signer/writable requirements, PDA seeds,
or unrelated IDL account is included.

| Excerpt | npm package | SDK source commit | IDL version |
| --- | --- | --- | --- |
| `cp-amm-pool.json` | [@meteora-ag/cp-amm-sdk@1.5.1](https://registry.npmjs.org/@meteora-ag/cp-amm-sdk/-/cp-amm-sdk-1.5.1.tgz) | [4cff9b347e2c34e18a92f9f03e882fd326dd592a](https://github.com/MeteoraAg/damm-v2-sdk/commit/4cff9b347e2c34e18a92f9f03e882fd326dd592a) | cp_amm 0.2.5 |
| `dbc-virtual-pool.json` | [@meteora-ag/dynamic-bonding-curve-sdk@2.0.1](https://registry.npmjs.org/@meteora-ag/dynamic-bonding-curve-sdk/-/dynamic-bonding-curve-sdk-2.0.1.tgz) | [2d9bd8864221eb4edac6ba248ea3389bcf265e1c](https://github.com/MeteoraAg/dynamic-bonding-curve-sdk/commit/2d9bd8864221eb4edac6ba248ea3389bcf265e1c) | dynamic_bonding_curve 0.2.2 |
| `cp-amm-initialization.json` | Same cp-amm-sdk 1.5.1 tarball | Same SDK commit | cp_amm 0.2.5 |
| `dbc-migration-damm-v2.json` | Same dynamic-bonding-curve-sdk 2.0.1 tarball | Same SDK commit | dynamic_bonding_curve 0.2.2 |

The IDLs are distributed inside source maps in the npm tarballs, rather than as
standalone files. The retained JSON was extracted from `sourcesContent`:

- DAMM v2: `dist/index.mjs.map`, source `../src/idl/cp_amm.json`.
  SHA-256 of the full IDL: `7f5e5f5e9cab57cd208575dc53359676550e41ee0c19fc822560fe1062fd3ac5`.
  npm tarball integrity: `sha512-f5jB4cMZ9iA8V+Dtah5I3LvRACyX0TlQkrvD/lxy2SyPf9M8rMK2ViodgCEwTVqyRvyv4JMeK2fGOpDaYwVAug==`.
- DBC: `dist/index.js.map`, source `../src/idl/dynamic-bonding-curve/idl.json`.
  SHA-256 of the full IDL: `63035b9a4a04b6a7f8fb9f81778275049c129a70d6f8bf6e08866516cf3da4cc`.
  npm tarball integrity: `sha512-TiUO/qvXUubBENaIdj3yB+eH/34A+efj2Uuf4k6DHNRxmzTcA0z34AM3cKxxLUOeRTDoQV1t8yie1a7DU5bjxQ==`.

The npm registry omits `gitHead` for these releases. The original IDL contents
were byte-compared with the public SDK IDL at each recorded commit; both matched
exactly and the package manifests at those commits report the pinned version and
MIT licence. The commits identify the matching SDK layout source, not an
independently verified npm build provenance.

Wave 2 prompt 26 extended the excerpts using the two exact SDK tarballs from
the local npm cache (`npm pack --offline`). Both manifest licences were MIT,
both LICENSE files matched the existing notice byte for byte, and both source
map IDLs matched the full SHA-256 values above. The migration excerpt contains
only `migration_damm_v2`; the initialization excerpt contains
`initialize_pool`, `initialize_customizable_pool`, and
`initialize_pool_with_dynamic_config`. Their instruction excerpts retain
discriminator, ordered account names, documented fixed-address/optional roles
and argument type shapes. The decoder consumes already-observed resolved keys
and bytes; it does not encode arguments or build instructions.

Run `node scripts/meteora-offsets.mjs` from the repository root to derive the
fixed-width account offsets, starting after each account discriminator. Both
IDLs describe explicitly padded bytemuck layouts; the fixed-width Borsh field
walk accounts for that padding. The decoder tests check the resulting offsets
and account lengths, without downloading or loading either SDK at runtime.
The script also independently derives the positional roles and known Borsh
argument lengths (enumerating option branches) for the read-only instruction
decoders. Unknown argument tails are not assigned the pinned layout version;
undocumented variants are unsupported. Additional remaining account keys
do not alter the pinned positional prefix. DAMM token A/B order is preserved,
not assumed to be the economic base/quote order. Synthetic fixtures are in
`../test/fixtures/migration-initialization.synthetic.json` and contain no
transaction envelope, signer, or keypair.

The pinned Pool struct documents `pool_status` at offset 481 (0 enabled,
1 disabled). The observed read state does not establish swap availability or
exit eligibility. Unknown values and unknown layout versions remain
unsupported. The circuit-breaker bitmask is not in this IDL
(`TODO(frontier: F15)`).

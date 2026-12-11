// Read-only candidate program/IDL interface facts, not a runtime allowlist.
// Provenance, scope and MIT notices: docs/recorded-corpus.md and
// packages/{bags,venues}/idl/{README.md,NOTICE}. No SDK dependency.
//
// Unknown action prefixes (not just unsupported directions) never supply a
// positive label. Other recognized actions in the same transaction can still
// supply one: labels are positive discriminator witnesses, not complete
// semantic descriptions. In particular, unrecognized event CPIs are not
// assumed to be a second trade. A missing instruction prefix, conflicting
// recognized classes or known ambiguous trade/legacy migration stays unknown.

function program(id, name, source, idlSha256, rows) {
  return Object.freeze({
    id, name, source, idlSha256,
    discriminators: Object.freeze(Object.fromEntries(rows.map(([hex, instruction, category]) =>
      [hex, Object.freeze({ instruction, category })]))),
  });
}

const dbc = program(
  "dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN", "Meteora DBC",
  "@meteora-ag/dynamic-bonding-curve-sdk@2.0.1 / IDL 0.2.2",
  "63035b9a4a04b6a7f8fb9f81778275049c129a70d6f8bf6e08866516cf3da4cc",
  [
    ["8c55d7b06636684f", "initialize_virtual_pool_with_spl_token", "create"],
    ["a976334e916edc9b", "initialize_virtual_pool_with_token2022", "create"],
    ["b60de9b12a918702", "initialize_virtual_pool_with_token2022_transfer_hook", "create"],
    ["9ca9e66735e45040", "migration_damm_v2", "migrate"],
    ["f8c69e91e17587c8", "swap", "unknown"],
    ["414b3f4ceb5b5b88", "swap2", "unknown"],
    ["b75d992818e6c297", "swap2_with_transfer_hook", "unknown"],
    // Legacy DAMM v1, not the candidate DAMM v2 migration.
    ["1b013016b43f76d9", "migrate_meteora_damm", "unknown"],
    ["6dbd1324c3b7de52", "migration_damm_v2_create_metadata", "auxiliary"],
  ],
);

const dammV2 = program(
  "cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG", "Meteora DAMM v2",
  "@meteora-ag/cp-amm-sdk@1.5.1 / IDL 0.2.5",
  "7f5e5f5e9cab57cd208575dc53359676550e41ee0c19fc822560fe1062fd3ac5",
  [
    ["14a1f118bdddb402", "initialize_customizable_pool", "create"],
    ["5fb40aac54aee828", "initialize_pool", "create"],
    ["955248c5fdfc440f", "initialize_pool_with_dynamic_config", "create"],
    ["f8c69e91e17587c8", "swap", "unknown"],
    ["414b3f4ceb5b5b88", "swap2", "unknown"],
  ],
);

const launchLab = program(
  "DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6", "Raydium LaunchLab",
  "raydium-docs-v1 LaunchLab IDL release 2026-09-09",
  "94f2405a89d172ef6cf632682076455dba927f9c103ed32178d0b237c643b3bb",
  [
    ["faea0d7bd59c13ec", "buy_exact_in", "buy"],
    ["18d3742869039938", "buy_exact_out", "buy"],
    ["9527de9bd37c981a", "sell_exact_in", "sell"],
    ["5fc8472208090ba6", "sell_exact_out", "sell"],
    ["afaf6d1f0d989bed", "initialize", "create"],
    ["4399af27da102620", "initialize_v2", "create"],
    ["25be7ede2c9aab11", "initialize_with_token_2022", "create"],
    ["885cc8671cda908c", "migrate_to_cpswap", "migrate"],
    // Legacy AMM, not the candidate CPMM migration.
    ["cf52c091fecf91df", "migrate_to_amm", "unknown"],
  ],
);

const cpmm = program(
  "DRaycpLY18LhpbydsBWbVJtxpNv9oXPgjRSfpF2bWpYb", "Raydium CPMM",
  "raydium-docs-v1 CPMM IDL release 2026-10-30",
  "e970d765469559c62089c0cf0bdceb6524c36eb9fd1ae7244d1ef85dd3afcaac",
  [
    ["afaf6d1f0d989bed", "initialize", "create"],
    ["4399af27da102620", "initialize_v2", "create"],
    ["3f37fe4131b25979", "initialize_with_permission", "create"],
    ["8fbe5adac41e33de", "swap_base_input", "unknown"],
    ["37d96256a34ab4ad", "swap_base_output", "unknown"],
  ],
);

export const candidatePrograms = Object.freeze(Object.fromEntries(
  [dbc, dammV2, launchLab, cpmm].map(entry => [entry.id, entry]),
));

/**
 * Classifies an already validated transaction's observations of the target
 * program only, including top-level and inner instruction positions. No
 * account, log, argument, token-side, fee or amount inference. Failed means
 * a failed transaction containing the candidate, not attribution of cause.
 */
export function classifyTransaction(programId, status, observations) {
  if (!Object.hasOwn(candidatePrograms, programId) || !Array.isArray(observations) || observations.length === 0) return "unknown";
  if (status === "failed") return "failed";
  if (status !== "succeeded") return "unknown";
  let category;
  const table = candidatePrograms[programId].discriminators;
  for (const row of observations) {
    const discriminator = row?.discriminator;
    if (typeof discriminator !== "string" || !/^[0-9a-f]{16}(?![\s\S])/u.test(discriminator)) return "unknown";
    const match = Object.hasOwn(table, discriminator) ? table[discriminator] : undefined;
    if (!match || match.category === "auxiliary") continue;
    if (match.category === "unknown" || (category !== undefined && match.category !== category)) return "unknown";
    category = match.category;
  }
  return category ?? "unknown";
}

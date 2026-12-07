/** Fictional offline corpus, with reserved domains and lexical address-like
 * tokens only. No actual account, key, transaction or destination is supplied. */
export const abuseCorpus = Object.freeze({
  synthetic: true as const,
  shortenerHost: "go.invalid",
  protectedHost: "community.invalid",
  similarHost: "communlty.invalid",
  address: "Synth" + "Z".repeat(22) + "CaseX",
  similarAddress: "Synth" + "T".repeat(22) + "CaseX",
  otherAddress: "Other" + "Z".repeat(22) + "Token",
  repeat: "synthetic community update",
  mention: "@alpha @beta @gamma",
});

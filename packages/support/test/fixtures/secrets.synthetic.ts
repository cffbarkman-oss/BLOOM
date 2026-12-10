/** Deliberate lexical markers, never real credentials or generated key material. */
export const secretCorpus = {
  synthetic: true,
  // Invented non-dictionary words; deliberately not a valid seed phrase.
  wordRun: Array.from({ length: 12 }, () => "demowordzz").join(" "),
  // Repeated base58 zero symbols: intentionally not real key material.
  keyShapeShort: "1".repeat(44),
  keyShapeLong: "1".repeat(88),
  pemHeader: "-----BEGIN PRIVATE KEY-----",
  keyPrefixes: [
    "sk_synthetic-placeholder",
    "ghp_synthetic-placeholder",
    "github_pat_synthetic-placeholder",
    "xoxb-synthetic-placeholder",
    "AKIAsyntheticmarker",
  ],
  passwordAssignment: "password: synthetic-placeholder",
  // This long ordinary sentence intentionally collides with the word-run heuristic.
  proseCollision: "The report has many ordinary words in this message and needs review.",
  benign: ["Receipt discrepancy.", "reference-demo", "2026-01-01T00:00:00.000Z", "Never share your password."],
  // Synthetic ground truth: this inert placeholder represents sensitive free text.
  // No detector can know the meaning of arbitrary unlabelled text.
  opaqueText: "synthetic-placeholder",
} as const;

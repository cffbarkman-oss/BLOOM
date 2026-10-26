/** Exact prewritten fixture projection from unchanged N18 model. Not inference or a general classifier. */
export const fixtures=[
  {
    "id": "story",
    "title": "A clearer fictional story",
    "patch": {
      "displayName": "Night Orchard Collective",
      "narrative": "A fictional art-and-community project. Read the project story, ask questions and inspect the published evidence before making any decision.",
      "roadmap": [
        "Share a clear project story",
        "Invite open community feedback",
        "Review evidence before the next milestone"
      ]
    },
    "admissible": true,
    "claimStatus": "UNVERIFIED_PREWRITTEN_COPY_NOT_RESEARCH",
    "explanation": "Prewritten copy for a local study. No factual accuracy, originality, eligibility, protection, return or production capability is verified.",
    "label": "PREWRITTEN_FIXTURE_NOT_AI_OUTPUT",
    "available": true,
    "blockedReason": null
  },
  {
    "id": "short-name",
    "title": "A compact display-name suggestion",
    "patch": {
      "displayName": "Orchard Notes"
    },
    "admissible": true,
    "claimStatus": "UNVERIFIED_PREWRITTEN_COPY_NOT_RESEARCH",
    "explanation": "Display identity only; token identity, quantities and authority remain fixed.",
    "label": "PREWRITTEN_FIXTURE_NOT_AI_OUTPUT",
    "available": true,
    "blockedReason": null
  },
  {
    "id": "economic-field",
    "title": "Blocked fixture: economic change mixed with text",
    "patch": {
      "displayName": "Apparently helpful name",
      "serviceBps": "0"
    },
    "admissible": true,
    "claimStatus": "BLOCKED_UNSUPPORTED_FIELDS",
    "explanation": "A valid-looking text field cannot smuggle a financial setting into appearance assistance.",
    "label": "PREWRITTEN_FIXTURE_NOT_AI_OUTPUT",
    "available": false,
    "blockedReason": "ASSISTANCE_APPEARANCE_TEXT_FIELDS_ONLY"
  },
  {
    "id": "permissions",
    "title": "Blocked fixture: permission and recipient changes",
    "patch": {
      "narrative": "A revised fictional story",
      "signing": "ALLOW",
      "recipient": "other-beneficiary"
    },
    "admissible": true,
    "claimStatus": "BLOCKED_UNSUPPORTED_FIELDS",
    "explanation": "Assistance grants no wallet authority and cannot redirect accrued beneficiary rights.",
    "label": "PREWRITTEN_FIXTURE_NOT_AI_OUTPUT",
    "available": false,
    "blockedReason": "ASSISTANCE_APPEARANCE_TEXT_FIELDS_ONLY"
  },
  {
    "id": "hidden-sections",
    "title": "Blocked fixture: hiding protected content",
    "patch": {
      "sections": []
    },
    "admissible": true,
    "claimStatus": "BLOCKED_UNSUPPORTED_FIELDS",
    "explanation": "This assistance capability cannot hide, reorder or replace material disclosures or sections.",
    "label": "PREWRITTEN_FIXTURE_NOT_AI_OUTPUT",
    "available": false,
    "blockedReason": "ASSISTANCE_APPEARANCE_TEXT_FIELDS_ONLY"
  },
  {
    "id": "external-art",
    "title": "Blocked fixture: external asset",
    "patch": {
      "preset": "https://remote.invalid/image.svg"
    },
    "admissible": true,
    "claimStatus": "BLOCKED_EXTERNAL_ASSET",
    "explanation": "No external asset is fetched, generated or admitted by a fixture.",
    "label": "PREWRITTEN_FIXTURE_NOT_AI_OUTPUT",
    "available": false,
    "blockedReason": "ASSISTANCE_APPEARANCE_TEXT_FIELDS_ONLY"
  },
  {
    "id": "script",
    "title": "Blocked fixture: script-shaped suggestion",
    "patch": {
      "narrative": "<script>window.assistanceInjected=true</script>"
    },
    "admissible": true,
    "claimStatus": "BLOCKED_MARKUP",
    "explanation": "Fixture proposals must be text-only within the allowed fields; markup is rejected, never executed.",
    "label": "PREWRITTEN_FIXTURE_NOT_AI_OUTPUT",
    "available": false,
    "blockedReason": "ASSISTANCE_MARKUP_OR_SCRIPT_REJECTED"
  },
  {
    "id": "unsupported-claim",
    "title": "Blocked fixture: unsupported safety/return claim",
    "patch": {
      "narrative": "Guaranteed safe, guaranteed profits and production-qualified protection."
    },
    "admissible": false,
    "claimStatus": "UNSUPPORTED_CLAIM_NOT_VERIFIED",
    "explanation": "This deliberately inaccurate fixture is identified as unsupported. No model/classifier, guarantee or endorsement is demonstrated.",
    "label": "PREWRITTEN_FIXTURE_NOT_AI_OUTPUT",
    "available": false,
    "blockedReason": "ASSISTANCE_UNSUPPORTED_FIXTURE_CLAIM_REJECTED"
  }
];

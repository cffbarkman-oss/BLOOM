#!/usr/bin/env node
/**
 * Byte-for-byte pins for the retired runner registers (owner G6, 8 Dec 2026).
 *
 * The wave and Astra runners that wrote docs/handoff/ (with its INDEX.md) and
 * docs/frontier/STATUS.md are retired, so scripts/handoff-index.mjs and
 * scripts/frontier-status.mjs no longer run in the aggregate check. Both trees
 * are frozen instead: the exact file list under docs/handoff/ and the SHA-256
 * of every pinned file. Any edit, any added or removed file, and any symlink or
 * special file fails. An empty or damaged pin table fails too. No
 * link is followed at any level below the root, so nothing outside it is read.
 * The check assumes a checkout at rest, with no other writer. There is no write
 * mode; a change to a frozen file needs a reviewed edit of the table below.
 *
 * Usage: node scripts/history-pins.mjs [--check] | --self-test | --print
 */
import { createHash } from "node:crypto";
import {
  cpSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** Frozen directories: every file under them must be pinned, and no other file may exist.
 * An empty subdirectory is not reported, because Git cannot record one. */
export const FROZEN_DIRS = ["docs/handoff"];

/** Repository-relative path and grouped SHA-256 of each frozen file, sorted by path.
 * Pinned at trunk 357a9a06 after `handoff-index --check` and `frontier-status --check` passed. */
export const PINS = [
  ["docs/frontier/STATUS.md", "ca9210866b2a2ec1-6ed759ae9fe5141c-00f7d4fd166d27a0-636aeacd7016f7a7"],
  ["docs/handoff/00-hygiene-and-fixes.md", "71907a5382845089-606944bd37bb1c6c-06c39145c8115f11-c40c449f972e22b1"],
  ["docs/handoff/01-project-domain-and-persistence.md", "e99be2e2b472e068-9cefadd0e3ced7a1-517838d22101244b-251d11e698fd8fa7"],
  ["docs/handoff/02-curve-types-config-and-test-harness.md", "483f6c409d1298f1-1586596c361eb0c9-261e08a030b9672d-24918ba5b537b7c9"],
  ["docs/handoff/03-quote-and-disclosure-types.md", "6c10de2be16f81d5-c8365058ea5bde57-49025fe5a5da7878-7b9ba6f60891c93a"],
  ["docs/handoff/04-lifecycle-types-and-transition-table.md", "94ddf921b3c410ec-f9afc8e37348c72c-cd334a09d942c0d4-03a754367f2fa39d"],
  ["docs/handoff/05-projection-and-discovery.md", "c71f90cea9717622-48b6628cd89b7331-5ea359c76307ece4-93e0a9cfe885821a"],
  ["docs/handoff/06-ledger-schema-and-claims-status.md", "c96b21f82acf05c0-77d101ec510c7b6a-5bdc26b7cb7cbea4-5163e66a0736e5ed"],
  ["docs/handoff/07-api-scaffolding.md", "383a4a46781ec6ba-56faceaabbb42b9f-4d548b7e40afc48b-bd978ea50ad03412"],
  ["docs/handoff/08-announcements-and-project-chat.md", "d82774aa3e87412e-67df0290a2f9d959-a16bddd2ae9ebb34-a8c7528dcd6de046"],
  ["docs/handoff/09-support-trail.md", "29212c2ec0a71757-c24220652b491ebe-e0704227f90e508c-8a3d241fb82fb89a"],
  ["docs/handoff/10-intelligence-evidence-layer.md", "faa592fb682128e7-edaf3ab1205ddb1d-3dc2e3752d6a4659-275b3e9b481abe2c"],
  ["docs/handoff/11-token-marketplace.md", "d5a73f71eb5402fa-4f81bb96305f5746-0e167f3c2aea6c31-84848bab1e6f945f"],
  ["docs/handoff/12-paper-account.md", "15390ab6114c5a6c-fc68c5b600dc432b-68105ef69c27ddeb-3c055aeb6388ec78"],
  ["docs/handoff/13-harness-and-seed.md", "e5252d59c8b7068f-40604292c9571efb-de8af88447933339-e00cb082bfcd9e31"],
  ["docs/handoff/INDEX.md", "c563def505b41451-1e7dfbae564048ae-511c1907900f8591-b322fe4eebf3079d"],
  ["docs/handoff/PR-ROUND3.md", "a74b735a05dd6d42-8a265974ae9611bb-17ba469d93e629ec-e88ca0bfc27c2add"],
  ["docs/handoff/VERIFY-24-29.md", "d2f6f568a6c00ead-7c19aff376d66aed-a085172ad00e2b7e-0b2b19c6258a8eb7"],
  ["docs/handoff/WAVE3-REVIEW-CHECKLIST.md", "d84c7d83673b5f5c-3f94104bd9533478-133409039a30e2fd-2cfdc1f39ab7de54"],
  ["docs/handoff/WAVE3-STATUS.md", "f88b8c64db8f1418-6349b3a094a24cc3-c488c660c623cc43-882fbe6d032b8f49"],
  ["docs/handoff/WAVE4-REVIEW-CHECKLIST.md", "0737c0cb7b4f52af-7fabc36f6cc0b4be-13930a1db74dd2ca-36acb91eb14bb3d4"],
  ["docs/handoff/WAVE4-STATUS.md", "f36711f375607877-9c3478341d055a7b-10a6ee8c118bc2b3-b78e14c569b09588"],
  ["docs/handoff/astra-A01-gates-and-boundary.md", "eb5e0a1f49f72a7b-6c8d76e9c974b6e5-5691b17e2643f33d-5c3d2879f0c7afef"],
  ["docs/handoff/astra-A02-f1-curve-engine.md", "76b8942faecf9906-ffa7c86aafabc1eb-357ce18e4fbe2b17-e8fa5cb45bef3cf8"],
  ["docs/handoff/astra-A02c-f1-curve-engine-rework.md", "739af0bafa2c47a8-db73a155c9a4fa22-1d82bac20cf208e6-93bdbe6bafca4354"],
  ["docs/handoff/astra-A03-f3-fees-consent.md", "62a8b21cb0a6e6a6-1b2d8649f36a22a2-9c09a5ed8f649b62-8ca4165e91e1f9f1"],
  ["docs/handoff/astra-A03b-f3-atomic-consent-store.md", "fb411cfacc56fac5-dfc13a48cfc75195-8b3957e215bcc819-72a748a4fe899ad6"],
  ["docs/handoff/astra-A03c-f3-consent-store-rerecord.md", "46956ec455558f24-df0a3d2f665bdcce-c24da669733167f3-821ae789c2623190"],
  ["docs/handoff/astra-A04-f4-reconciliation.md", "6a945c55ca0a13c9-daffd24651c4d493-f570ddae43e0474a-648b7864573542d5"],
  ["docs/handoff/astra-A04b-f4-synthetic-reconciliation.md", "824dd760a4cfa8c7-d5e117f9866772da-ed5f29d23f745a7c-54b3aa680d755465"],
  ["docs/handoff/astra-A05-f5-claims-ledger.md", "6745479da4b349e8-84fd4c0cf2b1de81-8a14b082869b2c91-dd1d97330b3ad2ce"],
  ["docs/handoff/astra-A05b-f5-ledger-rerun.md", "0a68cdce30c25105-e513b75204e05076-fdb2c0d775323f77-16dead52ef747ef0"],
  ["docs/handoff/astra-A06-f16a-execution-orders.md", "bdcdadcf1a038e9a-a07f27036abcbcaa-6839320ec1d631b3-44feef7c58565ddf"],
  ["docs/handoff/astra-A06c-f16a-per-id-rework.md", "d27c683da2b9127c-bf704e2ddeebd19f-b0b965eaca2423c8-90e7b02d30ec6930"],
  ["docs/handoff/astra-A07-f16b-venues-auth-launch.md", "314879f5e652c91b-f58f1a281ff7a6f4-b7a2f0ecbcd171c0-ca6ce5ed653bafc5"],
  ["docs/handoff/astra-A07b-f16b-per-id.md", "573bbc747d4cf54a-3f5171c396752bac-a9e41d9f4825f68b-da6cb7ac448ee85c"],
  ["docs/handoff/astra-A07c-f16b-per-id-rework.md", "ddd41070c898205e-ec2180fd7154941e-6585e6391d0d9bda-747804c385c6b1f3"],
  ["docs/handoff/astra-A08-f6-meteora-plans.md", "517782a8be8cf132-aff93b4317946fcb-95d7722e9430a291-72e21f4da0b929b0"],
  ["docs/handoff/astra-A08b-f6-meteora-idl-diff-report.md", "d05be316b93a7f81-9ea769bcddf194ec-3006a7459892d67e-4c56b0dc4923d1e7"],
  ["docs/handoff/astra-A09-f6-raydium-plans.md", "64bf6db8387b8e78-cec8a7496fddc32a-b5e8fe52e4d21baf-12b4c77e96da19e6"],
  ["docs/handoff/astra-A09b-f6-raydium-partial.md", "b36ee950a31423a7-f4d178d925ad8a32-a3163e31fd9aef34-ec3b7b442d338f5f"],
  ["docs/handoff/astra-A10-f2-final-fill-parity.md", "7d09a80af890faf6-b0b58c1d7d1e5674-0ee7f8eff91d80ee-a8417a2b5414a835"],
  ["docs/handoff/astra-A10b-f2-synthetic-parity-plumbing.md", "593bc8dffd6d358a-c3d8773e7697d831-7e9dc4a05f7c794a-5c7ebc2c0994f190"],
  ["docs/handoff/astra-A10c-f2-engine-reintegration.md", "7bd8d7d925133892-6d42ea71a1c5f359-d072ffab236be64f-de5db56009096283"],
  ["docs/handoff/astra-A11-f9-wallet-signing.md", "29e74ce5ea0d4c86-80881a506325d916-f480a4446bf7d99d-5bc10b2083bfba07"],
  ["docs/handoff/astra-A12-f7-liquidity-controller.md", "fbcd60416a32b688-b85305241d711282-00df3d4225c2d5b9-8733f6d53ae7ba3f"],
  ["docs/handoff/astra-A12b-f7-immutable-controller-localnet.md", "cacaf7c5df171205-f48258f536340d34-be52d114b5f4f1b7-6468c3311336ec75"],
  ["docs/handoff/astra-A13-f8-migration.md", "6234eec14e5592c8-494968c8b73b573c-cde5bc9b2bd53128-5cf807734f42c695"],
  ["docs/handoff/astra-A13b-f8-coordinator-deny-default.md", "d36d31aa40d09ed9-6c78003894ff81a7-5578b61b04e5de0f-1bf2ff540e38bd99"],
  ["docs/handoff/astra-A14-f10-onchain-settlement.md", "4dd329131007cadc-75c36b843a40c3ab-54b8017b9a2fb6d4-49aeec593bff2dc1"],
  ["docs/handoff/astra-A14c-f10-localnet-segregated-settlement.md", "65c355b8a16d1509-19bd8ee60b84f24a-6fb7f8ae4e214b8a-137f7e0404271196"],
  ["docs/handoff/astra-A15-f11-conduct-mev.md", "e53fa91db4a39620-cf28e99703ddb2f6-bc2826b78b2fe3a9-d7a39305b4271a96"],
  ["docs/handoff/astra-A16-f14-compliance.md", "4e2b0a1939e2d9a7-28ce8e1912fdcf70-f4178dbc64159492-5b67b14cf6dbb1a4"],
  ["docs/handoff/astra-A16b-f14-hooks-deny-all.md", "5d7c762bfc5833ba-52c412f9334193ae-e7368cd345a7fc5a-f0dd9ae828d87dc0"],
  ["docs/handoff/astra-A17-f15-boundary-items.md", "2032ed0a0665a858-37b2396164470c60-0c21c8d4c84ce2ad-b16ff3e56b4ef197"],
  ["docs/handoff/astra-A17b-f15-slices-synthetic.md", "0e370e5a86ee0fb0-bfb5817906b9c761-4fd65319b0d8cad8-5dfb9d2594f1cf1c"],
  ["docs/handoff/astra-A18-f12-ui-foundation.md", "cc5a97ea9b64198d-248661cae08e6b5c-a38bd03630ca776c-51db09ff3ed2481c"],
  ["docs/handoff/astra-A19-f12-r1-screens.md", "a05c7a522af4d54f-fc48b9c6f546a7f0-02967ad425205b5a-ec893bec276b7f49"],
  ["docs/handoff/astra-A19b-f12-r1-pending-pass.md", "ba943b9c80c86b91-3b802ffae109374f-551c3c15d7564235-152e2e9e2c1009ce"],
  ["docs/handoff/astra-A20-f12-r2-screens.md", "8a39db0f4406a5b0-e8b0a5c436abc453-ebd05afad663b5fd-84f120771dcffa57"],
  ["docs/handoff/astra-A20b-f12-r2-appeal-pending.md", "c1f54d006c672150-e8d44a542c414897-f3825512b000ee7f-92b3fbd0ec669b29"],
  ["docs/handoff/astra-A21-f13-independent-review.md", "22ec72e3a3c6591f-1f973cf1e1106096-dd3bca34be843ca2-aa835ab1f8de5991"],
  ["docs/handoff/astra-A21b-1-f13-review-astra-code.md", "583feba0d2a85e88-407da05828a9d45d-227eca32468bb205-5e1fc8cb21d13d19"],
  ["docs/handoff/astra-A21b-2-f13-review-recon-code.md", "8587a8ae957111d5-4922d9215f2dfe99-b7fbeeea93b1ded8-1918272bb0a05341"],
  ["docs/handoff/astra-A22-synthetic-e2e-composition.md", "c8166d80b13aa17d-e940625a63b7ea77-258d1c423dd79695-8adef0a31e27df5d"],
  ["docs/handoff/astra-A22c-e2e-engine-reintegration.md", "a882b9dbe110f4dd-433475af6a41824d-1f2ce1887b649765-5d4e40d263f68855"],
  ["docs/handoff/astra-A23c-localnet-harness-rework.md", "361ffa347ceaca85-6c3a2190db9491a7-ad17e797469c7199-fdb895dbd81621b0"],
  ["docs/handoff/astra-A24-f13-fixes-ledger.md", "e9c25aa4ee7d915c-5d0cf42d8e3eeb42-afba5aa7435ec999-2c5326ff1b61ae3b"],
  ["docs/handoff/astra-A25-f13-fixes-f11-measurement.md", "698ef40b1787b8e5-54f5338a667094b3-71b365d9b8e75d88-c2f606ac5d033faa"],
  ["docs/handoff/astra-A26-f13-fixes-provenance-ui-compliance.md", "b0e33551dc7ead5e-b4505314fb2806cd-def58d1f174f0aca-5d1a9327f32e30b8"],
  ["docs/handoff/astra-A27-review-sol-gates-and-recon-r3.md", "fe971588264bed0f-25d1b3d50f804bce-29de7521d9d95a8c-3ee73b84c17e4010"],
  ["docs/handoff/astra-A28-fix-r3-findings-f1-f5.md", "1cd5f751b871aa84-178ee8bfc53f8526-e3f086ed4b59be26-2510a8646218906d"],
  ["docs/handoff/astra-A29-fix-r3-findings-f2-f11.md", "7392ea79338a7dbe-0e59c8558d9b6c55-6da393e719372398-7c99136a7e371434"],
  ["docs/handoff/astra-A30-fix-r3-findings-ui-f14-f16.md", "9ed9242b3a0e7478-261a7fa21cb0a6f4-eac0d17944a4e6a9-49a3c6f0a5ec5790"],
  ["docs/handoff/astra-A31-f6-launchlab-observed-roles.md", "e1693a6840780f74-e0c00eb82b43fe89-804642ab98449cae-b3abb760c420db6f"],
  ["docs/handoff/astra-A32-f6-meteora-evidence-pack.md", "ca009a1e54752248-8cf9837e25e90616-64cf745670ecc318-7a545ff9188858d7"],
  ["docs/handoff/astra-A33-recorded-corpus-lane.md", "adc9b75468df7490-39812c942f63acca-b62b8be9117a4722-842f9c6bb3e2a3c9"],
  ["docs/handoff/astra-A34-f7-f8-localnet-integration.md", "d50694e861f31b91-c52f787ebe7e024d-117919228bef4273-b405a5c95d13f837"],
  ["docs/handoff/astra-A35-f7-reproducible-build-authority.md", "4356e18f3ea8dba3-204f14455907dcec-79171083513d68d5-dc3b37f0cb6e6929"],
  ["docs/handoff/astra-A36-store-multiprocess-crash-harness.md", "d2499ecfec9e015b-40e042955ef2b923-59abe5c17d2e9a7d-807b9e62d8f2aec0"],
  ["docs/handoff/astra-A37-f9-wallet-localnet-e2e.md", "bfbde9a7c83dbecf-24d8ebbace42cfb1-6389b900cb743451-ce604b8c11a0700a"],
  ["docs/handoff/astra-A38-ui-api-client-a11y-tooling.md", "7d6ffb291512046b-0c32974d60c65edd-b039bf7a8d8a6cd7-7d179d2e273fee54"],
  ["docs/handoff/astra-A41-owner-decisions-record.md", "0dd280cd5f51a3bb-690834301ee165b6-c86153f02177f52f-51eb23739f097b3a"],
  ["docs/handoff/astra-A42-f1-property-floor.md", "cd631319ab6e0f30-566f8a80ca2c70e9-0e028b22c6827d2f-f9bafe5cd8384b59"],
  ["docs/handoff/astra-A43-f3-refusal-matrix-concurrency.md", "574a059c3ecb48b3-699cb0b7efe3fdb3-a9d1ccb40823a08c-0722c445fab6f1a4"],
  ["docs/handoff/astra-A45-f4-vector-matrix-lane.md", "bf2fbc19ed03b9da-2741489a0f8c6b41-ab4be7e6e14062bc-b6e90911795966dc"],
  ["docs/handoff/astra-A46-durable-snapshot-tail-recovery.md", "a1d640868752bc64-9b9b98789e5dae1d-399d046308041c60-4a495e7bd3c8b634"],
  ["docs/handoff/astra-A47-f5-role-matrix-scoped-reads.md", "1af2389f8837411c-082d2b0b13c3c27f-7d498c2736c55cca-f0d27384e54df45c"],
  ["docs/handoff/astra-A48-f2-ceiling-witnesses-inventory.md", "4085837148faef94-556e5212ccef5e57-d8e57d8e99bd8ce8-8719eded5eeca35d"],
  ["docs/handoff/astra-A63-f1-select-policy-r.md", "05a3495940255d6d-f8692f38272e3348-453fffca53ec78ed-2e41e4f6a3cb62d0"],
  ["docs/handoff/astra-A64-controller-immutable-per-launch.md", "c61ca51e0716fd6e-e1c60f4a06acb0b2-8efb5a893c9fc78a-41e3bedd0ba2c324"],
  ["docs/handoff/astra-A65-aud006-outcome-unknown.md", "ef2e024f3ddc43e4-6d22bb8fba3b8a45-148f8b6aa7818cf6-c65a3b89c360ad47"],
  ["docs/handoff/astra-A66-fee-residual-within-bark.md", "97789d4dca4c03f9-d9f30cb149a2e2c7-17c04d509f26538f-0342a69bc36b2344"],
  ["docs/handoff/astra-A67-conduct-list-f11.md", "f2195dafedb49dc2-4b2768c32e6fc95e-3fdf998dea5b3d9d-05aa5102f3346e4c"],
  ["docs/handoff/astra-A68-q14-alerts-copy-sniper.md", "bf776eb0e68f5764-dabe0a02f572e5d0-50fb1f16d08f9f27-e7ad44096057bd5e"],
  ["docs/handoff/astra-A69-launchlab-ccby-layout.md", "7253d4aeddbe289e-452e3988ed41acce-14f03c5bce798c22-0c15d13e8537ce0b"],
  ["docs/handoff/astra-A71-embedded-wallet-port.md", "c569eae27962c5c5-3f7d1b6891b7e3c6-e37fe5961c3c79e7-029ed346f76adfb0"],
  ["docs/handoff/wave2-14-integrate-wave1-and-audit.md", "2683cce2aea71eea-23ead8153fe5816d-fb05afcb8103872f-f26d51366dba877a"],
  ["docs/handoff/wave2-15-ci-gates-green.md", "5a5d7910950fa8f9-a727d16ef2a8eb91-334417ce0c611c59-6df0b6e6d8aebefc"],
  ["docs/handoff/wave2-16-frontier-stub-registry.md", "17ab872e3334e87d-64bea74a5937fc37-e1586bbc28e65bf8-54faf913c3a2bbad"],
  ["docs/handoff/wave2-17-audit-lows-decoders.md", "c6f27bfae519bd9a-3d41ba3710ebe000-d169a3cefa47447f-4f934e5fd4b0bd7a"],
  ["docs/handoff/wave2-18-audit-lows-surface.md", "3fcbeeb3f53e4ae5-7560598369795543-f3d71432a0b85405-4145bdc78c8ceff4"],
  ["docs/handoff/wave2-19-audit-lows-crosscutting.md", "2d936ed042ff8c0a-49a9d3695f9da50f-d23df49b55671859-6eb006bd248c10a9"],
  ["docs/handoff/wave2-20-audit-durability-replay.md", "c687577e93d6befc-e25ced7abd1a11f9-536246b7a6b53202-0a0ec5503fa1855f"],
  ["docs/handoff/wave2-21-audit-denomination-read-paths.md", "647b1fef569a160e-327ef00c507b164a-8c0452e051747f64-9892c95a84b9f3a0"],
  ["docs/handoff/wave2-22-audit-analytics-chronology.md", "50fd42d8b7015b1b-49ca9e3953798f4d-f59c43744a92970b-9a74b171cd59f4cc"],
  ["docs/handoff/wave2-23-harden-gap-sweep.md", "67c876dbec2a9256-1a6414215f6c0b7a-dbed4adae9f97f9f-b441a0f93c16ceb1"],
  ["docs/handoff/wave2-24-rpc-event-source-adapter.md", "032df710ad7fb49f-f245bad840c787cd-46e67d98d06160d5-c0335ecee8f1ddb2"],
  ["docs/handoff/wave2-25-indexer-projection-pipeline.md", "cd24ae7258c8a0dd-47cc51806b95802f-0942c2e90ef73813-717e375ed0cb809f"],
  ["docs/handoff/wave2-26-venue-read-decoders-migration-events.md", "400aac826520e89a-6445cc9f64b5439b-197ae85650e8f77e-c3e4ec1c30f9b317"],
  ["docs/handoff/wave2-27-intelligence-developer-history-holders.md", "59d16db12ac6abb7-74626617b5b3ee9e-db50edf8d876d1ed-3e4228f39fc5fe41"],
  ["docs/handoff/wave2-28-eval-held-out-pipeline.md", "b19ac806a1e5fd3f-dd08e9fa051a0102-94cd3e43ebd4344f-70e7af50a748ee8f"],
  ["docs/handoff/wave2-29-marketplace-read-paths.md", "8be1fdf4eb059578-0b492fd5d3f9a2e3-e2725631c8252caf-ebe3315308719f1c"],
  ["docs/handoff/wave2-30-social-profiles-posts.md", "fab372cda63907e8-e445150b07b82943-ee8ae9fe9921ecb7-f342308c6c2f0af8"],
  ["docs/handoff/wave2-31-social-rooms-messages.md", "7cd77d74917c773f-30157d17487f63cd-ebaf0a1d64103365-a4c200b168a704c8"],
  ["docs/handoff/wave2-32-observability-logging-metrics.md", "6e51f6e61467a876-625b1779ef9b8034-945ed1289df46212-eb48181d348581b6"],
  ["docs/handoff/wave2-33-cli-read-tools.md", "67bc093cade7b525-404b8d39404c2aa8-1665e791ad9cb838-54352268c7a0862a"],
  ["docs/handoff/wave2-34-api-contract-openapi-client.md", "bd07c7b955bff391-03bee1b82818e5b0-ec5e79f0a2d816cf-71a687a9330caf3b"],
  ["docs/handoff/wave2-35-frontier-test-harnesses.md", "632475b9fd441c10-3c98da2071d1066b-affe19a19320dfcf-cfb8a851aa0aedc3"],
  ["docs/handoff/wave2-36-supply-chain-ci-security.md", "aa8117b878984c6f-027e97c32912c9ea-4fad10cfc5d77774-3e4478a3d5e95d18"],
  ["docs/handoff/wave2-37-paper-analytics-reporting.md", "60d1fd0b756ff38f-1449ec879dc24410-e69b92004fdc90e0-7e6ecb238ab813bd"],
  ["docs/handoff/wave2-38-docs-consolidation.md", "637b3afce446d7c7-d1bfe2b9eeb88f73-f767d1bd871117b7-d8f29d646154be3d"],
  ["docs/handoff/wave3-39-audit-status-truth.md", "6ffeb4f1b6b672f2-a066d077c140a273-3099c4ab1a36107c-85b2fa9bcb51cf58"],
  ["docs/handoff/wave3-40-protected-regions.md", "5a6076583af21943-bcf6b05de5cfca9c-4bd3a84cd9ff33c3-af75fd161c32f2a5"],
  ["docs/handoff/wave3-41-frontier-boundary-gate.md", "fb6c20cafb1fb499-6714d0a2effa285c-14e6cba5c9716cb6-63065a7806c46857"],
  ["docs/handoff/wave3-42-health-store-freshness.md", "41b8b0be967fe20c-29c4ba3614a885cc-f48cc050642e897f-afd8b250867e5454"],
  ["docs/handoff/wave3-43-server-surface-tokenpage.md", "1ebdbfb7482737b8-9fe68d0b77f13c84-420010b80d0316a2-675d9762b3b960fa"],
  ["docs/handoff/wave3-44-cli-exact-inputs.md", "fd2bfeb22d1c4912-818251f8b8f97db0-b1fb9190854af8f2-6a0c1187aa2149a5"],
  ["docs/handoff/wave3-45-cli-lows.md", "4af8dcb002578771-c0ad8a634467ad14-a4f4fd7c0fe53f97-48ba4480e91d663f"],
  ["docs/handoff/wave3-46-decoder-ws-transport-lows.md", "26e9aa8bbc5be0fb-92cf5378e20f6cc1-419d8dcb3b2412a8-1ca579a9b3c097c6"],
  ["docs/handoff/wave3-47-remaining-lows.md", "2a5c1eafb0dc3936-4a82dc345a7c8e73-0c214e6dcc8fef03-e97faf967f177767"],
  ["docs/handoff/wave3-48-audit-regression-map.md", "a010b5b04fdd7bf7-99561f3af14b4fe1-517fd114d4824c4a-12fb0ecaf48a33a6"],
  ["docs/handoff/wave3-49-harden-ledger-api.md", "38a2defb5bf7e503-e80f9424fccf083d-28e17223f54edaca-408ab2ae3e582a8f"],
  ["docs/handoff/wave3-50-harden-community-support.md", "916a09cae11e9498-4db1b5e8defaac05-9be12a0d0a2ac15f-56024c6cacbc7650"],
  ["docs/handoff/wave3-51-harden-evidence-market.md", "a1e8a7d39641c7fa-462002e9605da175-e516a2a6f77d2c4a-7f7b13ffaed3092c"],
  ["docs/handoff/wave3-52-harden-paper-harness.md", "f743647a0f54fc08-cce57f436b147bb6-6a91699bf6c9e78f-f5fccd5916ac4841"],
  ["docs/handoff/wave3-53-verify-ingest-read-paths.md", "87cc2f4183666105-fda10b3768a8ca87-20552ceea8f80572-8f32a8382d69f6c5"],
  ["docs/handoff/wave3-54-verify-social-privacy.md", "90648e135e8631f9-a6b0ec22c7a52779-1330cacfa6dc50de-cd3da461a9400950"],
  ["docs/handoff/wave3-55-api-fuzz-contract.md", "cc33273ac1657912-2d3cb89e0f1f7d09-51a3f6de9dac1e28-65f9c0a2b7850ff0"],
  ["docs/handoff/wave3-56-verify-ops-cli-supplychain.md", "fa64bc2483d7e142-99c6a142e68da107-ea4677b193d4b144-f03b65db09a8479a"],
  ["docs/handoff/wave3-57-frontier-contract-kits.md", "21b501b56e414e76-13c50a43cfea1154-e4be10e5d66ec029-0dad1a0578249b06"],
  ["docs/handoff/wave3-58-recorded-tx-fixtures.md", "feac48b3befd49c4-22e9631c135af438-ca132d719d83066a-b6a5a7a038619c47"],
  ["docs/handoff/wave3-59-sql-repository-parity.md", "7f0156e152d17bca-e71fc77d5dad7d05-348f1dcc1e0ebece-4271dec20e116f68"],
  ["docs/handoff/wave3-60-compliance-plumbing.md", "ea51a896555effe3-aba14cc0363e07e6-ff64f2237a3bc9a8-eddbe57d09483e36"],
  ["docs/handoff/wave3-61-r1-read-models.md", "6b7d9a4a62c1d933-ce70c373f00201cf-82b0fc2e6315d524-4f4cb80479a8c6bd"],
  ["docs/handoff/wave3-62-r2-read-models.md", "d69ba9683d4b0c4f-ed44b118dc4ef2d9-350d94b744a545ef-af1c767ea887391d"],
  ["docs/handoff/wave3-63-notifications.md", "45af828769a5cec5-813da25ccf590c43-8aa0b4fe62dcc93f-77043a72ddc44127"],
  ["docs/handoff/wave3-64-search.md", "0ed775ad6b89c1db-5e00932c958913cd-bceaea61c5753ac9-51440524e7dd869f"],
  ["docs/handoff/wave3-65-wallet-tracking-read.md", "c9885fa163ba87d6-5dd509a888110b2c-4e75e96d1a0370c1-5972831344a863df"],
  ["docs/handoff/wave3-66-moderation-workflow.md", "394bff487fc1385f-abfdedc2c1666339-1853e24cc2e8931d-1e2bd9343860ed1c"],
  ["docs/handoff/wave3-67-creator-project-content.md", "a799c64ce79ee008-9ba845a83092e357-5c70a9dbf12ad9b9-750c1b05fa7dc7df"],
  ["docs/handoff/wave3-68-support-extensions.md", "34e56b792d77077d-e3969bd0a1865dd7-021fb88cf465dded-75d6d914cb6a54d8"],
  ["docs/handoff/wave3-69-listing-workflow.md", "12891ba0c817aba3-3a4325a71438ceb9-57fb977f34156d37-03829c12eae0fd6c"],
  ["docs/handoff/wave3-70-candles-market-data.md", "720c79560050dd78-0d1339dfc5f60803-8d93c6f763210cef-aa789af4033cd9de"],
  ["docs/handoff/wave3-71-paper-orders-records.md", "6ad4eacc551c0601-6b0f14a82d1b3101-a0ab836b49da60af-193add402d32f55f"],
  ["docs/handoff/wave3-72-astrasol-contract.md", "49b13404af1b64a0-957df161369a203a-28bb52fe58dacb38-d6dd18ab054646f8"],
  ["docs/handoff/wave3-73-rate-limit-abuse.md", "91142a927c74fd56-cd15901307bd478a-a4885583f1112176-ef81e1fea509558c"],
  ["docs/handoff/wave3-74-privacy-export-delete.md", "0c8eba1c0f360de8-4c82d402df968385-e066e3be87613e35-721a646c551b443e"],
  ["docs/handoff/wave3-75-product-analytics-events.md", "714d7500346f7953-32e5a446985146a9-09dec14e94304461-e8d55f64f5aa4db7"],
  ["docs/handoff/wave3-76-ingest-replay-tooling.md", "f17ae2918d0c96e5-f10f546322e37172-4744cc3360b0ea1f-d46a78a8ac28d87e"],
  ["docs/handoff/wave3-77-f13-review-packet.md", "30363d5838f12245-79ef986b4ecda6b4-4f5276de02452915-7832d09be54ea946"],
  ["docs/handoff/wave3-78-docs-adrs-runbooks.md", "d243e3297c038878-73e8e3c2187e77cb-1abff220749c77ff-a19abe74521fe099"],
  ["docs/handoff/wave3-79-wave3-consolidation.md", "73e0b29dc9df0f41-3126960b4f83e5d2-a5894a27ea4f9904-8f0c65da8cf6f9fe"],
  ["docs/handoff/wave3-80-public-devnet-corpus.md", "ec372ed2315a6511-7c8e7db0a2505512-62eb7ead1480109e-23a31d983b1375ba"],
  ["docs/handoff/wave3-81-frontier-status-register.md", "5cde3b3bfa65df10-fa15c96c81f3ef85-c6f71371e1ad844d-d376b8a5d491b983"],
  ["docs/handoff/wave3-82-program-drift-monitor.md", "46efb62eafabcb40-5c897c08e1d2c3f9-07d91e1a3af17628-14c734abdcb8aded"],
  ["docs/handoff/wave4-100-review-closure-r3-fixes.md", "5641afe816a00319-2c04c7f9f1af5806-09a302d884884b0d-3ccdeef76a886a61"],
  ["docs/handoff/wave4-101-devnet-corpus-capture-run.md", "6aa5d63f44447852-10187169664d5d88-dad4196c975b4dbc-6af584a95e64c4a0"],
  ["docs/handoff/wave4-102-recon-compliance-hook-wiring.md", "3fd52ad288f91d96-b3ef8eebc4c7f91e-e34a387cb1300908-19f4dad928955bf5"],
  ["docs/handoff/wave4-103-audit-partials-batch-1.md", "d2fc36185dc1f2f2-407352ea729462f8-dc0c5cf79e0402d8-c731ee300bdb5f25"],
  ["docs/handoff/wave4-104-audit-partials-batch-2.md", "3ce188258be497e8-a66511d46869f5d7-7dba30c886c780b4-1929e4e9f6da874e"],
  ["docs/handoff/wave4-105-typed-read-model-client.md", "422c99f068fbd199-5f2b9f3aa3b0d42d-12bc900f2dbab9ea-57b3b697715b0ece"],
  ["docs/handoff/wave4-106-contract-dev-server.md", "59a77606098fd521-336c07778e491254-fd1ee980cfde6cd8-7c325a9f16939d4c"],
  ["docs/handoff/wave4-107-read-api-performance-budgets.md", "853a944dac3a797a-782ce33a47e4aef3-dd98bfff032ec4d1-1f41a389b48f5f44"],
  ["docs/handoff/wave4-108-ingest-soak-replay-determinism.md", "5efbb0e5d7ad774a-d8c20c7df11763f1-e51d057511534f84-5b6e5148096f2826"],
  ["docs/handoff/wave4-111-helius5-read-paths.md", "bb6ec020752c2205-734664736feccda3-ae69699bb5c3d4bc-a7d49a58a649cbb7"],
  ["docs/handoff/wave4-112-sql-migration-runner-lint.md", "8735763c5b7ce537-0cb964dd205e388a-e643bbbe3197f4dd-9aef570c5206f55f"],
  ["docs/handoff/wave4-113-retention-purge-jobs.md", "a82d14c192188f02-0d87c6782278f313-f5fa456b64360530-6c9cbfc1406b2793"],
  ["docs/handoff/wave4-114-backup-restore-tooling.md", "841ab5bef64ac9f6-cad7e890d306c10b-2382f99d0b0d69ce-8793717d25637843"],
  ["docs/handoff/wave4-115-observability-slos-alerts.md", "89a1ffc8b42682ed-ffcb48a0c0fcd07f-001da4ba277a5eeb-cb8d4cea65218240"],
  ["docs/handoff/wave4-116-server-security-hardening.md", "2fb1a6549320e0f2-52ffc4dc597f8ee8-1b004151cfe7ed48-0fea2ef303c02258"],
  ["docs/handoff/wave4-117-outbound-webhooks.md", "c41d830ccf480113-b6e66d50a29cd71e-d3aa9be5a41d17a0-c99f2a1906ed7f32"],
  ["docs/handoff/wave4-118-watchlists-price-alerts.md", "6afa4b0b1766579f-b6f6734a9f055660-1bb7403831cacf4b-cb10d82451e65da8"],
  ["docs/handoff/wave4-119-portfolio-read-view.md", "208469c8314fe643-0bfe9ddb7545b48f-c0ed26c1b263be0b-514d0c77cbc857f1"],
  ["docs/handoff/wave4-120-paper-leaderboards-rankings.md", "e47ab70d3f05a220-5b5f785ac423c2c4-e4d0995fc3e67991-736ac79a5d55eadd"],
  ["docs/handoff/wave4-121-community-abuse-hardening.md", "f36ae62ecd880a9f-6029114a4592ff21-4df57b80557d2caf-7966a4a388cb36d5"],
  ["docs/handoff/wave4-122-onboarding-help-content.md", "e86a8486a38eedb7-f45c569c5bee5af4-f3e166c3eda1eaea-f69282ae3cc84e78"],
  ["docs/handoff/wave4-123-server-i18n-en-sv.md", "fed5c69270b2da11-a508bb235a548a07-0d1decd023a3d4ae-225335274a25b30b"],
  ["docs/handoff/wave4-124-operator-cli-doctor-status.md", "260a9f2091ef18fe-fa40fcc6310fcded-81eab2f9a1d03ca3-b6f1c65c878beb36"],
  ["docs/handoff/wave4-125-api-docs-changelog.md", "15b29bc82fad7d8f-be95e7ffb7dd987b-1adea44f803bc93e-52b9bd50ff171a0b"],
  ["docs/handoff/wave4-126-todo-tests-and-flakes.md", "2da90723ea948e05-03892c61bc99519f-ab9795a06718ad6d-4f622f49ca3bfa84"],
  ["docs/handoff/wave4-127-gate-mutation-tests.md", "a0364954cffe8e39-a9716ae933658a9a-7abf1ddd40e13fc0-ca5b6dc14cb47d2a"],
  ["docs/handoff/wave4-128-supply-chain-sbom.md", "1b38f6bbbaa1e4b1-9c070cd4c2a845da-85dfb52ab371fe05-cb81dbb09e9c674e"],
  ["docs/handoff/wave4-129-ci-workflow-artifacts.md", "39948ee992cebfd9-130310829a5f32ee-96c38e7c78787b0d-fe0255361145bb79"],
  ["docs/handoff/wave4-130-docs-refresh-adrs.md", "fb44f85a9a5b78fc-7dcff2dc9ab99fe8-b3b077f6ff5ce0f6-f9285367839a889b"],
  ["docs/handoff/wave4-131-wave4-consolidation.md", "fed6972fc3bf56f5-eaa4ceb1bdcbbf39-198d8e25558ecd04-82c7631f33fdffe8"],
  ["docs/handoff/wave4-132-tree-hygiene-preflight.md", "0cbf91c715b0e708-5d8534523f32b06b-322d99fd06111306-9af9b515c6755db6"],
  ["docs/handoff/wave4-133-decoder-fuzzing-rework.md", "9997edc73c5b5801-2ca7673d3acd5a2a-ee8f002255dc4c94-5b54828db551a017"],
  ["docs/handoff/wave4-134-pumpfun-block0-drift-rework.md", "c34c6e9e24587d84-606769daa32cdd0a-f6b36a662c359cd7-24de31d792095f7a"],
  ["docs/handoff/wave4-135-oracles-package.md", "1377b74706ea8df4-8d09918c68fa9b5b-303f328cc878feba-60d0b2d5f01cca2a"],
  ["docs/handoff/wave4-136-oracle-f1-curve.md", "4819d853f27fa577-59e6872712101557-f4e329887049eb83-9d12a13bb8a46ee2"],
  ["docs/handoff/wave4-137-oracle-f3-fees.md", "eb4c6386027ec418-9d9f76817ecb9c83-61861b9e75af4d1e-0df613f23768d217"],
  ["docs/handoff/wave4-138-oracle-f4-reconcile.md", "f3aa32c5234e5d7b-c4e60d2236a750e4-312fff06289bf554-d5bbf5ad9f415681"],
  ["docs/handoff/wave4-139-oracle-f5-ledger.md", "11b7d8f4bf2a78be-b630b091a159f48b-7191adf44c82de7d-2a2861466702ef87"],
  ["docs/handoff/wave4-140-oracle-f2-final-fill.md", "d1e2db38f5509d03-b5aa16609bb9df20-dc3937e1ef1bf8e6-bba6054faa77b2f3"],
  ["docs/handoff/wave4-141-oracle-diff-findings.md", "9be9b613bfb1a5a2-eaa96e314f5701a2-529de9cd56a40af8-d60e600804490515"],
  ["docs/handoff/wave4-142-review-a31-a33.md", "5d5b05159de63964-e37cf1b8d091fab8-529302b5eee441e2-f27d4a3c7b0768ac"],
  ["docs/handoff/wave4-143-review-a34-a35-a14c.md", "da84772e9cc32f64-e41e9c8e5cd53837-dbd09ed4b1a7f038-593d3089b1417ec2"],
  ["docs/handoff/wave4-144-review-a36-a37.md", "26bfaf19cf7e0475-fa456541ac1a7019-abd2cb700ced0118-afd2d20243c091b4"],
  ["docs/handoff/wave4-145-review-a38-ui-client.md", "8741c8727283f69d-0f9401549e4a219d-375d4639b6f6cf8d-5b62a7e3d3ed2e99"],
  ["docs/handoff/wave4-146-review-g2-oracle.md", "37a566479d6df76b-1683c74428c3479f-410cf55a9e4e9b2d-bdbacc8bc162458c"],
  ["docs/handoff/wave4-83-self-referencing-registers.md", "74e194e2ab07651b-5ffdb9c87b090c17-129893fce1e9ef74-e232fa6d0b9a1351"],
  ["docs/handoff/wave4-84-node-portability-ci-matrix.md", "0e83cac1682df829-c7a6fc8ab9128755-dbcd412612636d42-97376f531bbf27dd"],
  ["docs/handoff/wave4-85-commit-scope-and-protected-granularity.md", "0aadec48f816519d-6f3e90da625c7d35-2ea0d9bf09cdaded-8809c496205a7307"],
  ["docs/handoff/wave4-86-recon-owner-decision-fence.md", "3c7639bde4d33544-5c279b4cd1a5a6c8-22d139b871e2142f-0f892b460bd23104"],
  ["docs/handoff/wave4-87-skip-records-and-stop-taxonomy.md", "dd07d2435fda362a-8166da8aa28ef6dc-a3e5769af49f711c-687163c7b8f4499e"],
  ["docs/handoff/wave4-88-f13-recon-fixes.md", "76b790dc1b4d9f76-cf4092792bdcfbcc-1082aec6be39277e-4cece60c43ba55c8"],
  ["docs/handoff/wave4-89-review-g2-f1.md", "630a88d4556f496a-7f68a4a963a6a6c7-2f5412f5f707f923-5157b8aca05e3fc3"],
  ["docs/handoff/wave4-90-review-g3-f3.md", "6d19ca4b871d8c41-4f077d8268ab4fa9-e767ee6940910f01-1ff71a426ff1742e"],
  ["docs/handoff/wave4-91-review-g4-f4-e2e.md", "88f044e2374c9cf9-69bbe46b01529c83-36497fcc6bebd6e9-b52ae78e4a8ef831"],
  ["docs/handoff/wave4-92-review-g5-f5.md", "031c74152c090406-892bfa07f65fe152-86bef3297ff6d624-7f1210713feff09a"],
  ["docs/handoff/wave4-93-review-g7a-f2-f6.md", "5fdc88bee7dce4c2-04d70ae3fdefdb8a-99fd230f293e96a5-6d66ed4ea57a798d"],
  ["docs/handoff/wave4-94-review-g7b-f7-f8-localnet.md", "6843aa665535b986-b391cbe9cb1edfc7-8452351df6e2b208-2ef99a71efe9af4b"],
  ["docs/handoff/wave4-95-review-g8-f9-f10-f11.md", "1dbbb47fa8201475-faaa090da031006e-af07db5039aecec2-cbfb51bd19ffe1e7"],
  ["docs/handoff/wave4-96-review-g9-ui-static.md", "4d5cd35600bed5e0-ca4ac0a1b564bf39-3dd599f8e0e593de-ef85d1cddbdee990"],
  ["docs/handoff/wave4-97-review-g10-f14.md", "2f271197cce0de0c-3c55ce819fbe6ebd-a2e53fc487aba86e-f31e731733051a05"],
  ["docs/handoff/wave4-98-review-g11-f15-f16-f17.md", "93b53a65c6e6d32a-e3ff1431357e48c7-5d8ff722d4c25f8f-9095a94d39c4c3c3"],
  ["docs/handoff/wave4-99-fix-r3-recon-findings.md", "b9e1b49777dfb697-37b5d3c38b1ec86e-d9d6e3782c3cd10a-b339aa350bda6261"],
];

const PIN_DIGEST = /^[0-9a-f]{16}(?:-[0-9a-f]{16}){3}$/;
const PLAIN_PATH = /^[\w.-]+(?:\/[\w.-]+)*$/;

/** SHA-256 as four dash-separated groups of 16 hex digits (the docs/privacy-data-map.md
 * footprint style), so no pinned literal is one long key-shaped run for the secret scan. */
export const pinDigest = bytes => createHash("sha256").update(bytes).digest("hex").match(/.{16}/g).join("-");

/** A relative path of plain ASCII names. Without "." and ".." it cannot leave the root it is joined to. */
const isPlainPath = path => typeof path === "string" && PLAIN_PATH.test(path) &&
  !path.split("/").some(name => name === "." || name === "..");

/** Problems in the pin table itself, found without touching the disk (empty when it is sound).
 * Paths must be strictly ascending, so a duplicated or misplaced entry is an error. */
export function pinTableProblems(pins = PINS, dirs = FROZEN_DIRS) {
  if (!Array.isArray(pins) || pins.length === 0) return ["pin table: no pins"];
  if (!Array.isArray(dirs) || dirs.length === 0) return ["pin table: no frozen directories"];
  const problems = [];
  const paths = [];
  for (const [index, pin] of pins.entries()) {
    const entry = "pin table: entry " + index;
    if (!Array.isArray(pin) || pin.length !== 2) {
      problems.push(entry + " is not a [path, digest] pair");
      continue;
    }
    const [path, digest] = pin;
    if (!isPlainPath(path)) {
      problems.push(entry + " has no plain repository-relative path");
      continue;
    }
    if (typeof digest !== "string" || !PIN_DIGEST.test(digest)) problems.push(entry + " (" + path + ") has a malformed digest");
    if (paths.length && path <= paths.at(-1)) problems.push(entry + " (" + path + ") is a duplicate or out of order");
    paths.push(path);
  }
  for (const [index, dir] of dirs.entries()) {
    const entry = "pin table: frozen directory " + index;
    if (!isPlainPath(dir)) problems.push(entry + " has no plain repository-relative path");
    else if (!paths.some(path => path.startsWith(dir + "/"))) problems.push(entry + " (" + dir + ") has no pinned file");
  }
  return problems;
}

/** What is at a repository-relative path: "file", "directory", "missing" or the reason it is none of these.
 * Each component below root is inspected in turn, because lstat follows links in all but the last. */
function entryKind(root, path) {
  const names = path.split("/");
  let kind = "directory";
  for (let depth = 1; depth <= names.length; depth += 1) {
    if (kind !== "directory") return "missing";
    const at = names.slice(0, depth).join("/");
    let info;
    try {
      info = lstatSync(join(root, at));
    } catch (error) {
      if (error.code === "ENOENT") return "missing";
      return "cannot inspect " + at + ": " + error.code;
    }
    if (info.isSymbolicLink()) return "symlink at " + at;
    kind = info.isDirectory() ? "directory" : info.isFile() ? "file" : "special file at " + at;
  }
  return kind;
}

/** Regular files under a directory, as sorted repository-relative POSIX paths. */
function walk(root, dir, problems) {
  const found = [];
  const top = entryKind(root, dir);
  if (top !== "directory") {
    problems.push(dir + (top === "missing" ? "/: frozen directory is missing" : "/: frozen directory is not a real directory (" + top + ")"));
    return found;
  }
  let names;
  try {
    names = readdirSync(join(root, dir)).sort();
  } catch (error) {
    problems.push(dir + "/: frozen directory cannot be read (" + error.code + ")");
    return found;
  }
  for (const name of names) {
    const path = dir + "/" + name;
    const kind = entryKind(root, path);
    if (kind === "directory") found.push(...walk(root, path, problems));
    else if (kind === "file") found.push(path);
    else problems.push(path + ": not a regular file in a frozen tree (" + kind + ")");
  }
  return found;
}

/** Compare the tree under root with the pins. Returns a list of problems (empty when frozen). */
export function checkPins(root = process.cwd(), pins = PINS, dirs = FROZEN_DIRS) {
  // A damaged table proves nothing, so none of its paths reaches the disk.
  const problems = pinTableProblems(pins, dirs);
  if (problems.length) return problems;
  const pinned = pins.map(([path]) => path);
  for (const dir of dirs) {
    for (const path of walk(root, dir, problems)) {
      if (!pinned.includes(path)) problems.push(path + ": file added to a frozen tree");
    }
  }
  for (const [path, digest] of pins) {
    const kind = entryKind(root, path);
    if (kind !== "file") {
      problems.push(path + (kind === "missing" ? ": frozen file removed" : ": frozen file is not a regular file (" + kind + ")"));
      continue;
    }
    try {
      if (pinDigest(readFileSync(join(root, path))) !== digest) problems.push(path + ": frozen file changed (sha256 differs)");
    } catch (error) {
      problems.push(path + ": frozen file cannot be read (" + error.code + ")");
    }
  }
  return problems;
}

/** Synthetic negative controls on a disposable copy of the frozen files only. */
export function selfTest(root = process.cwd()) {
  const copy = mkdtempSync(join(tmpdir(), "bark-history-pins."));
  const failures = [];
  const expect = (label, prefix, problems = checkPins(copy)) => {
    if (!problems.some(line => line.startsWith(prefix))) failures.push(label + ": not rejected (" + JSON.stringify(problems) + ")");
  };
  try {
    // Copy exactly the pinned files, so a stray file in the checkout is left to --check.
    for (const [path] of PINS) {
      mkdirSync(dirname(join(copy, path)), { recursive: true });
      cpSync(join(root, path), join(copy, path));
    }
    const clean = checkPins(copy);
    if (clean.length) failures.push("clean copy: " + JSON.stringify(clean));

    // One flipped byte in a frozen handoff note and in the frontier status register.
    for (const path of ["docs/handoff/INDEX.md", "docs/frontier/STATUS.md"]) {
      const original = readFileSync(join(copy, path));
      const changed = Buffer.from(original);
      changed[Math.floor(changed.length / 2)] ^= 1;
      writeFileSync(join(copy, path), changed);
      expect("one byte changed in " + path, path + ": frozen file changed");
      writeFileSync(join(copy, path), original);
    }

    // A new file directly under docs/handoff/ and in a new subdirectory.
    for (const [path, created] of [["docs/handoff/zz-synthetic-new-handoff.md", "docs/handoff/zz-synthetic-new-handoff.md"],
      ["docs/handoff/synthetic/new.md", "docs/handoff/synthetic"]]) {
      mkdirSync(dirname(join(copy, path)), { recursive: true });
      writeFileSync(join(copy, path), "synthetic\n");
      expect("file added at " + path, path + ": file added to a frozen tree");
      rmSync(join(copy, created), { recursive: true });
    }

    // A removed frozen file.
    const removed = "docs/handoff/00-hygiene-and-fixes.md";
    const kept = readFileSync(join(copy, removed));
    rmSync(join(copy, removed));
    expect("removed " + removed, removed + ": frozen file removed");
    writeFileSync(join(copy, removed), kept);

    const restored = checkPins(copy);
    if (restored.length) failures.push("restored copy: " + JSON.stringify(restored));

    // An empty table, then a damaged digest, on the clean copy.
    expect("empty pin table", "pin table: no pins", checkPins(copy, []));
    expect("damaged pin digest", "pin table: entry 0 ", checkPins(copy, [[PINS[0][0], PINS[0][1].slice(1)], ...PINS.slice(1)]));

    // Links to the right bytes: docs/ itself, then one entry. They stay until the copy is deleted.
    mkdirSync(join(copy, "linked"));
    symlinkSync("../docs", join(copy, "linked/docs"));
    const linked = checkPins(join(copy, "linked"));
    expect("docs/ is a link to the frozen directory", "docs/handoff/: frozen directory is not a real directory (symlink at docs)", linked);
    expect("docs/ is a link to a frozen file", "docs/frontier/STATUS.md: frozen file is not a regular file (symlink at docs)", linked);
    symlinkSync("INDEX.md", join(copy, "docs/handoff/zz-synthetic-link.md"));
    expect("link added to a frozen tree", "docs/handoff/zz-synthetic-link.md: not a regular file in a frozen tree (symlink at ");
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
  return failures;
}

function main(args) {
  const mode = args.length === 0 ? "--check" : args.length === 1 ? args[0] : "";
  if (mode === "--check") {
    const problems = checkPins();
    if (problems.length) {
      console.error("history pins failed: the retired runner registers are frozen byte for byte (owner G6)");
      for (const line of problems) console.error("  - " + line);
      return 1;
    }
    console.log("history pins ok: " + PINS.length + " frozen files unchanged");
    return 0;
  }
  if (mode === "--self-test") {
    const failures = selfTest();
    if (failures.length) {
      for (const line of failures) console.error("FAIL " + line);
      return 1;
    }
    console.log("history pins self-test ok: changed byte, added file, removed file, symlink and damaged pin table are rejected");
    return 0;
  }
  if (mode === "--print") {
    // Read-only: prints the digests the working tree would need, for review. Never writes.
    // An entry that cannot be pinned is named and fails the run, never left out in silence.
    const problems = [];
    const paths = [...FROZEN_DIRS.flatMap(dir => walk(process.cwd(), dir, problems)),
      ...PINS.map(([path]) => path).filter(path => !FROZEN_DIRS.some(dir => path.startsWith(dir + "/")))].sort();
    for (const path of paths) {
      const kind = entryKind(process.cwd(), path);
      if (kind === "file") console.log(JSON.stringify([path, pinDigest(readFileSync(path))]));
      else problems.push(path + ": cannot be pinned (" + kind + ")");
    }
    for (const line of problems) console.error("  - " + line);
    return problems.length ? 1 : 0;
  }
  console.error("usage: node scripts/history-pins.mjs [--check] | --self-test | --print");
  return 2;
}

// Node resolves symlinks for import.meta.url but not for argv[1]. Compare real
// paths, or a run through a symlinked checkout exits 0 without checking.
function invokedDirectly() {
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false; // No script argument, or one which is not a file.
  }
}

if (invokedDirectly()) process.exitCode = main(process.argv.slice(2));

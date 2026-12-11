import test from "node:test";
import { PaperLedger } from "../src/index.js";
import { paperRepositoryContract } from "../test-kit/repository.js";
import { ledgerFixture } from "./fixtures/ledger.synthetic.js";

test("paper append-only record contract: memory", () => paperRepositoryContract(new PaperLedger(ledgerFixture.seed)));
test.todo("Q08: paper ledger file/SQL replay and atomic reset pair are not implemented");

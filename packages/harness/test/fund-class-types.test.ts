import assert from "node:assert/strict";
import test from "node:test";
import type {
  UserFunds, RestrictedProgrammeFunds, BeneficiaryLiabilities, BarkOperatingMoney,
} from "@bark/ledger";

// This function is never invoked. The TypeScript build proves the imported nominal types still
// reject direct combinations and cross-class assignments. Settlement authority remains frontier.
function verifyClasses(
  user: UserFunds, restricted: RestrictedProgrammeFunds,
  beneficiary: BeneficiaryLiabilities, operating: BarkOperatingMoney,
): void {
  // @ts-expect-error restricted funds are not user money
  const wrongUser: UserFunds = restricted;
  // @ts-expect-error operating money is not restricted funds
  const wrongRestricted: RestrictedProgrammeFunds = operating;
  // @ts-expect-error user funds are not beneficiary liabilities
  const wrongBeneficiary: BeneficiaryLiabilities = user;
  // @ts-expect-error beneficiary liabilities are not operating money
  const wrongOperating: BarkOperatingMoney = beneficiary;
  // @ts-expect-error nominal amount objects cannot be directly added
  void (restricted + operating);
  void [wrongUser, wrongRestricted, wrongBeneficiary, wrongOperating];
}

test("harness typechecks the nominal fund class boundaries without invoking settlement", () => {
  assert.equal(typeof verifyClasses, "function");
});

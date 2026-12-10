import assert from "node:assert/strict";
import test from "node:test";
import type {
  UserFunds, RestrictedProgrammeFunds, BeneficiaryLiabilities, BarkOperatingMoney,
} from "@bark/ledger";

// This function is never called. The TypeScript build verifies the negative cases.
function separatedFunds(
  user: UserFunds, restricted: RestrictedProgrammeFunds,
  liability: BeneficiaryLiabilities, operating: BarkOperatingMoney,
): void {
  // @ts-expect-error restricted money cannot be assigned to user funds
  const wrongUser: UserFunds = restricted;
  // @ts-expect-error liabilities cannot be assigned to restricted money
  const wrongRestricted: RestrictedProgrammeFunds = liability;
  // @ts-expect-error operating money cannot be assigned to beneficiary liabilities
  const wrongLiability: BeneficiaryLiabilities = operating;
  // @ts-expect-error user funds cannot be assigned to operating money
  const wrongOperating: BarkOperatingMoney = user;
  // @ts-expect-error nominal fund objects cannot be added
  void (user + restricted);
  // @ts-expect-error nominal fund objects cannot be added
  void (liability + operating);
  // @ts-expect-error an unbranded object is not a nominal fund amount
  const unbranded: UserFunds = { fundClass: "user-funds", asset: user.asset, units: user.units };
  void [wrongUser, wrongRestricted, wrongLiability, wrongOperating, unbranded];
}

test("fund class separation is enforced in the compiled negative type tests", () => {
  assert.equal(typeof separatedFunds, "function");
});

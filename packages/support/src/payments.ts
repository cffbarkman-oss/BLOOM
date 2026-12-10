import { FrontierPendingError } from "@bark/frontier";
import type {
  ApprovedPaymentInstruction, ExecutedPaymentInstruction, ProposedPaymentInstruction,
} from "./types.js";

export { FrontierPendingError as NotImplementedError };

/** TODO(frontier: F15) Q06: approval policy, independent actors and funding authorization.
 * Do not treat recorded instructions as approved by Bark.
 */
export function approvePayment(
  _instruction: ProposedPaymentInstruction,
  _approval: ApprovedPaymentInstruction["approval"],
): ApprovedPaymentInstruction {
  throw new FrontierPendingError("F15", "@bark/support.approvePayment", "Q06"); // TODO(frontier: F15) Q06
}

/** TODO(frontier: F15) Q06: distinct executor and authoritative approved instruction.
 * No payment rail, transaction construction, key access, signing or sending.
 */
export function executePayment(
  _instruction: ApprovedPaymentInstruction,
  _execution: ExecutedPaymentInstruction["execution"],
): ExecutedPaymentInstruction {
  throw new FrontierPendingError("F15", "@bark/support.executePayment", "Q06"); // TODO(frontier: F15) Q06
}

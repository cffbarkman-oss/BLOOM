import type {
  ApprovedPaymentInstruction, ExecutedPaymentInstruction, ProposedPaymentInstruction,
} from "./types.js";

export class NotImplementedError extends Error {
  override readonly name = "NotImplementedError";
}

/** TODO(frontier): approval policy, independent actors and funding authorization.
 * Do not treat recorded instructions as approved by Bark.
 */
export function approvePayment(
  _instruction: ProposedPaymentInstruction,
  _approval: ApprovedPaymentInstruction["approval"],
): ApprovedPaymentInstruction {
  throw new NotImplementedError("TODO(frontier)");
}

/** TODO(frontier): distinct executor and authoritative approved instruction.
 * No payment rail, transaction construction, key access, signing or sending.
 */
export function executePayment(
  _instruction: ApprovedPaymentInstruction,
  _execution: ExecutedPaymentInstruction["execution"],
): ExecutedPaymentInstruction {
  throw new NotImplementedError("TODO(frontier)");
}

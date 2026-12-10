import { createOwnedMessagePublication } from "./owned-message-publication-store";
import { LegalMessageValidationError, validateLegalMessage } from "./basic-plan-legal";

export { EmergencyPlanMessageConflictError as LegalMessageConflictError } from "../../app/utils/storage-utils";

const legal = createOwnedMessagePublication({
  key: "legal", topic: "Legal Support", idPrefix: "basic-legal", step: "legal-message",
  validate: draft => {
    const errors = validateLegalMessage(draft);
    if (Object.keys(errors).length) throw new LegalMessageValidationError(errors);
  },
});

/** Explicit compatible Legal Message save; does not enroll or contact legal support. */
export const commitOwnedLegalMessage = legal.commit;
/** Keeps canonical recipient snapshots intact for explicit lawyer reconciliation. */
export const reloadOwnedLegalMessage = legal.reload;

import { createOwnedMessagePublication } from "./owned-message-publication-store";
import { PersonalMessageValidationError, validatePersonalMessage } from "./personal-message";

export { EmergencyPlanMessageConflictError as PersonalMessageConflictError } from "../../app/utils/storage-utils";

const personal = createOwnedMessagePublication({
  key: "personal", topic: "Personal Emergency", idPrefix: "basic-personal", step: "personal-message",
  validate: draft => {
    const errors = validatePersonalMessage(draft.messageDrafts.personal);
    if (Object.keys(errors).length) throw new PersonalMessageValidationError(errors);
  },
});

/** Commit exact reviewed text/recipients through the recoverable publication protocol. */
export const commitOwnedPersonalMessage = personal.commit;
/** Review a legacy edit/deletion before attempting another explicit publication. */
export const reloadOwnedPersonalMessage = personal.reload;

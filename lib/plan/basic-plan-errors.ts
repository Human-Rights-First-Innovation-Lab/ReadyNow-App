/** Pure error types shared by the UI and repositories without native imports. */
export class BasicPlanDraftConflictError extends Error {
  constructor() {
    super("The Basic Plan draft has changed. Reload it before saving.");
    this.name = "BasicPlanDraftConflictError";
  }
}

export class BasicPlanDraftReadError extends Error {
  constructor() {
    super("The existing Basic Plan draft cannot be safely read.");
    this.name = "BasicPlanDraftReadError";
  }
}

/** A prepared publication must be retried explicitly before ordinary editing. */
export class BasicPlanPublicationPendingError extends Error {
  readonly code = "personal-publication-pending";
  constructor() {
    super("Finish or review the pending Personal Message save before editing this draft.");
    this.name = "BasicPlanPublicationPendingError";
  }
}

/** The Blueprint doesn't say what happens here. See QUESTIONS.md. */
export class NotDescribed extends Error {
  constructor(operation: string) {
    super(`Not described in the Blueprint: ${operation}`);
    this.name = "NotDescribed";
  }
}

/** An object was about to break one of its Invariants: a bug or corrupt data, not a Rejection. */
export class InvariantViolated extends Error {
  constructor(rule: string) {
    super(`Invariant violated: ${rule}`);
    this.name = "InvariantViolated";
  }
}

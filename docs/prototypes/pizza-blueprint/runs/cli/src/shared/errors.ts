/** The Blueprint doesn't say what happens here. See QUESTIONS.md. */
export class NotDescribed extends Error {
  constructor(operation: string) {
    super(`Not described in the Blueprint: ${operation}`);
    this.name = "NotDescribed";
  }
}

/** An Invariant would be broken and the Blueprint names no Rejection for it: a bug in the caller. */
export class InvariantViolated extends Error {
  constructor(rule: string) {
    super(`Invariant violated: ${rule}`);
    this.name = "InvariantViolated";
  }
}

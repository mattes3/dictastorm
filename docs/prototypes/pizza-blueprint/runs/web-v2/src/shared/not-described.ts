/** Thrown where the Blueprint doesn't say what happens. Reaches the outside as a technical error. */
export class NotDescribed extends Error {
  constructor(readonly operation: string) {
    super(`Not described in the Blueprint: ${operation}`);
    this.name = "NotDescribed";
  }
}

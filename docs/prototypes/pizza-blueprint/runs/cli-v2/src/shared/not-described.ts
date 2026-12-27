/** Thrown where the Blueprint doesn't say what happens. See QUESTIONS.md. */
export class NotDescribed extends Error {
  constructor(operation: string) {
    super(`Not described: ${operation}`);
    this.name = "NotDescribed";
  }
}

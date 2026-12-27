/** Base of all typed IDs. The brand keeps one kind of ID from being used as another. */
export abstract class Id<Brand extends string> {
  protected declare readonly brand: Brand;

  constructor(readonly value: string) {
    if (value === "") throw new Error("An ID can't be empty.");
    Object.freeze(this);
  }

  equals(other: Id<Brand>): boolean {
    return this.value === other.value;
  }

  toJSON(): string {
    return this.value;
  }
}

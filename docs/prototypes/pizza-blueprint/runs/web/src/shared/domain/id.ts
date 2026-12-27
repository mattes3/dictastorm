/** Base of all typed IDs. The brand keeps the compiler from mixing them up. */
export abstract class Id<Brand extends string> {
  protected declare readonly brand: Brand;
  readonly value: string;

  constructor(value: string) {
    if (value.trim() === "") throw new TypeError("An ID must not be empty.");
    this.value = value;
    Object.freeze(this);
  }

  equals(other: Id<Brand>): boolean {
    return this.value === other.value;
  }

  toString(): string {
    return this.value;
  }

  toJSON(): string {
    return this.value;
  }
}

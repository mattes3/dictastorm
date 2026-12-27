/** Base of all IDs. Each subclass declares its own `brand`, so that the compiler keeps them apart. */
export abstract class Id {
  constructor(readonly value: string) {
    if (value.trim() === "") throw new Error("An ID must not be blank.");
    Object.freeze(this);
  }

  equals(other: this): boolean {
    return this.value === other.value;
  }

  toString(): string {
    return this.value;
  }

  toJSON(): string {
    return this.value;
  }
}

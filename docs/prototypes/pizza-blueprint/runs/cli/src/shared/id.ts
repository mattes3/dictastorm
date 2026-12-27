/** Each subclass declares its own protected brand, so that one kind of ID can't stand in for another. */
export abstract class Id {
  constructor(readonly value: string) {
    if (value === "") throw new Error("An ID must not be empty");
    Object.freeze(this);
  }

  equals(other: this): boolean {
    return this.value === other.value;
  }

  toJSON(): string {
    return this.value;
  }
}

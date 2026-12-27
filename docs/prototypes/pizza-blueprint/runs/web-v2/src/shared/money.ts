import { invalidData, ok, type Result } from "./result.ts";

/** A whole number of cents and a currency code. */
export class Money {
  private constructor(
    readonly cents: number,
    readonly currency: string,
  ) {
    Object.freeze(this);
  }

  // GAP: m4/c1 - whether a price may be zero or negative is not said, so it is not checked.
  static create(cents: number, currency: string): Result<Money> {
    if (!Number.isSafeInteger(cents)) return invalidData("cents must be a whole number");
    if (!/^[A-Z]{3}$/.test(currency)) return invalidData("currency must be a three-letter currency code");
    return ok(new Money(cents, currency));
  }

  times(factor: number): Money {
    return this.withCents(this.cents * factor);
  }

  plus(other: Money): Money {
    if (other.currency !== this.currency) throw new Error("Cannot add amounts in different currencies.");
    return this.withCents(this.cents + other.cents);
  }

  private withCents(cents: number): Money {
    if (!Number.isSafeInteger(cents)) throw new RangeError("Amount of money out of range.");
    return new Money(cents, this.currency);
  }
}

import { fail, invalidData, ok, unwrap, type InvalidData, type Result } from "./result";

/** An amount of money: a whole number of cents and a currency code. */
export class Money {
  private constructor(
    readonly cents: number,
    readonly currency: string,
  ) {
    Object.freeze(this);
  }

  // GAP: m4/c1 - whether a price may be zero or negative isn't said, so only the form is checked.
  static create(cents: number, currency: string): Result<Money, InvalidData> {
    if (!Number.isSafeInteger(cents)) return fail(invalidData("cents must be a whole number"));
    if (!/^[A-Z]{3}$/.test(currency)) return fail(invalidData("currency must be a code of three capital letters"));
    return ok(new Money(cents, currency));
  }

  times(factor: number): Money {
    return unwrap(Money.create(this.cents * factor, this.currency));
  }

  plus(other: Money): Money {
    if (other.currency !== this.currency) throw new Error(`Can't add ${other.currency} to ${this.currency}.`);
    return unwrap(Money.create(this.cents + other.cents, this.currency));
  }
}

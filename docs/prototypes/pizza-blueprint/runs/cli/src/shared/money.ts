import { NotDescribed } from "./errors.ts";

/** A whole number of cents and a currency code. */
export class Money {
  constructor(
    readonly cents: number,
    readonly currency: string,
  ) {
    if (!Number.isSafeInteger(cents)) throw new Error(`Not a whole number of cents: ${cents}`);
    Object.freeze(this);
  }

  plus(other: Money): Money {
    // GAP: Q3 - nobody said what a total across two currencies is.
    if (other.currency !== this.currency) {
      throw new NotDescribed(`total of ${this.currency} and ${other.currency} (QUESTIONS.md, Q3)`);
    }
    return new Money(this.cents + other.cents, this.currency);
  }

  times(factor: number): Money {
    return new Money(this.cents * factor, this.currency);
  }
}

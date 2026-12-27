/** An amount of money: a whole number of cents and a currency code. */
export class Money {
  readonly cents: number;
  readonly currency: string;

  constructor(cents: number, currency: string) {
    if (!Number.isSafeInteger(cents)) throw new TypeError("Cents must be a whole number.");
    if (!Money.isCurrencyCode(currency)) throw new TypeError("A currency code has three capital letters.");
    this.cents = cents;
    this.currency = currency;
    Object.freeze(this);
  }

  static isCurrencyCode(text: string): boolean {
    return /^[A-Z]{3}$/.test(text);
  }

  times(factor: number): Money {
    return new Money(this.cents * factor, this.currency);
  }

  /** Callers check the currencies first; there is no exchange rate anywhere in the Blueprint. */
  plus(other: Money): Money {
    if (other.currency !== this.currency) throw new TypeError("Can't add different currencies.");
    return new Money(this.cents + other.cents, this.currency);
  }
}

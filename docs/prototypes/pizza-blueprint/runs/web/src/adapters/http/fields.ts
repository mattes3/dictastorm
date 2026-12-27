import { ok, type Result } from "../../shared/domain/result.ts";
import { Money } from "../../shared/domain/money.ts";

export interface InvalidData {
  readonly kind: "invalid data";
  readonly problems: readonly string[];
}

/**
 * Reads the fields of a JSON object and collects everything that is wrong with them.
 * After a problem the readers return a stand-in; `result` never lets one of those out.
 */
export class Fields {
  private constructor(
    private readonly source: Readonly<Record<string, unknown>>,
    private readonly path: string,
    private readonly problems: string[],
    /** True if there was no object at all. That is reported once, not again for each field. */
    private readonly missing: boolean,
  ) {}

  static of(json: unknown): Fields {
    return Fields.within(json, "the body", "", []);
  }

  private static within(json: unknown, what: string, path: string, problems: string[]): Fields {
    if (typeof json === "object" && json !== null && !Array.isArray(json)) {
      return new Fields(json as Record<string, unknown>, path, problems, false);
    }
    problems.push(`${what} must be a JSON object`);
    return new Fields({}, path, problems, true);
  }

  has(name: string): boolean {
    return Object.hasOwn(this.source, name);
  }

  problem(name: string, text: string): void {
    if (!this.missing) this.problems.push(`${this.path}${name} ${text}`);
  }

  text(name: string): string {
    const value = this.source[name];
    if (typeof value === "string" && value.trim() !== "") return value;
    this.problem(name, "must be a text that isn't empty");
    return "";
  }

  wholeNumber(name: string): number {
    const value = this.source[name];
    if (typeof value === "number" && Number.isSafeInteger(value)) return value;
    this.problem(name, "must be a whole number");
    return Number.NaN;
  }

  choice<T extends string>(name: string, values: readonly [T, ...T[]]): T {
    const found = values.find((value) => value === this.source[name]);
    if (found !== undefined) return found;
    this.problem(name, `must be one of: ${values.join(", ")}`);
    return values[0];
  }

  group(name: string): Fields {
    if (this.missing) return this;
    const path = `${this.path}${name}`;
    return Fields.within(this.source[name], path, `${path}.`, this.problems);
  }

  money(name: string): () => Money {
    const group = this.group(name);
    const cents = group.wholeNumber("cents");
    const currency = group.text("currency");
    if (currency !== "" && !Money.isCurrencyCode(currency)) {
      group.problem("currency", "must be a code of three capital letters");
    }
    return () => new Money(cents, currency);
  }

  /** `build` runs only if there was no problem. */
  result<T>(build: () => T): Result<T, InvalidData> {
    if (this.problems.length === 0) return ok(build());
    return { ok: false, rejection: { kind: "invalid data", problems: this.problems } };
  }
}

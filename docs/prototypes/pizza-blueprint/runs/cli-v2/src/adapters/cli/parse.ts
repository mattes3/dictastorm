import { immutable } from "../../shared/immutable";
import { Money } from "../../shared/money";
import { fail, invalidData, ok, type InvalidData, type Result } from "../../shared/result";

/** Turns unknown JSON into a typed value. The path names the field in the message. */
export type Parser<T> = (value: unknown, path: string) => Result<T, InvalidData>;

type Shape = Readonly<Record<string, Parser<unknown>>>;
type Parsed<S extends Shape> = { readonly [Key in keyof S]: S[Key] extends Parser<infer T> ? T : never };

export const text: Parser<string> = (value, path) =>
  typeof value === "string" ? ok(value) : fail(invalidData(`${path} must be a text`));

export const wholeNumber: Parser<number> = (value, path) =>
  typeof value === "number" && Number.isSafeInteger(value)
    ? ok(value)
    : fail(invalidData(`${path} must be a whole number`));

export const choice =
  <const T extends string>(values: readonly T[]): Parser<T> =>
  (value, path) => {
    const found = values.find((candidate) => candidate === value);
    return found === undefined ? fail(invalidData(`${path} must be one of ${values.join(", ")}`)) : ok(found);
  };

export const id =
  <T>(type: new (value: string) => T): Parser<T> =>
  (value, path) =>
    typeof value === "string" && value !== "" ? ok(new type(value)) : fail(invalidData(`${path} must be an ID`));

export const object =
  <S extends Shape>(shape: S): Parser<Parsed<S>> =>
  (value, path) => {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      return fail(invalidData(`${path || "input"} must be a JSON object`));
    }
    const parsed: Record<string, unknown> = {};
    for (const [name, parser] of Object.entries(shape)) {
      const field = parser((value as Record<string, unknown>)[name], path ? `${path}.${name}` : name);
      if (!field.ok) return field;
      parsed[name] = field.value;
    }
    return ok(immutable(parsed) as Parsed<S>);
  };

const moneyFields = object({ cents: wholeNumber, currency: text });

export const money: Parser<Money> = (value, path) => {
  const fields = moneyFields(value, path);
  if (!fields.ok) return fields;
  const amount = Money.create(fields.value.cents, fields.value.currency);
  return amount.ok ? amount : fail(invalidData(`${path}: ${amount.failure.message}`));
};

export function parseJson<T>(input: string, parser: Parser<T>): Result<T, InvalidData> {
  let value: unknown;
  try {
    value = JSON.parse(input);
  } catch {
    return fail(invalidData("stdin must be JSON"));
  }
  return parser(value, "");
}

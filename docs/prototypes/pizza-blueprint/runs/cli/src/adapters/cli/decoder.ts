import { fail, ok, type Result } from "../../shared/result.ts";

export interface InvalidData {
  readonly kind: "invalid data";
  readonly problems: readonly string[];
}

export const invalid = (...problems: string[]): Result<never, InvalidData> => fail({ kind: "invalid data", problems });

/** Turns unknown JSON into a T. The path says where the value stands, for the error message. */
export type Decoder<T> = (value: unknown, path: string) => Result<T, InvalidData>;

const check =
  <T>(expected: string, fits: (value: unknown) => value is T): Decoder<T> =>
  (value, path) => {
    if (value === undefined) return invalid(`${path} is missing`);
    return fits(value) ? ok(value) : invalid(`${path} must be ${expected}`);
  };

export const text = check("a text that isn't empty", (v): v is string => typeof v === "string" && v.trim() !== "");

export const wholeNumber = check("a whole number", (v): v is number => Number.isSafeInteger(v));

export const choice = <const T extends string>(values: readonly T[]): Decoder<T> =>
  check(`one of ${values.join(", ")}`, (v): v is T => values.some((value) => value === v));

export const map =
  <A, B>(decoder: Decoder<A>, change: (value: A) => B): Decoder<B> =>
  (value, path) => {
    const result = decoder(value, path);
    return result.ok ? ok(change(result.value)) : result;
  };

export const where =
  <T>(decoder: Decoder<T>, holds: (value: T) => boolean, expected: string): Decoder<T> =>
  (value, path) => {
    const result = decoder(value, path);
    return result.ok && !holds(result.value) ? invalid(`${path} must be ${expected}`) : result;
  };

/** Collects the problems of all fields. */
export const object =
  <T extends object>(fields: { readonly [K in keyof T]-?: Decoder<T[K]> }): Decoder<T> =>
  (value, path) => {
    if (value === undefined) return invalid(`${path} is missing`);
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      return invalid(`${path || "The input"} must be a JSON object`);
    }
    const decoded: Partial<T> = {};
    const problems: string[] = [];
    for (const name in fields) {
      const result = fields[name]((value as Record<string, unknown>)[name], path ? `${path}.${name}` : name);
      if (result.ok) decoded[name] = result.value;
      else problems.push(...result.error.problems);
    }
    return problems.length > 0 ? invalid(...problems) : ok(Object.freeze(decoded as T));
  };

export function decodeJson<T>(json: string, decoder: Decoder<T>): Result<T, InvalidData> {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    return invalid("The input is not JSON");
  }
  return decoder(value, "");
}

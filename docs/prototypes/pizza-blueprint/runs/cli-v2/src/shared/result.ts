export type Result<T, F> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly failure: F };

/** A broken Business Rule. The name is undefined only where the Blueprint doesn't name the Rejection. */
export type Rejection<Name extends string | undefined = string | undefined> = {
  readonly kind: "rejection";
  readonly name: Name;
  readonly rule: string;
};

export type NotFound = { readonly kind: "not found"; readonly what: string };

export type InvalidData = { readonly kind: "invalid data"; readonly message: string };

export type Failure = Rejection | NotFound | InvalidData;

export const ok = <T>(value: T): Result<T, never> => ({ ok: true, value });

export const fail = <F>(failure: F): Result<never, F> => ({ ok: false, failure });

export const rejection = <const Name extends string | undefined>(name: Name, rule: string): Rejection<Name> => ({
  kind: "rejection",
  name,
  rule,
});

export const notFound = (what: string): NotFound => ({ kind: "not found", what });

export const invalidData = (message: string): InvalidData => ({ kind: "invalid data", message });

/** For values that were checked before. A failure here is a technical error, so it throws. */
export function unwrap<T>(result: Result<T, Failure>): T {
  if (!result.ok) throw new Error(`Unexpected failure: ${JSON.stringify(result.failure)}`);
  return result.value;
}

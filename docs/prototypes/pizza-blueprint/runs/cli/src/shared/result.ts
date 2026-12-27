export type Result<T, E> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: E };

export const ok = <T>(value: T): Result<T, never> => ({ ok: true, value });
export const fail = <E>(error: E): Result<never, E> => ({ ok: false, error });

/** A business "no" that the Blueprint gives a name. */
export interface Rejection<Name extends string = string> {
  readonly kind: "rejection";
  readonly name: Name;
}

export const rejection = <Name extends string>(name: Name): Rejection<Name> => ({ kind: "rejection", name });

/** An ID was given for which there is nothing. */
export interface NotFound {
  readonly kind: "not found";
  readonly what: string;
  readonly id: string;
}

export const notFound = (what: string, id: { readonly value: string }): NotFound => ({
  kind: "not found",
  what,
  id: id.value,
});

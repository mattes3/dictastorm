export type Result<T, R> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly rejection: R };

/** "rejection" is one the Blueprint names; "not found" is an ID that leads nowhere. */
export interface Rejection {
  readonly kind: "rejection" | "not found";
  readonly name: string;
}

export function ok<T>(value: T): Result<T, never> {
  return { ok: true, value };
}

export interface Rejected {
  readonly ok: false;
  readonly rejection: Rejection;
}

export function rejected(name: string): Rejected {
  return { ok: false, rejection: { kind: "rejection", name } };
}

export function notFound(what: string): Rejected {
  return { ok: false, rejection: { kind: "not found", name: what } };
}

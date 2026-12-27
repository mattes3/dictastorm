export type Rejection =
  /** Input that cannot be parsed, or that would break an Invariant of a Value Object. */
  | { readonly kind: "invalid data"; readonly detail: string }
  | { readonly kind: "not found"; readonly what: string }
  /** A broken Business Rule, with the name the Blueprint gives it. */
  | { readonly kind: "rejection"; readonly name: string }
  /** A broken Business Rule whose Rejection the Blueprint does not name (see QUESTIONS.md). */
  | { readonly kind: "unnamed rejection"; readonly elementId: string; readonly rule: string };

export type Result<T, R = Rejection> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly rejection: R };

export const ok = <T>(value: T): Result<T, never> => ({ ok: true, value });
export const reject = (rejection: Rejection): Result<never> => ({ ok: false, rejection });

export const invalidData = (detail: string) => reject({ kind: "invalid data", detail });
export const notFound = (what: string) => reject({ kind: "not found", what });
export const rejected = (name: string) => reject({ kind: "rejection", name });

/** For values that were already valid once: a Rejection here is a technical error. */
export function unwrap<T>(result: Result<T>): T {
  if (result.ok) return result.value;
  throw new Error(`Unexpected rejection: ${JSON.stringify(result.rejection)}`);
}

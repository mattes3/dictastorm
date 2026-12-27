/** Freezes an object and everything in it. */
export function immutable<T>(value: T): T {
  if (typeof value === "object" && value !== null) {
    for (const part of Object.values(value)) immutable(part);
    Object.freeze(value);
  }
  return value;
}

/** Freezes an object and everything it contains. */
export function immutable<const T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const part of Object.values(value)) immutable(part);
  }
  return value;
}

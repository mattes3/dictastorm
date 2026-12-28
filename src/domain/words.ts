// Words that several modules need in the same way: when two names are the same, and what the kinds of Elements are called.

import type { ElementKind } from "./model";

/** Names are the same whatever their case. */
export const sameWord = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

export const capitalized = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** "Domain Event". */
export const kindName = (kind: ElementKind): string => kind.split("_").map(capitalized).join(" ");

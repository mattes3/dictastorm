// Words that several modules need in the same way: when two names are the same, and what the kinds of Elements are called.

import type { ElementKind } from "./model";

/** Names are the same whatever their case. */
export const sameWord = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/**
 * Whether the Admin typed this name to confirm that something may be erased. Case and extra spaces don't
 * count, because a phone changes those by itself.
 */
export function isTyped(typed: string, name: string): boolean {
    const plain = (text: string) => text.trim().replace(/\s+/g, " ");
    return sameWord(plain(typed), plain(name));
}

export const capitalized = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** "Domain Event". */
export const kindName = (kind: ElementKind): string => kind.split("_").map(capitalized).join(" ");

/** "ID", "ID and key", or "ID, key and secret". */
export const enumerated = (names: string[]): string =>
    names.length < 2 ? names.join() : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;

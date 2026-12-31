// Words that several modules need in the same way: when two names are the same, and what the kinds of Elements are called.

import type { Result } from "ts-results-es";
import type { ElementKind } from "./model";

/** Names are the same whatever their case. */
export const sameWord = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/**
 * The rules for a new name, given those for the name of something new in a list. Only the names of the others are taken,
 * so something may keep its name, or change only its case.
 */
export const renaming =
    <T extends { number: number }, E>(nameOf: (raw: string, others: T[]) => Result<string, E>) =>
    ({ number }: T, raw: string, all: readonly T[]): Result<string, E> =>
        nameOf(
            raw,
            all.filter((x) => x.number !== number),
        );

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

/** "On Order Placed": what a Policy or a Projection does when this Domain Event happens. */
export const reactionName = (event: { label: string }): string => `On ${event.label}`;

/** "ID", "ID and key", or "ID, key and secret". */
export const enumerated = (names: string[]): string =>
    names.length < 2 ? names.join() : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;

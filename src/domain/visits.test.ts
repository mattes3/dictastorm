import { describe, expect, test } from "bun:test";
import { None, Some } from "ts-results-es";
import { isVisitEntry, wayBack } from "./visits";

const ROOM = "shopshopshopshopshop01";
const SECRET = "readreadreadreadread01";

describe("the way back into a visited Room", () => {
    const entered = { room: ROOM, hasEntered: true, readOnlySecret: None };
    const enteredAndRead = { room: ROOM, hasEntered: true, readOnlySecret: Some(SECRET) };
    const onlyRead = { room: ROOM, hasEntered: false, readOnlySecret: Some(SECRET) };
    const readByOldLink = { room: ROOM, hasEntered: false, readOnlySecret: None };

    test("is the Room's own link for whoever entered it and still may, even if they read it too", () => {
        for (const visit of [entered, enteredAndRead]) {
            expect(wayBack(visit, true)).toEqual({ kind: "room", room: ROOM });
        }
    });

    test("is the read-only link for whoever may not enter any more, but read the Room by it", () => {
        expect(wayBack(enteredAndRead, false)).toEqual({ kind: "readOnlyLink", secret: SECRET });
    });

    test("is an invite for whoever entered the Room, may not any more, and has no read-only link that works", () => {
        expect(wayBack(entered, false)).toEqual({ kind: "needsInvite" });
    });

    test("never has the Room's ID for whoever only read it, not even while they may enter", () => {
        for (const mayEnter of [true, false]) {
            expect(wayBack(onlyRead, mayEnter)).toEqual({ kind: "readOnlyLink", secret: SECRET });
            expect(wayBack(readByOldLink, mayEnter)).toEqual({ kind: "readOnlyLinkGone" });
        }
    });
});

test("only a UUID can be the entry of a visited Room", () => {
    const entry = "0f8fad5b-d9cb-469f-a165-70867728950e";
    expect(isVisitEntry(entry)).toBe(true);
    for (const wrong of ["", "\0", ROOM, `${entry}0`, ` ${entry}`, `${entry}\n`, entry.replaceAll("-", "")]) {
        expect([wrong, isVisitEntry(wrong)]).toEqual([wrong, false]);
    }
});

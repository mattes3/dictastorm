import { describe, expect, test } from "bun:test";
import { Some } from "ts-results-es";
import { admitted, isLinkSecret, mayRemoveInvited } from "./invitations";
import { newRoom } from "./room";

const { room: OPEN } = newRoom("AbCdEfGhIjKlMnOpQr-_09", "Pizza Shop");
const RESTRICTED = { ...OPEN, restricted: true };
const BEN = { number: 2, login: "ben", name: Some("Ben"), at: new Date(0) };

describe("who may enter a Room", () => {
    test("is everybody while it is open, and only who is invited while it is restricted", () => {
        const mayEnter = [OPEN, RESTRICTED].map((room) => [true, false].map((i) => admitted(room, i).isOk()));
        expect(mayEnter).toEqual([
            [true, true],
            [true, false],
        ]);
    });
});

describe("removing an invited Modeler", () => {
    test("needs a restricted Room and somebody else", () => {
        expect(mayRemoveInvited(RESTRICTED, "ann", BEN).isOk()).toBe(true);
        expect(mayRemoveInvited(RESTRICTED, "ben", BEN).unwrapErr().reason).toBe("yourself");
        expect(mayRemoveInvited(OPEN, "ann", BEN).unwrapErr().reason).toBe("roomIsOpen");
    });
});

test("the secret of an invite link or a read-only link has 22 base64url characters", () => {
    expect(["AbCdEfGhIjKlMnOpQr-_09", "", "short", "AbCdEfGhIjKlMnOpQr-_0\0"].map(isLinkSecret)).toEqual([
        true,
        false,
        false,
        false,
    ]);
});

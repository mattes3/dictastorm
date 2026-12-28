import { describe, expect, test } from "bun:test";
import { SQL } from "bun";
import { forLog } from "./for-log";

const ROOM = "AbCdEfGhIjKlMnOpQr-_09";

/** What the server log would show. */
const shown = (value: unknown) => Bun.inspect(value);

/** As Postgres refuses a row: it quotes the row in the detail. */
const refusedRow = () =>
    Object.assign(
        new SQL.PostgresError("duplicate key value violates unique constraint", {
            code: "ERR_POSTGRES_SERVER_ERROR",
            errno: "23505",
            detail: `Key (room)=(${ROOM}) already exists.`,
            hint: undefined,
            severity: "ERROR",
            constraint: "models_pkey",
        } as never),
        { where: `JSON data, line 1: {"room": "${ROOM}"` },
    );

describe("an error for the server log", () => {
    test("says what Postgres refused, without the row that it quotes", () => {
        const logged = shown(forLog(refusedRow()));
        expect(logged).toContain("duplicate key value violates unique constraint");
        expect(logged).toContain("models_pkey");
        expect(logged).not.toContain(ROOM);
    });

    test("leaves the row out also where the error is the cause of another, or was copied by pg-boss", () => {
        const wrapped = shown(forLog(new Error("sending the job failed", { cause: refusedRow() })));
        expect(wrapped).toContain("sending the job failed");
        expect(wrapped).toContain("models_pkey");
        expect(wrapped).not.toContain(ROOM);
        const { message } = refusedRow();
        expect(shown(forLog({ ...refusedRow(), message, queue: "process-model" }))).not.toContain(ROOM);
    });

    test("is any other error as it was thrown", () => {
        const error = new Error("PlantUML is down");
        expect(forLog(error)).toBe(error);
        expect(forLog("a text")).toBe("a text");
        expect(forLog(null)).toBeNull();
    });
});

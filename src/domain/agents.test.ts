import { describe, expect, test } from "bun:test";
import { Ok } from "ts-results-es";
import { AGENT_NAME_MAX, agentName } from "./agents";

const refused = (raw: string, names: string[] = []) => {
    const result = agentName(
        raw,
        names.map((name) => ({ name })),
    );
    return result.isErr() ? result.error.reason : null;
};

describe("the name of an agent", () => {
    test("is kept trimmed", () => {
        expect(agentName("  Anna's laptop ", [])).toEqual(Ok("Anna's laptop"));
    });

    test("has 1 to 40 characters", () => {
        expect(refused("  ")).toBe("empty");
        expect(refused("x")).toBeNull();
        expect(refused("x".repeat(AGENT_NAME_MAX))).toBeNull();
        expect(refused("x".repeat(AGENT_NAME_MAX + 1))).toBe("tooLong");
        expect(AGENT_NAME_MAX).toBe(40);
    });

    test("is unique among the Room's agents, ignoring case", () => {
        expect(refused("anna's LAPTOP", ["Ben's Claude", "Anna's laptop"])).toBe("taken");
        expect(refused("Anna's desktop", ["Anna's laptop"])).toBeNull();
    });
});

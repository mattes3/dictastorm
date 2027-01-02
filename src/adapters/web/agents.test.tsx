import { expect, test } from "bun:test";
import { AllowAgentPage } from "./agents";

test.each([
    ["http://localhost:49152/callback", "this computer"],
    ["http://127.0.0.1:33418/", "this computer"],
    ["http://[::1]:49152/callback", "this computer"],
    ["github-app://oauth/callback", "an app on this computer (github-app://)"],
    ["https://vscode.dev/redirect", "vscode.dev"],
    ["https://localhost.evil.example/callback", "localhost.evil.example"],
])("the page that asks the Modeler says that %s goes to %s", (goesTo, place) => {
    const page = AllowAgentPage({
        agent: "Anna's laptop",
        room: "Pizza Shop",
        isConnected: false,
        request: "x",
        vouchedFor: "agent.example",
        goesTo: new URL(goesTo),
    });
    expect(String(page).replace(/\s+/g, " ")).toContain(`the connection goes to <strong>${place}</strong>`);
});

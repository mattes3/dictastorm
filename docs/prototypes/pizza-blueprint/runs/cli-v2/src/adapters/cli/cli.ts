import type { Application } from "../../application";
import type { Failure } from "../../shared/result";
import {
  addPizzaToShoppingCart,
  orderStatus,
  pizzaBaked,
  placeOrder,
  putPizzaOnMenu,
  shoppingCart,
  type Answer,
} from "./stdin-adapters";
import { showMenu } from "./stdout-adapters";

export type Output = { readonly exitCode: 0 | 1 | 2 | 3; readonly stdout: string; readonly stderr: string };

type Call = (app: Application, readStdin: () => Promise<string>) => Promise<Answer>;

const withStdin =
  (adapter: (app: Application, input: string) => Answer): Call =>
  async (app, readStdin) =>
    adapter(app, await readStdin());

const calls = new Map<string, Call>([
  ["put-pizza-on-menu", withStdin(putPizzaOnMenu)],
  ["add-pizza-to-shopping-cart", withStdin(addPizzaToShoppingCart)],
  ["place-order", withStdin(placeOrder)],
  ["pizza-baked", withStdin(pizzaBaked)],
  ["menu", async (app) => showMenu(app)],
  ["shopping-cart", withStdin(shoppingCart)],
  ["order-status", withStdin(orderStatus)],
]);

/** Runs one call. The Application is only opened if the call exists. */
export async function runCli(
  args: readonly string[],
  open: () => Application,
  readStdin: () => Promise<string>,
): Promise<Output> {
  const call = args.length === 1 ? calls.get(args[0] ?? "") : undefined;
  if (!call) {
    const usage = `usage: bun run src/main.ts <command>\ncommands: ${[...calls.keys()].join(", ")}`;
    return { exitCode: 2, stdout: "", stderr: `invalid data: unknown command\n${usage}\n` };
  }
  try {
    const answer = await call(open(), readStdin);
    if (!answer.ok) return failed(answer.failure);
    return { exitCode: 0, stdout: answer.value ? `${JSON.stringify(answer.value)}\n` : "", stderr: "" };
  } catch (error) {
    return { exitCode: 3, stdout: "", stderr: `technical error: ${error instanceof Error ? error.message : error}\n` };
  }
}

function failed(failure: Failure): Output {
  switch (failure.kind) {
    case "invalid data":
      return { exitCode: 2, stdout: "", stderr: `invalid data: ${failure.message}\n` };
    case "not found":
      return { exitCode: 1, stdout: "", stderr: `not found: ${failure.what}\n` };
    case "rejection":
      return {
        exitCode: 1,
        stdout: "",
        stderr: `rejection: ${failure.name ?? "(not named)"} - ${failure.rule}\n`,
      };
  }
}

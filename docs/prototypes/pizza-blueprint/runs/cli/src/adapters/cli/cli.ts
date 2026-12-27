import type { Application } from "../../application.ts";
import { fail, notFound, type NotFound, ok, type Rejection, type Result } from "../../shared/result.ts";
import type { OrderId } from "../../modules/order/domain/order.ts";
import type { ShoppingCartId } from "../../modules/shopping-cart/domain/shopping-cart.ts";
import { type Decoder, decodeJson, type InvalidData } from "./decoder.ts";
import * as inputs from "./inputs.ts";

type Failure = Rejection | NotFound | InvalidData;

/** An answer of void means that nothing is written to stdout. */
type Answer = Result<object | void, Failure>;
type Call = (app: Application, readStdin: () => Promise<string>) => Promise<Answer>;

const reading =
  <T>(decoder: Decoder<T>, handle: (app: Application, input: T) => Answer | Promise<Answer>): Call =>
  async (app, readStdin) => {
    const input = decodeJson(await readStdin(), decoder);
    return input.ok ? handle(app, input.value) : input;
  };

function shoppingCart(app: Application, id: ShoppingCartId): Answer {
  const cart = app.shoppingCarts.find(id);
  return cart ? ok(cart) : fail(notFound("Shopping Cart", id));
}

function orderStatus(app: Application, id: OrderId): Answer {
  const record = app.orderStatuses.find(id);
  return record ? ok(record.readModel) : fail(notFound("Order", id));
}

const calls: Readonly<Record<string, Call>> = {
  "put-pizza-on-menu": reading(inputs.putPizzaOnMenu, (app, command) => app.menuService.putPizzaOnMenu(command)),

  "add-pizza-to-shopping-cart": reading(inputs.addPizzaToShoppingCart, async (app, command) => {
    const result = await app.shoppingCartService.addPizzaToShoppingCart(command);
    return result.ok ? shoppingCart(app, command.shoppingCartId) : result;
  }),

  "place-order": reading(inputs.placeOrder, async (app, command) => {
    const result = await app.orderService.placeOrder(command);
    return result.ok ? orderStatus(app, result.value) : result;
  }),

  "show-menu": async (app) => ok(app.menu.get()),
  "show-shopping-cart": reading(inputs.shoppingCartLookup, (app, input) => shoppingCart(app, input.shoppingCartId)),
  "show-order-status": reading(inputs.orderStatusLookup, (app, input) => orderStatus(app, input.orderId)),

  /** Inbound Event Adapter: the Kitchen reports m7/e3. */
  "pizza-baked": reading(inputs.pizzaBaked, (app, event) => app.orderStatusProjector.pizzaBaked(event)),
};

export interface Output {
  readonly exitCode: 0 | 1 | 2 | 3;
  readonly stdout: string;
  readonly stderr: string;
}

const line = (value: object) => `${JSON.stringify(value)}\n`;

function failed(failure: Failure): Output {
  const { kind, ...details } = failure;
  return { exitCode: kind === "invalid data" ? 2 : 1, stdout: "", stderr: line({ error: kind, ...details }) };
}

export async function runCli(
  args: readonly string[],
  readStdin: () => Promise<string>,
  openApplication: () => Application,
): Promise<Output> {
  const [name = "", ...rest] = args;
  const call = Object.hasOwn(calls, name) ? calls[name] : undefined;
  if (!call || rest.length > 0) {
    return failed({
      kind: "invalid data",
      problems: [`Give one of these commands: ${Object.keys(calls).join(", ")}`],
    });
  }

  let app: Application | undefined;
  try {
    app = openApplication();
    const answer = await call(app, readStdin);
    if (!answer.ok) return failed(answer.error);
    return { exitCode: 0, stdout: typeof answer.value === "object" ? line(answer.value) : "", stderr: "" };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { exitCode: 3, stdout: "", stderr: line({ error: "technical error", message }) };
  } finally {
    app?.close();
  }
}

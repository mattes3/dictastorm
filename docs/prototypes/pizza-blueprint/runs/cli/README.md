# Pizza

Built from `pizza.blueprint.json` by the rules in `mapping-rules.md`. Open questions are in `QUESTIONS.md`.

    bun install
    bun run src/main.ts <command>

| Command | JSON on stdin | JSON on stdout |
| --- | --- | --- |
| `put-pizza-on-menu` | `{"name", "price": {"cents", "currency"}, "size"}` | nothing |
| `add-pizza-to-shopping-cart` | `{"shoppingCartId", "pizzaId", "quantity"}` | the Shopping Cart |
| `place-order` | `{"shoppingCartId", "deliveryAddress": {"street", "postalCode", "city"}}` | the Order Status |
| `show-menu` | not read | the Menu |
| `show-shopping-cart` | `{"shoppingCartId"}` | the Shopping Cart |
| `show-order-status` | `{"orderId"}` | the Order Status |
| `pizza-baked` (from the Kitchen) | `{"orderId", "pizzaId"}` | nothing |

`size` is `small`, `medium` or `large`. The Customer picks the `shoppingCartId`; the first pizza creates the cart.

Errors go to stderr as JSON. Exit codes: 1 for a Rejection or something not found, 2 for invalid data, 3 for a technical error or a case the Blueprint leaves open.

The program works in the current folder: the database is `data/pizza.sqlite`, and messages go to `outbox/kitchen.jsonl` and `outbox/delivery.jsonl`.

Checks: `bunx tsc --noEmit` and `bun test`.

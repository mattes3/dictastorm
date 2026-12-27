# Pizza

A CLI built from `pizza.blueprint.json` with `mapping-rules.md`. Open questions are in `QUESTIONS.md`.

```sh
bun install
echo '{"name":"Margherita","price":{"cents":800,"currency":"EUR"},"size":"small"}' | bun run src/main.ts put-pizza-on-menu
bun run src/main.ts menu
```

| Command | stdin | stdout |
| --- | --- | --- |
| `put-pizza-on-menu` | `{name, price: {cents, currency}, size}`, size is `small`, `medium` or `large` | nothing |
| `menu` | not read | Menu |
| `add-pizza-to-shopping-cart` | `{shoppingCartId, pizzaId, quantity, specialWishes?}` | Shopping Cart |
| `shopping-cart` | `{shoppingCartId}` | Shopping Cart |
| `place-order` | `{shoppingCartId, deliveryAddress: {street, postalCode, city}}` | Order Status with the new order ID |
| `order-status` | `{orderId}` | Order Status |
| `pizza-baked` (from the Kitchen) | `{orderId, pizzaId}` | nothing |

Errors go to stderr. The exit code is 1 for "not found" and Rejections, 2 for invalid data, and 3 for technical errors.

Data is in `pizza.sqlite`. Messages to the Kitchen and to Delivery are in `outbox/kitchen.jsonl` and `outbox/delivery.jsonl`. Both are in the current directory, or in the existing directory that `PIZZA_HOME` names.

Checks: `bunx tsc --noEmit` and `bun test`.

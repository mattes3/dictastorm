# Pizza

Built from `pizza.blueprint.json` following `mapping-rules.md`. Open points are in `QUESTIONS.md`.

```sh
bun install
bun run src/main.ts    # PORT=3000 DATABASE=data/pizza.sqlite OUTBOX=outbox
bunx tsc --noEmit
bun test
```

| Request | Body | Answer |
| --- | --- | --- |
| `POST /menu/pizzas` | `{"name", "price": {"cents": 850, "currency": "EUR"}, "size": "small" \| "medium" \| "large"}` | 204 |
| `GET /menu` | | Menu |
| `POST /shopping-carts/pizzas` | `{"shoppingCartId", "pizzaId", "quantity"}` | Shopping Cart |
| `GET /shopping-carts/:id` | | Shopping Cart |
| `POST /orders` | `{"shoppingCartId", "deliveryAddress": {"street", "postalCode", "city"}}` | Order Status |
| `GET /orders/:id/status` | | Order Status |
| `POST /events/pizza-baked` (Kitchen) | `{"orderId", "pizzaId"}` | 204 |

The client chooses the `shoppingCartId`, for example a UUID. The first pizza creates the Shopping Cart.

Errors: 400 invalid data, 404 not found, 409 with the name of the Rejection (`{"error": "Cart Full"}`), 500 technical error.

Messages: Bake Pizza goes to `outbox/kitchen.jsonl`, Order Placed to `outbox/delivery.jsonl`.

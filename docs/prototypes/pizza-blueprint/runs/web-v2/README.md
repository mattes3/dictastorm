# Pizza

Built from `pizza.blueprint.json` with `mapping-rules.md`. What the Blueprint leaves open is in `QUESTIONS.md`.

```sh
bun install
bun run start        # PORT=3000, DATABASE_FILE=data/pizza.sqlite, OUTBOX_DIR=outbox
bunx tsc --noEmit
bun test
```

| Request | Body | Answer |
| --- | --- | --- |
| `POST /menu/pizzas` | `{"name", "price": {"cents", "currency"}, "size": "small" \| "medium" \| "large"}` | 204 |
| `GET /menu` | | Menu |
| `POST /shopping-carts/:shoppingCartId/pizzas` | `{"pizzaId", "quantity", "specialWishes"?}` | Shopping Cart |
| `GET /shopping-carts/:shoppingCartId` | | Shopping Cart |
| `POST /orders` | `{"shoppingCartId", "deliveryAddress": {"street", "postalCode", "city"}}` | 201, Order Status |
| `GET /orders/:orderId/status` | | Order Status |
| `POST /events/pizza-baked` (from the Kitchen) | `{"orderId", "pizzaId"}` | 204 |

Errors: 400 invalid data, 404 not found, 409 with the name of the Rejection, 500 without details.

Bake Pizza goes to `outbox/kitchen.jsonl`, Order Placed to `outbox/delivery.jsonl`.

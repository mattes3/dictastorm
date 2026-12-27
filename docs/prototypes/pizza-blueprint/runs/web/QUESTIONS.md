# Questions

The IDs are those in `pizza.blueprint.json`. Each open question is marked in the code with `// GAP:` and its ID.

## Marked open in the Blueprint

### m7/h1 (Hot Spot): May a Customer still add pizzas to a Shopping Cart that was already ordered?

- **Until it is answered:** there is no check, so it is possible. Nothing in the Blueprint records that a Shopping Cart was ordered. This is not meant as an answer.
- **Belongs to it:** does Place Order empty or remove the Shopping Cart? Today it stays as it is, so ordering it twice gives two Orders.
- **Where:** `src/modules/shopping-cart/application/shopping-cart-service.ts`

### m7/c1 (gap): What type do the special wishes have?

- **Until it is answered:** a request with `specialWishes` gets a 400, so that no wish is lost silently. Requests without it work.
- **Belongs to it:** where do the wishes go? Line Item, Pizza Added, Order Line, Order Placed and Bake Pizza have no field for them, so the Kitchen would never see them. And do two pizzas with different wishes share a Line Item?
- **Where:** `shopping-cart-service.ts` (the Command) and `src/adapters/http/parse.ts`

## Found while building

### m4/k1/aggregate/put-pizza-on-menu: What happens if the name and size are already on the Menu?

- The rule forbids a second one, but the operation has no Rejection. Is one missing (which name?), or does the new price replace the old one?
- **Until it is answered:** it throws `NotDescribed`. The Pizza Baker gets a 500 and nothing is stored.
- **Where:** `src/modules/menu/domain/menu.ts`

### m7/r2: What is the total if the prices have different currencies?

- May the Menu have more than one currency at all?
- **Until it is answered:** adding a pizza in a second currency throws `NotDescribed`. The Customer gets a 500 and nothing is stored.
- **Where:** `src/modules/shopping-cart/application/shopping-cart-read-model.ts`

## Please confirm: "steps not described", written because only one body made sense

These are marked `// NOT DESCRIBED:` in the code.

| ID | What the code does |
| --- | --- |
| m4/c1/operation | The first pizza creates the one Menu. |
| m4/k1/aggregate/put-pizza-on-menu | Adds a Pizza with a new ID. |
| m7/c1/operation | The first pizza creates the Shopping Cart, under the ID that the client sends. A pizza that isn't on the Menu is a 404. |
| m7/r2, projection of m7/e1 | The lines follow the aggregate. The price comes from the Menu, because Pizza Added has none. If prices can change one day: does the old or the new one count? |
| m7/k1/line-item, Increase Quantity | Adds the number, which must be at least 1. |
| m7/c2/operation, m7/k2/aggregate/place-order | The lines come from the Shopping Cart. An unknown Shopping Cart is a 404. |

## Please confirm: how the text was read

- **m7/e3:** one Pizza Baked covers one line of the Order, whatever its quantity, because it results from one Bake Pizza. If the Kitchen sends one for each single pizza, an Order would show as baked too early.
- **m4/c1:** no rule limits the price, so zero and negative prices are accepted. Is that intended?
- **Actors:** the Blueprint says nothing about logging in. Anyone who reaches the server can change the Menu, read a Shopping Cart whose ID they know, and report a pizza as baked.
- **After the transaction:** if writing to `outbox/` fails, the Order stays placed, the error and the event are logged, and nothing is sent again.

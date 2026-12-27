# Questions

What the Blueprint leaves open. The IDs are the Elements the questions stand at. The same IDs are in the code at `// GAP:`.

## Marked in the Blueprint

- **m7/c1, special wishes:** What type do the special wishes have, and where do they go? Line Item and Pizza Added have no field for them. Does the same pizza with other wishes get its own Line Item?
  *For now:* any JSON is accepted and nothing is stored. A note on stderr says so.
- **m7/h1 (Hot Spot at m7/c1):** May a Customer still add pizzas to a Shopping Cart that was already ordered? And may the same Shopping Cart be ordered twice?
  *For now:* nothing stops either one, because no step tells the Shopping Cart that it was ordered.
- **m7/k2/aggregate:** What is the name of the Rejection when an Order has no Order Line?
  *For now:* the rule holds, and the Rejection has no name. The CLI can't reach this case, because a Shopping Cart that exists has at least one line.

## Found while building

- **m7/c1, pizza not on the Menu:** What happens when a pizza is added that isn't on the Menu? The operation reads no Read Model and no Rejection is named, but the total needs a price.
  *For now:* technical error (exit code 3), nothing is stored.
- **m7/r2, total:** What is the total when the pizzas have prices in different currencies? Or is there only one currency?
  *For now:* technical error (exit code 3), nothing is stored.
- **m7/k2/aggregate/record-baked-pizza, unknown pizza:** What happens when the Kitchen reports a pizza that isn't in the Order?
  *For now:* technical error (exit code 3), nothing is stored.
- **m7/k2/aggregate/record-baked-pizza, repeated report:** Should Order Baked be handed over again when the Kitchen reports a pizza of a baked Order once more?
  *For now:* yes, because the steps say so literally. The Order Status stays "baked".
- **m7/k1/aggregate:** When should "Pizza Already in Cart" happen? The steps increase the quantity of the existing Line Item, so adding a pizza never leads to this Rejection.
  *For now:* the rule is checked, but no call can break it.
- **m4/c1:** May a price be zero or negative? May a name be empty? The same goes for the texts of the delivery address in **m7/c2**.
  *For now:* all of these are accepted, because no rule forbids them.

## How I read the Blueprint

These places seemed clear enough to build. Please say so if one is wrong.

- **m7/c2:** Place Order with an unknown shopping cart ID is "not found".
- **m7/p2:** Only a Rejection is just logged. If the Kitchen names an unknown Order, the call ends with "not found" and exit code 1.
- **m7/c1:** The caller chooses the shopping cart ID. Any text that isn't empty is an ID.
- **All operations:** The aggregate is also read inside the transaction. Otherwise two calls at the same time could overwrite each other's changes.
- **m7/e2:** Domain Events are published after the transaction. If writing to `outbox/` fails then, the Order is stored, the call ends with exit code 3, and nothing sends the message again.

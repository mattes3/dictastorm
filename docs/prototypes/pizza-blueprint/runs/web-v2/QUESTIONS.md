# Questions

The Blueprint leaves these open. "Until then" says what the code does today. That is not an answer.
Each place in the code is marked with `// GAP:` and the ID.

## Marked as open in the Blueprint

1. **`m7/c1` Add Pizza to Shopping Cart, Hot Spot `m7/h1`:** May a Customer still add pizzas to a Shopping Cart that was already ordered?
   Until then: nothing records that a cart was ordered, so nothing stops the Customer.
2. **`m7/c1` Add Pizza to Shopping Cart:** What type do the special wishes have, and where do they go? Neither the Line Item, nor the Order Line, nor Bake Pizza has a field for them.
   Until then: any JSON value is accepted **and lost**. The Kitchen never sees it.
3. **`m7/k2/aggregate` Order:** What is the Rejection called when an Order has no Order Line?
   Until then: the rule is enforced, and the answer would be 409 with `"name": null`. No request can cause it today, because a cart always has a line.

## Found while building

4. **`m7/c1` Add Pizza to Shopping Cart:** What happens if the pizza is not on the Menu? The operation doesn't read the Menu, and the total needs a price.
   Until then: `NotDescribed`, so 500, and nothing is stored.
5. **`m7/k2/aggregate/record-baked-pizza` Record Baked Pizza:** What happens if the Order has no line for the pizza?
   Until then: `NotDescribed`, so the Kitchen gets 500, and nothing is stored.
6. **`m7/k2/aggregate/record-baked-pizza` Record Baked Pizza:** Pizza Baked has no quantity. Does the Kitchen report once per Order Line or once per pizza? And what should a repeated report do?
   Until then: the first report marks the whole line as baked. A repeated report for a baked Order publishes Order Baked again.
7. **`m7/c2` Place Order:** What becomes of the Shopping Cart? May it be ordered twice?
   Until then: it stays as it is, and each Place Order creates another Order.
8. **`m7/k1/aggregate` Shopping Cart:** When should Pizza Already in Cart occur? The steps of Add Pizza increase the quantity instead, so the rule is never broken.
   Until then: the rule is checked, but nobody ever gets this Rejection.
9. **`m7/r2` Shopping Cart:** May the Menu have prices in different currencies? If so, what is the total?
   Until then: `NotDescribed`, so 500, as soon as a cart would mix currencies.
10. **`m4/c1` Put Pizza on Menu:** May a price be zero or negative?
    Until then: both are accepted.
11. **`m4/k1/aggregate` Menu:** Are "Margherita" and "margherita" the same name?
    Until then: no. Names are compared exactly.
12. **`m4/a1` Pizza Baker, `m7/a1` Customer, `m7/s1` Kitchen:** How does the application know who is calling?
    Until then: it doesn't. Anyone who reaches the server can put pizzas on the Menu, read a cart or an Order by its ID, and report pizzas as baked.

## Readings to confirm

These follow from the Blueprint, but it doesn't say them outright.

- The Customer's side picks the shopping cart ID (`m7/c1`), because the Command has it as an input. Any text that is not blank will do.
- A required text that is blank counts as missing, so it is invalid data.
- Place Order (`m7/c2`) with an unknown Shopping Cart is "not found".
- Pizza Baked (`m7/e3`) for an unknown Order is only logged, because a Policy issued the Command. The Kitchen gets 204.
- If the outbox can't be written after an Order was stored, the failure is logged with the whole Domain Event, and the Customer still gets the Order. Nothing sends the message again.

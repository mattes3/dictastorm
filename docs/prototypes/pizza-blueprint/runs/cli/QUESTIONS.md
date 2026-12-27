# Questions

Places in the code are marked `// GAP:` with the ID.

## From the Blueprint

### m7/c1: What type do the "special wishes" have?

The field of Add Pizza to Shopping Cart is optional and its type is undecided. It is also missing from the Line Item, the Order Line, Pizza Added and Bake Pizza, so the Kitchen wouldn't hear of a wish. Should it?

Until then: without the field everything works. With it the call fails (exit code 3), so that no wish gets lost silently.

### m7/h1: May a Customer still add pizzas to a Shopping Cart that was already ordered?

Until then: the pizza is added, because nothing in the Blueprint records that a cart was ordered, so the program can't tell. This is not a decision. A "no" needs a field on the Shopping Cart, something that sets it, and a Rejection.

## Found while building

### Q1: What happens when a pizza with the same name and size is already on the Menu?

The Invariant of the Menu forbids it, but Put Pizza on Menu has no Rejection. Reject it (under which name?), or replace the price?

Until then: the call fails (exit code 3) and nothing is stored.

### Q2: What happens to the Shopping Cart when its Order is placed?

Place Order names no change to the cart. Is it emptied, removed or closed? May it be ordered twice?

Until then: the cart stays as it is, and ordering it again places a second Order. Goes together with m7/h1.

### Q3: Can the Menu have prices in several currencies?

The total of a Shopping Cart is one amount of money.

Until then: adding a pizza in a second currency to a cart fails (exit code 3) and nothing is stored.

## Please confirm

These bodies were "steps not described". I found only one that fits the rest of the Blueprint. They are marked `// NOT DESCRIBED:`.

- Pizza Added carries no price, so the total of the Shopping Cart takes it from the Read Model Menu when the pizza is added. A pizza that isn't on the Menu is "not found".
- The first pizza creates the Shopping Cart, under the ID that the Customer sends. The first pizza also creates the one Menu.
- Place Order takes its lines from the Read Model Shopping Cart.
- The quantity in Pizza Added is what was added, not the new quantity of the Line Item.
- The Kitchen sends one Pizza Baked for each Bake Pizza, whatever the quantity. The Order is baked when one has come for each line.

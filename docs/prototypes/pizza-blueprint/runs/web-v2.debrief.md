I reread the code and changed nothing. The biggest gap in the format is identity: who creates the pizza ID, and what the Menu's ID is. After that come what counts as "not found", and what running code should do at a gap. Items marked **(!)** are not in `QUESTIONS.md`, though they should have been.

## 1. INVENTED

### IDs and creation

| What I did | Where | Alternative | Blueprint should say |
|---|---|---|---|
| **(!)** The aggregate creates the pizza ID as a random UUID | `menu.ts:30`, `pizza.ts:7` | The service or a port creates it and passes it in | Origin of `pizza ID` in the `inputs` of `put-pizza-on-menu`. The creation text covers aggregates only, not Entities inside them. |
| **(!)** `MenuId` with the fixed value `"menu"` | `menu-id.ts` | No ID, and a repository with `get()` | What identifies an `onlyOne` aggregate in the repository |
| **(!)** The order ID is created inside `Order.placeOrder`, not in the service | `order.ts:30` | The service creates it, so tests are deterministic | Which object makes the new ID |
| The client picks the cart ID, and any non-blank text will do | `parse.ts:63` | UUIDs only, or an operation that opens a cart | Who creates the cart ID, and its format |

### Types and validation

| What I did | Where | Alternative | Blueprint should say |
|---|---|---|---|
| `DeliveryAddress` as its own named type | `delivery-address.ts` | An inline group, or a Value Object class | The group's name, and whether it is a Value Object. It is written out four times without one. |
| `specialWishes?: unknown`, passed on and dropped | `shopping-cart.ts:34` | Leave it out, refuse it, or text | Its type and destination |
| **(!)** Currency must be three capital letters | `money.ts:13` | Any text, or a fixed list | Rules for "amount of money" (or the mapping rules) |
| Blank text is invalid | `parse.ts` | Accept it | Whether "required" excludes blank |
| Negative and zero prices are allowed, and names are compared exactly | `money.ts`, `menu.ts:43` | Refuse or normalise | A rule for each |

### Operations, signatures and results

| What I did | Where | Alternative | Blueprint should say |
|---|---|---|---|
| **(!)** `placeOrder` is static, the other operations are instance methods | `order.ts:30` | A factory or constructor | How a creating operation is called |
| **(!)** The `value` of an operation is the Order when it creates one, otherwise nothing | `domain-event.ts` | Return the ID or the aggregate everywhere | A result for each aggregate operation |
| **(!)** The lines passed to `placeOrder` are an inline `{pizzaId, quantity}` | `order.ts:30` | Accept `LineItem`, or build Order Lines in the service | The type of an input taken from a Read Model, and who converts it |
| `increaseQuantity` can return a Rejection | `line-item.ts:20` | Return a plain `LineItem` | Whether it can be rejected |
| **(!)** `empty()` and `restore()`. `restore` throws on broken stored data. | All three aggregates | Snapshots, or no check | Nothing: this belongs in the mapping rules |
| An unknown cart is "not found" in Place Order | `order-service.ts:22` | Treat it as an Order without lines | What happens when a Read Model in `reads` is missing |

### Dependencies between modules

| What I did | Where | Alternative | Blueprint should say |
|---|---|---|---|
| **(!)** Shopping Cart and Order domains import `PizzaId` from the Menu domain | `line-item.ts`, `order.ts` | A shared kernel, or an own ID type in each module | Whether `refersTo` allows a code dependency |
| **(!)** Order uses the Read Model store interface of Shopping Cart, and Shopping Cart uses the Menu's | `order-service.ts:3`, `shopping-cart-service.ts:3` | An own port in the reading module | How `reads` crosses a module boundary |
| **(!)** The Policy `m7/p2` calls `OrderService` directly | `record-every-baked-pizza-service.ts` | A command bus, or an own port | How a Policy issues a Command |
| **(!)** Bake Pizza and the `KitchenGateway` interface live in the module of `m7/p1` | `kitchen-gateway.ts` | An own Kitchen module | Which module owns a Gateway |
| **(!)** Pizza Baked lives in `application/` of `m7/p2`, all other events in `domain/` | `pizza-baked.ts` | Any `domain/` folder | Where an external event belongs |

### Ports, adapters and stored data

| What I did | Where | Alternative | Blueprint should say |
|---|---|---|---|
| **(!)** The ports `Transaction`, `EventPublisher` and `Log` | `ports.ts` | One unit of work | Nothing: mapping rules |
| **(!)** Three Read Model stores with `get`/`find` and `save` | `*-read-model.ts` | One generic store | The Platform Layer lists adapters for repositories, but none for Read Models |
| **(!)** Everything is synchronous and in one process | All services | Promises | Nothing: mapping rules |
| **(!)** Six tables, their names, and the document shapes | `src/adapters/sqlite/` | One table | Nothing: mapping rules |
| **(!)** The Menu shows an empty list before the first pizza, not 404 | `read-model-stores.ts:40` | 404 | The initial state of an `onlyOne` Read Model |
| A failing subscriber is logged and never retried | `event-bus.ts:19` | Outbox table with retry, or 500 | Delivery guarantee after the transaction |

### Names and behaviour on the outside

| What I did | Where | Alternative | Blueprint should say |
|---|---|---|---|
| **(!)** All seven paths, and the cart ID in the path | `routes.ts` | One endpoint per Command | Routes, or a naming rule |
| **(!)** camelCase JSON names, such as `pizzaId` | `parse.ts` | `pizza_id` | A naming rule |
| **(!)** Success codes 200, 201 and 204 | `routes.ts` | 200 everywhere | Success codes, as it does for errors |
| **(!)** Error bodies with `error`, `name`, `what` and `detail` | `routes.ts` | A bare name, or problem+json | The shape of errors |
| **(!)** Files `kitchen.jsonl` and `delivery.jsonl`, with a `type` field and no message ID or time | `src/adapters/messaging/` | One file, or an envelope | The message format |
| **(!)** `PORT`, `DATABASE_FILE`, `OUTBOX_DIR` and their defaults | `main.ts` | Fixed values | Nothing: mapping rules |
| Every route is open | `routes.ts` | Authentication | How an actor is recognised |

## 2. CONTRADICTIONS and ambiguities

1. **Pizza Already in Cart** can never occur, because the steps of Add Pizza increase the quantity.
2. **Special wishes** are an input of the aggregate, but no field receives them.
3. **The price of an unknown pizza:** `m7/c1/operation` reads nothing, but its Projection needs the price from the Menu. A bad pizza ID therefore fails inside the transaction, where no Rejection is possible.
4. **"Steps not described"** stands on every Command operation of an Application Service, yet `about` describes their general steps. The mark is only partly true there.
5. **The Menu's ID:** `onlyOne` has no ID field, the repository has "Find by ID", and the rules demand a typed ID for every aggregate.
6. **The result of a creating operation:** `about` says it is the new ID. `m4/c1` and `m7/c1` can create, but list no result.
7. **"Not found":** it is unclear whether it is a Rejection. That decides whether the Kitchen gets 404 or, as now, 204 and a log entry.
8. **An Order without lines** must answer "409 with its name", but has no name.
9. **Gaps in running code:** the rules say not to choose an answer, but not what the code should do. I threw `NotDescribed` in three places and picked a behaviour in the others. The rules define `NotDescribed` only for undescribed steps.
10. **`NotDescribed` against "never throws":** a pizza that isn't in the Order is arguably a business case, yet it throws.
11. **Order Baked** is listed under `publishes` as if it were always published. Only the aggregate's steps say it is conditional.
12. **Pizza Baked** has no quantity, but Bake Pizza has one.
13. **The Shopping Cart Read Model** is looked up by an ID that isn't among its fields.

## 3. NOT NEEDED

- **Never used:** `$schema`, `schemaVersion`, the Model titles, `seenBy` with `toIssue`, and `referredToBy`.
- **Redundant for building:** `issuedBy`/`issues`, `sees`, `handles`/`produces`, `resultsFrom`, `updates` and `triggers`. The DDD and Platform Layers were enough. I used these only as a cross-check.
- **Built, but nothing uses it:**
  - "Remove" on all three repositories; only tests call it.
  - Publishing `m4/e1`, `m7/e1` and `m7/e4`, which have no subscriber.
  - The address and quantity stored in the Order, which nothing reads after Order Placed.
- **Useful although empty:** `factories`, `domainServices`, `finders` and `answersWith: []`. They stopped me from inventing something.

## 4. MISREAD

I found no part of the Blueprint that I first built one way and then had to rebuild. The one failure while building, frozen IDs, was a coding error. These statements of mine were wrong or too strong, though:

- **"Leave only this body"** in the comment at `menu.ts:29` is too strong, because the origin of the pizza ID was open. I missed that as a question.
- **"Follows what the Blueprint says"** at `order-service.ts:20` hides that "not found" for an unknown cart was my choice. It is only listed under the readings to confirm.
- **`QUESTIONS.md`, item 12,** says anyone can read an Order by its ID. Only the Order Status can be read.
- **`QUESTIONS.md` is incomplete.** It lists behaviour I wasn't sure about, but almost none of the structure marked (!) above. My summary didn't say so either.

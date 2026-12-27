I re-checked the declarations, routes, markers and imports in `src/` and changed no files. Items marked **(not reported)** are decisions I should have put in `QUESTIONS.md` and didn't. For several others I wrote "only one sensible body", which was too strong: a plausible alternative existed.

## 1. INVENTED

**IDs and creation**

| What I did, where | Alternative | Blueprint would have to say |
|---|---|---|
| The client chooses the Shopping Cart ID, and the first Add creates the cart (`shopping-cart-service.ts`) | Server creates it; an unknown ID is a 404 | Who creates the aggregate and its ID |
| `PizzaId` and `OrderId` are UUIDs generated inside the domain operation (`menu.ts`, `order.ts`) | Service or repository generates and passes them in | "New ID, created by …" |
| `MenuId.theOnlyOne = "menu"`; the first pizza creates the Menu **(fixed ID not reported)** | Menu created at startup, or one per restaurant | That the aggregate is a singleton, and its creation. Only the Read Model says `onlyOne` |
| All three aggregates have an `id` | None really | An ID field on the aggregate |
| IDs are any text that isn't blank **(not reported)** | UUID only | ID format |

**Operations and signatures**

| What I did, where | Alternative | Blueprint would have to say |
|---|---|---|
| `Order.placeOrder({lines, deliveryAddress})`: `lines` added, shopping cart ID dropped **(signature not reported)** | Pass the cart, or its ID plus a lookup | The operation's real inputs and where they come from |
| `placeOrder` is static and creates the Order | Factory or constructor | "Creates the aggregate" as opposed to "changes it" |
| `addPizza` leaves out cart ID and special wishes | Take the whole Command | Which Command fields reach the aggregate |
| Operations return a new aggregate as `value` | Change it in place, `value` is empty | What `value` is (a matter for the rules) |
| The Order service returns `OrderId`, the others nothing | Return the Read Model | The service operation's result |
| Quantity below 1 is a 400; `increaseQuantity` refuses `by` below 1 | A named Rejection | What breaking a Value Object's rule means outside |
| An existing name and size throws `NotDescribed` | Rejection, or replace the price | The outcome of that rule |
| An Order without lines throws `InvariantViolated` **(not reported)**; it can't currently happen through the app | Rejection "Cart Empty" | The same |

**Dependencies between modules**

The Blueprint names none of these dependencies.

| What I did, where | Alternative | Blueprint would have to say |
|---|---|---|
| Order reads the Shopping Cart **Read Model** | The cart's repository, or lines in the Command | "Place Order reads m7/r2" |
| The cart service reads the Menu Read Model to check the pizza | No check, or the Menu repository | Whether the reference is checked, and the outcome |
| The cart projection reads prices from the Menu | Price in Pizza Added or in Line Item | Source and time of the price |
| Domains import `PizzaId` from Menu's domain; the policy imports Order's event and `OrderId` **(not reported)** | Shared kernel, or own ID types | Which module owns shared types |

**Stored data**

| What I did, where | Alternative | Blueprint would have to say |
|---|---|---|
| `notYetBaked` is stored with Order Status, hidden from the answer (`order-status.ts`) **(not reported)** | List of baked pizzas, counters, or read the Order | Working data of the projection |
| One Pizza Baked covers a whole line | One per single pizza | What the event counts; it has no quantity |
| Pizza Baked for a pizza not in the Order gets a 204 and changes nothing **(not reported)** | 404 or 409 | What to do with foreign events |
| A second currency throws `NotDescribed` | One fixed currency | The currency rule |
| Six table names; read models keyed by cart ID, order ID or a constant | Any | Little; this suits the rules |

**Types**

| What I did, where | Alternative | Blueprint would have to say |
|---|---|---|
| `DeliveryAddress` is one shared type in Order's domain | A Value Object, or one type per use | Give the group an ID and a name |
| `PizzaBaked` lives in Order's application, `BakePizza` in the policy module | A Kitchen module | Who owns a System's messages |
| `Rejection` has a kind, "rejection" or "not found" | A separate error type | Whether "not found" is a Rejection |
| `specialWishes?: never`, and a 400 when sent | Accept and ignore, or `unknown` | The type |
| Texts must not be blank **(not reported)** | Allow empty | What "required" means for text |
| Event types carry a `type` with their name; `InvariantViolated` | Classes, plain errors | Matter for the rules |

**Ports, adapters, technical behaviour**

| What I did, where | Alternative | Blueprint would have to say |
|---|---|---|
| Ports for transaction, event bus and three Read Model stores | Use SQLite directly | Rules: how Read Models are reached |
| Finding the aggregate is inside the transaction | Before it, as the text says | Concurrency expectation |
| Failed subscribers are logged and never retried | Outbox table with retry | Delivery guarantee |
| The inbound adapter opens the transaction and runs the projection | An application service operation | Who owns that transaction |
| The Kitchen gateway returns nothing | A `Result` | The result of a Gateway operation |

**Names on the outside**

- **HTTP:** all seven paths and methods, camelCase JSON names, and the error bodies (`error`, `problems`, `what`). Success is 200, or 204 where there is nothing to answer. Alternatives are the cart ID in the path, or 201 for a new Order. The Blueprint or the rules would need a naming convention.
- **Messages:** `kitchen.jsonl`, `delivery.jsonl` and the message shape with `type`. The alternative is one file or an envelope with message ID and time. The rules would need the format.
- **Configuration:** `PORT`, `DATABASE`, `OUTBOX` and their defaults.

## 2. CONTRADICTIONS AND AMBIGUITIES

- **Rules without an outcome:** the Menu and Order rules can be broken, but `rejections: []` means "deliberately nothing". Only Cart Full connects a rule to its outcome. This is the most serious one.
- **`rejections: []` beside "steps not described":** is it really decided, or just not filled in?
- **"Not found":** the platform has a 404, but no operation says when it occurs, and the rules know only `Rejection`.
- **Order Status:** "when all pizzas are baked" can't be computed from the Read Model's own fields.
- **Shopping Cart total:** neither its event nor its aggregate has a price.
- **`inputsFrom`:** taken literally, it gives Place Order no lines and gives Add Pizza a cart ID the aggregate already has.
- **Gap IDs:** the rules want "its ID", but the special wishes gap has none, so I used the Command's.
- **Partly known operations:** the rules offer a whole body or a throw. I mixed them in two places.
- **Hot Spot:** the rules forbid choosing, but code always behaves somehow. Mine allows it.
- **Policy:** a Rejection "is only logged", but its only Command goes to a System that has no Rejections. I built no such logging.
- **Actors and Read Models:** `m4/r1` has an empty `seenBy`, although the Customer sees it through `m7/r1`.

## 3. NOT NEEDED OR REPEATED

- **Never used in the code:** `$schema`, `schemaVersion`, `archetype`, `referredToBy`, and the empty lists for factories, domain services and finders.
- **Built but only tested:** `Remove` on all three repositories, and `findById` on the Order Repository.
- **Links stated from both ends:** `issues`/`issuedBy`, `handles`/`handledBy`, `produces`/`resultsFrom`, `updates`/`builtFrom`, `triggers`/`triggeredBy`, `sees`/`seenBy`. One direction would do.
- **Events:** `publishes` on the service, `handsOver` on the aggregate and `eventBus.publishes` say nearly the same.
- **Repeated content:** the address group appears four times, the pizza fields four times, and Cart Full three times. This strains "each fact stands in one place".
- **Useful repetition:** `refersTo` and `identifies` overlap, but both helped with typed IDs.

## 4. MISREAD

I read the Blueprint once, in full, and never reopened it. I know of no fact that I first understood wrongly and then corrected. These places took extra thought:

- **Pizza Baked:** I had to combine `resultsFrom`, the policy step and the missing quantity to decide what one event covers. This may still be a misreading.
- **"Steps not described" on a service:** much of it is already answered by the general text in `about`, far from the mark. What is really missing is creation, lookups and "not found".
- **`answersWith: []`:** I took it as deliberate, so the Pizza Baker never receives the new pizza's ID. I'm not certain that was meant.
- **"Menu":** it names a Model, a component, a module, an aggregate and a Read Model. Only the IDs keep them apart.
- **Following one operation:** its facts are spread over Command, service, aggregate, event, Read Model and adapter. A small file made that manageable; a large one would need lookups.

**What I'd change first:** give every operation its reads (with source), whether it creates or changes the aggregate, its result, and an outcome for each rule. That would have removed most of the important inventions above.

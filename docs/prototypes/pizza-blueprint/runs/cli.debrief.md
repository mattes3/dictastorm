I went through the code again and changed nothing. Two corrections to my first report:
- **More than one deviation:** I reported only the transaction. The unlisted module dependencies (4, 5) and the hidden stored data (7) also go beyond the Blueprint.
- **"Only one body fits" was too strong:** 1, 4, 5, 7, 8 and 9 had real alternatives. Under a strict reading of the rules, some should have thrown `NotDescribed`.

## 1. INVENTED

Paths are relative to `src/`; `modules/` is left out.

**Behaviour and domain structure**

| # | What I did, where | Alternative | Blueprint would have to say |
|---|---|---|---|
| 1 | The first pizza creates the cart, under an ID the Customer picks (`shopping-cart-service.ts`) | A "Create Cart" Command; the program creates the ID; unknown cart is "not found" | Who creates an aggregate and its ID |
| 2 | The one Menu has the fixed ID `"menu"` and appears with the first pizza (`menu.ts:15`) | Generated ID; Menu set up beforehand | "Only one" on the aggregate, not just on the lookup |
| 3 | The aggregates generate the Pizza ID and Order ID as random UUIDs (`pizza.ts:7`, `order.ts:12`) | The service, repository or caller supplies them; numbers | Source of each new ID |
| 4 | Price: the Shopping Cart service reads the Menu's Read Model and passes `price` as an extra Projection parameter (`shopping-cart-read-model.ts:19`) | Price in Pizza Added or Line Item; total computed on display | Source of the price, when it is fixed, and the dependency on Menu |
| 5 | Place Order reads its lines from the Shopping Cart's Read Model (`order-service.ts`) | Cart repository; an operation offered by the cart module; lines in the Command | Source of the lines, and the dependency on Shopping Cart |
| 6 | `PlaceOrderInputs` has `lines` and drops the cart ID (`order.ts:23`); `AddPizzaInputs` drops the cart ID and special wishes (`shopping-cart.ts:18`) | Pass the whole Command | Actual inputs of each aggregate operation |
| 7 | Extra stored data `toBake` beside the Order Status (`order-status-read-model.ts:18`) | A field on the Order; an event log | Where the program remembers what is baked |
| 8 | One Pizza Baked finishes a whole line. Repeats, and pizzas not in the order, are silently ignored | One event per single pizza; an error for unknown pizzas | Events per Command, and handling of unexpected ones |
| 9 | The quantity in Pizza Added is the amount added (`shopping-cart/domain/events.ts`) | The new quantity of the Line Item | Meaning of the field |
| 10 | A pizza that isn't on the Menu is "not found" when added | Accept it; a Rejection | Whether references are checked, and the result |
| 11 | `placeOrder` is a static operation that creates the Order; its service returns the new Order ID | Factory; ID supplied by the caller | "Creates the aggregate", and the operation's result |
| 12 | `value` in an aggregate's result is a changed copy | Change in place and return nothing or the ID | (Rules) what `value` is |
| 13 | An increase below 1 throws | Check only the resulting quantity | Range of `by` |
| 14 | `Money.plus` and `times`; mixed currencies throw | One currency for the whole program | Which currencies exist |

**Ports, dependencies and storage**

| # | What I did, where | Alternative | Blueprint or rules would have to say |
|---|---|---|---|
| 15 | A store interface for each Read Model, with `find`/`get` and `put` | Query directly in the adapter | Ports for Read Models |
| 16 | `Transaction` and `EventPublisher` ports (`shared/ports.ts`) | Services use SQLite and the bus directly | (Rules) how services reach both |
| 17 | `OrderStatusProjector`, an application class for the Kitchen's event | The adapter runs the Projection | Which operation the inbound adapter calls |
| 18 | `PizzaBaked` lives in the Order module, `BakePizza` and `KitchenGateway` in the Policy module | A Kitchen or shared folder | Owner of a System's messages and Gateway |
| 19 | Modules import `PizzaId`, `ShoppingCartId` and `OrderId` from the owning module's domain; the Policy imports `OrderPlaced` | Shared ID package; own copies | Allowed dependencies between modules |
| 20 | Commands in `application/`, events in `domain/`, common types in `shared/`, wiring in `application.ts` | Other folders | (Rules) location |
| 21 | Finding also happens inside the transaction, with an immediate write lock | Version numbers; accept lost updates | What happens with parallel calls |
| 22 | Six tables, named by me, in `data/pizza.sqlite` under the current folder | Another path or a setting | (Rules) place and names |
| 23 | If one subscriber fails, the others still run; the call then ends with exit 3 although the change is stored | Retry; only log; store the outbox in the transaction | What a failed publish means |

**Outside names and checks**

| # | What I did, where | Alternative | Blueprint or rules would have to say |
|---|---|---|---|
| 24 | Seven command names; lookup inputs as JSON on stdin; `show-menu` reads nothing (`cli.ts`) | Arguments; other names | Name and input form of each call |
| 25 | JSON names: `pizzaId`, `price: {cents, currency}`; IDs as plain text | snake_case; names with spaces | (Rules) naming |
| 26 | Errors as JSON on stderr: `error`, `name`, `what`, `id`, `problems`, `message` | Plain text | Error format |
| 27 | `outbox/kitchen.jsonl` and `outbox/delivery.jsonl`; the message is the event or Command plus `type`, with no message ID or time | One file; an envelope | (Rules) file names and message format |
| 28 | Blank text is invalid; currency is three capital letters; unknown input fields are ignored; **negative prices are accepted** | Stricter or looser | Limits per type |
| 29 | An empty Menu shows `{"pizzas": []}` | "Not found" | Result before the first event |
| 30 | Special wishes make the call fail with exit 3; a duplicate pizza does too | Exit 2; ignore the field | Interim behaviour for a gap |
| 31 | Types `NotFound`, `InvalidData`, `InvariantViolated` | Make them Rejections or exceptions | (Rules) how these are represented |

`QUESTIONS.md` doesn't mention 3, 7, 21, 23, 24–29, or the ignored events in 8.

## 2. CONTRADICTIONS and ambiguities

- **Menu Invariant and `rejections: []`:** a duplicate is forbidden, but the empty list says "deliberately no Rejection".
- **Cart total:** `m7/r2` is built only from `m7/e1`, which has no price.
- **Order lines:** the aggregate takes its inputs from `m7/c2`, which has no lines, yet the Order and its event need them.
- **Baked:** the step needs "all pizzas", but neither `m7/r3` nor `m7/e3` has enough data for it.
- **Place Order answers with `m7/r3`:** the lookup needs the new Order ID, but no operation is said to return it.
- **Find by ID:** aggregates have no ID field. The Menu also has no ID in any Command.
- **"Steps not described" on service operations:** `about` already describes their general steps, so what is missing is unclear.
- **"Ask, don't invent":** a Hot Spot in a working path always gets some behaviour. For `m7/h1`, the pizza is currently added.
- **Gaps "with their ID":** gaps have no ID, so I used the Command's, `m7/c1`.
- **"Only one sensible body":** this is a judgement, not a testable rule.
- **Quantity of at least 1:** it isn't said whether breaking it is invalid data or a Rejection. I treat it as invalid data.
- **"Not found":** it has an exit code but no place in the rules' split between Rejection and technical error.
- **Menu `seenBy: []`:** this reads as "deliberately nobody", yet the Customer sees it through `m7/r1`.
- **Names:** the operation ID says `add-pizza`, its name says "Add Pizza to Shopping Cart". I used the ID.

## 3. NOT NEEDED

- **Never used:** `$schema`, `schemaVersion`, model titles, `toIssue`, and the empty `finders`, `factories`, `domainServices`, `systems` and `hotSpots`.
- **Had no effect:** the Hono and web rules, and "a Policy's Rejection is only logged". The only Policy Command goes to the Kitchen, so I built no logging.
- **Built but never called by the program:** `remove` on all three repositories, and `findById` on orders. `m4/e1` and `m7/e1` are published without subscribers.
- **The same relation from both ends:** `issues`/`issuedBy`, `handles`/`handledBy`, `produces`/`resultsFrom`, `updates`/`builtFrom`, `triggers`/`triggeredBy`.
- **Other repeats:**
  - `publishes` stands on the operation, as `handsOver` on the aggregate, and on the event bus.
  - `rejections` stands on both the service and the aggregate.
  - `referredToBy` repeats the outbound adapter.
  - `identifies` mostly repeats `refersTo`.
  - The three repository operations are identical each time.
  - The address, the sizes and the pizza fields are written out in full each time.

## 4. MISREAD

I read the JSON once in full and then worked from that, so I can't give a count of repeated lookups. I also found no fact that I first built wrongly and then corrected. These places took the most effort:

- **Missing data:** the price, the order lines and the baked state each show up only when you compare several distant places. No mark points to them.
- **"Steps not described" hides missing structure:** by definition the structure is there and only the logic is missing. For the cart total and Place Order, data was missing too, so they were really gaps.
- **IDs:** names like `m7/r2` or `m7/k1` say nothing by themselves, so the platform section had to be decoded entry by entry.
- **`m7/r1`:** it has only `original`, so you have to go to `m4/r1` for its name and fields.
- **Empty lists:** I couldn't tell whether `rejections: []` beside "steps not described" was a decision or just not filled in. I treated it as open for the Menu (Q1).

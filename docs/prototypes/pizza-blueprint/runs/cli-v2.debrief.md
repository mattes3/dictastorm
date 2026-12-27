I changed no files. "BP" is the Blueprint. Paths are under `src/`, and `modules/` is left out.

**Corrections to what I told you earlier**
- I said the element IDs in `QUESTIONS.md` are also in the code at `// GAP:`. That is false for two of them: `m7/k1/aggregate` ("Pizza Already in Cart") and `m7/c2` (empty address texts).
- I said every "steps not described" operation had only one sensible body. That is too strong: `Place Order` with an unknown cart needed a decision (A6).

## 1. INVENTED

**A. Behaviour and domain**

| # | What I did, where | Alternative | BP would have to say |
|---|---|---|---|
| A1 | The Menu aggregate creates the pizza ID: `menu/domain/menu.ts`, `PizzaId.new()` | The service creates it and passes it in | Who creates the ID of an Entity inside an aggregate (it only covers aggregate IDs) |
| A2 | `Order.placeOrder` creates the order ID itself, as a UUID | The service or repository creates it | Where "made by the application" happens, and the format |
| A3 | Constant `MenuId.only = "menu"` | No ID, repository `find()` | How an `onlyOne` aggregate is stored and found |
| A4 | The caller chooses the cart ID; any non-empty text is an ID | UUIDs only, or a "create cart" call | Who creates the first cart ID, and the ID format |
| A5 | `value` in the aggregate's Result is a new, changed aggregate; Place Order is static | Mutable aggregate, with `value` as the operation's result | (mapping rules) What `value` is |
| A6 | Unknown cart in Place Order gives "not found": `order/application/order-service.ts` | Treat as empty lines, so the unnamed Rejection | What happens when a Read Model that is read doesn't exist |
| A7 | Pizza not on the Menu, or mixed currencies: throws, exit 3, nothing stored: `shopping-cart-read-model.ts:38,44` | A Rejection, or skip the price | A Rejection or rule, and whether there is one currency |
| A8 | Baked pizza not in the Order: throws, exit 3: `order.ts:64` | Ignore, or a Rejection | The "no such line" case |
| A9 | A repeated Pizza Baked hands over Order Baked again: `order.ts:74` | Only on the change to baked | "When the last line becomes baked" |
| A10 | The unnamed Rejection has `name: undefined` plus the rule text | Throw `NotDescribed` | The name |
| A11 | Special wishes are `unknown`, passed to an ignored parameter and dropped, with a note on stderr | Refuse them | The type, and a field that stores them |
| A12 | "Not found" from policy `m7/p2` goes to the caller with exit 1 | Only log it, like a Rejection | Whether "Rejection" includes "not found" there |
| A13 | Currency must match `[A-Z]{3}`; any sign and empty texts are allowed | Price above 0, non-empty texts | Value rules on the fields |
| A14 | Name and size are compared exactly | Ignore case and spaces | What "same name" means |

**B. Types and operations**

| # | What I did, where | Alternative | BP would have to say |
|---|---|---|---|
| B1 | Factories `Menu.empty/create`, `ShoppingCart.empty/create`, `Order.create`, `LineItem.create`; Invariants are rechecked on loading | Constructor plus a separate restore | How an empty or stored aggregate comes to exist |
| B2 | `Id` (`equals`, `toJSON`) and `Money` (`create`, `times`, `plus`) in `shared/` | A type per module | (mapping rules) Shared base types |
| B3 | A named type `DeliveryAddress`, in Order's domain | Inline groups, or a Value Object | A Value Object, instead of the same group three times |
| B4 | `Failure = Rejection \| NotFound \| InvalidData`; a Rejection also carries its rule text | Only `Rejection`, others as exceptions | (mapping rules) How the other two errors are typed |
| B5 | Projections are pure functions; the services find and save | Projector classes | (mapping rules) The form of a Projection |
| B6 | Operations without `result` return `undefined` | Return the ID | An explicit "no result" |

**C. Modules, ports and transaction**

| # | What I did, where | Alternative | BP would have to say |
|---|---|---|---|
| C1 | Domain depends on domain: Shopping Cart and Order import `PizzaId` from Menu | Shared IDs, or own copies | Allowed module dependencies, and who owns an ID type |
| C2 | Application depends on application: Shopping Cart uses Menu's Read Model port; Order uses Shopping Cart's | A small read-only port per consumer | How another module's Read Model is reached. My consumers also get `save`, which is too much |
| C3 | Both policy modules import Order's types; `RecordEveryBakedPizzaService` calls `OrderService` directly | A command bus or own port | How a Policy issues a Command |
| C4 | Bake Pizza, the `Kitchen` interface and Pizza Baked live in the policy modules | A Kitchen module | The home of a System's Commands and Events |
| C5 | Events are in `domain/`, Commands and Read Models in `application/` | Events in `application/` | (mapping rules) Their place |
| C6 | Ports `Transaction` and `EventPublisher`, three Read Model stores (`find`, `save`), and a `log` function | Services use SQLite directly | Ports besides repositories and Gateways |
| C7 | The aggregate is found inside the transaction, with an immediate lock and a 5 s wait | Find before it, as written, with version checks | Its rule for concurrent calls |
| C8 | The bus is synchronous; one failing subscriber doesn't stop the others; then exit 3, no retry | Stop at the first, or a transactional outbox | Delivery guarantees |
| C9 | Showing a Read Model goes straight from adapter to store | A query operation in the service | Whether lookups are operations |
| C10 | `application.ts` wires everything; CLI adapters get the whole `Application` | Each adapter gets one service | (mapping rules) Wiring |

**D. Stored data and outside names**

| # | What I did, where | Alternative | BP would have to say |
|---|---|---|---|
| D1 | Command names, e.g. `put-pizza-on-menu`, `menu`, `pizza-baked`: `adapters/cli/cli.ts` | `show-menu`, subcommands | The call name per adapter |
| D2 | Lookups take JSON on stdin; `menu` reads nothing | Command-line arguments | The input form of `stdout` adapters |
| D3 | camelCase JSON; `{cents, currency}` | Original names, other keys | (mapping rules) The naming convention |
| D4 | Messages have `type` with the BP name, and no message ID or time | An envelope with ID and time | The message format, especially for Delivery |
| D5 | Files `kitchen.jsonl` and `delivery.jsonl` | One file, or one per event | The target name |
| D6 | `pizza.sqlite`, six tables, `PIZZA_HOME` | Other names, or one table | (mapping rules) Storage names and configuration |
| D7 | The cart Read Model's key is outside its document | `shoppingCartId` in the document | Whether a lookup key is stored if it is not a field |
| D8 | stderr wording; unknown command gives exit 2; unknown JSON fields are ignored | JSON errors, or refuse extra fields | The error format and strictness |

## 2. CONTRADICTIONS AND AMBIGUITIES

1. **`m7/k1/aggregate`:** the rule names "Pizza Already in Cart", but the steps increase the quantity. The Rejection can't happen.
2. **`m7/c1/operation`:** it reads nothing, but its Projection needs a price. An unknown pizza is found too late to be a proper Rejection.
3. **Special wishes:** they are an input of the aggregate, but no field, event or step uses them.
4. **"Creates if missing":** the general text says a creating operation returns the ID. `m4/c1` and `m7/c1` list no result.
5. **Menu:** `onlyOne` and no ID field, but "Find by ID", and the rules demand a typed ID.
6. **Transaction:** "finds, then in one transaction" permits lost updates.
7. **Unnamed Rejection:** the CLI must print the name, but the name is a gap.
8. **Errors:** the rules know only `Result<T, Rejection>`; the BP has three expected kinds of error.
9. **Gaps:** "Don't choose an answer" can't be fully met by running code. For `m7/h1`, doing nothing means "yes, allowed".
10. **"Steps not described" on services:** the `about` text does describe their general steps, so it is unclear what the mark adds.
11. **"Each fact stands in one place":** relations are written at both ends, and the address and pizza fields are repeated.
12. **Missing Read Model:** "not found" is defined only for changing an aggregate, not for lookups or `reads`.

## 3. NOT NEEDED

- **No effect on the code:** actors, `sees`, `seenBy`, `toIssue`, `issuedBy`, and `actor` on adapters. No access check follows from them.
- **Redundant for me:** `handles`/`handledBy`, `produces`/`resultsFrom`, `updates`/`builtFrom`, `triggers`/`triggeredBy`. The DDD and Platform Layers were enough.
- **Empty lists:** `finders`, `factories`, `domainServices`, and empty `rules` and `operations`.
- **Built but never used by the program:** `Remove` on all repositories (only tests call it), and the "Pizza Already in Cart" check.
- **Published to nobody:** `m4/e1`, `m7/e1` and `m7/e4`. Their Projections run in the transaction.
- **Metadata:** `$schema`, `schemaVersion`, `title`.
- **Mapping rules:** everything about Hono and web applications.

## 4. MISREAD

I found no element that I first understood wrongly and then corrected. These come closest:
- **Unnamed Rejection:** I first considered throwing `NotDescribed`. The rule "it never throws" changed that to a Rejection without a name.
- **Transaction:** I didn't misread this. I deliberately departed from the written order (C7).
- **Quantity:** my first `addPizza` had a workaround for huge numbers. That was a coding mistake, not a misreading.

A1, A5, A6 and A12 are where I may still have misread you, because I took one reading and the BP doesn't confirm it. A1 and A5 are not in `QUESTIONS.md`, although they should be.

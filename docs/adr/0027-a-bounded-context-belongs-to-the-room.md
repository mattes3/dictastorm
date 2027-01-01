# A Bounded Context belongs to the Room, and a Component is no module

A Room has Bounded Contexts, such as "Ordering" and "Warehouse". Each Model belongs to exactly one. From outside, a Bounded Context is a System: its Components are invisible. Inside it, one Component may appear in several Models. A Bounded Context may be divided into Modules, the chapters of its story. A Component is a state machine with at most one aggregate, and no longer called a module. We chose this so that Modelers can use the terms of Domain-Driven Design as they know them, and so that a coding agent needn't invent the top level of the code. Decided in #128.

## Why a Component is no module

[ADR 0014](0014-a-component-becomes-a-module-with-one-aggregate.md) made each Component and each Policy a module. In DDD, a module is a cohesive set of concepts, chosen by people, whose name is part of the ubiquitous language. Ours was computed, had no name of its own and always held one thing. So the word was taken, and related Components could not be grouped.

Modelers see a Component as a state machine: it takes Commands, changes its state and reports that with Domain Events. This is what an aggregate looks like from outside. So "at most one aggregate per Component" stays, and only the word "module" goes. The rules that hung on it are about consistency, not about a theme. They now name the Component: it changes only its own data, its private Domain Events never leave it, and only its own Read Models are updated in its transaction.

## Bounded Contexts

- In DDD, a model belongs to one Bounded Context. A Dictastorm Model describes one process, so a Bounded Context has several Models. Together they describe its domain model.
- The Room keeps the list, and Modelers edit it in the Room dialog, like the Walls. _The Room dialog is superseded by [ADR 0033](0033-the-bounded-contexts-of-a-room-have-a-page-of-their-own.md): they edit it on a page of its own._ They choose the Bounded Context of a Model on its page. Neither is dictated, because a Statement changes only the Model it was dictated in ([ADR 0015](0015-an-element-has-one-original-and-other-models-refer-to-it.md)).
- Every Room starts with one, the "Default context", as it starts with a Wall "default". Rooms from before got it too, with all their Models in it. So no Model is ever without one, and a small application needn't care. Modelers can rename it.
- If an Element has its original in another Bounded Context, Dictastorm draws that one as a System next to it. This is computed from the original and never stored, so two places can't contradict each other. ADR 0015 rejected a dictated System for that reason.
- "From outside" is only a view. All Bounded Contexts of one export are still one application with one event bus ([ADR 0016](0016-one-export-is-one-application.md)).
- IDs may still refer to an aggregate or Entity of another Bounded Context. Only the ID and the name cross over.

## Components in several Models

- Within a Bounded Context, a word has one meaning. So a Component has one original, and other Models of the same Bounded Context refer to it. Claude makes the reference by itself when the names are equal. Everywhere else, equal names are still never connected by themselves.
- State is dictated at the original: fields, Entities, Value Objects, Invariants, services, factories, Finders, dictated operations and the Storage Style. Behaviour is dictated where the process is: Commands, their Domain Events, steps and Rejections. So a Statement still changes only its own Model.
- The whole Component is computed from all Models of its Bounded Context. So Modelers choose Bounded Contexts for an export, and no longer single Models.
- What contradicts these rules, for example after an Undo, is a Gap. Nothing is blocked in one Model because of another.

## Modules

A Module is only a name with Components and Policies in it. It has no rules about consistency, and there are none inside other Modules. Dictastorm never guesses one.

The Room keeps the list, but what belongs to a Module is dictated, because it is part of the Model. The Element stores the number of the Module, which is never used again in the Room. So a Module can always be removed, and no Model changes by that: a number that isn't in the Bounded Context of the Model shows nothing. After an Undo, too, nothing shows a Module that is gone.

## Consequences

- `schemaVersion` rises to 4, because `modules` in the DDD Layer becomes `components` and `policies` ([ADR 0017](0017-the-blueprint-is-a-format-of-its-own.md)). Bounded Contexts and Modules only add to version 4.
- The Blueprint names no folders and no packages. A mapping rule may say "each Bounded Context is a package, and each Module a folder in it".
- One Bounded Context for one part of the application is a simplification. In DDD it can be more than that.
- In a Room from before, an export contains all Models on its Walls until Modelers divide them into Bounded Contexts. Unrelated Models may have Components of the same name there. Each is a Gap, which asks whether they are the same.
- A Model that shows Components of two Bounded Contexts has to be split.
- A rule that must hold at every moment across two Components, such as "a closed Room's Models never change", still can't be modeled. This ADR doesn't change that.

## Considered Options

- **Several aggregates per Component**, so that the Component is the module. Rejected: a yellow box would hide several state machines, and "it has a delivery address" wouldn't say which one is meant.
- **Remove the word "module" and put nothing in its place.** Rejected: each coding agent would invent the top level of the code, and each differently.
- **Assign each Component to a Bounded Context.** Rejected: one Model could then mix two languages, and hold two Components of the same name.
- **Models without a Bounded Context**, until someone chooses one. Rejected: every rule would need a second case, and DDD knows no such model.
- **Go on choosing single Models for an export.** Rejected: if one is missing, so are Commands of the Components it shares with others.
- **Modules inside Modules** instead of Bounded Contexts. Rejected: they share one language, but "Order" means one thing in Purchasing and another in Ordering.
- **Dictate Bounded Contexts.** Rejected: a Statement in one Model would change what all Models share, and Undo would have to do so too.
- **Call another Bounded Context through a Gateway.** Rejected: within one application, a Command still reaches the Component by a direct call. How packages avoid importing each other in a circle is left to the mapping rules.

# An Element has one original, and other Models refer to it

A Domain Event, Command or Read Model can matter to several Models of a Room: "Order Placed" happens in the order Model and starts the kitchen Model. It has one original, in the Model where it is produced or handled, and only the original has fields. An Element in another Model refers to it by Model number and Element ID, and shows the original's name and fields. A field of type ID can refer in the same way to an aggregate or Entity in another Model. We chose this so that a coding agent gets exactly one description of what passes between two Models. Decided in #66.

**Since #133, a Component can have its original in another Model too** ([ADR 0027](0027-a-bounded-context-belongs-to-the-room.md)). Three things differ there. The Models must belong to the same Bounded Context. Claude makes the reference by itself if the names are equal. And only the state of the Component is dictated at the original: a Model that refers to it has Commands of its own for it, with their Domain Events. If the reference ends, the Component gets no copies of the fields.

## Consequences

- ADR 0013 still holds. The Element and its original are the same Element, seen in two Models, so no fields are shared between different Elements.
- A change to the original shows at once in every Model that refers to it. Those Models are not written to: their Statements, version and Undo stay as they are. Only their drawings have to be renewed.
- Removing an original is never blocked. The Elements that refer to it stay, marked as a gap that is computed, not stored. If Undo brings the original back, the references work again.
- A Statement changes only the Model it was dictated in. Fields of the original can't be changed from another Model.
- References stay inside one Room. A reference to another Room would have to store its link, and whoever has the link may enter (ADR 0004).
- A reference holds only a Model number, never a Room. It is looked up among the Models of the Room that the Statement was dictated in, so it can't lead into another Room, whatever Claude returns.
- A reference is made to the original itself. If that original is given a reference later, the older reference goes on from there. If Models end up referring to each other in a circle, as after an Undo, there is no original, and all of them are marked as if it had been removed.
- Claude's changes are applied a second time when the Statement is completed, to the Room's Models as they are then. If an original is gone by then, Claude is asked again. Changes to the Models of one Room are saved one after the other, so that two Models never start to refer to each other without knowing it, and a Model that just began to refer to another is drawn again when that one changes.
- How the Element is produced or handled is modeled at the original only. The Model that refers to it has no such Link.

## Considered Options

- **Each Model describes the Element with fields of its own.** Rejected: the descriptions can drift apart, and a coding agent would have to guess how one maps to the other.
- **Copy the fields when the reference is made.** Rejected for the same reason: the copies are independent from then on.
- **Draw the other Model as a System.** Rejected: two places would say who handles a Command, and they could contradict each other. This is about a dictated System. If the original is in another Bounded Context, Dictastorm now draws that one as a System. It is computed from the original each time and never stored, so there is still only one place ([ADR 0027](0027-a-bounded-context-belongs-to-the-room.md)).
- **A Hot Spot in the other Model when an original is removed.** Rejected: a Statement in one Model would write into another, where someone may be working.

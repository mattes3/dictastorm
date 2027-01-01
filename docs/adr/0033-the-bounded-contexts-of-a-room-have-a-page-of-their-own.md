# The Bounded Contexts of a Room have a page of their own

Modelers edited the Bounded Contexts and Modules of a Room in the Room dialog, like the Walls. That made the dialog overcrowded, and it was the wrong place: the name, the links, the API Key and the Walls are about running the Room, but Bounded Contexts and Modules are about the domain. Modelers find them while they model. We decided that they have a page of the Room, which shows them side by side, each with its Models and its Modules. Modelers add, rename and remove them there, and only there. This replaces only the sentence in [ADR 0027](0027-a-bounded-context-belongs-to-the-room.md) that says they do it in the Room dialog. Decided in #157.

## Consequences

- The page has the space to show which Models belong to a Bounded Context, so Modelers see why one can't be removed.
- Whoever edits the list leaves the Wall or the Model for it. Both link to the page.
- Hot Spots that are already in Models still say "Room dialog". They aren't rewritten, because a Model changes only by Statements.
- Whoever came by the read-only link doesn't get the page, because its URLs contain the Room's ID ([ADR 0032](0032-a-room-can-be-read-by-a-link-of-its-own.md)).

## Considered Options

- **Tabs in the Room dialog.** Rejected: the dialog would be shorter, but the domain would still be hidden among settings, without space for the Models.
- **Leave the section in the Room dialog.** Rejected: with each Bounded Context and each Module, the dialog gets longer, and it can't show what belongs to them.

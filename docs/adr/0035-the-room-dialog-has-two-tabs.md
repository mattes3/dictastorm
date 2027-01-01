# The Room dialog has two tabs, and Walls are changed on the Wall

After the Bounded Contexts got a page of their own ([ADR 0033](0033-the-bounded-contexts-of-a-room-have-a-page-of-their-own.md)), the Room dialog was still one long column: name, invite link, read-only link, API Key and Walls. The list of invited Modelers, which grows with the group, pushed the rest down. We decided two things:

- The Walls leave the dialog. The Wall page already adds one with +, and now also renames the one that is shown, with ✎ beside it.
- The rest is on two tabs. **General** has the Room's name and its API Key. **Access** has the invite link with the invited Modelers, and the read-only link.

Decided in #164.

ADR 0033 rejected tabs as a place for the Bounded Contexts, because they are about the domain. That still holds. These tabs only part the settings of the Room.

## Consequences

- To rename a Wall, a Modeler opens it first.
- The server says which tab is open: a change answers with the tab that it was made on, and the dialog always opens on General. That is also where the "No API Key" badge leads.

## Considered Options

- **One column without the Walls.** Rejected: the list of invited Modelers would still stand between the name and the API Key.
- **Keep renaming Walls in the dialog.** Rejected: adding and renaming would be in two places.

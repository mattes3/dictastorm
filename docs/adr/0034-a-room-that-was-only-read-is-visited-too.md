# A Room that was only read is visited too

[ADR 0032](0032-a-room-can-be-read-by-a-link-of-its-own.md) says that opening a read-only link records no visit, because "Rooms you visited" linked to a Room by its ID. So a logged-in Modeler who got such a link had to keep it themselves. We decided that opening it now records a visit, and that the list leads back by the read-only link that they used. This amends ADR 0032. Decided in #160.

## One entry per Room, and its way back is computed

A visit keeps two facts: whether the Modeler ever entered the Room, and the secret of the read-only link that they used last. Neither replaces the other. `wayBack` in `src/domain/visits.ts` looks at both each time the list is shown:

1. Whoever entered the Room, and may enter it now, gets its normal link.
2. Otherwise, they get the read-only link that they used, if it is still that of the Room. The entry is marked "read-only".
3. Otherwise, the entry can't be clicked and says why: they need an invite link, or, if they only ever read the Room, the link is gone.

So while a Room is restricted, a Modeler who isn't invited gets back to it read-only. They have the normal link again once they can enter.

## What the start page doesn't give away

- **The ID of a Room that the Modeler only read.** It gives write access to an open Room. The type `WayBack` has the ID only in the case where they may have it. Each entry has a random ID of its own (a UUID), and the form that takes it off the list posts that.
- **A new read-only link.** The old secret stays with the visit and is only compared with the current one. If the list led to the new link, replacing it would shut nobody out. The entry works again once the Modeler opens the new link.
- **A new name of the Room.** The entry keeps the one from the last visit, of either kind.

## Consequences

- A visit still gives no access. The read-only link is checked at each request, as before.
- Whoever only read a Room has no access to lose, so the Room dialog doesn't name them before the Room is restricted.
- The secret of a read-only link is now also kept with the visits, and the start page of a logged-in Modeler has it. Browsers don't keep that page. An old secret opens nothing.
- Without a login, nothing is recorded, and a poll is no visit.

## Considered Options

- **Two entries for a Room that was entered and read.** Rejected: the list would have the same Room twice, and one would often be of no use.
- **Keep only that the Modeler read the Room, and link to its current read-only link.** Rejected: see above.
- **Forget the entry when the link is replaced or removed.** Rejected: the Room would disappear without a reason.
- **Keep the Room's ID in the form, for Rooms that were entered.** Rejected: one form for all entries can't get it wrong.

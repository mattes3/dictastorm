# A Room can be read by a link of its own

Whoever gets into a Room can also change it. A group can't show its Models to a stakeholder without also letting them dictate, take off Models and spend the API Key. We decided that a Room can have a read-only link. Whoever follows it sees all Walls and Models, and can't change anything. This amends [ADR 0031](0031-a-room-can-be-restricted-to-invited-modelers.md). Decided in #159.

_Amended by [ADR 0034](0034-a-room-that-was-only-read-is-visited-too.md): opening the link while logged in records a visit, and "Rooms you visited" leads back to the link._

## The link

- It has a random secret of its own, in a table of its own. Neither the Room's ID nor the secret of the invite link works in its place, or the other way round.
- A Room has none until a Modeler creates one. Whoever may enter the Room may create, replace and remove it, as with the invite link.
- It also works while the Room is restricted, and where login is switched off. "Restricted" then says who may enter and change the Room. The Room dialog says that whoever has the link can read the Room without being invited.
- Restricting an open Room and removing an invited Modeler remove the link, because somebody who should stay out may have copied it. It isn't replaced as the invite link is: a Room needs an invite link, but not this one.

## The secret stays in the path

The Room's ID gives write access to an open Room, so a reader must never get it. The read-only link therefore can't redirect to the Room's own URLs, as the invite link does. Everything a reader opens is below `/app/read/<secret>`, and the server finds the Room from the secret.

- Below it are only routes that read. They share their handlers with the Room's own routes. A route that changes something has to be added to the others, so it can't get here by accident.
- One middleware checks each request: the secret is that of a Room's link now, and the Room isn't closed. So an open page is refused at its next action or poll once the link is replaced or removed.
- The pages build their URLs from the way they got into the Room, and not from its ID. By the read-only link, they leave out every control that changes something, and the whole Room dialog.

## Consequences

- The secret is in the address bar, in the browser's history and in the logs of proxies, unlike that of an invite link. It only lets somebody read, and it can be replaced.
- The pages send `Referrer-Policy: no-referrer`, so other sites don't get the link. Plausible gets it, as it gets the normal links of Rooms, because whoever runs the installation chooses it. It still counts these pages: its script sends the page's URL in the request itself, and needs no `Referer`.
- Browsers ask again for each drawing, as in a restricted Room.
- Opening the link records no visit, because "Rooms you visited" links to a Room by its ID.
- Whoever has a normal link to an open Room can still change it. Only restricting the Room stops that.
- The link can be passed on. It can be replaced for everyone, but one reader can't be shut out.

## Considered Options

- **A role for each Modeler.** Rejected: readers would need a login, and somebody would have to manage the roles.
- **The Room's own URLs with a cookie that says "read-only".** Rejected: the reader would have the Room's ID, and only had to delete the cookie.
- **Copies of the handlers for readers.** Rejected: what readers see would soon differ from what Modelers see.

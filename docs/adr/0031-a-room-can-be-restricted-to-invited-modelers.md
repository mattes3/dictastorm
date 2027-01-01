# A Room can be restricted to invited Modelers

Whoever has a Room's link may read its Models and spend its API Key, for ever. A group can't keep out somebody who found an old link. Since Modelers can log in ([ADR 0030](0030-modelers-may-log-in-with-a-mailed-code.md)), a Room can let in only certain people. We decided that Modelers can restrict a Room, and that then only invited Modelers may enter it. Decided in #151.

_Amended by [ADR 0032](0032-a-room-can-be-read-by-a-link-of-its-own.md): "restricted" says who may enter and change a Room. Whoever has its read-only link may still read it._

## Visited and invited are two facts

A visit says where a Modeler was. An invitation says where they may go. A Modeler is invited when they open the Room's invite link and are logged in, when they start the Room while logged in, or when they restrict it. If a visit gave access too, everybody who found an old link before would keep it.

## The invite link

- It has a random secret of its own. The Room's ID is in every URL of the Room, so it can't be replaced. The secret can.
- The link doesn't have the Room's ID in it, so a link that was replaced leads nowhere.
- The secret is in no other URL. A Modeler who has to log in first takes it along in a cookie that lasts an hour and is sent only to `/app/invite`. A query string would end up in the logs of proxies.
- The pages about an invite link load no Plausible and send no `Referer`. In a Room, only the Room dialog has the link, and only once it is opened.
- The secret is kept as it is, because the Room dialog shows it again. It is in a table of its own, so that reading a Room never reads it.

## No owner

Any logged-in Modeler may restrict an open Room, and any invited Modeler may invite, remove others and lift the restriction. An owner may leave the group, and then nobody could manage the Room. Nobody can remove themselves. If all invited Modelers deleted their logins, the Admin can lift the restriction.

## Where the check is

One middleware in the web adapter checks every URL that begins with a Room's ID. It is not in `openRoom`, because the jobs use that too and have no Modeler: Statements that wait when a Room is restricted are still processed. The middleware reads the whole request first and only then asks. So a Modeler who is removed while they are still sending gets nothing.

Whatever changes who may enter takes the Room's turn ([ADR 0021](0021-row-locks-keep-a-closed-or-erased-room-from-changing.md)) and checks again after that. An invite link that is opened while it is replaced works before that or not at all. Setting an API Key checks again in the same way, because Claude is asked between the first check and the write. Of two Modelers who remove each other, only one succeeds.

## Consequences

- A Room that exists already is open, has an invite link, and nobody is invited to it.
- Everyone in a Room sees the names of the invited Modelers and the dates of their invitations, never their email addresses.
- Restricting an open Room replaces the invite link, because anybody in the Room could copy it before. Otherwise a stranger who did so could still get themselves invited. The price is that a link already sent to colleagues stops working, so the Room dialog says so before restricting. Restricting a Room that is restricted already keeps the link. Removing somebody replaces it too.
- Browsers keep no page of a Room. In a restricted Room, they also ask again for each drawing, which costs a request but no new download while it is the same. A drawing that a browser fetched while the Room was open may stay in its cache.
- Where login is switched off, a restricted Room stays shut, even for its invite link. Only the Admin can open it.
- The admin pages show that a Room is restricted, but never its invite link ([ADR 0020](0020-the-admin-logs-in-with-one-secret-from-the-environment.md)).

## Considered Options

- **Everybody who visited stays in.** Rejected: see above.
- **A new Room ID instead of a secret.** Rejected: every bookmark and every link to a Model would break, also for those who may stay.
- **Show email addresses of invited Modelers.** Rejected: they are clear, but everyone in the Room would see them. Two Modelers of the same name can usually be told apart by the date.
- **Invite by email address.** Rejected: someone would have to type each address, and Dictastorm would keep addresses of people who never came.
- **A password for the Room.** Rejected: it can be passed on like a link, and removing one Modeler would mean a new password for all.

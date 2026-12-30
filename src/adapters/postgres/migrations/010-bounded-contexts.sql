-- A Room has Bounded Contexts, and each Model belongs to exactly one of them (#130, ADR 0027).

-- Names are unique in a Room, ignoring case. No index checks that: every change to this table takes the
-- Room's turn (ADR 0021), so the check that comes before it still holds.
CREATE TABLE bounded_contexts (
    room text NOT NULL REFERENCES rooms (id) ON DELETE CASCADE,
    number integer NOT NULL,
    name text NOT NULL,
    PRIMARY KEY (room, number)
);

-- Every Room from before gets the Bounded Context that a new Room starts with, and all its Models belong
-- to it, also those taken off. The defaults are only for these rows.
INSERT INTO bounded_contexts (room, number, name) SELECT id, 1, 'Default context' FROM rooms;

ALTER TABLE rooms ADD COLUMN next_bounded_context integer NOT NULL DEFAULT 2;
ALTER TABLE rooms ALTER COLUMN next_bounded_context DROP DEFAULT;

ALTER TABLE models ADD COLUMN bounded_context integer NOT NULL DEFAULT 1;
ALTER TABLE models ALTER COLUMN bounded_context DROP DEFAULT;
-- With the Room in it, a Model never gets a Bounded Context of another Room.
ALTER TABLE models ADD FOREIGN KEY (room, bounded_context) REFERENCES bounded_contexts (room, number);

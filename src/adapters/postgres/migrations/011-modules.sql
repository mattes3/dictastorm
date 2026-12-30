-- A Bounded Context can be divided into Modules (#135, ADR 0027). A Model stores only the number of a Module, so a
-- Module can always be removed: no foreign key leads here.

-- Names are unique in a Bounded Context, ignoring case. As for its own name, no index checks that: every change to
-- this table takes the Room's turn (ADR 0021).
CREATE TABLE modules (
    room text NOT NULL,
    number integer NOT NULL,
    bounded_context integer NOT NULL,
    name text NOT NULL,
    PRIMARY KEY (room, number),
    FOREIGN KEY (room, bounded_context) REFERENCES bounded_contexts (room, number) ON DELETE CASCADE
);

-- The default is only for the Rooms from before.
ALTER TABLE rooms ADD COLUMN next_module integer NOT NULL DEFAULT 1;
ALTER TABLE rooms ALTER COLUMN next_module DROP DEFAULT;

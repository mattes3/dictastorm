-- The Rooms that Modelers with a Login visited (#150).

-- A visit records where a Modeler was. It never gives access to the Room.
CREATE TABLE visits (
    login text NOT NULL REFERENCES logins (id) ON DELETE CASCADE,
    room text NOT NULL REFERENCES rooms (id) ON DELETE CASCADE,
    -- The Room's name at the last visit. The Modeler doesn't see a new one before they enter the Room again.
    room_name text NOT NULL,
    visited_at timestamptz NOT NULL,
    PRIMARY KEY (login, room)
);

-- For erasing a Room.
CREATE INDEX visits_room_idx ON visits (room);

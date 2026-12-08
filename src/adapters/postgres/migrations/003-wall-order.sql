-- Each Wall has an order for its Models, and Wall names are unique in a Room, ignoring case (#40).

ALTER TABLE walls
    ADD COLUMN model_order text NOT NULL DEFAULT 'alphabetic'
        CHECK (model_order IN ('alphabetic', 'oldestFirst', 'newestFirst'));

-- RoomService checks the name first; this catches two Modelers adding the same name at once.
CREATE UNIQUE INDEX walls_name_unique_in_room ON walls (room, lower(name));

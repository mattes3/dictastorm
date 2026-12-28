-- What the admin pages need (#114).

-- A Room's ID is its link, so the admin pages know a Room by a number of its own. Rooms that exist
-- already get one too.
ALTER TABLE rooms ADD COLUMN admin_number integer GENERATED ALWAYS AS IDENTITY UNIQUE;

-- Since when a Statement has its status. Null for a Statement whose status is from before this version.
ALTER TABLE statements ADD COLUMN since timestamptz;

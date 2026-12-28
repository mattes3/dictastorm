-- Closing, reopening and erasing a Room (#115).

-- Since when a Room is closed. Null while Modelers may enter it.
ALTER TABLE rooms ADD COLUMN closed_at timestamptz;

-- A Statement that Claude was working on when the Admin closed its Room.
ALTER TABLE statements DROP CONSTRAINT statements_failure_check;
ALTER TABLE statements ADD CONSTRAINT statements_failure_check
    CHECK (failure IN ('noApiKey', 'apiKeyRefused', 'outOfCredit', 'claudeBusy', 'roomClosed', 'statement'));

-- `state.json` is moved once per installation: the marker stays when First Room Ever is erased.
ALTER TABLE state_file_moved DROP CONSTRAINT state_file_moved_room_fkey;
ALTER TABLE state_file_moved ALTER COLUMN room DROP NOT NULL;
ALTER TABLE state_file_moved ADD CONSTRAINT state_file_moved_room_fkey
    FOREIGN KEY (room) REFERENCES rooms (id) ON DELETE SET NULL;

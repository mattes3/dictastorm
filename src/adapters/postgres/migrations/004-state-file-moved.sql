-- The marker for moving `state.json` into First Room Ever (#46): one row at most, written in the
-- transaction that moves it, so it is moved once however many processes start.

CREATE TABLE state_file_moved (
    only_row boolean PRIMARY KEY DEFAULT true CHECK (only_row),
    room text NOT NULL REFERENCES rooms (id) ON DELETE CASCADE,
    moved_at timestamptz NOT NULL DEFAULT now()
);

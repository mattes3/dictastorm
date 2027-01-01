-- The read-only link of a Room (#159, ADR 0032).

-- Its secret, for each Room that has one. Apart from `rooms` and `invite_links`, so that reading a Room never reads it,
-- and neither link works as the other.
CREATE TABLE read_only_links (
    room text PRIMARY KEY REFERENCES rooms (id) ON DELETE CASCADE,
    secret text NOT NULL UNIQUE
);

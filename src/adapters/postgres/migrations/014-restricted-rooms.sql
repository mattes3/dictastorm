-- Restricting a Room to invited Modelers (#151, ADR 0031).

-- While it is true, only invited Modelers may enter the Room.
ALTER TABLE rooms ADD COLUMN restricted boolean NOT NULL DEFAULT false;

-- The secret of each Room's invite link. Apart from `rooms`, so that reading a Room never reads it.
CREATE TABLE invite_links (
    room text PRIMARY KEY REFERENCES rooms (id) ON DELETE CASCADE,
    secret text NOT NULL UNIQUE
);

-- Every Room from before gets one: 22 base64url characters from 122 random bits, out of Postgres' strong generator.
INSERT INTO invite_links (room, secret)
    SELECT id, rtrim(translate(encode(uuid_send(gen_random_uuid()), 'base64'), '+/', '-_'), '=') FROM rooms;

-- Who is invited to a Room.
CREATE TABLE invitations (
    room text NOT NULL REFERENCES rooms (id) ON DELETE CASCADE,
    login text NOT NULL REFERENCES logins (id) ON DELETE CASCADE,
    -- What the Room dialog knows the invitation by, instead of the Login's ID.
    number integer GENERATED ALWAYS AS IDENTITY UNIQUE,
    invited_at timestamptz NOT NULL,
    PRIMARY KEY (room, login)
);

-- For deleting a Login.
CREATE INDEX invitations_login_idx ON invitations (login);

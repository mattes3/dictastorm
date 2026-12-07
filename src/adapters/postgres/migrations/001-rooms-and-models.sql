-- Rooms, Walls, Models, Statements and API Keys (ADR 0006).

CREATE TABLE rooms (
    id text PRIMARY KEY,
    name text NOT NULL,
    next_wall integer NOT NULL,
    next_model integer NOT NULL,
    api_key_hint text,
    -- When the API Key was deleted after 30 days without use.
    api_key_deleted_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE walls (
    room text NOT NULL REFERENCES rooms (id) ON DELETE CASCADE,
    number integer NOT NULL,
    name text NOT NULL,
    position integer NOT NULL,
    PRIMARY KEY (room, number)
);

CREATE TABLE models (
    room text NOT NULL REFERENCES rooms (id) ON DELETE CASCADE,
    number integer NOT NULL,
    wall integer NOT NULL,
    position integer NOT NULL,
    taken_off_at timestamptz,
    model jsonb NOT NULL,
    version integer NOT NULL,
    PRIMARY KEY (room, number),
    FOREIGN KEY (room, wall) REFERENCES walls (room, number)
);

CREATE TABLE statements (
    room text NOT NULL,
    model integer NOT NULL,
    id text NOT NULL,
    position integer NOT NULL,
    text text NOT NULL,
    modeler text NOT NULL,
    status text NOT NULL CHECK (status IN ('pending', 'processing', 'done', 'failed')),
    summary text,
    error text,
    model_before jsonb,
    PRIMARY KEY (room, model, id),
    FOREIGN KEY (room, model) REFERENCES models (room, number) ON DELETE CASCADE
);

CREATE TABLE api_keys (
    room text PRIMARY KEY REFERENCES rooms (id) ON DELETE CASCADE,
    api_key text NOT NULL,
    last_used_at timestamptz NOT NULL
);

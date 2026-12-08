-- The drawings: one SVG or error per Model and View, the projection of modelChanged (ADR 0009).

CREATE TABLE drawings (
    room text NOT NULL,
    model integer NOT NULL,
    view text NOT NULL CHECK (view IN ('time', 'responsibility')),
    -- The Model version the drawing was drawn from.
    version integer NOT NULL,
    -- Null when the View had nothing to draw; after a failure, the last good SVG.
    svg text,
    error text,
    PRIMARY KEY (room, model, view),
    FOREIGN KEY (room, model) REFERENCES models (room, number) ON DELETE CASCADE
);

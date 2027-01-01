-- Visits by a read-only link (#160, ADR 0034).

ALTER TABLE visits
    -- What the start page knows a visited Room by, instead of the Room's ID.
    ADD COLUMN entry uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,
    -- Whether the Modeler ever entered the Room, and didn't only read it. Every visit from before did.
    ADD COLUMN entered boolean NOT NULL DEFAULT true,
    -- The secret of the read-only link that the Modeler used last. It stays when the Room gets another link, so that
    -- this entry doesn't lead to that one.
    ADD COLUMN read_only_secret text,
    ADD CHECK (entered OR read_only_secret IS NOT NULL);

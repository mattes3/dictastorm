-- A drawing is of a diagram and is recognised by its content (#88, ADR 0009). A diagram is one of the
-- two Views, and later also the inside of one Element, so its key is no longer limited to the Views.
ALTER TABLE drawings DROP CONSTRAINT drawings_view_check;
ALTER TABLE drawings RENAME COLUMN view TO diagram;

-- The hash of the `.puml` that `svg` was drawn from; null without an SVG.
ALTER TABLE drawings ADD COLUMN hash text;

-- What an older drawing was drawn from isn't known. It gets a value that no hash equals, so it keeps
-- showing and is drawn again after the Model's next change.
UPDATE drawings SET hash = 'version-' || version WHERE svg IS NOT NULL;

ALTER TABLE drawings ADD CONSTRAINT drawings_hash_with_svg CHECK ((hash IS NULL) = (svg IS NULL));

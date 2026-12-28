-- The diagram that was open when the Statement was submitted (#92): the ID of the Component, Policy or
-- System the Modeler was inside, or null for a View. Every older Statement counts as dictated in a View.
ALTER TABLE statements ADD COLUMN inside text;

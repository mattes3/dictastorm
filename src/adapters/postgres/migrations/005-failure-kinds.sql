-- The kind of a failed Statement's failure, and whether Claude refused the Room's API Key (#31, #44).

ALTER TABLE statements ADD COLUMN failure text
    CHECK (failure IN ('noApiKey', 'apiKeyRefused', 'outOfCredit', 'claudeBusy', 'statement'));

-- A Statement that failed before failures had kinds: one that failed for want of an API Key says
-- so, in the words of #43 or in the interim words from before Rooms had API Keys of their own.
-- Every other one failed for its own reason and keeps its message.
UPDATE statements
SET failure = 'noApiKey',
    error = 'This Room has no API Key. Paste one, and this Model goes on by itself.'
WHERE status = 'failed'
  AND (error LIKE 'This Room has no API Key%' OR error = 'Dictastorm has no API Key to ask Claude with.');

UPDATE statements SET failure = 'statement' WHERE status = 'failed' AND failure IS NULL;

-- Set when a Statement fails because Claude refused the key, and cleared when a key is set or removed.
ALTER TABLE rooms ADD COLUMN api_key_refused boolean NOT NULL DEFAULT false;

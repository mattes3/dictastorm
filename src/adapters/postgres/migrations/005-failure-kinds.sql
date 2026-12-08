-- The kind of a failed Statement's failure, and whether Claude refused the Room's API Key (#31, #44).

ALTER TABLE statements ADD COLUMN failure text
    CHECK (failure IN ('noApiKey', 'apiKeyRefused', 'outOfCredit', 'claudeBusy', 'statement'));

-- A Statement that failed before failures had kinds: one that failed for want of an API Key says
-- so (#43); every other one failed for its own reason. Both keep their message.
UPDATE statements
SET failure = CASE WHEN error LIKE 'This Room has no API Key%' THEN 'noApiKey' ELSE 'statement' END
WHERE status = 'failed';

-- Set when a Statement fails because Claude refused the key, and cleared when a key is set or removed.
ALTER TABLE rooms ADD COLUMN api_key_refused boolean NOT NULL DEFAULT false;

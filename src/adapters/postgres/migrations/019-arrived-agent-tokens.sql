-- Whether the agent got in with an access token that came with this refresh token (#172). Then that answer did arrive.
-- For refresh tokens from before this migration it is not known, so they count as not arrived until the next access.
ALTER TABLE agent_refresh_tokens ADD COLUMN arrived boolean NOT NULL DEFAULT false;

-- The agents of Rooms, and their connections (#172, ADR 0038).

CREATE TABLE agents (
    id text PRIMARY KEY,
    room text NOT NULL REFERENCES rooms (id) ON DELETE CASCADE,
    login text NOT NULL REFERENCES logins (id) ON DELETE CASCADE,
    name text NOT NULL,
    added_at timestamptz NOT NULL,
    -- The `authorizationCodeId` of the OAuth tokens that count. Null while the agent isn't connected.
    connection text
);

CREATE UNIQUE INDEX agents_name_idx ON agents (room, lower(name));

-- For deleting a Login.
CREATE INDEX agents_login_idx ON agents (login);

-- Better Auth's tables for its OAuth provider, as its CLI would generate them (see migration 012), with our names for the
-- tables. An OAuth token is there only as its hash.

create table "agent_clients" (
    "id" text not null primary key,
    "clientId" text not null unique,
    "clientSecret" text,
    "clientDiscoveryId" text,
    "disabled" boolean,
    "skipConsent" boolean,
    "enableEndSession" boolean,
    "subjectType" text,
    "scopes" jsonb,
    "clientCredentialsScopes" jsonb,
    "userId" text references "logins" ("id") on delete cascade,
    "createdAt" timestamptz,
    "updatedAt" timestamptz,
    "name" text,
    "uri" text,
    "icon" text,
    "contacts" jsonb,
    "tos" text,
    "policy" text,
    "softwareId" text,
    "softwareVersion" text,
    "softwareStatement" text,
    "redirectUris" jsonb not null,
    "postLogoutRedirectUris" jsonb,
    "backchannelLogoutUri" text,
    "backchannelLogoutSessionRequired" boolean,
    "tokenEndpointAuthMethod" text,
    "applicationType" text,
    "jwks" text,
    "jwksUri" text,
    "grantTypes" jsonb,
    "responseTypes" jsonb,
    "requirePKCE" boolean,
    "dpopBoundAccessTokens" boolean,
    "referenceId" text,
    "metadata" jsonb
);

create table "agent_resources" (
    "id" text not null primary key,
    "identifier" text not null unique,
    "name" text not null,
    "accessTokenTtl" integer,
    "refreshTokenTtl" integer,
    "signingAlgorithm" text,
    "signingKeyId" text,
    "allowedScopes" jsonb,
    "customClaims" jsonb,
    "dpopBoundAccessTokensRequired" boolean,
    "disabled" boolean,
    "createdAt" timestamptz,
    "updatedAt" timestamptz,
    "policyVersion" integer,
    "metadata" jsonb
);

create table "agent_client_resources" (
    "id" text not null primary key,
    "clientId" text not null references "agent_clients" ("clientId") on delete cascade,
    "resourceId" text not null references "agent_resources" ("identifier") on delete cascade,
    "metadata" jsonb,
    "createdAt" timestamptz
);

create table "agent_refresh_tokens" (
    "id" text not null primary key,
    "token" text not null unique,
    "clientId" text not null references "agent_clients" ("clientId") on delete cascade,
    "sessionId" text references "login_sessions" ("id") on delete set null,
    "userId" text not null references "logins" ("id") on delete cascade,
    "referenceId" text,
    "authorizationCodeId" text,
    "resources" jsonb,
    "requestedUserInfoClaims" jsonb,
    "expiresAt" timestamptz not null,
    "createdAt" timestamptz not null,
    "revoked" timestamptz,
    "rotatedAt" timestamptz,
    "rotationReplayResponse" text,
    "rotationReplayExpiresAt" timestamptz,
    "authTime" timestamptz,
    "confirmation" jsonb,
    "scopes" jsonb not null
);

create table "agent_access_tokens" (
    "id" text not null primary key,
    "token" text not null unique,
    "clientId" text not null references "agent_clients" ("clientId") on delete cascade,
    "sessionId" text references "login_sessions" ("id") on delete set null,
    "userId" text references "logins" ("id") on delete cascade,
    "referenceId" text,
    "authorizationCodeId" text,
    "resources" jsonb,
    "requestedUserInfoClaims" jsonb,
    "refreshId" text references "agent_refresh_tokens" ("id") on delete cascade,
    "expiresAt" timestamptz not null,
    "createdAt" timestamptz not null,
    "revoked" timestamptz,
    "confirmation" jsonb,
    "scopes" jsonb not null
);

create table "agent_consents" (
    "id" text not null primary key,
    "clientId" text not null references "agent_clients" ("clientId") on delete cascade,
    "userId" text references "logins" ("id") on delete cascade,
    "referenceId" text,
    "resources" jsonb,
    "requestedUserInfoClaims" jsonb,
    "scopes" jsonb not null,
    "createdAt" timestamptz not null,
    "updatedAt" timestamptz not null
);

create table "agent_client_assertions" (
    "id" text not null primary key,
    "expiresAt" timestamptz not null
);

create index "agent_clients_userId_idx" on "agent_clients" ("userId");
create index "agent_client_resources_clientId_idx" on "agent_client_resources" ("clientId");
create index "agent_client_resources_resourceId_idx" on "agent_client_resources" ("resourceId");
create index "agent_refresh_tokens_clientId_idx" on "agent_refresh_tokens" ("clientId");
create index "agent_refresh_tokens_sessionId_idx" on "agent_refresh_tokens" ("sessionId");
create index "agent_refresh_tokens_userId_idx" on "agent_refresh_tokens" ("userId");
create index "agent_refresh_tokens_authorizationCodeId_idx" on "agent_refresh_tokens" ("authorizationCodeId");
create index "agent_access_tokens_clientId_idx" on "agent_access_tokens" ("clientId");
create index "agent_access_tokens_sessionId_idx" on "agent_access_tokens" ("sessionId");
create index "agent_access_tokens_userId_idx" on "agent_access_tokens" ("userId");
create index "agent_access_tokens_authorizationCodeId_idx" on "agent_access_tokens" ("authorizationCodeId");
create index "agent_access_tokens_refreshId_idx" on "agent_access_tokens" ("refreshId");
create index "agent_consents_clientId_idx" on "agent_consents" ("clientId");
create index "agent_consents_userId_idx" on "agent_consents" ("userId");
create unique index "agent_client_resources_clientId_resourceId_uidx" on "agent_client_resources" ("clientId", "resourceId");

-- What belongs to an agent goes with it. Its address is in `agent_resources`, under the agent's own ID. Its OAuth tokens get
-- their `referenceId` once the agent is connected.
ALTER TABLE agent_resources ADD FOREIGN KEY (id) REFERENCES agents (id) ON DELETE CASCADE;
ALTER TABLE agent_refresh_tokens ADD FOREIGN KEY ("referenceId") REFERENCES agents (id) ON DELETE CASCADE;
ALTER TABLE agent_access_tokens ADD FOREIGN KEY ("referenceId") REFERENCES agents (id) ON DELETE CASCADE;
CREATE INDEX agent_refresh_tokens_agent_idx ON agent_refresh_tokens ("referenceId");
CREATE INDEX agent_access_tokens_agent_idx ON agent_access_tokens ("referenceId");

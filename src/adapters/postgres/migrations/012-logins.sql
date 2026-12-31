-- The logins of Modelers (#149, ADR 0030).

-- Better Auth's tables, as its CLI generated them, with our names for the tables. `logins (id)` is what other tables
-- refer to, with ON DELETE CASCADE, so that everything a login brought goes when the Modeler deletes it. To see what
-- a new version of Better Auth needs, write a file that exports `auth(...)` from `better-auth.ts` as `auth`, with a
-- pool on a migrated database, and run `bunx auth@<version> generate --config <file> --output new.sql`.

create table "logins" (
    "id" text not null primary key,
    "name" text not null,
    "email" text not null unique,
    "emailVerified" boolean not null,
    "image" text,
    "createdAt" timestamptz default CURRENT_TIMESTAMP not null,
    "updatedAt" timestamptz default CURRENT_TIMESTAMP not null
);

create table "login_sessions" (
    "id" text not null primary key,
    "expiresAt" timestamptz not null,
    "token" text not null unique,
    "createdAt" timestamptz default CURRENT_TIMESTAMP not null,
    "updatedAt" timestamptz not null,
    "ipAddress" text,
    "userAgent" text,
    "userId" text not null references "logins" ("id") on delete cascade
);

create table "login_accounts" (
    "id" text not null primary key,
    "accountId" text not null,
    "providerId" text not null,
    "userId" text not null references "logins" ("id") on delete cascade,
    "accessToken" text,
    "refreshToken" text,
    "idToken" text,
    "accessTokenExpiresAt" timestamptz,
    "refreshTokenExpiresAt" timestamptz,
    "scope" text,
    "password" text,
    "createdAt" timestamptz default CURRENT_TIMESTAMP not null,
    "updatedAt" timestamptz not null
);

create table "login_codes" (
    "id" text not null primary key,
    "identifier" text not null,
    "value" text not null,
    "expiresAt" timestamptz not null,
    "createdAt" timestamptz default CURRENT_TIMESTAMP not null,
    "updatedAt" timestamptz default CURRENT_TIMESTAMP not null
);
create index "login_sessions_userId_idx" on "login_sessions" ("userId");
create index "login_accounts_userId_idx" on "login_accounts" ("userId");
create index "login_codes_identifier_idx" on "login_codes" ("identifier");

-- Every login code mailed within the last hour, to limit them. `address` is a keyed hash of the email address.
CREATE TABLE login_code_mails (
    number bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    address text NOT NULL,
    mailed_at timestamptz NOT NULL
);

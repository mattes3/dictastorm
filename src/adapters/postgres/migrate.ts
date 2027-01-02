// Runs the numbered plain `.sql` migrations that have not run yet, each in its own transaction
// (ADR 0006). They are imported as text, so that `bun run build` puts them into the bundle.

import type { SQL } from "bun";
import m001 from "./migrations/001-rooms-and-models.sql" with { type: "text" };
import m002 from "./migrations/002-drawings.sql" with { type: "text" };
import m003 from "./migrations/003-wall-order.sql" with { type: "text" };
import m004 from "./migrations/004-state-file-moved.sql" with { type: "text" };
import m005 from "./migrations/005-failure-kinds.sql" with { type: "text" };
import m006 from "./migrations/006-drawing-hash.sql" with { type: "text" };
import m007 from "./migrations/007-statement-inside.sql" with { type: "text" };
import m008 from "./migrations/008-admin-pages.sql" with { type: "text" };
import m009 from "./migrations/009-closed-rooms.sql" with { type: "text" };
import m010 from "./migrations/010-bounded-contexts.sql" with { type: "text" };
import m011 from "./migrations/011-modules.sql" with { type: "text" };
import m012 from "./migrations/012-logins.sql" with { type: "text" };
import m013 from "./migrations/013-visits.sql" with { type: "text" };
import m014 from "./migrations/014-restricted-rooms.sql" with { type: "text" };
import m015 from "./migrations/015-read-only-links.sql" with { type: "text" };
import m016 from "./migrations/016-read-only-visits.sql" with { type: "text" };
import m017 from "./migrations/017-agents.sql" with { type: "text" };
import m018 from "./migrations/018-agent-questions.sql" with { type: "text" };
import m019 from "./migrations/019-arrived-agent-tokens.sql" with { type: "text" };

/** In order. A migration, once released, is never changed: add a new one. */
const MIGRATIONS: [version: number, sql: string][] = [
    [1, m001],
    [2, m002],
    [3, m003],
    [4, m004],
    [5, m005],
    [6, m006],
    [7, m007],
    [8, m008],
    [9, m009],
    [10, m010],
    [11, m011],
    [12, m012],
    [13, m013],
    [14, m014],
    [15, m015],
    [16, m016],
    [17, m017],
    [18, m018],
    [19, m019],
];

/** Any constant: every process takes this lock, so only one migrates at a time. */
const LOCK = 7_204_118_903;

/** Runs the migrations not run yet; `upTo`, for a test of a later one, stops after that version. */
export async function migrate(sql: SQL, upTo = Number.POSITIVE_INFINITY): Promise<void> {
    for (const [version, text] of MIGRATIONS.filter(([version]) => version <= upTo)) {
        await sql.begin(async (tx) => {
            await tx`SELECT pg_advisory_xact_lock(${LOCK})`;
            await tx`CREATE TABLE IF NOT EXISTS schema_migrations (
                version integer PRIMARY KEY,
                applied_at timestamptz NOT NULL DEFAULT now())`;
            const [done] = await tx`SELECT 1 FROM schema_migrations WHERE version = ${version}`;
            if (done) return;
            await tx.unsafe(text);
            await tx`INSERT INTO schema_migrations (version) VALUES (${version})`;
        });
    }
}

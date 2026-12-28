// The repositories on Bun.sql (ADR 0006, ADR 0007). Each takes the open transaction's `sql` and
// never opens a transaction itself.

import { SQL } from "bun";
import { AsyncResult, Err, None, Ok, type Option, type Result, Some } from "ts-results-es";
import type { UnfinishedStatement } from "../../domain/failed-and-stuck";
import { KINDS_WITH_INSIDE } from "../../domain/inside";
import type { Model } from "../../domain/model";
import {
    type ApiKeyRepository,
    type Drawing,
    type DrawingRepository,
    type ModelInRoom,
    type ModelRef,
    type ModelRepository,
    type ModelTakenOff,
    NOT_FOUND,
    type RoomOverviewRepository,
    type RoomRepository,
    type StoredDrawingOnWall,
    type StoredModel,
    type StoredModelOnWall,
    type WallInRoom,
    type WallRef,
} from "../../domain/repositories";
import {
    type Hanging,
    type Room,
    type RoomApiKey,
    WALL_NAME_TAKEN,
    type Wall,
    type WallNameTaken,
} from "../../domain/room";
import type { ModelOverview, RoomOverview } from "../../domain/room-overview";
import type { State, Statement } from "../../domain/state";
import { insideDiagram, VIEWS, type View } from "../../domain/views";

interface ModelRow {
    room: string;
    number: number;
    wall: number;
    model: Model;
    version: number;
}

interface StatementRow {
    id: string;
    text: string;
    modeler: string;
    inside: string | null;
    status: Statement["status"];
    summary: string | null;
    error: string | null;
    failure: Statement["failure"];
    model_before: Model | null;
    since: Date | null;
}

/** A Room as `rooms` keeps it: what it shows of its API Key in columns of its own. */
type RoomRow = Omit<Room, "apiKey"> & RoomApiKey;

/** The first row a query returned, as a lookup answers it. */
function first<Row, T>(rows: Promise<Row[]>, toValue: (row: Row) => T | Promise<T>): AsyncResult<Option<T>, never> {
    return new AsyncResult(rows.then(async ([row]) => Ok(row === undefined ? None : Some(await toValue(row)))));
}

export function modelRepository(sql: SQL): ModelRepository {
    async function load(row: ModelRow): Promise<StoredModel> {
        const statements: StatementRow[] = await sql`
            SELECT id, text, modeler, inside, status, summary, error, failure, model_before, since
            FROM statements WHERE room = ${row.room} AND model = ${row.number}
            ORDER BY position`;
        return {
            room: row.room,
            model: row.number,
            wall: row.wall,
            version: row.version,
            state: {
                model: row.model,
                statements: statements.map((s) => ({
                    id: s.id,
                    text: s.text,
                    modeler: s.modeler,
                    inside: s.inside,
                    status: s.status,
                    summary: s.summary,
                    error: s.error,
                    failure: s.failure,
                    modelBefore: s.model_before,
                    since: s.since,
                })),
            },
        };
    }

    /** The Room's Models that have a Statement with this status. */
    function inRoomWith(room: string, status: Statement["status"]): AsyncResult<StoredModel[], never> {
        const rows: Promise<ModelRow[]> = sql`
            SELECT m.room, m.number, m.wall, m.model, m.version FROM models m
            WHERE m.room = ${room}
              AND EXISTS (SELECT 1 FROM statements s
                          WHERE s.room = m.room AND s.model = m.number AND s.status = ${status})
            ORDER BY m.number`;
        return new AsyncResult(rows.then(async (found) => Ok(await Promise.all(found.map(load)))));
    }

    /**
     * Writes the Statements: removes those that are gone, adds new ones, and rewrites only those
     * that changed, in one statement each.
     */
    async function writeStatements(ref: ModelRef, statements: Statement[]): Promise<void> {
        const rows = statements.map((s, i) => ({
            id: s.id,
            position: i,
            text: s.text,
            modeler: s.modeler,
            inside: s.inside,
            status: s.status,
            summary: s.summary,
            error: s.error,
            failure: s.failure,
            model_before: s.modelBefore,
            since: s.since,
        }));
        const ids = statements.map((s) => s.id);
        await sql`
            DELETE FROM statements
            WHERE room = ${ref.room} AND model = ${ref.model}
              AND NOT (id = ANY (SELECT jsonb_array_elements_text(${ids}::jsonb)))`;
        if (rows.length === 0) return;
        await sql`
            INSERT INTO statements (room, model, id, position, text, modeler, inside, status, summary, error,
                                    failure, model_before, since)
            SELECT ${ref.room}, ${ref.model}, x.id, x.position, x.text, x.modeler, x.inside, x.status, x.summary,
                   x.error, x.failure, x.model_before, x.since
            FROM jsonb_to_recordset(${rows}::jsonb) AS x(
                id text, position integer, text text, modeler text, inside text, status text, summary text,
                error text, failure text, model_before jsonb, since timestamptz)
            ON CONFLICT (room, model, id) DO UPDATE SET
                position = excluded.position, status = excluded.status, summary = excluded.summary,
                error = excluded.error, failure = excluded.failure, model_before = excluded.model_before,
                since = excluded.since
            WHERE (statements.position, statements.status, statements.summary, statements.error, statements.failure,
                   statements.since)
                IS DISTINCT FROM (excluded.position, excluded.status, excluded.summary, excluded.error,
                                  excluded.failure, excluded.since)`;
    }

    return {
        find(ref) {
            const rows: Promise<ModelRow[]> = sql`
                SELECT room, number, wall, model, version FROM models
                WHERE room = ${ref.room} AND number = ${ref.model}`;
            return first(rows, load);
        },

        async hold(ref) {
            // A statement of its own: only the next one sees what the transaction it waited for wrote.
            await sql`
                SELECT 1 FROM models WHERE room = ${ref.room} AND number = ${ref.model}
                FOR NO KEY UPDATE`;
        },

        keepFromErasing(ref) {
            // Erasing waits for this lock, but writing the Model doesn't. A transaction that writes a drawing
            // before it locks the Model could wait for the one that erases it while that one waits for it.
            const rows: Promise<unknown[]> = sql`
                SELECT 1 FROM models WHERE room = ${ref.room} AND number = ${ref.model}
                FOR KEY SHARE`;
            return new AsyncResult(rows.then((found) => (found.length > 0 ? Ok.EMPTY : Err(NOT_FOUND))));
        },

        onWall(ref) {
            // The Wall shows nothing about failed Statements, so they are not counted.
            const rows: Promise<StoredModelOnWall[]> = sql`
                SELECT m.number, m.version, m.model,
                       (SELECT count(*)::int FROM statements s
                        WHERE s.room = m.room AND s.model = m.number AND s.status <> 'failed') AS "statementCount"
                FROM models m
                WHERE m.room = ${ref.room} AND m.wall = ${ref.wall} AND m.taken_off_at IS NULL
                ORDER BY m.number`;
            return new AsyncResult(rows.then((found) => Ok([...found])));
        },

        takenOff(ref) {
            const rows: Promise<ModelTakenOff[]> = sql`
                SELECT number, model->>'title' AS title, taken_off_at AS "takenOffAt" FROM models
                WHERE room = ${ref.room} AND wall = ${ref.wall} AND taken_off_at IS NOT NULL
                ORDER BY taken_off_at DESC, number DESC`;
            return new AsyncResult(rows.then((found) => Ok([...found])));
        },

        stoppedInRoom: (room) => inRoomWith(room, "failed"),

        processingInRoom: (room) => inRoomWith(room, "processing"),

        inRoom(room) {
            const rows: Promise<ModelInRoom[]> = sql`
                SELECT number, model, taken_off_at IS NOT NULL AS "takenOff" FROM models
                WHERE room = ${room} ORDER BY number`;
            return new AsyncResult(
                rows.then((found) => Ok(found.map(({ number, model, takenOff }) => ({ number, model, takenOff })))),
            );
        },

        findHanging(ref) {
            const rows: Promise<Hanging[]> = sql`
                SELECT wall, position, taken_off_at AS "takenOffAt" FROM models
                WHERE room = ${ref.room} AND number = ${ref.model}`;
            return first(rows, (row) => ({ wall: row.wall, position: row.position, takenOffAt: row.takenOffAt }));
        },

        async saveHanging(ref, hanging) {
            await sql`
                UPDATE models SET wall = ${hanging.wall}, position = ${hanging.position},
                                  taken_off_at = ${hanging.takenOffAt}
                WHERE room = ${ref.room} AND number = ${ref.model}`;
        },

        async create(ref, wall, state) {
            await sql`
                INSERT INTO models (room, number, wall, position, model, version)
                SELECT ${ref.room}, ${ref.model}, ${wall}, coalesce(max(position), 0) + 1, ${state.model}::jsonb, 1
                FROM models WHERE room = ${ref.room} AND wall = ${wall}`;
            await writeStatements(ref, state.statements);
            return { ...ref, wall, state, version: 1 };
        },

        save(ref, state: State, seenVersion) {
            const rows: Promise<{ wall: number; version: number }[]> = sql`
                UPDATE models SET model = ${state.model}::jsonb, version = version + 1
                WHERE room = ${ref.room} AND number = ${ref.model} AND version = ${seenVersion}
                RETURNING wall, version`;
            // No row: another write raised the version first.
            return first(rows, (row) => row)
                .andThen((updated) => updated.toResult({ kind: "versionConflict" as const }))
                .map(async (row) => {
                    await writeStatements(ref, state.statements);
                    return { ...ref, wall: row.wall, state, version: row.version };
                });
        },

        async erase(ref) {
            // Its Statements and drawings go with it: they reference it with ON DELETE CASCADE.
            await sql`DELETE FROM models WHERE room = ${ref.room} AND number = ${ref.model}`;
        },
    };
}

/** Whether Postgres refused a row because its Room has a Wall of that name already (migration 003). */
function isWallNameTaken(thrown: unknown): boolean {
    return (
        thrown instanceof SQL.PostgresError &&
        thrown.errno === UNIQUE_VIOLATION &&
        thrown.constraint === "walls_name_unique_in_room"
    );
}

const UNIQUE_VIOLATION = "23505";

/** Any constant, other than the migrations' lock: every process that moves `state.json` takes it. */
const STATE_FILE_LOCK = 7_204_118_904;

export function roomRepository(sql: SQL): RoomRepository {
    /** The Room, read under `lock`, which may be empty. */
    function find(id: string, lock: SQL.Query<unknown>): AsyncResult<Option<Room>, never> {
        // The API Key's hint, never the key: that is in `api_keys`, which only ApiKeyRepository reads.
        const rows: Promise<RoomRow[]> = sql`
            SELECT id, name, next_wall AS "nextWall", next_model AS "nextModel",
                   api_key_hint AS "hint", api_key_deleted_at AS "deletedAt",
                   api_key_refused AS "refused", closed_at AS "closedAt"
            FROM rooms WHERE id = ${id} ${lock}`;
        return first(
            rows,
            ({ hint, deletedAt, refused, ...room }): Room => ({ ...room, apiKey: { hint, deletedAt, refused } }),
        );
    }

    /**
     * Adds a Wall. RoomService checks its name first; when another Modeler added the same name at
     * the same moment, the unique index refuses it, and the name is taken.
     */
    function createWall(ref: WallRef, wall: Omit<Wall, "number">): AsyncResult<void, WallNameTaken> {
        return unlessNameTaken(sql`
            INSERT INTO walls (room, number, name, position, model_order)
            VALUES (${ref.room}, ${ref.wall}, ${wall.name}, ${wall.position}, ${wall.order})`);
    }

    /** Turns the unique index's refusal of a Wall name into `WALL_NAME_TAKEN`; anything else throws on. */
    function unlessNameTaken(written: Promise<unknown>): AsyncResult<void, WallNameTaken> {
        return new AsyncResult(
            written.then(
                (): Result<void, WallNameTaken> => Ok.EMPTY,
                (thrown: unknown) => {
                    if (isWallNameTaken(thrown)) return Err(WALL_NAME_TAKEN);
                    throw thrown;
                },
            ),
        );
    }

    return {
        find: (id) => find(id, sql``),

        // `takeTurn` doesn't wait for this lock, but `hold` does. Whoever waited reads the Room as it is then.
        enter: (id) => find(id, sql`FOR KEY SHARE`),

        async hold(room) {
            await sql`SELECT 1 FROM rooms WHERE id = ${room} FOR UPDATE`;
        },

        async setClosedAt(room, closedAt) {
            await sql`UPDATE rooms SET closed_at = ${closedAt} WHERE id = ${room}`;
        },

        closedBy(by) {
            const rows: Promise<{ number: number }[]> = sql`
                SELECT admin_number AS number FROM rooms WHERE closed_at <= ${by} ORDER BY closed_at, admin_number`;
            return new AsyncResult(rows.then((found) => Ok(found.map((r) => r.number))));
        },

        async erase(room) {
            // Everything else in the Room goes with it, by its foreign keys. The marker of `state.json` stays.
            await sql`DELETE FROM rooms WHERE id = ${room}`;
        },

        idOf(adminNumber) {
            const rows: Promise<{ id: string }[]> = sql`SELECT id FROM rooms WHERE admin_number = ${adminNumber}`;
            return first(rows, (row) => row.id);
        },

        findWall(ref) {
            const rows: Promise<Wall[]> = sql`
                SELECT number, name, position, model_order AS "order"
                FROM walls WHERE room = ${ref.room} AND number = ${ref.wall}`;
            return first(rows, (row) => row);
        },

        walls(room) {
            // Taken-off Models hang on no Wall, so they are not counted.
            const rows: Promise<WallInRoom[]> = sql`
                SELECT w.number, w.name, w.position, w.model_order AS "order",
                       (SELECT count(*)::int FROM models m
                        WHERE m.room = w.room AND m.wall = w.number AND m.taken_off_at IS NULL) AS "modelCount"
                FROM walls w WHERE w.room = ${room}
                ORDER BY w.position`;
            return new AsyncResult(rows.then((found) => Ok([...found])));
        },

        async create(room: Room, walls: Wall[]) {
            await sql`
                INSERT INTO rooms (id, name, next_wall, next_model)
                VALUES (${room.id}, ${room.name}, ${room.nextWall}, ${room.nextModel})`;
            // A new Room's Walls have names of their own, so none is taken.
            for (const { number, ...wall } of walls) (await createWall({ room: room.id, wall: number }, wall)).unwrap();
        },

        async rename(id, name) {
            await sql`UPDATE rooms SET name = ${name} WHERE id = ${id}`;
        },

        createWall,

        /**
         * Renames a Wall. RoomService checks its name first; when another Modeler gave another
         * Wall the same name at the same moment, the unique index refuses it, and the name is taken.
         */
        renameWall(ref, name) {
            return unlessNameTaken(
                sql`UPDATE walls SET name = ${name} WHERE room = ${ref.room} AND number = ${ref.wall}`,
            );
        },

        async takeWallNumber(room) {
            const [row]: { number: number }[] = await sql`
                UPDATE rooms SET next_wall = next_wall + 1 WHERE id = ${room}
                RETURNING next_wall - 1 AS number`;
            if (!row) throw new Error(`Room ${room} vanished while handing out a Wall number`);
            return row.number;
        },

        async setWallOrder(ref, order) {
            await sql`UPDATE walls SET model_order = ${order} WHERE room = ${ref.room} AND number = ${ref.wall}`;
        },

        stateFileMovedTo() {
            // Held until the transaction ends: a second process waits here, then finds the marker.
            const rows: Promise<{ room: string | null }[]> = sql`
                SELECT pg_advisory_xact_lock(${STATE_FILE_LOCK})`.then(() => sql`SELECT room FROM state_file_moved`);
            return first(rows, ({ room }) => ({ room }));
        },

        async markStateFileMoved(room) {
            await sql`INSERT INTO state_file_moved (room) VALUES (${room})`;
        },

        async takeTurn(room) {
            // Conflicts with itself, but not with the key locks that writing a Room's Models takes.
            await sql`SELECT 1 FROM rooms WHERE id = ${room} FOR NO KEY UPDATE`;
        },

        async takeModelNumber(room) {
            const [row]: { number: number }[] = await sql`
                UPDATE rooms SET next_model = next_model + 1 WHERE id = ${room}
                RETURNING next_model - 1 AS number`;
            if (!row) throw new Error(`Room ${room} vanished while handing out a Model number`);
            return row.number;
        },
    };
}

export function roomOverviewRepository(sql: SQL): RoomOverviewRepository {
    /** Every Room, or only the one with this number. It never selects the ID, which is the Room's link. */
    const overviews = (number: number | null): Promise<RoomOverview[]> => sql`
        SELECT r.admin_number AS number, r.name, r.created_at AS "createdAt", r.closed_at AS "closedAt",
               (SELECT max(s.since) FROM statements s WHERE s.room = r.id) AS "lastActivity",
               (SELECT count(*)::int FROM walls w WHERE w.room = r.id) AS "wallCount",
               (SELECT count(*)::int FROM models m WHERE m.room = r.id) AS "modelCount",
               (SELECT count(*)::int FROM statements s WHERE s.room = r.id) AS "statementCount",
               r.api_key_hint IS NOT NULL AS "hasApiKey"
        FROM rooms r WHERE ${number}::int IS NULL OR r.admin_number = ${number}::int`;

    return {
        rooms: () => new AsyncResult(overviews(null).then((found) => Ok([...found]))),
        room: (number) => first(overviews(number), (row) => row),
        models(number) {
            const rows: Promise<ModelOverview[]> = sql`
                SELECT m.number, m.model->>'title' AS title, m.taken_off_at IS NOT NULL AS "takenOff"
                FROM models m JOIN rooms r ON r.id = m.room
                WHERE r.admin_number = ${number} ORDER BY m.number`;
            return new AsyncResult(rows.then((found) => Ok([...found])));
        },
        unfinishedStatements() {
            const rows: Promise<UnfinishedStatement[]> = sql`
                SELECT r.admin_number AS room, m.number AS model, m.model->>'title' AS title,
                       s.status, s.failure, s.since
                FROM statements s
                JOIN models m ON m.room = s.room AND m.number = s.model
                JOIN rooms r ON r.id = s.room
                WHERE s.status <> 'done'`;
            return new AsyncResult(rows.then((found) => Ok([...found])));
        },
    };
}

export function apiKeyRepository(sql: SQL): ApiKeyRepository {
    return {
        find(room) {
            const rows: Promise<{ api_key: string }[]> = sql`SELECT api_key FROM api_keys WHERE room = ${room}`;
            return first(rows, (row) => row.api_key);
        },

        async set(room, { key, hint }, at) {
            await sql`
                INSERT INTO api_keys (room, api_key, last_used_at) VALUES (${room}, ${key}, ${at})
                ON CONFLICT (room) DO UPDATE SET api_key = excluded.api_key, last_used_at = excluded.last_used_at`;
            await sql`
                UPDATE rooms SET api_key_hint = ${hint}, api_key_deleted_at = NULL, api_key_refused = false
                WHERE id = ${room}`;
        },

        async remove(room) {
            await sql`DELETE FROM api_keys WHERE room = ${room}`;
            await sql`
                UPDATE rooms SET api_key_hint = NULL, api_key_deleted_at = NULL, api_key_refused = false
                WHERE id = ${room}`;
        },

        async markUsed(room, at) {
            // Two requests may end out of order: the later use stays.
            await sql`UPDATE api_keys SET last_used_at = greatest(last_used_at, ${at}) WHERE room = ${room}`;
        },

        async markRefused(room, key) {
            await sql`
                UPDATE rooms SET api_key_refused = true
                WHERE id = ${room} AND EXISTS (SELECT 1 FROM api_keys WHERE room = ${room} AND api_key = ${key})`;
        },

        async deleteUnused(unusedSince, at) {
            // The Rooms first, then their keys, as everywhere: closing a Room at this moment would otherwise
            // wait for this transaction while this one waits for it.
            await sql`
                SELECT 1 FROM rooms WHERE id IN (SELECT room FROM api_keys WHERE last_used_at < ${unusedSince})
                ORDER BY id FOR NO KEY UPDATE`;
            const rows: { room: string }[] = await sql`
                WITH deleted AS (DELETE FROM api_keys WHERE last_used_at < ${unusedSince} RETURNING room)
                UPDATE rooms SET api_key_hint = NULL, api_key_deleted_at = ${at}, api_key_refused = false
                FROM deleted WHERE rooms.id = deleted.room
                RETURNING rooms.id AS room`;
            return rows.map((r) => r.room).sort();
        },
    };
}

export function drawingRepository(sql: SQL): DrawingRepository {
    return {
        find(ref, diagram) {
            const rows: Promise<Drawing[]> = sql`
                SELECT version, hash, svg, error FROM drawings
                WHERE room = ${ref.room} AND model = ${ref.model} AND diagram = ${diagram}`;
            return first(rows, (row) => ({
                version: row.version,
                hash: row.hash,
                svg: row.svg,
                error: row.error,
            }));
        },

        onWall(ref) {
            // Without the SVGs: the Wall's thumbnails fetch them on their own.
            const rows: Promise<{ model: number; view: View; hash: string | null; error: string | null }[]> = sql`
                SELECT d.model, d.diagram AS view, d.hash, d.error
                FROM drawings d JOIN models m ON m.room = d.room AND m.number = d.model
                WHERE m.room = ${ref.room} AND m.wall = ${ref.wall} AND m.taken_off_at IS NULL
                    AND d.diagram IN ${sql(VIEWS)}`;
            return new AsyncResult(
                rows.then((found) =>
                    Ok(
                        found.map(
                            (row): StoredDrawingOnWall => ({
                                model: row.model,
                                view: row.view,
                                drawing: { hash: row.hash, error: row.error },
                            }),
                        ),
                    ),
                ),
            );
        },

        async save(ref, diagram, version, drawn) {
            const { hash, svg, error } =
                "error" in drawn ? { hash: null, svg: null, error: drawn.error } : { ...drawn, error: null };
            // An older version is never written. A failure keeps the last good SVG and its hash.
            await sql`
                INSERT INTO drawings (room, model, diagram, version, hash, svg, error)
                VALUES (${ref.room}, ${ref.model}, ${diagram}, ${version}, ${hash}, ${svg}, ${error})
                ON CONFLICT (room, model, diagram) DO UPDATE SET
                    version = excluded.version,
                    hash = CASE WHEN excluded.error IS NULL THEN excluded.hash ELSE drawings.hash END,
                    svg = CASE WHEN excluded.error IS NULL THEN excluded.svg ELSE drawings.svg END,
                    error = excluded.error
                WHERE drawings.version <= excluded.version`;
        },

        async keepOnly(ref, diagrams, version) {
            await sql`
                DELETE FROM drawings
                WHERE room = ${ref.room} AND model = ${ref.model} AND version <= ${version}
                    AND diagram NOT IN ${sql(diagrams)}`;
        },
    };
}

/**
 * The Models of open Rooms with a Statement waiting or left `processing`. A job for them may be missing: it
 * failed for good, or the Statements came before pg-boss did.
 */
export async function modelsWithWork(sql: SQL): Promise<ModelRef[]> {
    const rows: { room: string; model: number }[] = await sql`
        SELECT DISTINCT s.room, s.model FROM statements s JOIN rooms r ON r.id = s.room
        WHERE s.status IN ('pending', 'processing') AND r.closed_at IS NULL`;
    return rows.map((r) => ({ room: r.room, model: r.model }));
}

/**
 * The Models of open Rooms with a diagram no drawing was stored for yet: a View, or the inside of an Element. A
 * Model that existed before such drawings did, or whose "draw Model" job got lost, would show
 * "Drawing…" until its next change.
 */
export async function modelsWithoutDrawings(sql: SQL): Promise<ModelRef[]> {
    const rows: { room: string; model: number }[] = await sql`
        SELECT m.room, m.number AS model FROM models m JOIN rooms r ON r.id = m.room
        WHERE r.closed_at IS NULL AND ((
            SELECT count(*) FROM drawings d
            WHERE d.room = m.room AND d.model = m.number AND d.diagram IN ${sql(VIEWS)}
        ) < ${VIEWS.length}
        OR EXISTS (
            SELECT 1 FROM jsonb_array_elements(m.model->'elements') e
            WHERE e->>'kind' IN ${sql(KINDS_WITH_INSIDE)} AND NOT EXISTS (
                SELECT 1 FROM drawings d
                WHERE d.room = m.room AND d.model = m.number AND d.diagram = ${insideDiagram("")} || (e->>'id')
            )
        ))`;
    return rows.map((r) => ({ room: r.room, model: r.model }));
}

// The repositories on Bun.sql (ADR 0006, ADR 0007). Each takes the open transaction's `sql` and
// never opens a transaction itself.

import { SQL } from "bun";
import { AsyncResult, Err, None, Ok, type Option, type Result, Some } from "ts-results-es";
import type { AgentQuestion, QuestionInRoom } from "../../domain/agent-questions";
import type { Agent } from "../../domain/agents";
import type { BoundedContext, BoundedContextInRoom } from "../../domain/bounded-contexts";
import type { UnfinishedStatement } from "../../domain/failed-and-stuck";
import { admitted, type Invitation } from "../../domain/invitations";
import type { Model } from "../../domain/model";
import type { Module } from "../../domain/modules";
import {
    type AgentRepository,
    type ApiKeyRepository,
    type Drawing,
    type DrawingRepository,
    type InvitationRepository,
    type ModelInRoom,
    type ModelRef,
    type ModelRepository,
    type ModelTakenOff,
    type ModelWithCounts,
    type ModelWithStatements,
    NOT_FOUND,
    type PlaceInRoom,
    type ReadOnlyLinkRepository,
    type RoomOverviewRepository,
    type RoomRepository,
    type StoredDrawingOnWall,
    type StoredModel,
    type StoredModelOnWall,
    type VisitRepository,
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
import { VIEWS, type View } from "../../domain/views";
import { type Visit, type VisitedRoom, wayBack } from "../../domain/visits";

interface ModelRow {
    room: string;
    number: number;
    wall: number;
    boundedContext: number;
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

interface AgentQuestionRow extends Omit<AgentQuestion, "agent"> {
    agent: string;
    agentName: string;
}

const agentQuestionOf = ({ agent: id, agentName: name, ...question }: AgentQuestionRow): AgentQuestion => ({
    ...question,
    agent: { id, name },
});

/** A Room as `rooms` keeps it: what it shows of its API Key in columns of its own. */
type RoomRow = Omit<Room, "apiKey"> & RoomApiKey;

/** The first row a query returned, as a lookup answers it. */
function first<Row, T>(rows: Promise<Row[]>, toValue: (row: Row) => T | Promise<T>): AsyncResult<Option<T>, never> {
    return new AsyncResult(rows.then(async ([row]) => Ok(row === undefined ? None : Some(await toValue(row)))));
}

/** The Modules of the Bounded Context `b`, ordered by number; null if there are none. */
const modulesOf = (sql: SQL) => sql`
    (SELECT json_agg(json_build_object('number', x.number, 'name', x.name) ORDER BY x.number)
     FROM modules x WHERE x.room = b.room AND x.bounded_context = b.number)`;

export function modelRepository(sql: SQL): ModelRepository {
    /** The Bounded Context `b` of a Model, as one value. Without any Module, it has no `modules`. */
    const boundedContextOf = sql`
        json_strip_nulls(json_build_object('number', b.number, 'name', b.name, 'modules', ${modulesOf(sql)}))`;

    async function load(row: ModelRow): Promise<StoredModel> {
        const statements: StatementRow[] = await sql`
            SELECT id, text, modeler, inside, status, summary, error, failure, model_before, since
            FROM statements WHERE room = ${row.room} AND model = ${row.number}
            ORDER BY position`;
        const agentQuestions: AgentQuestionRow[] = await sql`
            SELECT number, agent, agent_name AS "agentName", text, hot_spot AS "hotSpot",
                   statements_before AS "statementsBefore", removed
            FROM agent_questions WHERE room = ${row.room} AND model = ${row.number}
            ORDER BY number`;
        return {
            room: row.room,
            model: row.number,
            wall: row.wall,
            boundedContext: row.boundedContext,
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
                agentQuestions: agentQuestions.map(agentQuestionOf),
            },
        };
    }

    /** The Room's Models that have a Statement with this status. */
    function inRoomWith(room: string, status: Statement["status"]): AsyncResult<StoredModel[], never> {
        const rows: Promise<ModelRow[]> = sql`
            SELECT m.room, m.number, m.wall, m.bounded_context AS "boundedContext", m.model, m.version FROM models m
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

    /** Writes the Agent Questions. None is ever taken away, and only its place and `removed` change. */
    async function writeAgentQuestions(ref: ModelRef, questions: AgentQuestion[]): Promise<void> {
        if (questions.length === 0) return;
        const rows = questions.map(({ agent, ...q }) => ({
            number: q.number,
            agent: agent.id,
            agent_name: agent.name,
            text: q.text,
            hot_spot: q.hotSpot,
            statements_before: q.statementsBefore,
            removed: q.removed,
        }));
        await sql`
            INSERT INTO agent_questions (room, model, number, agent, agent_name, text, hot_spot, statements_before,
                                         removed)
            SELECT ${ref.room}, ${ref.model}, x.number, x.agent, x.agent_name, x.text, x.hot_spot, x.statements_before,
                   x.removed
            FROM jsonb_to_recordset(${rows}::jsonb) AS x(
                number integer, agent text, agent_name text, text text, hot_spot text, statements_before integer,
                removed boolean)
            ON CONFLICT (room, model, number) DO UPDATE SET
                statements_before = excluded.statements_before, removed = excluded.removed
            WHERE (agent_questions.statements_before, agent_questions.removed)
                IS DISTINCT FROM (excluded.statements_before, excluded.removed)`;
    }

    /** Writes what the State has besides the Model itself. */
    async function writeHistory(ref: ModelRef, { statements, agentQuestions }: State): Promise<void> {
        await writeStatements(ref, statements);
        await writeAgentQuestions(ref, agentQuestions);
    }

    return {
        find(ref) {
            const rows: Promise<ModelRow[]> = sql`
                SELECT room, number, wall, bounded_context AS "boundedContext", model, version FROM models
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
                SELECT m.number, m.version, m.model, ${boundedContextOf} AS "boundedContext",
                       (SELECT count(*)::int FROM statements s
                        WHERE s.room = m.room AND s.model = m.number AND s.status <> 'failed') AS "statementCount"
                FROM models m JOIN bounded_contexts b ON b.room = m.room AND b.number = m.bounded_context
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
                SELECT m.number, ${boundedContextOf} AS "boundedContext", m.model,
                       m.taken_off_at IS NOT NULL AS "takenOff"
                FROM models m JOIN bounded_contexts b ON b.room = m.room AND b.number = m.bounded_context
                WHERE m.room = ${room} ORDER BY m.number`;
            return new AsyncResult(rows.then((found) => Ok([...found])));
        },

        withStatements(room, numbers) {
            type Row = Omit<ModelWithStatements, "agentQuestions"> & { agentQuestions: AgentQuestionRow[] };
            const rows: Promise<Row[]> = sql`
                SELECT m.number, ${boundedContextOf} AS "boundedContext", m.model,
                       m.taken_off_at IS NOT NULL AS "takenOff",
                       CASE WHEN m.number = ANY (SELECT jsonb_array_elements_text(${numbers}::jsonb)::integer)
                           THEN (SELECT coalesce(jsonb_agg(jsonb_build_object(
                                     'text', s.text, 'modeler', s.modeler, 'status', s.status, 'summary', s.summary,
                                     'modelBefore', s.model_before) ORDER BY s.position), '[]')
                                 FROM statements s WHERE s.room = m.room AND s.model = m.number)
                           ELSE '[]' END AS statements,
                       CASE WHEN m.number = ANY (SELECT jsonb_array_elements_text(${numbers}::jsonb)::integer)
                           THEN (SELECT coalesce(jsonb_agg(jsonb_build_object(
                                     'number', q.number, 'agent', q.agent, 'agentName', q.agent_name, 'text', q.text,
                                     'hotSpot', q.hot_spot, 'statementsBefore', q.statements_before,
                                     'removed', q.removed) ORDER BY q.number), '[]')
                                 FROM agent_questions q WHERE q.room = m.room AND q.model = m.number)
                           ELSE '[]' END AS "agentQuestions"
                FROM models m JOIN bounded_contexts b ON b.room = m.room AND b.number = m.bounded_context
                WHERE m.room = ${room} ORDER BY m.number`;
            return new AsyncResult(
                rows.then((found) =>
                    Ok(found.map((m) => ({ ...m, agentQuestions: m.agentQuestions.map(agentQuestionOf) }))),
                ),
            );
        },

        askedBy(room, agent) {
            const rows: Promise<QuestionInRoom[]> = sql`
                SELECT model, hot_spot AS "hotSpot", removed FROM agent_questions
                WHERE room = ${room} AND agent = ${agent} ORDER BY model, number`;
            return new AsyncResult(rows.then((found) => Ok([...found])));
        },

        withCounts(room) {
            const rows: Promise<ModelWithCounts[]> = sql`
                SELECT m.number, m.model->>'title' AS title, m.wall, m.taken_off_at IS NOT NULL AS "takenOff",
                       count(s.id) FILTER (WHERE s.status = 'done')::integer AS processed,
                       count(s.id) FILTER (WHERE s.status <> 'done')::integer AS unprocessed
                FROM models m LEFT JOIN statements s ON s.room = m.room AND s.model = m.number
                WHERE m.room = ${room} GROUP BY m.room, m.number ORDER BY m.number`;
            return new AsyncResult(rows.then((found) => Ok([...found])));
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

        async setBoundedContext(ref, boundedContext) {
            await sql`
                UPDATE models SET bounded_context = ${boundedContext}
                WHERE room = ${ref.room} AND number = ${ref.model}`;
        },

        async create(ref, { wall, boundedContext }, state) {
            await sql`
                INSERT INTO models (room, number, wall, bounded_context, position, model, version)
                SELECT ${ref.room}, ${ref.model}, ${wall}, ${boundedContext}, coalesce(max(position), 0) + 1,
                       ${state.model}::jsonb, 1
                FROM models WHERE room = ${ref.room} AND wall = ${wall}`;
            await writeHistory(ref, state);
            return { ...ref, wall, boundedContext, state, version: 1 };
        },

        save(ref, state: State, seenVersion) {
            const rows: Promise<(PlaceInRoom & { version: number })[]> = sql`
                UPDATE models SET model = ${state.model}::jsonb, version = version + 1
                WHERE room = ${ref.room} AND number = ${ref.model} AND version = ${seenVersion}
                RETURNING wall, bounded_context AS "boundedContext", version`;
            // No row: another write raised the version first.
            return first(rows, (row) => row)
                .andThen((updated) => updated.toResult({ kind: "versionConflict" as const }))
                .map(async ({ wall, boundedContext, version }) => {
                    await writeHistory(ref, state);
                    return { ...ref, wall, boundedContext, state, version };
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
                   next_bounded_context AS "nextBoundedContext", next_module AS "nextModule",
                   api_key_hint AS "hint", api_key_deleted_at AS "deletedAt",
                   api_key_refused AS "refused", closed_at AS "closedAt", restricted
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

    async function createBoundedContext(room: string, { number, name }: BoundedContext): Promise<void> {
        await sql`INSERT INTO bounded_contexts (room, number, name) VALUES (${room}, ${number}, ${name})`;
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

        async setRestricted(room, restricted) {
            await sql`UPDATE rooms SET restricted = ${restricted} WHERE id = ${room}`;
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

        boundedContexts(room) {
            // Every Model counts, also one that is taken off: it still belongs to its Bounded Context.
            const rows: Promise<(BoundedContextInRoom & { modules: Module[] | null })[]> = sql`
                SELECT b.number, b.name, ${modulesOf(sql)} AS modules,
                       (SELECT count(*)::int FROM models m
                        WHERE m.room = b.room AND m.bounded_context = b.number) AS "modelCount"
                FROM bounded_contexts b WHERE b.room = ${room}
                ORDER BY b.number`;
            return new AsyncResult(
                rows.then((found) => Ok(found.map(({ modules, ...b }) => ({ ...b, ...(modules && { modules }) })))),
            );
        },

        async create(room: Room, walls: Wall[], boundedContexts: BoundedContext[]) {
            await sql`
                INSERT INTO rooms (id, name, next_wall, next_model, next_bounded_context, next_module)
                VALUES (${room.id}, ${room.name}, ${room.nextWall}, ${room.nextModel}, ${room.nextBoundedContext},
                        ${room.nextModule})`;
            for (const boundedContext of boundedContexts) await createBoundedContext(room.id, boundedContext);
            // A new Room's Walls have names of their own, so none is taken.
            for (const { number, ...wall } of walls) (await createWall({ room: room.id, wall: number }, wall)).unwrap();
        },

        async rename(id, name) {
            await sql`UPDATE rooms SET name = ${name} WHERE id = ${id}`;
        },

        createWall,

        createBoundedContext,

        async renameBoundedContext(ref, name) {
            await sql`
                UPDATE bounded_contexts SET name = ${name}
                WHERE room = ${ref.room} AND number = ${ref.boundedContext}`;
        },

        async removeBoundedContext(ref) {
            await sql`DELETE FROM bounded_contexts WHERE room = ${ref.room} AND number = ${ref.boundedContext}`;
        },

        async takeBoundedContextNumber(room) {
            const [row]: { number: number }[] = await sql`
                UPDATE rooms SET next_bounded_context = next_bounded_context + 1 WHERE id = ${room}
                RETURNING next_bounded_context - 1 AS number`;
            if (!row) throw new Error("The Room vanished while handing out the number of a Bounded Context");
            return row.number;
        },

        async takeModuleNumber(room) {
            const [row]: { number: number }[] = await sql`
                UPDATE rooms SET next_module = next_module + 1 WHERE id = ${room}
                RETURNING next_module - 1 AS number`;
            if (!row) throw new Error("The Room vanished while handing out the number of a Module");
            return row.number;
        },

        async createModule(ref, { number, name }) {
            await sql`
                INSERT INTO modules (room, number, bounded_context, name)
                VALUES (${ref.room}, ${number}, ${ref.boundedContext}, ${name})`;
        },

        async renameModule(ref, name) {
            await sql`UPDATE modules SET name = ${name} WHERE room = ${ref.room} AND number = ${ref.module}`;
        },

        async removeModule(ref) {
            await sql`DELETE FROM modules WHERE room = ${ref.room} AND number = ${ref.module}`;
        },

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
            if (!row) throw new Error("The Room vanished while handing out a Wall number");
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
            if (!row) throw new Error("The Room vanished while handing out a Model number");
            return row.number;
        },
    };
}

export function roomOverviewRepository(sql: SQL): RoomOverviewRepository {
    /** Every Room, or only the one with this number. It never selects the ID, which is the Room's link. */
    const overviews = (number: number | null): Promise<RoomOverview[]> => sql`
        SELECT r.admin_number AS number, r.name, r.created_at AS "createdAt", r.closed_at AS "closedAt",
               r.restricted,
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

export function visitRepository(sql: SQL): VisitRepository {
    return {
        async record(room, login, at) {
            // The lock keeps the Login until the visit is stored. Without a Login, there is no row to insert.
            await sql`
                INSERT INTO visits (login, room, room_name, visited_at, entered)
                SELECT id, ${room.id}, ${room.name}, ${at}, true FROM logins WHERE id = ${login} FOR KEY SHARE
                ON CONFLICT (login, room) DO UPDATE SET
                    room_name = excluded.room_name, visited_at = excluded.visited_at, entered = true`;
        },

        async recordReading(room, login, secret, at) {
            await sql`
                INSERT INTO visits (login, room, room_name, visited_at, entered, read_only_secret)
                SELECT id, ${room.id}, ${room.name}, ${at}, false, ${secret}
                FROM logins WHERE id = ${login} FOR KEY SHARE
                ON CONFLICT (login, room) DO UPDATE SET
                    room_name = excluded.room_name, visited_at = excluded.visited_at,
                    read_only_secret = excluded.read_only_secret`;
        },

        async forget(entry, login) {
            await sql`DELETE FROM visits WHERE login = ${login} AND entry = ${entry}`;
        },

        ofLogin(login) {
            type Row = Omit<VisitedRoom, "wayBack"> &
                Pick<Visit, "room" | "hasEntered"> & {
                    secret: string | null;
                    restricted: boolean;
                    isInvited: boolean;
                };
            // Only the secret that the Modeler used themselves is read, never the one that the Room has now.
            const rows: Promise<Row[]> = sql`
                SELECT v.entry, v.room, v.room_name AS name, r.closed_at IS NOT NULL AS closed, r.restricted,
                       v.entered AS "hasEntered",
                       CASE WHEN EXISTS (
                           SELECT 1 FROM read_only_links l WHERE l.room = v.room AND l.secret = v.read_only_secret
                       ) THEN v.read_only_secret END AS secret,
                       EXISTS (SELECT 1 FROM invitations i WHERE i.room = v.room AND i.login = v.login) AS "isInvited"
                FROM visits v JOIN rooms r ON r.id = v.room
                WHERE v.login = ${login} ORDER BY v.visited_at DESC, v.room`;
            return new AsyncResult(
                rows.then((found) =>
                    Ok(
                        found.map(({ entry, name, closed, room, hasEntered, secret, restricted, isInvited }) => ({
                            entry,
                            name,
                            closed,
                            wayBack: wayBack(
                                { room, hasEntered, readOnlySecret: secret === null ? None : Some(secret) },
                                admitted({ restricted }, isInvited).isOk(),
                            ),
                        })),
                    ),
                ),
            );
        },
    };
}

/** The row with its name as an Option: a Login without a name has an empty one in Postgres. */
const withName = <R extends { name: string }>(row: R) => ({ ...row, name: row.name ? Some(row.name) : None });

export function invitationRepository(sql: SQL): InvitationRepository {
    return {
        roomOf(secret) {
            const rows: Promise<{ room: string }[]> = sql`SELECT room FROM invite_links WHERE secret = ${secret}`;
            return first(rows, (row) => row.room);
        },

        secretOf(room) {
            const rows: Promise<{ secret: string }[]> = sql`SELECT secret FROM invite_links WHERE room = ${room}`;
            return first(rows, (row) => row.secret);
        },

        async setSecret(room, secret) {
            await sql`
                INSERT INTO invite_links (room, secret) VALUES (${room}, ${secret})
                ON CONFLICT (room) DO UPDATE SET secret = excluded.secret`;
        },

        isInvited(room, login) {
            const rows: Promise<unknown[]> = sql`SELECT 1 FROM invitations WHERE room = ${room} AND login = ${login}`;
            return new AsyncResult(rows.then((found) => Ok(found.length > 0)));
        },

        invite(room, login, at) {
            async function invite(): Promise<Result<boolean, never>> {
                // The lock keeps the Login until the invitation is stored.
                const [found] = await sql`SELECT 1 FROM logins WHERE id = ${login} FOR KEY SHARE`;
                if (!found) return Ok(false);
                // Whoever is invited already uses up no number.
                await sql`
                    INSERT INTO invitations (room, login, invited_at)
                    SELECT ${room}, ${login}, ${at}
                    WHERE NOT EXISTS (SELECT 1 FROM invitations WHERE room = ${room} AND login = ${login})`;
                return Ok(true);
            }
            return new AsyncResult(invite());
        },

        async remove(room, number) {
            await sql`DELETE FROM invitations WHERE room = ${room} AND number = ${number}`;
        },

        // Neither of the two lists reads the email address: no page of a Room shows it.
        invited(room) {
            const rows: Promise<(Omit<Invitation, "name"> & { name: string })[]> = sql`
                SELECT i.number, i.login, l.name, i.invited_at AS at
                FROM invitations i JOIN logins l ON l.id = i.login
                WHERE i.room = ${room} ORDER BY i.invited_at, i.number`;
            return new AsyncResult(rows.then((found) => Ok(found.map(withName))));
        },

        visitorsNotInvited(room) {
            const rows: Promise<{ login: string; name: string }[]> = sql`
                SELECT v.login, l.name
                FROM visits v JOIN logins l ON l.id = v.login
                WHERE v.room = ${room} AND v.entered
                  AND NOT EXISTS (SELECT 1 FROM invitations i WHERE i.room = v.room AND i.login = v.login)
                ORDER BY v.visited_at, v.login`;
            return new AsyncResult(rows.then((found) => Ok(found.map(withName))));
        },
    };
}

export function readOnlyLinkRepository(sql: SQL): ReadOnlyLinkRepository {
    return {
        roomOf(secret) {
            const rows: Promise<{ room: string }[]> = sql`SELECT room FROM read_only_links WHERE secret = ${secret}`;
            return first(rows, (row) => row.room);
        },

        secretOf(room) {
            const rows: Promise<{ secret: string }[]> = sql`SELECT secret FROM read_only_links WHERE room = ${room}`;
            return first(rows, (row) => row.secret);
        },

        async setSecret(room, secret) {
            await sql`
                INSERT INTO read_only_links (room, secret) VALUES (${room}, ${secret})
                ON CONFLICT (room) DO UPDATE SET secret = excluded.secret`;
        },

        async remove(room) {
            await sql`DELETE FROM read_only_links WHERE room = ${room}`;
        },
    };
}

export function agentRepository(sql: SQL): AgentRepository {
    type Row = Omit<Agent, "isConnected"> & { connected: boolean };
    const agentOf = ({ id, room, login, name, connected }: Row): Agent => ({
        id,
        room,
        login,
        name,
        isConnected: connected,
    });
    return {
        find(id) {
            const rows: Promise<Row[]> = sql`
                SELECT id, room, login, name, connection IS NOT NULL AS connected FROM agents WHERE id = ${id}`;
            return first(rows, agentOf);
        },

        inRoom(room) {
            const rows: Promise<Row[]> = sql`
                SELECT id, room, login, name, connection IS NOT NULL AS connected
                FROM agents WHERE room = ${room} ORDER BY added_at, id`;
            return new AsyncResult(rows.then((found) => Ok(found.map(agentOf))));
        },

        add({ id, room, login, name }, at) {
            // The lock keeps the Login until the agent is stored. Without a Login, there is no row to insert.
            const added: Promise<unknown[]> = sql`
                INSERT INTO agents (id, room, login, name, added_at)
                SELECT ${id}, ${room}, id, ${name}, ${at} FROM logins WHERE id = ${login} FOR KEY SHARE
                RETURNING 1`;
            return new AsyncResult(added.then((rows) => Ok(rows.length > 0)));
        },

        async remove(room, id) {
            await sql`DELETE FROM agents WHERE room = ${room} AND id = ${id}`;
        },

        async removeOfLogin(room, login) {
            await sql`DELETE FROM agents WHERE room = ${room} AND login = ${login}`;
        },

        async removeOfNotInvited(room) {
            await sql`
                DELETE FROM agents a WHERE a.room = ${room}
                  AND NOT EXISTS (SELECT 1 FROM invitations i WHERE i.room = a.room AND i.login = a.login)`;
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

/** All Models of open Rooms, also those taken off their Wall: they can be hung back. */
export async function modelsInOpenRooms(sql: SQL): Promise<ModelRef[]> {
    const rows: { room: string; model: number }[] = await sql`
        SELECT m.room, m.number AS model FROM models m JOIN rooms r ON r.id = m.room
        WHERE r.closed_at IS NULL`;
    return rows.map((r) => ({ room: r.room, model: r.model }));
}

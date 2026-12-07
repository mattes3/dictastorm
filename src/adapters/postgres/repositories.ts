// The repositories on Bun.sql (ADR 0006, ADR 0007). Each takes the open transaction's `sql` and
// never opens a transaction itself.

import type { SQL } from "bun";
import { Err, Ok } from "ts-results-es";
import type { Model } from "../../domain/model";
import type { ModelRef, ModelRepository, RoomRepository, StoredModel } from "../../domain/repositories";
import type { Room, Wall } from "../../domain/room";
import type { State, Statement } from "../../domain/state";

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
    status: Statement["status"];
    summary: string | null;
    error: string | null;
    model_before: Model | null;
}

export function modelRepository(sql: SQL): ModelRepository {
    async function load(row: ModelRow): Promise<StoredModel> {
        const statements: StatementRow[] = await sql`
            SELECT id, text, modeler, status, summary, error, model_before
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
                    status: s.status,
                    summary: s.summary,
                    error: s.error,
                    modelBefore: s.model_before,
                })),
            },
        };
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
            status: s.status,
            summary: s.summary,
            error: s.error,
            model_before: s.modelBefore,
        }));
        const ids = statements.map((s) => s.id);
        await sql`
            DELETE FROM statements
            WHERE room = ${ref.room} AND model = ${ref.model}
              AND NOT (id = ANY (SELECT jsonb_array_elements_text(${ids}::jsonb)))`;
        if (rows.length === 0) return;
        await sql`
            INSERT INTO statements (room, model, id, position, text, modeler, status, summary, error, model_before)
            SELECT ${ref.room}, ${ref.model}, x.id, x.position, x.text, x.modeler, x.status, x.summary, x.error,
                   x.model_before
            FROM jsonb_to_recordset(${rows}::jsonb) AS x(
                id text, position integer, text text, modeler text, status text, summary text, error text,
                model_before jsonb)
            ON CONFLICT (room, model, id) DO UPDATE SET
                position = excluded.position, status = excluded.status, summary = excluded.summary,
                error = excluded.error, model_before = excluded.model_before
            WHERE (statements.position, statements.status, statements.summary, statements.error)
                IS DISTINCT FROM (excluded.position, excluded.status, excluded.summary, excluded.error)`;
    }

    return {
        async find(ref) {
            const [row]: ModelRow[] = await sql`
                SELECT room, number, wall, model, version FROM models
                WHERE room = ${ref.room} AND number = ${ref.model}`;
            return row ? load(row) : null;
        },

        async create(ref, wall, state) {
            await sql`
                INSERT INTO models (room, number, wall, position, model, version)
                SELECT ${ref.room}, ${ref.model}, ${wall}, coalesce(max(position), 0) + 1, ${state.model}::jsonb, 1
                FROM models WHERE room = ${ref.room} AND wall = ${wall}`;
            await writeStatements(ref, state.statements);
            return { ...ref, wall, state, version: 1 };
        },

        async save(ref, state: State, seenVersion) {
            const [row]: { wall: number; version: number }[] = await sql`
                UPDATE models SET model = ${state.model}::jsonb, version = version + 1
                WHERE room = ${ref.room} AND number = ${ref.model} AND version = ${seenVersion}
                RETURNING wall, version`;
            if (!row) return Err({ kind: "versionConflict" });
            await writeStatements(ref, state.statements);
            return Ok({ ...ref, wall: row.wall, state, version: row.version });
        },
    };
}

export function roomRepository(sql: SQL): RoomRepository {
    return {
        async find(id) {
            const [row]: { id: string; name: string; next_wall: number; next_model: number }[] = await sql`
                SELECT id, name, next_wall, next_model FROM rooms WHERE id = ${id}`;
            return row ? { id: row.id, name: row.name, nextWall: row.next_wall, nextModel: row.next_model } : null;
        },

        async findWall(room, wall) {
            const [row]: Wall[] = await sql`
                SELECT number, name, position FROM walls WHERE room = ${room} AND number = ${wall}`;
            return row ?? null;
        },

        async create(room: Room, walls: Wall[]) {
            await sql`
                INSERT INTO rooms (id, name, next_wall, next_model)
                VALUES (${room.id}, ${room.name}, ${room.nextWall}, ${room.nextModel})`;
            for (const w of walls) {
                await sql`
                    INSERT INTO walls (room, number, name, position)
                    VALUES (${room.id}, ${w.number}, ${w.name}, ${w.position})`;
            }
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

/**
 * Interim, until pg-boss keeps the jobs: the Models with a Statement waiting or left
 * `processing`, so that a restarted process picks up their queues again.
 */
export async function modelsWithWork(sql: SQL): Promise<ModelRef[]> {
    const rows: { room: string; model: number }[] = await sql`
        SELECT DISTINCT room, model FROM statements WHERE status IN ('pending', 'processing')`;
    return rows.map((r) => ({ room: r.room, model: r.model }));
}

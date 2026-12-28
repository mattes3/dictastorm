// The composition root (ADR 0007): runs the migrations, starts pg-boss, wires the adapters to the
// application services by hand, moves `state.json`, works on Models, schedules the daily cleanup of
// API Keys and the daily erasing of closed Rooms, and serves HTTP. Every process does all of it. Nothing starts on import. Each Room
// brings its own API Key: nothing here reads a key of the host's (ADR 0004).

import { SQL } from "bun";
import { claudeChangeProposer } from "./adapters/claude/claude";
import {
    deleteUnusedApiKeysDaily,
    drawModelsWithoutDrawings,
    eraseClosedRoomsDaily,
    pgBossEventBus,
    processModelsWithWork,
    startPgBoss,
    workOnDrawings,
    workOnModels,
} from "./adapters/pgboss/pgboss";
import { plantumlRenderer } from "./adapters/plantuml/plantuml";
import { migrate } from "./adapters/postgres/migrate";
import { modelsWithoutDrawings, modelsWithWork } from "./adapters/postgres/repositories";
import { postgresTransactions } from "./adapters/postgres/transactions";
import { moveStateFile } from "./adapters/state-file/state-file";
import { webApp } from "./adapters/web/app";
import { publicUrl, roomLink } from "./adapters/web/urls";
import { adminService } from "./application/admin-service";
import { blueprintService } from "./application/blueprint-service";
import { modelService } from "./application/model-service";
import { roomService } from "./application/room-service";
import { ADMIN_SECRET_MIN, adminSecret } from "./domain/admin-login";

/** 22 base64url characters from 128 random bits. */
const newRoomId = () => crypto.getRandomValues(Buffer.alloc(16)).toString("base64url");

export async function main(): Promise<void> {
    const databaseUrl = process.env.DATABASE_URL;
    if (!databaseUrl) throw new Error("DATABASE_URL is not set (see .env.example)");
    const secret = adminSecret(process.env.ADMIN_SECRET);
    if (secret.isErr())
        throw new Error(`ADMIN_SECRET needs at least ${ADMIN_SECRET_MIN} characters (see .env.example)`);
    const sql = new SQL(databaseUrl);
    await migrate(sql);

    const boss = await startPgBoss(sql);
    const transactions = postgresTransactions(sql, pgBossEventBus(boss));

    const changeProposer = claudeChangeProposer();
    const models = modelService({
        transactions,
        changeProposer,
        diagramRenderer: plantumlRenderer(process.env.PLANTUML_SERVER_URL ?? ""),
        newStatementId: () => crypto.randomUUID(),
    });
    const rooms = roomService({ transactions, newRoomId, changeProposer });
    await workOnModels(boss, models.processModel);
    await workOnDrawings(boss, models.drawModel);
    await deleteUnusedApiKeysDaily(boss, rooms.deleteUnusedApiKeys);
    // Also without ADMIN_SECRET: a Room closed before it was taken away is still erased when it is due.
    const admin = adminService({ transactions });
    await eraseClosedRoomsDaily(boss, admin.eraseDueRooms);
    const port = Number(process.env.PORT || 3000);
    const url = publicUrl(process.env.PUBLIC_URL, port);
    const firstRoom = await moveStateFile(process.env.DATA_DIR || "./data", rooms);
    if (firstRoom.isSome()) {
        console.log(`state.json moved into First Room Ever: ${roomLink(url, firstRoom.value)}`);
    }
    await processModelsWithWork(boss, await modelsWithWork(sql));
    await drawModelsWithoutDrawings(boss, await modelsWithoutDrawings(sql));

    Bun.serve({
        port,
        hostname: process.env.HOST || "127.0.0.1",
        idleTimeout: 60,
        fetch: webApp({
            models,
            rooms,
            blueprints: blueprintService({ transactions }),
            admin: secret.value
                .map((secret) => ({
                    service: admin,
                    secret,
                    isHttps: url.startsWith("https:"),
                }))
                .unwrapOr(undefined),
            plausibleScriptUrl: process.env.PLAUSIBLE_SCRIPT_URL || undefined,
        }).fetch,
    });
    console.log(`Dictastorm on ${url}`);
}

if (import.meta.main) await main();

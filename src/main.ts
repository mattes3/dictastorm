// The composition root (ADR 0007): runs the migrations, starts pg-boss, wires the adapters to the
// application services by hand, moves `state.json`, works on Models and serves HTTP. Every process
// does all of it. Nothing starts on import.

import { SQL } from "bun";
import { claudeChangeProposer } from "./adapters/claude/claude";
import {
    drawModelsWithoutDrawings,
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
import { modelService } from "./application/model-service";
import { roomService } from "./application/room-service";

/** 22 base64url characters from 128 random bits. */
const newRoomId = () => crypto.getRandomValues(Buffer.alloc(16)).toString("base64url");

export async function main(): Promise<void> {
    const databaseUrl = process.env.DATABASE_URL;
    if (!databaseUrl) throw new Error("DATABASE_URL is not set (see .env.example)");
    const sql = new SQL(databaseUrl);
    await migrate(sql);

    const boss = await startPgBoss(sql);
    const transactions = postgresTransactions(sql, pgBossEventBus(boss));

    const models = modelService({
        transactions,
        changeProposer: claudeChangeProposer(),
        diagramRenderer: plantumlRenderer(process.env.PLANTUML_SERVER_URL ?? ""),
        newStatementId: () => crypto.randomUUID(),
        // Interim: the host's API Key, until each Room brings its own.
        hostApiKey: process.env.ANTHROPIC_API_KEY || null,
    });
    const rooms = roomService({ transactions, newRoomId });
    await workOnModels(boss, models.processModel);
    await workOnDrawings(boss, models.drawModel);
    const port = Number(process.env.PORT || 3000);
    const firstRoom = await moveStateFile(process.env.DATA_DIR || "./data", rooms);
    if (firstRoom.isSome()) {
        console.log(`state.json moved into First Room Ever: http://localhost:${port}/rooms/${firstRoom.value}`);
    }
    await processModelsWithWork(boss, await modelsWithWork(sql));
    await drawModelsWithoutDrawings(boss, await modelsWithoutDrawings(sql));

    Bun.serve({
        port,
        hostname: process.env.HOST || "127.0.0.1",
        idleTimeout: 60,
        fetch: webApp({ models, rooms }).fetch,
    });
    console.log(`Dictastorm on http://localhost:${port}`);
}

if (import.meta.main) await main();

// The composition root (ADR 0007): runs the migrations, wires the adapters to the application
// services by hand, and serves HTTP. Nothing starts on import.

import { SQL } from "bun";
import { Ok } from "ts-results-es";
import { claudeChangeProposer } from "./adapters/claude/claude";
import { inProcessEventBus } from "./adapters/inprocess/event-bus";
import { plantumlRenderer } from "./adapters/plantuml/plantuml";
import { migrate } from "./adapters/postgres/migrate";
import { modelsWithWork } from "./adapters/postgres/repositories";
import { postgresTransactions } from "./adapters/postgres/transactions";
import { webApp } from "./adapters/web/app";
import { type ModelService, modelService } from "./application/model-service";
import { roomService } from "./application/room-service";
import type { ModelRef } from "./domain/repositories";

/** 22 base64url characters from 128 random bits. */
const newRoomId = () => crypto.getRandomValues(Buffer.alloc(16)).toString("base64url");

export async function main(): Promise<void> {
    const databaseUrl = process.env.DATABASE_URL;
    if (!databaseUrl) throw new Error("DATABASE_URL is not set (see .env.example)");
    const sql = new SQL(databaseUrl);
    await migrate(sql);

    // Interim: Models are processed in this process until pg-boss takes over.
    let processModel: ModelService["processModel"] = () => Ok.EMPTY.toAsyncResult();
    const bus = inProcessEventBus((ref) => processModel(ref));
    const transactions = postgresTransactions(sql, () => bus.forTransaction());

    const diagramRenderer = plantumlRenderer(process.env.PLANTUML_SERVER_URL ?? "");
    const models = modelService({
        transactions,
        changeProposer: claudeChangeProposer(),
        diagramRenderer,
        newStatementId: () => crypto.randomUUID(),
        // Interim: the host's API Key, until each Room brings its own.
        hostApiKey: process.env.ANTHROPIC_API_KEY || null,
    });
    processModel = models.processModel;
    const rooms = roomService({ transactions, newRoomId });

    // Continue the queues an earlier process left behind.
    for (const ref of await modelsWithWork(sql)) bus.process(ref);

    const port = Number(process.env.PORT || 3000);
    Bun.serve({
        port,
        hostname: process.env.HOST || "127.0.0.1",
        idleTimeout: 60,
        fetch: webApp({ models, rooms, diagramRenderer }).fetch,
    });
    console.log(`Dictastorm on http://localhost:${port}`);
}

if (import.meta.main) await main();

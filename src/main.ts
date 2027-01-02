// The composition root (ADR 0007): runs the migrations, starts pg-boss, wires the adapters to the
// application services by hand, moves `state.json`, works on Models, schedules the daily cleanup of
// API Keys and the daily erasing of closed Rooms, and serves HTTP. Every process does all of it. Nothing starts on import. Each Room
// brings its own API Key: nothing here reads a key of the host's (ADR 0004).

import { SQL } from "bun";
import { betterAuthLogins } from "./adapters/better-auth/better-auth";
import { claudeChangeProposer } from "./adapters/claude/claude";
import { pdfWriter } from "./adapters/pdf/pdf";
import {
    deleteUnusedApiKeysDaily,
    drawModels,
    eraseClosedRoomsDaily,
    pgBossEventBus,
    processModelsWithWork,
    startPgBoss,
    workOnDrawings,
    workOnModels,
} from "./adapters/pgboss/pgboss";
import { plantumlRenderer } from "./adapters/plantuml/plantuml";
import { migrate } from "./adapters/postgres/migrate";
import { modelsInOpenRooms, modelsWithWork } from "./adapters/postgres/repositories";
import { postgresTransactions } from "./adapters/postgres/transactions";
import { smtpMailer } from "./adapters/smtp/smtp";
import { moveStateFile } from "./adapters/state-file/state-file";
import { webApp } from "./adapters/web/app";
import { APP, connectAgentUrl, publicUrl, roomLink } from "./adapters/web/urls";
import { adminService } from "./application/admin-service";
import { agentService } from "./application/agent-service";
import { blueprintService } from "./application/blueprint-service";
import { loginService } from "./application/login-service";
import { modelService } from "./application/model-service";
import { pdfService } from "./application/pdf-service";
import { randomId } from "./application/random-id";
import { roomService } from "./application/room-service";
import { scriptService } from "./application/script-service";
import { ADMIN_SECRET_MIN, adminSecret } from "./domain/admin-login";
import { LOGIN_SECRET_MIN, type LoginSettingsError, loginSettings } from "./domain/login";

/** Why Dictastorm doesn't start with login switched on. */
const LOGIN_NOT_SET_UP: Record<LoginSettingsError["kind"], string> = {
    loginSecretTooShort: `LOGIN_SECRET needs at least ${LOGIN_SECRET_MIN} characters`,
    noMailService: "LOGIN_SECRET switches login on, which needs a mail service: set SMTP_URL to smtp://… or smtps://…",
    noSender: "LOGIN_SECRET switches login on, which mails codes: set MAIL_FROM to the address they come from",
};

export async function main(): Promise<void> {
    const databaseUrl = process.env.DATABASE_URL;
    if (!databaseUrl) throw new Error("DATABASE_URL is not set (see .env.example)");
    const secret = adminSecret(process.env.ADMIN_SECRET);
    if (secret.isErr())
        throw new Error(`ADMIN_SECRET needs at least ${ADMIN_SECRET_MIN} characters (see .env.example)`);
    const settings = loginSettings({
        secret: process.env.LOGIN_SECRET,
        smtpUrl: process.env.SMTP_URL,
        mailFrom: process.env.MAIL_FROM,
    });
    if (settings.isErr()) throw new Error(`${LOGIN_NOT_SET_UP[settings.error.kind]} (see .env.example)`);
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
    const rooms = roomService({ transactions, newRoomId: randomId, changeProposer });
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
    await drawModels(boss, await modelsInOpenRooms(sql));

    Bun.serve({
        port,
        hostname: process.env.HOST || "127.0.0.1",
        idleTimeout: 60,
        fetch: webApp({
            models,
            rooms,
            blueprints: blueprintService({ transactions }),
            scripts: scriptService({ transactions }),
            pdfs: pdfService({ transactions, pdfWriter: pdfWriter() }),
            admin: secret.value
                .map((secret) => ({
                    service: admin,
                    secret,
                    isHttps: url.startsWith("https:"),
                }))
                .unwrapOr(undefined),
            login: settings.value
                .map(({ secret, smtpUrl, mailFrom }) => {
                    const { logins, agents } = betterAuthLogins({
                        databaseUrl,
                        secret,
                        publicUrl: url,
                        path: APP,
                        connectPath: connectAgentUrl,
                    });
                    return {
                        service: loginService({ logins, mailer: smtpMailer({ url: smtpUrl, from: mailFrom }) }),
                        agents: { service: agentService({ transactions, connections: agents }), authorization: agents },
                    };
                })
                .unwrapOr(undefined),
            publicUrl: url,
            plausibleScriptUrl: process.env.PLAUSIBLE_SCRIPT_URL || undefined,
        }).fetch,
    });
    console.log(`Dictastorm on ${url}`);
}

if (import.meta.main) await main();

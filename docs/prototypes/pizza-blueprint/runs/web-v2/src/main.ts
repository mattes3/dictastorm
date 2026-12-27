import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { createApp } from "./app.ts";

const databaseFile = process.env.DATABASE_FILE ?? "data/pizza.sqlite";
mkdirSync(dirname(databaseFile), { recursive: true });

const app = createApp({
  database: new Database(databaseFile),
  outboxDirectory: process.env.OUTBOX_DIR ?? "outbox",
  log: { error: (message, cause) => console.error(message, cause ?? "") },
});

const server = Bun.serve({ port: Number(process.env.PORT ?? 3000), fetch: app.fetch });
console.log(`Listening on ${server.url}`);

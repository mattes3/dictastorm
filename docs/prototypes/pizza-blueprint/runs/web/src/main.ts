import { openDatabase } from "./adapters/sqlite/database.ts";
import { createApp } from "./app.ts";

const app = createApp({
  database: openDatabase(process.env["DATABASE"] ?? "data/pizza.sqlite"),
  outboxFolder: process.env["OUTBOX"] ?? "outbox",
});

const server = Bun.serve({ port: Number(process.env["PORT"] ?? 3000), fetch: app.fetch });
console.log(`Listening on ${server.url}`);

import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { Transaction } from "../../shared/application/run-operation.ts";

export function openDatabase(path: string): Database {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  return new Database(path, { create: true, strict: true });
}

export class SqliteTransaction implements Transaction {
  constructor(private readonly database: Database) {}

  run<T>(work: () => T): T {
    return this.database.transaction(work).immediate();
  }
}

/** A table with one JSON document per row. `Document` is the shape after JSON.parse. */
export class JsonTable<Document> {
  constructor(
    private readonly database: Database,
    private readonly name: string,
  ) {
    database.run(`CREATE TABLE IF NOT EXISTS ${name} (id TEXT PRIMARY KEY, document TEXT NOT NULL) STRICT`);
  }

  find(id: string): Document | undefined {
    const row = this.database
      .query<{ document: string }, [string]>(`SELECT document FROM ${this.name} WHERE id = ?`)
      .get(id);
    return row ? (JSON.parse(row.document) as Document) : undefined;
  }

  put(id: string, document: Document): void {
    this.database
      .query<unknown, [string, string]>(`INSERT OR REPLACE INTO ${this.name} (id, document) VALUES (?, ?)`)
      .run(id, JSON.stringify(document));
  }

  remove(id: string): void {
    this.database.query<unknown, [string]>(`DELETE FROM ${this.name} WHERE id = ?`).run(id);
  }
}

import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { Id } from "../../shared/id.ts";
import type { Transaction } from "../../shared/ports.ts";

export function openDatabase(path: string): Database {
  mkdirSync(dirname(path), { recursive: true });
  const database = new Database(path, { create: true, strict: true });
  database.run("PRAGMA busy_timeout = 5000");
  return database;
}

export class SqliteTransaction implements Transaction {
  constructor(private readonly database: Database) {}

  /** "immediate" takes the write lock first, so that two calls can't both change the same old state. */
  run<T>(work: () => T): T {
    return this.database.transaction(work).immediate();
  }
}

/** A table with one JSON document per row. */
export class Documents<T> {
  constructor(
    private readonly database: Database,
    private readonly table: string,
    private readonly fromJson: (json: any) => T,
  ) {
    database.run(`CREATE TABLE IF NOT EXISTS ${table} (id TEXT PRIMARY KEY, document TEXT NOT NULL)`);
  }

  find(id: Id): T | undefined {
    const row = this.database
      .query<{ document: string }, [string]>(`SELECT document FROM ${this.table} WHERE id = ?`)
      .get(id.value);
    return row ? this.fromJson(JSON.parse(row.document)) : undefined;
  }

  put(id: Id, document: T): void {
    this.database
      .query(`INSERT OR REPLACE INTO ${this.table} (id, document) VALUES (?, ?)`)
      .run(id.value, JSON.stringify(document));
  }

  remove(id: Id): void {
    this.database.query(`DELETE FROM ${this.table} WHERE id = ?`).run(id.value);
  }
}

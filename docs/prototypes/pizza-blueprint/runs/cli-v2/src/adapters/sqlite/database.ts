import { Database } from "bun:sqlite";
import type { Transaction } from "../../shared/application";

export function openDatabase(path: string): Database {
  const database = new Database(path, { create: true, strict: true });
  database.run("PRAGMA busy_timeout = 5000");
  return database;
}

export class SqliteTransaction implements Transaction {
  constructor(private readonly database: Database) {}

  /** Takes the write lock first, so that two calls at the same time can't overwrite each other's changes. */
  run<T>(work: () => T): T {
    return this.database.transaction(work).immediate();
  }
}

/** A table with one JSON document per row. */
export class DocumentTable<Document> {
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

  /** The typed IDs in the content become strings through their toJSON. */
  put(id: string, content: object): void {
    this.database
      .query(`INSERT OR REPLACE INTO ${this.name} (id, document) VALUES (?, ?)`)
      .run(id, JSON.stringify(content));
  }

  remove(id: string): void {
    this.database.query(`DELETE FROM ${this.name} WHERE id = ?`).run(id);
  }
}

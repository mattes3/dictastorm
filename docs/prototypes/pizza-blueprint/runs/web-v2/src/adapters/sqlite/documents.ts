import type { Database } from "bun:sqlite";
import type { Transaction } from "../../shared/ports.ts";

/** A table with one JSON document per row. */
export class Documents<T> {
  constructor(
    private readonly database: Database,
    private readonly table: string,
  ) {
    database.run(`CREATE TABLE IF NOT EXISTS "${table}" (id TEXT PRIMARY KEY, document TEXT NOT NULL) STRICT`);
  }

  find(id: string): T | undefined {
    const row = this.database
      .query<{ document: string }, [string]>(`SELECT document FROM "${this.table}" WHERE id = ?`)
      .get(id);
    return row ? (JSON.parse(row.document) as T) : undefined;
  }

  save(id: string, document: T): void {
    this.database
      .query(
        `INSERT INTO "${this.table}" (id, document) VALUES (?, ?)
         ON CONFLICT (id) DO UPDATE SET document = excluded.document`,
      )
      .run(id, JSON.stringify(document));
  }

  remove(id: string): void {
    this.database.query(`DELETE FROM "${this.table}" WHERE id = ?`).run(id);
  }
}

export class SqliteTransaction implements Transaction {
  constructor(private readonly database: Database) {}

  run(work: () => void): void {
    this.database.transaction(work).immediate();
  }
}

// For adapter tests: a fresh, migrated database of its own, created through `DATABASE_URL` and
// dropped afterwards, so tests never touch the data in the database `DATABASE_URL` names.

import { SQL } from "bun";
import { migrate } from "./migrate";

export async function testDatabase(): Promise<{ sql: SQL; drop: () => Promise<void> }> {
    const url = process.env.DATABASE_URL;
    if (!url)
        throw new Error("DATABASE_URL is not set: the Postgres adapter tests need a database (see CONTRIBUTING.md)");
    const name = `dictastorm_test_${crypto.randomUUID().replaceAll("-", "")}`;
    const admin = new SQL(url);
    await admin.unsafe(`CREATE DATABASE ${name}`);
    const testUrl = new URL(url);
    testUrl.pathname = `/${name}`;
    const sql = new SQL(testUrl.toString());
    await migrate(sql);
    return {
        sql,
        async drop() {
            await sql.close();
            await admin.unsafe(`DROP DATABASE ${name} WITH (FORCE)`);
            await admin.close();
        },
    };
}

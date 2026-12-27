import { Database } from "bun:sqlite";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/app.ts";
import type { DomainEvent } from "../src/shared/domain-event.ts";
import { Money } from "../src/shared/money.ts";
import type { EventPublisher, Log } from "../src/shared/ports.ts";
import { unwrap } from "../src/shared/result.ts";

export const euros = (cents: number) => unwrap(Money.create(cents, "EUR"));

/** What a value looks like once it is JSON. */
export const asJson = (value: unknown): unknown => JSON.parse(JSON.stringify(value));

export class RecordingLog implements Log {
  readonly errors: { message: string; cause: unknown }[] = [];
  error(message: string, cause?: unknown): void {
    this.errors.push({ message, cause });
  }
}

export class RecordingPublisher implements EventPublisher {
  readonly published: DomainEvent[] = [];
  publish(events: readonly DomainEvent[]): void {
    this.published.push(...events);
  }
}

export const temporaryDirectory = () => mkdtempSync(join(tmpdir(), "pizza-"));

export function readLines(directory: string, file: string): unknown[] {
  const path = join(directory, file);
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line));
}

/** The whole application on a database in memory. */
export function startApp() {
  const database = new Database(":memory:");
  const outbox = temporaryDirectory();
  const log = new RecordingLog();
  const app = createApp({ database, outboxDirectory: outbox, log });
  const get = async (path: string) => read(await app.request(path));
  const post = async (path: string, body: unknown) =>
    read(await app.request(path, { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }));
  return { database, outbox, log, get, post };
}

async function read(response: Response): Promise<{ status: number; body: any }> {
  const text = await response.text();
  return { status: response.status, body: text === "" ? undefined : JSON.parse(text) };
}
